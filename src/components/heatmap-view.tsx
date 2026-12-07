"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./app-context";
import HeatmapCanvas from "./heatmap-canvas";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, SectionTitle, Seg, Stat, cn, fmtCompact, fmtNum, timeAgo } from "./ui";
import { useApi, useOrderBookFeed, type BookFeed } from "@/lib/client/hooks";
import { classify, displaySymbol, fmtPrice } from "@/lib/markets";
import type { Candle, OrderBook } from "@/lib/types";
import { buildLiqHeat, type LiqHeat } from "@/lib/engine/liqModel";
import { analyzeSMC } from "@/lib/engine/smc";
import { atr as atrFn } from "@/lib/engine/indicators";

type Sub = "liq" | "whale" | "liqmap" | "intel";

export default function HeatmapView() {
  const { symbol } = useApp();
  const [sub, setSub] = useState<Sub>("liq");
  const cls = classify(symbol);
  const { feed, book, error, loading, tradesError } = useOrderBookFeed(symbol, 3000, sub === "liq" || sub === "whale");

  return (
    <div className="flex flex-col gap-3">
      <Seg value={sub} onChange={setSub} options={[
        { id: "liq", label: "Liquidity Heatmap" }, { id: "whale", label: "Whale Orders" },
        { id: "liqmap", label: "Liquidations" }, { id: "intel", label: "Chart Intel" },
      ]} />
      {cls === "gold" && (sub === "liq" || sub === "whale") && <Notice tone="accent">Spot gold is OTC. Liquidity & whale data below uses the <b>PAXG/USDT</b> (gold-backed token) order book on Binance as the closest public proxy — it is not the XAUUSD interbank book.</Notice>}
      {sub === "liq" && <LiquidityPanel symbol={symbol} feed={feed} book={book} error={error} loading={loading} />}
      {sub === "whale" && <WhalePanel symbol={symbol} feed={feed} error={error} loading={loading} tradesError={tradesError} />}
      {sub === "liqmap" && <LiquidationPanel symbol={symbol} />}
      {sub === "intel" && <IntelPanel symbol={symbol} />}
    </div>
  );
}

// ============================================================ liquidity heatmap
function LiquidityPanel({ symbol, feed, book, error, loading }: { symbol: string; feed: BookFeed | null; book: OrderBook | null; error: string | null; loading: boolean }) {
  if (error && !feed) return <ErrorBox title="Order book unavailable" message={error} hint={classify(symbol) === "forex" ? "Switch to a crypto pair or gold to see liquidity data." : undefined} />;
  if (loading && !feed) return <Loading label="Collecting live order-book snapshots…" lines={3} />;
  if (!feed || !feed.snaps.length || !book) return <Empty title="No order-book data yet" />;
  const last = feed.snaps[feed.snaps.length - 1];
  const bestBid = book.bids[0]?.[0] ?? 0;
  const bestAsk = book.asks[0]?.[0] ?? 0;
  const bidN = book.bids.reduce((a, [p, q]) => a + p * q, 0);
  const askN = book.asks.reduce((a, [p, q]) => a + p * q, 0);
  const imb = bidN + askN ? ((bidN - askN) / (bidN + askN)) * 100 : 0;
  return (
    <div className="flex flex-col gap-3">
      {error && <Notice tone="down">Refresh failed: {error} — showing last good snapshot ({timeAgo(last.t)}).</Notice>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Mid price" value={fmtPrice(last.mid, last.mid)} />
        <Stat label="Spread" value={`${fmtNum(((bestAsk - bestBid) / last.mid) * 10000, 2)} bps`} />
        <Stat label="Book imbalance" value={`${imb >= 0 ? "+" : ""}${imb.toFixed(1)}%`} tone={imb >= 0 ? "up" : "down"} sub={imb >= 0 ? "bid heavy" : "ask heavy"} />
        <Stat label="Snapshots" value={feed.snaps.length} sub={`${book.source}${book.proxyOf ? ` · ${book.proxyOf}` : ""}`} />
      </div>
      <Card>
        <SectionTitle title="SIGNAL PRO Liquidity Heatmap" sub="Live resting liquidity over time. Bright bands = strong buy (cyan/green) or sell (magenta/orange) liquidity. History builds while this screen is open." right={<Badge tone="up">LIVE · 3s</Badge>} />
        <HeatmapCanvas snaps={feed.snaps} step={feed.step} walls={feed.walls} height={340} />
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-muted">
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-5 rounded bg-gradient-to-r from-[#082850] via-[#00aabe] to-[#d2ffd7]" /> buy liquidity</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-5 rounded bg-gradient-to-r from-[#641870] via-[#d2326e] to-[#fff082]" /> sell liquidity</span>
          <span className="flex items-center gap-1"><i className="inline-block h-0.5 w-5 bg-white" /> price</span>
        </div>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Strong walls" sub="Notional ≥ mean + 2.5σ of the visible book" />
          <WallList feed={feed} ref0={last.mid} />
        </Card>
        <Card>
          <SectionTitle title="Market depth" sub="Cumulative buy vs sell liquidity" />
          <DepthChart book={book} />
        </Card>
      </div>
      <Card>
        <SectionTitle title="Order book ladder" />
        <Ladder feed={feed} />
      </Card>
    </div>
  );
}

function WallList({ feed, ref0 }: { feed: BookFeed; ref0: number }) {
  if (!feed.walls.length) return <p className="py-3 text-xs text-muted">No statistically significant walls at the moment.</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {[...feed.walls].sort((a, b) => b.notional - a.notional).map((w, i) => (
        <div key={i} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-2">
            <Badge tone={w.side === "bid" ? "up" : "down"}>{w.side === "bid" ? "BUY WALL" : "SELL WALL"}</Badge>
            <span className="font-mono text-white">{fmtPrice(w.price, ref0)}</span>
            <span className="text-muted">{(((w.price - ref0) / ref0) * 100).toFixed(2)}%</span>
          </div>
          <div className="text-right font-mono">
            <div className="text-white">${fmtCompact(w.notional)}</div>
            <div className={cn("text-[10px]", w.delta >= 0 ? "text-up" : "text-down")}>{w.delta >= 0 ? "+" : ""}{w.delta.toFixed(0)}% · {timeAgo(w.firstSeen).replace(" ago", "")}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function DepthChart({ book }: { book: OrderBook }) {
  const w = 340, h = 150;
  const bids = book.bids.slice(0, 400), asks = book.asks.slice(0, 400);
  const mid = (bids[0][0] + asks[0][0]) / 2;
  const range = Math.min(mid - bids[bids.length - 1][0], asks[asks.length - 1][0] - mid);
  let cb = 0, ca = 0;
  const bp = bids.filter((b) => mid - b[0] <= range).map(([p, q]) => ({ p, c: (cb += q) }));
  const ap = asks.filter((a) => a[0] - mid <= range).map(([p, q]) => ({ p, c: (ca += q) }));
  const max = Math.max(cb, ca) || 1;
  const X = (p: number) => ((p - (mid - range)) / (2 * range)) * w;
  const Y = (c: number) => h - (c / max) * (h - 6);
  const path = (arr: { p: number; c: number }[], base: number) => `M${X(base)},${h} ` + arr.map((a) => `L${X(a.p)},${Y(a.c)}`).join(" ") + ` L${X(arr[arr.length - 1]?.p ?? base)},${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
      <path d={path(bp, mid)} fill="rgba(22,211,154,0.22)" stroke="#16d39a" strokeWidth="1.2" />
      <path d={path(ap, mid)} fill="rgba(255,77,106,0.22)" stroke="#ff4d6a" strokeWidth="1.2" />
      <line x1={w / 2} x2={w / 2} y1="0" y2={h} stroke="#4f8cff" strokeDasharray="3 3" />
    </svg>
  );
}

function Ladder({ feed }: { feed: BookFeed }) {
  const s = feed.snaps[feed.snaps.length - 1];
  const asks = s.asks.slice(0, 12);
  const bids = [...s.bids].reverse().slice(0, 12);
  const max = Math.max(...asks.map((a) => a[1]), ...bids.map((b) => b[1]), 1e-9);
  const row = (p: number, q: number, side: "ask" | "bid") => (
    <div key={`${side}${p}`} className="relative flex justify-between px-2 py-[3px] font-mono text-[11px]">
      <div className={cn("absolute inset-y-0 right-0", side === "ask" ? "bg-down/15" : "bg-up/15")} style={{ width: `${(q / max) * 100}%` }} />
      <span className={cn("relative", side === "ask" ? "text-down" : "text-up")}>{fmtPrice(p, s.mid)}</span>
      <span className="relative text-soft">{fmtCompact(q)}</span>
      <span className="relative text-muted">${fmtCompact(p * q)}</span>
    </div>
  );
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel2">
      <div className="flex justify-between px-2 py-1 text-[9px] uppercase text-muted"><span>Price</span><span>Size</span><span>Notional</span></div>
      {[...asks].reverse().map((a) => row(a[0], a[1], "ask"))}
      <div className="border-y border-line bg-black/30 px-2 py-1 text-center font-mono text-xs font-semibold text-white">{fmtPrice(s.mid, s.mid)}</div>
      {bids.map((b) => row(b[0], b[1], "bid"))}
    </div>
  );
}

// ============================================================ whales
function WhalePanel({ symbol, feed, error, loading, tradesError }: { symbol: string; feed: BookFeed | null; error: string | null; loading: boolean; tradesError: string | null }) {
  if (error && !feed) return <ErrorBox title="Whale data unavailable" message={error} />;
  if (loading && !feed) return <Loading label="Scanning order book for whale orders…" lines={3} />;
  if (!feed) return <Empty title="No data" />;
  const ref0 = feed.snaps[feed.snaps.length - 1]?.mid ?? 0;
  const trades = feed.trades;
  const sorted = [...trades].sort((a, b) => b.quote - a.quote);
  const thr = Math.max(sorted[Math.floor(sorted.length * 0.02)]?.quote ?? 0, classify(symbol) === "crypto" ? 15_000 : 25_000);
  const big = trades.filter((t) => t.quote >= thr).sort((a, b) => b.t - a.t).slice(0, 14);
  const buyV = trades.filter((t) => t.side === "buy").reduce((a, t) => a + t.quote, 0);
  const sellV = trades.filter((t) => t.side === "sell").reduce((a, t) => a + t.quote, 0);
  const kindTone: Record<string, "up" | "down" | "gold" | "accent" | "muted"> = { new: "accent", grow: "gold", shrink: "muted", pulled: "down", absorbed: "up" };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Active walls" value={feed.walls.length} />
        <Stat label="Whale prints" value={big.length} sub={`≥ $${fmtCompact(thr)}`} />
        <Stat label="Aggr. buy" value={`$${fmtCompact(buyV)}`} tone="up" sub="last ~1000 trades" />
        <Stat label="Aggr. sell" value={`$${fmtCompact(sellV)}`} tone="down" />
      </div>
      <Card>
        <SectionTitle title="Large resting orders" sub="Buy / sell walls with size change (vs ~30s ago)" />
        <WallList feed={feed} ref0={ref0} />
      </Card>
      <Card>
        <SectionTitle title="Order changes · absorption · activity" sub="Detected from consecutive live snapshots + trade tape. Heuristic — not exchange-labelled intent." />
        {feed.events.length === 0 ? <p className="py-3 text-xs text-muted">Watching… events appear as walls are added, pulled, consumed or absorb flow.</p> : (
          <div className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
            {feed.events.slice(0, 40).map((e, i) => (
              <div key={i} className="flex items-center justify-between gap-2 rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge tone={kindTone[e.kind]}>{e.kind.toUpperCase()}</Badge>
                  <Badge tone={e.side === "bid" ? "up" : "down"}>{e.side === "bid" ? "BID" : "ASK"}</Badge>
                  <span className="truncate text-muted">{e.note}</span>
                </div>
                <div className="shrink-0 text-right font-mono"><div className="text-white">{fmtPrice(e.price, ref0)}</div><div className="text-[9px] text-muted">${fmtCompact(e.notional)} · {timeAgo(e.t)}</div></div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card>
        <SectionTitle title="Whale trades (tape)" sub="Largest recent aggressive prints" />
        {tradesError ? <p className="text-xs text-muted">Trade tape unavailable: {tradesError}</p> : big.length === 0 ? <p className="py-3 text-xs text-muted">No prints above threshold in the latest tape.</p> : (
          <div className="flex flex-col gap-1">
            {big.map((t, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 font-mono text-[11px]">
                <Badge tone={t.side === "buy" ? "up" : "down"}>{t.side.toUpperCase()}</Badge>
                <span className="text-white">{fmtPrice(t.price, ref0)}</span>
                <span className="text-soft">${fmtCompact(t.quote)}</span>
                <span className="text-muted">{new Date(t.t).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ============================================================ liquidation heatmap
interface DerivsResp {
  source: string; inst: string; errors: string[];
  oi?: { contracts: number; usd: number; ts: number };
  ls: { t: number; ratio: number }[];
  liquidations: { t: number; price: number; side: "long" | "short"; notional: number }[];
}

function LiquidationPanel({ symbol }: { symbol: string }) {
  const cls = classify(symbol);
  const derivs = useApi<DerivsResp>(cls === "crypto" ? `/api/derivs?symbol=${symbol}` : null, { interval: 20000 });
  const cand = useApi<{ candles: Candle[]; source: string }>(`/api/candles?symbol=${symbol}&tf=15m&limit=600`, { interval: 60000 });
  const heat = useMemo(() => (cand.data ? buildLiqHeat(cand.data.candles.slice(0, -1), 130, 96) : null), [cand.data]);
  if (cls !== "crypto") return <ErrorBox title="Liquidation data not available" message="Liquidation data is derived from crypto perpetual futures. Gold and Forex have no public liquidation feed." hint="Select a crypto pair (e.g. BTCUSDT) to use this module." />;
  const d = derivs.data;
  const liq = d?.liquidations ?? [];
  const longN = liq.filter((x) => x.side === "long").reduce((a, x) => a + x.notional, 0);
  const shortN = liq.filter((x) => x.side === "short").reduce((a, x) => a + x.notional, 0);
  const ls = d?.ls ?? [];
  const lastLs = ls[ls.length - 1];
  const longPct = lastLs ? (lastLs.ratio / (1 + lastLs.ratio)) * 100 : null;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Open interest" value={d?.oi ? `$${fmtCompact(d.oi.usd)}` : "–"} sub={d?.inst} />
        <Stat label="Long accounts" value={longPct !== null ? `${longPct.toFixed(1)}%` : "–"} tone="up" sub={lastLs ? `L/S ${lastLs.ratio.toFixed(2)}` : undefined} />
        <Stat label="Long liq. (recent)" value={`$${fmtCompact(longN)}`} tone="down" sub="OKX realised" />
        <Stat label="Short liq. (recent)" value={`$${fmtCompact(shortN)}`} tone="up" sub="OKX realised" />
      </div>
      {derivs.error && <ErrorBox title="Derivatives feed failed" message={derivs.error} onRetry={derivs.reload} />}
      {d?.errors?.length ? <Notice tone="gold">Partial data: {d.errors.join(" · ")}</Notice> : null}
      <Card>
        <SectionTitle title="Liquidation Heatmap" sub="Modelled long/short liquidation clusters (volume-weighted entries × leverage tiers 5–100x, removed when price trades through). Estimate from public candles, NOT exchange-reported. Dots = real liquidations from OKX." right={<Badge tone="gold">MODEL</Badge>} />
        {cand.loading && !heat ? <Loading label="Building liquidation model…" lines={2} /> : cand.error ? <ErrorBox message={cand.error} onRetry={cand.reload} /> : heat ? <LiqCanvas heat={heat} candles={cand.data!.candles} real={liq} /> : <Empty title="Not enough history" />}
      </Card>
      {heat && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Card>
            <SectionTitle title="Potential liquidation targets ↑" sub="Short-liquidation clusters above price" />
            {heat.shortClusters.map((c, i) => <Target key={i} price={c.price} n={c.notional} ref0={heat.price} up />)}
          </Card>
          <Card>
            <SectionTitle title="Potential liquidation targets ↓" sub="Long-liquidation clusters below price" />
            {heat.longClusters.map((c, i) => <Target key={i} price={c.price} n={c.notional} ref0={heat.price} />)}
          </Card>
        </div>
      )}
      <Card>
        <SectionTitle title="Realised liquidations" sub="Latest filled liquidation orders (OKX public feed)" />
        {derivs.loading && !d ? <Loading lines={3} /> : liq.length === 0 ? <p className="py-3 text-xs text-muted">No recent liquidation orders reported.</p> : (
          <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
            {[...liq].sort((a, b) => b.t - a.t).slice(0, 40).map((x, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 font-mono text-[11px]">
                <Badge tone={x.side === "long" ? "down" : "up"}>{x.side === "long" ? "LONG LIQ" : "SHORT LIQ"}</Badge>
                <span className="text-white">{fmtPrice(x.price, x.price)}</span>
                <span className="text-soft">${fmtCompact(x.notional)}</span>
                <span className="text-muted">{timeAgo(x.t)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      {ls.length > 1 && (
        <Card>
          <SectionTitle title="Long / short account ratio" sub="OKX contracts, 5-minute buckets" />
          <Spark values={ls.map((x) => x.ratio)} />
        </Card>
      )}
    </div>
  );
}

function Target({ price, n, ref0, up }: { price: number; n: number; ref0: number; up?: boolean }) {
  return (
    <div className="mb-1 flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 font-mono text-[11px]">
      <span className={up ? "text-up" : "text-down"}>{fmtPrice(price, ref0)}</span>
      <span className="text-muted">{(((price - ref0) / ref0) * 100).toFixed(2)}%</span>
      <span className="text-soft">~${fmtCompact(n)}</span>
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  const w = 340, h = 70;
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * (h - 6) - 3}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
      <polyline points={pts} fill="none" stroke="#4f8cff" strokeWidth="1.5" />
    </svg>
  );
}

function LiqCanvas({ heat, candles, real }: { heat: LiqHeat; candles: Candle[]; real: DerivsResp["liquidations"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cv = ref.current, box = wrap.current;
    if (!cv || !box) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const W = box.clientWidth, H = 340, gutter = 62;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      const g = cv.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = "#060a11"; g.fillRect(0, 0, W, H);
      const plotW = W - gutter;
      const cw = plotW / heat.cols, rh = H / heat.rows;
      const cap = heat.max * 0.55 || 1;
      const stops: [number, number, number][] = [[10, 8, 40], [60, 20, 120], [150, 40, 170], [240, 110, 60], [255, 235, 110]];
      for (let c = 0; c < heat.cols; c++) {
        for (let r = 0; r < heat.rows; r++) {
          const v = heat.grid[c * heat.rows + r];
          if (v <= 0) continue;
          const t = Math.min(0.9999, Math.sqrt(v / cap));
          const x = t * (stops.length - 1), i = Math.floor(x), f = x - i;
          const a = stops[i], b = stops[i + 1];
          g.fillStyle = `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
          g.fillRect(c * cw, H - (r + 1) * rh, cw + 0.6, rh + 0.6);
        }
      }
      const Y = (p: number) => H - ((p - heat.pMin) / (heat.pMax - heat.pMin)) * H;
      const X = (t: number) => ((t - heat.t0) / (heat.t1 - heat.t0 || 1)) * plotW;
      g.strokeStyle = "rgba(255,255,255,0.95)"; g.lineWidth = 1.3; g.beginPath();
      candles.forEach((c, i) => { const x = X(c.t), y = Y(c.c); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); });
      g.stroke();
      for (const l of real) {
        if (l.t < heat.t0 || l.price < heat.pMin || l.price > heat.pMax) continue;
        g.fillStyle = l.side === "long" ? "rgba(255,77,106,0.95)" : "rgba(22,211,154,0.95)";
        g.beginPath(); g.arc(Math.min(plotW - 3, X(l.t)), Y(l.price), Math.max(2, Math.min(7, Math.sqrt(l.notional) / 120)), 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = "#0a1019"; g.fillRect(plotW, 0, gutter, H);
      g.fillStyle = "#7d8a9c"; g.font = "10px ui-monospace, monospace"; g.textBaseline = "middle";
      for (let k = 0; k <= 6; k++) { const p = heat.pMin + ((heat.pMax - heat.pMin) * k) / 6; g.fillText(fmtPrice(p, heat.price), plotW + 5, Y(p)); }
      g.fillStyle = "#4f8cff"; g.fillRect(plotW, Y(heat.price) - 8, gutter, 16); g.fillStyle = "#fff"; g.fillText(fmtPrice(heat.price, heat.price), plotW + 5, Y(heat.price));
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    return () => ro.disconnect();
  }, [heat, candles, real]);
  return <div ref={wrap} className="overflow-hidden rounded-xl border border-line"><canvas ref={ref} className="block" /></div>;
}

// ============================================================ chart intelligence (multi-timeframe SMC)
function IntelPanel({ symbol }: { symbol: string }) {
  const { setTab, setTf } = useApp();
  const tfs = ["15m", "1h", "4h"] as const;
  const a = useApi<{ candles: Candle[] }>(`/api/candles?symbol=${symbol}&tf=15m&limit=500`, { interval: 60000 });
  const b = useApi<{ candles: Candle[] }>(`/api/candles?symbol=${symbol}&tf=1h&limit=500`, { interval: 120000 });
  const c = useApi<{ candles: Candle[] }>(`/api/candles?symbol=${symbol}&tf=4h&limit=500`, { interval: 240000 });
  const sources = [a, b, c];
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="accent">Chart Intelligence scans liquidity sweeps, Order Blocks, FVG, BOS and CHoCH on closed candles across 15m / 1h / 4h for <b>{displaySymbol(symbol)}</b>. Whale overlays are available on the chart (toggle “Whales”).</Notice>
      {tfs.map((tf, i) => {
        const s = sources[i];
        return (
          <Card key={tf}>
            <SectionTitle title={`${tf.toUpperCase()} structure`} right={<button onClick={() => { setTf(tf); setTab("chart"); }} className="rounded-lg border border-line px-2.5 py-1 text-[11px] text-soft active:scale-95">Open chart →</button>} />
            {s.loading && !s.data ? <Loading lines={2} /> : s.error ? <ErrorBox message={s.error} onRetry={s.reload} /> : s.data ? <IntelBlock candles={s.data.candles.slice(0, -1)} /> : null}
          </Card>
        );
      })}
    </div>
  );
}

function IntelBlock({ candles }: { candles: Candle[] }) {
  const r = useMemo(() => {
    const atr = atrFn(candles, 14);
    return analyzeSMC(candles, atr, 3);
  }, [candles]);
  const n = candles.length;
  const ref0 = candles[n - 1]?.c;
  const act = r.zones.filter((z) => z.iEnd === null);
  const items = [
    ...r.events.map((e) => ({ i: e.i, text: `${e.type} ${e.dir === 1 ? "bullish" : "bearish"} @ ${fmtPrice(e.level, ref0)}`, tone: e.dir === 1 ? ("up" as const) : ("down" as const) })),
    ...r.sweeps.map((s) => ({ i: s.i, text: `Sweep of ${s.dir === 1 ? "lows" : "highs"} @ ${fmtPrice(s.level, ref0)}`, tone: s.dir === 1 ? ("up" as const) : ("down" as const) })),
  ].sort((x, y) => y.i - x.i).slice(0, 4);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone="accent">{act.filter((z) => z.kind === "OB" && z.dir === 1).length} bull OB</Badge>
        <Badge tone="accent">{act.filter((z) => z.kind === "OB" && z.dir === -1).length} bear OB</Badge>
        <Badge tone="accent">{act.filter((z) => z.kind === "FVG").length} open FVG</Badge>
      </div>
      {items.length === 0 ? <p className="text-xs text-muted">No recent structure events.</p> : items.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]">
          <span className={x.tone === "up" ? "text-up" : "text-down"}>{x.text}</span>
          <span className="font-mono text-muted">{n - 1 - x.i} bars ago</span>
        </div>
      ))}
    </div>
  );
}
