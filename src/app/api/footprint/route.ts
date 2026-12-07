import { classify } from "@/lib/markets";
import { getCandles } from "@/lib/server/providers";
import { getOrderBook, getTrades, ProviderError } from "@/lib/server/providers";

export const dynamic = "force-dynamic";

function tickFor(price: number, symbol: string) {
  if (symbol === "XAUUSD") return 0.1;
  if (price >= 10000) return 1;
  if (price >= 100) return 0.1;
  if (price >= 1) return 0.01;
  if (price >= 0.01) return 0.0001;
  return 0.000001;
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = (u.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
  const cls = classify(symbol);
  try {
    if (cls === "forex") {
      const { candles, source } = await getCandles(symbol, "1m", 2);
      const last = candles[candles.length - 1];
      return Response.json({
        symbol, source, proxyOf: null, fetchedAt: Date.now(), firstTs: last?.t ?? Date.now(), lastTs: last?.t ?? Date.now(),
        tradeCount: 0, windowSec: 0, lastPrice: last?.c ?? 0, tick: 0.0001, ladder: [], totalBuy: 0, totalSell: 0,
        delta: 0, deltaPct: 0, cvd: 0, stackedBuy: 0, stackedSell: 0, flowSignal: null,
        poc: null, maxVol: 1, book: null,
        limitations: ["Spot FX is OTC: no consolidated public bid/ask footprint, aggressor tape or exchange order book is available from this feed. Showing price only; no synthetic footprint is generated."],
      });
    }
    const tradeResult = await getTrades(symbol);
    const prices = tradeResult.trades.map((t) => t.price).filter(Number.isFinite);
    const lastPrice = prices[prices.length - 1] ?? 0;
    const tick = tickFor(lastPrice, symbol);
    const rows = new Map<number, { bid: number; ask: number; trades: number; lastTs: number }>();
    for (const t of tradeResult.trades) {
      const p = Math.round(t.price / tick) * tick;
      const r = rows.get(p) ?? { bid: 0, ask: 0, trades: 0, lastTs: 0 };
      if (t.side === "buy") r.ask += t.quote;
      else r.bid += t.quote;
      r.trades += 1;
      r.lastTs = Math.max(r.lastTs, t.t);
      rows.set(p, r);
    }
    const ladder = [...rows.entries()].map(([price, r]) => ({
      price, bid: r.bid, ask: r.ask, delta: r.ask - r.bid, total: r.ask + r.bid, trades: r.trades, lastTs: r.lastTs,
    })).sort((a, b) => b.price - a.price).slice(0, 80);
    const totalBuy = ladder.reduce((n, r) => n + r.ask, 0);
    const totalSell = ladder.reduce((n, r) => n + r.bid, 0);
    const poc = [...ladder].sort((a, b) => b.total - a.total)[0]?.price ?? null;
    const maxVol = Math.max(1, ...ladder.map((r) => r.total));
    const ascending = [...ladder].sort((a, b) => a.price - b.price);
    const low = ascending[0], high = ascending[ascending.length - 1];
    const unfinishedAuction = {
      low: low && low.bid > 0 && low.ask === 0 ? low.price : null,
      high: high && high.ask > 0 && high.bid === 0 ? high.price : null,
    };
    const heaviest = [...ladder].sort((a, b) => b.total - a.total)[0];
    // Consecutive 3:1 ask/bid or bid/ask imbalances, calculated only from observed executions.
    const imbalances = ascending.map((r) => ({
      price: r.price,
      side: r.ask >= Math.max(1, r.bid) * 3 ? "buy" : r.bid >= Math.max(1, r.ask) * 3 ? "sell" : "none",
    }));
    let stackedBuy = 0, stackedSell = 0, runBuy = 0, runSell = 0;
    for (const row of imbalances) {
      runBuy = row.side === "buy" ? runBuy + 1 : 0;
      runSell = row.side === "sell" ? runSell + 1 : 0;
      stackedBuy = Math.max(stackedBuy, runBuy);
      stackedSell = Math.max(stackedSell, runSell);
    }
    const deltaPct = totalBuy + totalSell > 0 ? (totalBuy - totalSell) / (totalBuy + totalSell) : 0;
    const chronological = [...tradeResult.trades].sort((a, b) => a.t - b.t);
    let runningCvd = 0;
    for (const t of chronological) runningCvd += t.side === "buy" ? t.quote : -t.quote;
    const { candles } = await getCandles(symbol, "5m", 30).catch(() => ({ candles: [] as Awaited<ReturnType<typeof getCandles>>["candles"] }));
    const recent = candles.slice(-14);
    const tr = recent.slice(1).map((c, i) => Math.max(c.h - c.l, Math.abs(c.h - recent[i].c), Math.abs(c.l - recent[i].c)));
    const atr = tr.length ? tr.reduce((a, b) => a + b, 0) / tr.length : 0;
    const lastCandle = candles[candles.length - 1];
    const candleBias = lastCandle ? (lastCandle.c > lastCandle.o ? "buy" : lastCandle.c < lastCandle.o ? "sell" : "flat") : "flat";
    const avgBucketVolume = ladder.length ? ladder.reduce((sum, r) => sum + r.total, 0) / ladder.length : 0;
    const absorption = heaviest && avgBucketVolume > 0 && heaviest.total >= avgBucketVolume * 2.5 && lastCandle && atr > 0 &&
      lastCandle.h - lastCandle.l <= atr * 0.8 && Math.abs(heaviest.price - lastPrice) <= atr
      ? { price: heaviest.price, side: heaviest.delta < 0 && candleBias === "buy" ? "buy_absorption_candidate" : heaviest.delta > 0 && candleBias === "sell" ? "sell_absorption_candidate" : "unconfirmed", volume: heaviest.total }
      : null;
    const flowSide = deltaPct > 0.2 && stackedBuy >= 3 ? "BUY" : deltaPct < -0.2 && stackedSell >= 3 ? "SELL" : "WAIT";
    const aligned = (flowSide === "BUY" && candleBias === "buy") || (flowSide === "SELL" && candleBias === "sell");
    const flowSignal = flowSide !== "WAIT" && aligned && atr > 0 ? {
      side: flowSide,
      score: Math.min(95, Math.round(55 + Math.abs(deltaPct) * 25 + Math.max(stackedBuy, stackedSell) * 3)),
      entry: lastPrice,
      stop: flowSide === "BUY" ? lastPrice - atr * 1.2 : lastPrice + atr * 1.2,
      target: flowSide === "BUY" ? lastPrice + atr * 2.4 : lastPrice - atr * 2.4,
      rr: 2,
      reason: `${(Math.abs(deltaPct) * 100).toFixed(0)}% net tape delta, ${Math.max(stackedBuy, stackedSell)} stacked price-level imbalances, 5m candle aligned`,
    } : null;
    const book = await getOrderBook(symbol, 100).catch(() => null);
    const times = tradeResult.trades.map((t) => t.t);
    const firstTs = times.length ? Math.min(...times) : Date.now();
    const lastTs = times.length ? Math.max(...times) : Date.now();
    return Response.json({
      symbol, source: tradeResult.source, proxyOf: tradeResult.proxyOf ?? null,
      fetchedAt: Date.now(), firstTs, lastTs, tradeCount: tradeResult.trades.length,
      windowSec: Math.max(0, Math.round((lastTs - firstTs) / 1000)),
      lastPrice, tick, ladder, totalBuy, totalSell, delta: totalBuy - totalSell, deltaPct, cvd: runningCvd,
      stackedBuy, stackedSell, flowSignal, poc, maxVol, unfinishedAuction, absorption,
      footprintMarkers: [
        ...(stackedBuy >= 3 ? [{ type: "stacked_buy_imbalance", levels: stackedBuy }] : []),
        ...(stackedSell >= 3 ? [{ type: "stacked_sell_imbalance", levels: stackedSell }] : []),
        ...(unfinishedAuction.low !== null ? [{ type: "one_sided_tape_low_extreme", price: unfinishedAuction.low }] : []),
        ...(unfinishedAuction.high !== null ? [{ type: "one_sided_tape_high_extreme", price: unfinishedAuction.high }] : []),
        ...(absorption ? [{ type: "price_level_absorption_candidate", ...absorption }] : []),
      ],
      book: book ? { source: book.source, bids: book.bids.slice(0, 30), asks: book.asks.slice(0, 30), proxyOf: book.proxyOf ?? null } : null,
      limitations: cls === "gold"
          ? [tradeResult.proxyOf
              ? `Gold flow fallback is ${tradeResult.proxyOf}; it is not broker XAUUSD or COMEX GC order flow.`
              : "Gold tape is from the xyz:GOLD perpetual market; it is not a consolidated broker XAUUSD or COMEX GC order book."]
          : ["Footprint rows aggregate the most recent public exchange trades returned by the provider; this is not a full historical CME-style contract footprint."],
    });
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 502;
    return Response.json({ error: (e as Error).message }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
