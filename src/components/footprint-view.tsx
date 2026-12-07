"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "./app-context";
import { Badge, Card, Empty, ErrorBox, Loading, SectionTitle, cn, fmtCompact } from "./ui";
import { classify, displaySymbol, fmtPrice } from "@/lib/markets";

type Row = { price: number; bid: number; ask: number; delta: number; total: number; trades: number; lastTs: number };
type Feed = {
  symbol: string; source: string; proxyOf: string | null; fetchedAt: number;
  firstTs: number; lastTs: number; tradeCount: number; windowSec: number;
  lastPrice: number; tick: number; ladder: Row[]; totalBuy: number; totalSell: number;
  delta: number; deltaPct?: number; cvd?: number; stackedBuy?: number; stackedSell?: number;
  flowSignal?: { side: "BUY" | "SELL"; score: number; entry: number; stop: number; target: number; rr: number; reason: string } | null;
  poc: number | null; maxVol: number; book: { source: string; bids: [number, number][]; asks: [number, number][]; proxyOf?: string | null } | null;
  limitations: string[];
  unfinishedAuction?: { low: number | null; high: number | null };
  absorption?: { price: number; side: string; volume: number } | null;
  footprintMarkers?: { type: string; price?: number; levels?: number; side?: string }[];
};
type HistoryPoint = { t: number; price: number; delta: number; buy: number; sell: number; poc: number | null; prints: number };

export default function FootprintView() {
  const { symbol } = useApp();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState<number | null>(null);
  const [wsStatus, setWsStatus] = useState("connecting");
  const [history, setHistory] = useState<HistoryPoint[]>([]);

  useEffect(() => {
    let alive = true;
    let busy = false;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let stopped = false;
    let attempts = 0;
    let usePaxgFallback = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch(`/api/footprint?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        if (alive) {
          const incoming = j as Feed;
          if ((symbol === "XAUUSD" || symbol === "GOLD") && incoming.proxyOf && !usePaxgFallback) {
            usePaxgFallback = true;
            socket?.close();
          }
          setFeed(incoming); setError(""); setUpdated(Date.now());
          const f = incoming, k = `signalpro.flow.history.${symbol}`;
          const point: HistoryPoint = { t: Date.now(), price: f.lastPrice, delta: f.delta, buy: f.totalBuy, sell: f.totalSell, poc: f.poc, prints: f.tradeCount };
          setHistory((prev) => { const next = [...prev, point].slice(-2000); try { localStorage.setItem(k, JSON.stringify(next)); } catch {} return next; });
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        busy = false;
        if (alive) setLoading(false);
      }
    };
    setLoading(true);
    const historyKey = `signalpro.flow.history.${symbol}`;
    try {
      const saved = JSON.parse(localStorage.getItem(historyKey) || "[]") as HistoryPoint[];
      if (alive && Array.isArray(saved)) setHistory(saved.slice(-2000));
    } catch { /* ignore corrupt local cache */ }
    load();
    const timer = window.setInterval(load, 5000);
    // Public venue WebSockets: Binance spot for crypto; Hyperliquid xyz:GOLD for a
    // gold-linked perpetual when that market is available. REST remains the fallback.
    const applyTrade = (price: number, qty: number, ts: number, isBuy: boolean, source: string) => {
      if (!(price > 0 && qty > 0)) return;
      if (alive) setFeed((prev) => {
        if (!prev) return prev;
        const tick = prev.tick || 0.01;
        const bucket = Math.round(price / tick) * tick;
        const rows = new Map<number, Row>(prev.ladder.map((r) => [r.price, { ...r }]));
        const row = rows.get(bucket) ?? { price: bucket, bid: 0, ask: 0, delta: 0, total: 0, trades: 0, lastTs: 0 };
        const quote = price * qty;
        if (isBuy) row.ask += quote; else row.bid += quote;
        row.trades += 1; row.lastTs = ts; row.delta = row.ask - row.bid; row.total = row.ask + row.bid;
        rows.set(bucket, row);
        const ladder = [...rows.values()].sort((a, b) => b.price - a.price).slice(0, 120);
        const totalBuy = prev.totalBuy + (isBuy ? quote : 0);
        const totalSell = prev.totalSell + (isBuy ? 0 : quote);
        return { ...prev, lastPrice: price, lastTs: ts, fetchedAt: Date.now(), tradeCount: prev.tradeCount + 1,
          ladder, totalBuy, totalSell, delta: totalBuy - totalSell,
          poc: [...ladder].sort((a, b) => b.total - a.total)[0]?.price ?? prev.poc, source };
      });
      if (alive) setWsStatus("websocket live");
    };
    const connect = () => {
      if (stopped) return;
      try {
        if ((symbol === "XAUUSD" || symbol === "GOLD") && !usePaxgFallback) {
          socket = new WebSocket("wss://api.hyperliquid.xyz/ws");
          socket.onopen = () => {
            attempts = 0;
            socket?.send(JSON.stringify({ method: "subscribe", subscription: { type: "trades", coin: "xyz:GOLD" } }));
            socket?.send(JSON.stringify({ method: "subscribe", subscription: { type: "l2Book", coin: "xyz:GOLD" } }));
            if (alive) setWsStatus("subscribed · waiting for Gold prints");
          };
          socket.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as { channel?: string; data?: unknown };
              if (msg.channel === "trades" && Array.isArray(msg.data)) {
                for (const item of msg.data) {
                  const t = item as { px?: string; sz?: string; time?: number; side?: string };
                  applyTrade(Number(t.px), Number(t.sz), Number(t.time), t.side === "B", "Hyperliquid xyz:GOLD WebSocket");
                }
              } else if (msg.channel === "l2Book" && msg.data && typeof msg.data === "object") {
                const d = msg.data as { levels?: { px: string; sz: string }[][] };
                if (d.levels?.[0] && d.levels?.[1] && alive) {
                  setFeed((prev) => prev ? { ...prev, book: {
                    source: "Hyperliquid xyz:GOLD live L2",
                    bids: d.levels![0].slice(0, 30).map((x) => [Number(x.px), Number(x.sz)] as [number, number]),
                    asks: d.levels![1].slice(0, 30).map((x) => [Number(x.px), Number(x.sz)] as [number, number]),
                  } } : prev);
                }
              }
            } catch { /* ignore malformed exchange frames */ }
          };
        } else {
          const isGoldProxy = symbol === "XAUUSD" || symbol === "GOLD";
          const wsSymbol = isGoldProxy ? "paxgusdt" : symbol.toLowerCase();
          socket = new WebSocket(`wss://stream.binance.com:9443/ws/${wsSymbol}@trade`);
          socket.onopen = () => { attempts = 0; if (alive) setWsStatus(isGoldProxy ? "PAXG proxy WebSocket" : "subscribed · Binance trade stream"); };
          socket.onmessage = (ev) => {
            try {
              const t = JSON.parse(String(ev.data)) as { p: string; q: string; T: number; m: boolean };
              applyTrade(Number(t.p), Number(t.q), Number(t.T), !t.m, isGoldProxy ? "Binance PAXGUSDT proxy WebSocket" : "Binance WebSocket trade stream");
            } catch { /* ignore malformed frames */ }
          };
        }
        socket.onerror = () => { if (alive) setWsStatus("reconnecting · REST fallback"); };
        socket.onclose = () => {
          if (stopped) return;
          if (alive) setWsStatus("reconnecting · REST fallback");
          attempts += 1;
          retry = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)));
        };
      } catch {
        if (alive) setWsStatus("REST fallback");
        retry = window.setTimeout(connect, 10000);
      }
    };
    if (classify(symbol) === "forex") setWsStatus("OTC · no public tape");
    else connect();
    return () => {
      alive = false; stopped = true; window.clearInterval(timer);
      if (retry) window.clearTimeout(retry);
      socket?.close();
    };
  }, [symbol]);

  const max = useMemo(() => Math.max(1, ...(feed?.ladder ?? []).map((r) => Math.max(r.bid, r.ask))), [feed]);
  const buyPct = feed && feed.totalBuy + feed.totalSell > 0 ? feed.totalBuy / (feed.totalBuy + feed.totalSell) * 100 : 50;
  const bias = feed ? (feed.delta > 0 ? "Aggressive buyers" : feed.delta < 0 ? "Aggressive sellers" : "Balanced tape") : "Waiting for tape";

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="FLOW DESK · LIVE FOOTPRINT" sub={`${displaySymbol(symbol)} · ${symbol === "XAUUSD" ? "Gold-linked perpetual feed where available" : "public exchange trade tape"} · REST snapshot + WebSocket`} right={<Badge tone={wsStatus === "websocket live" ? "up" : "gold"}>{wsStatus.toUpperCase()}</Badge>} />
        {loading && !feed ? <Loading label="Connecting to live market tape…" lines={4} /> : null}
        {error && <ErrorBox message={error} />}
      {feed?.footprintMarkers?.length ? <Card><SectionTitle title="Footprint signals" /><div className="flex flex-wrap gap-2">{feed.footprintMarkers.map((m, i) => <Badge key={`${m.type}-${i}`}>{m.type.replaceAll("_", " ")}{m.price ? ` · ${fmtPrice(m.price)}` : m.levels ? ` · ${m.levels} levels` : ""}</Badge>)}</div><p className="mt-2 text-xs text-muted-foreground">Derived from the latest public trades only. Absorption is a candidate marker; extreme auction markers refer to the captured tape range, not guaranteed full-bar extremes.</p></Card> : null}
        {feed && <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Last price" value={fmtPrice(feed.lastPrice, feed.lastPrice)} />
            <Metric label="Net delta" value={`${feed.delta >= 0 ? "+" : "−"}$${fmtCompact(Math.abs(feed.delta))}`} tone={feed.delta >= 0 ? "up" : "down"} />
            <Metric label="POC" value={feed.poc === null ? "—" : fmtPrice(feed.poc, feed.lastPrice)} />
            <Metric label="Tape prints" value={feed.tradeCount.toLocaleString()} />
          </div>
          <div className="mt-3 rounded-xl border border-line bg-panel2 p-3">
            <div className="mb-2 flex items-center justify-between text-[11px]"><b className="text-white">{bias}</b><span className="text-muted">{buyPct.toFixed(1)}% buy aggression</span></div>
            <div className="flex h-2 overflow-hidden rounded-full bg-down/30"><div className="bg-up" style={{ width: `${buyPct}%` }} /></div>
            <div className="mt-2 flex justify-between text-[10px] text-muted"><span>Buy ${fmtCompact(feed.totalBuy)}</span><span>Sell ${fmtCompact(feed.totalSell)}</span></div>
          </div>
        </>}
      </Card>

      {feed && <Card>
        <SectionTitle title="Order-flow confirmation" sub="V2 delta, stacked imbalance and 5m candle alignment" right={<Badge tone={feed.flowSignal ? (feed.flowSignal.side === "BUY" ? "up" : "down") : "gold"}>{feed.flowSignal ? feed.flowSignal.side : "WAIT"}</Badge>} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Delta %" value={`${((feed.deltaPct ?? 0) * 100).toFixed(1)}%`} tone={(feed.deltaPct ?? 0) >= 0 ? "up" : "down"} />
          <Metric label="CVD" value={fmtCompact(feed.cvd ?? 0)} tone={(feed.cvd ?? 0) >= 0 ? "up" : "down"} />
          <Metric label="Stacked buy" value={String(feed.stackedBuy ?? 0)} tone="up" />
          <Metric label="Stacked sell" value={String(feed.stackedSell ?? 0)} tone="down" />
        </div>
        {feed.flowSignal ? <div className="mt-3 rounded-xl border border-up/30 bg-up/5 p-3">
          <div className="flex items-center justify-between"><b className="text-sm text-white">{feed.flowSignal.side} · {feed.flowSignal.score}/100</b><Badge tone="up">RR 1:{feed.flowSignal.rr.toFixed(1)}</Badge></div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
            <div><span className="text-muted">Entry</span><div className="font-mono text-white">{fmtPrice(feed.flowSignal.entry, feed.lastPrice)}</div></div>
            <div><span className="text-muted">Stop</span><div className="font-mono text-down">{fmtPrice(feed.flowSignal.stop, feed.lastPrice)}</div></div>
            <div><span className="text-muted">Target</span><div className="font-mono text-up">{fmtPrice(feed.flowSignal.target, feed.lastPrice)}</div></div>
          </div>
          <p className="mt-2 text-[10px] text-soft">{feed.flowSignal.reason}</p>
        </div> : <p className="mt-2 text-[11px] text-muted">No qualifying order-flow confirmation right now. WAIT is intentional; no forced signal.</p>}
      </Card>}

      {feed && <Card>
        <SectionTitle title="Historical footprint log" sub="Locally retained observations from this device · up to 2,000 snapshots" right={<Badge tone="accent">{history.length} points</Badge>} />
        <div className="max-h-56 overflow-y-auto">
          <div className="grid grid-cols-[1.1fr_1fr_1fr_1fr] gap-2 border-b border-line px-1 pb-1 text-[9px] font-bold uppercase text-muted"><span>Time</span><span className="text-right">Price</span><span className="text-right">Delta</span><span className="text-right">POC</span></div>
          {history.slice(-30).reverse().map((h, i) => <div key={`${h.t}-${i}`} className="grid grid-cols-[1.1fr_1fr_1fr_1fr] gap-2 border-b border-line/50 px-1 py-1.5 font-mono text-[10px]">
            <span className="text-muted">{new Date(h.t).toLocaleTimeString()}</span>
            <span className="text-right text-white">{fmtPrice(h.price, h.price)}</span>
            <span className={cn("text-right", h.delta >= 0 ? "text-up" : "text-down")}>{h.delta >= 0 ? "+" : ""}{fmtCompact(h.delta)}</span>
            <span className="text-right text-gold">{h.poc ? fmtPrice(h.poc, h.price) : "—"}</span>
          </div>)}
          {!history.length && <p className="py-3 text-xs text-muted">History will accumulate as live observations arrive.</p>}
        </div>
        <p className="mt-2 text-[10px] text-muted">This is locally recorded live history, not retroactive historical tick-by-tick exchange data.</p>
      </Card>}
      {feed && <Card>
        <SectionTitle title="Bid × Ask footprint" sub={`Price buckets · ${feed.tick} tick · ${feed.windowSec}s captured tape window`} right={<span className="text-[10px] text-muted">POC highlighted</span>} />
        <div className="grid grid-cols-[1fr_72px_1fr] gap-1 border-b border-line px-1 pb-2 text-[9px] font-bold uppercase tracking-wider text-muted">
          <span className="text-right text-down">Bid · market sells</span><span className="text-center">Price</span><span className="text-up">Ask · market buys</span>
        </div>
        <div className="mt-1 flex max-h-[58dvh] flex-col gap-[2px] overflow-y-auto">
          {feed.ladder.map((r) => {
            const poc = r.price === feed.poc;
            const bidW = r.bid / max * 100;
            const askW = r.ask / max * 100;
            return <div key={r.price} className={cn("grid grid-cols-[1fr_72px_1fr] items-center gap-1 rounded px-1 py-1 font-mono text-[10px]", poc ? "border border-gold/50 bg-gold/10" : "bg-panel2/60")}>
              <div className="relative flex h-6 items-center justify-end overflow-hidden rounded-sm pr-1">
                <div className="absolute inset-y-0 right-0 bg-down/25" style={{ width: `${bidW}%` }} />
                <span className="relative text-down">{r.bid ? fmtCompact(r.bid) : "—"}</span>
              </div>
              <div className={cn("text-center font-semibold", poc ? "text-gold" : "text-white")}>{fmtPrice(r.price, feed.lastPrice)}</div>
              <div className="relative flex h-6 items-center overflow-hidden rounded-sm pl-1">
                <div className="absolute inset-y-0 left-0 bg-up/25" style={{ width: `${askW}%` }} />
                <span className="relative text-up">{r.ask ? fmtCompact(r.ask) : "—"}</span>
              </div>
            </div>;
          })}
          {!feed.ladder.length && <Empty title="No trade prints" sub="Waiting for the provider to return recent executions." />}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-[10px] text-muted"><span>Bid = aggressive sells</span><span>Ask = aggressive buys</span><span>POC = highest traded bucket</span></div>
      </Card>}

      {feed && <Card>
        <SectionTitle title="Live liquidity snapshot" sub={feed.book ? `Order book · ${feed.book.source}` : "No public order book for this instrument"} />
        {feed.book ? <div className="grid grid-cols-2 gap-2">
          <BookSide title="Bids" levels={feed.book.bids.slice(0, 10)} side="bid" />
          <BookSide title="Asks" levels={feed.book.asks.slice(0, 10)} side="ask" />
        </div> : <p className="text-xs text-muted">This feed does not provide a consolidated exchange order book for the selected instrument.</p>}
      </Card>}

      {feed && <Card>
        <SectionTitle title="Feed integrity & limitations" sub={`Source: ${feed.source} · Updated ${updated ? new Date(updated).toLocaleTimeString() : "—"}`} />
        <div className="flex flex-col gap-1.5 text-[11px] text-soft">
          <p>Captured trade window: <b className="text-white">{feed.windowSec}s</b> · {feed.tradeCount} prints. This is the provider's recent-trades window, not a fabricated full-session footprint.</p>
          {(feed.proxyOf || feed.book?.proxyOf) && <p className="text-gold">Proxy instrument: {feed.proxyOf || feed.book?.proxyOf}. Do not treat this as your broker's exact Gold order flow.</p>}
          {feed.limitations.map((x) => <p key={x} className="text-gold">• {x}</p>)}
        </div>
      </Card>}
      <p className="px-1 text-[10px] leading-relaxed text-muted">Signals are not guaranteed. Footprint readings describe observed public exchange executions; they do not reveal every participant's intent or hidden orders.</p>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return <div className="rounded-xl border border-line bg-panel2 p-2"><div className="text-[9px] uppercase tracking-wider text-muted">{label}</div><div className={cn("mt-1 truncate font-mono text-[13px] font-bold", tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-white")}>{value}</div></div>;
}
function BookSide({ title, levels, side }: { title: string; levels: [number, number][]; side: "bid" | "ask" }) {
  const max = Math.max(1, ...levels.map((x) => x[1]));
  return <div className="rounded-lg border border-line bg-panel2 p-2"><div className={cn("mb-1 text-[10px] font-bold", side === "bid" ? "text-up" : "text-down")}>{title}</div>{levels.map(([p, q]) => <div key={p} className="relative flex justify-between py-1 font-mono text-[9px]"><div className={cn("absolute inset-y-0 right-0", side === "bid" ? "bg-up/15" : "bg-down/15")} style={{ width: `${q / max * 100}%` }} /><span className="relative text-soft">{p}</span><span className="relative text-muted">{fmtCompact(q)}</span></div>)}</div>;
}
