import type { Candle, OrderBook } from "../types";
import type { TradePrint } from "../server/providers";

/**
 * ORDERFLOW ENGINE
 * ----------------
 * Two honest data layers (nothing is invented):
 *  1. CANDLE DELTA (backtestable) — Binance klines carry taker-buy volume, so
 *     delta = taker-buy − taker-sell = 2·tb − volume is REAL aggressor flow per candle.
 *     Used for CVD, imbalance and absorption. Not available for OKX / Yahoo (gold / forex) candles.
 *  2. LIVE TAPE + BOOK (live only, not historically backtestable) — recent trade prints
 *     (aggressor side) and large resting orders ("big orders" / whale walls) from the public order book.
 */

export interface OFSeries {
  has: boolean; // taker-buy data present for the whole window
  delta: number[];
  cvd: number[];
  ratio: number[]; // delta / volume  (-1..1)
  dir: Int8Array; // +1 / -1 orderflow confirmation on bar i
  absorb: Int8Array; // +1 = sellers absorbed (bullish), -1 = buyers absorbed (bearish)
  /** +1 = bullish CVD divergence (price lower low, CVD higher low), -1 = bearish (price higher high, CVD lower high) */
  cdiv: Int8Array;
}

export function hasDelta(c: Candle[]): boolean {
  if (c.length < 60) return false;
  let ok = 0;
  const from = Math.max(0, c.length - 200);
  for (let i = from; i < c.length; i++) if (typeof c[i].tb === "number" && Number.isFinite(c[i].tb) && c[i].v > 0) ok++;
  return ok >= (c.length - from) * 0.95;
}

export function orderflowSeries(c: Candle[]): OFSeries {
  const n = c.length;
  const delta = new Array<number>(n).fill(NaN);
  const ratio = new Array<number>(n).fill(NaN);
  const cvd = new Array<number>(n).fill(NaN);
  const dir = new Int8Array(n);
  const absorb = new Int8Array(n);
  const cdiv = new Int8Array(n);
  const has = hasDelta(c);
  if (!has) return { has, delta, cvd, ratio, dir, absorb, cdiv };
  let cum = 0;
  for (let i = 0; i < n; i++) {
    const tb = c[i].tb;
    if (typeof tb !== "number" || !Number.isFinite(tb) || !(c[i].v > 0)) { delta[i] = 0; ratio[i] = 0; cvd[i] = cum; continue; }
    delta[i] = 2 * tb - c[i].v;
    ratio[i] = delta[i] / c[i].v;
    cum += delta[i];
    cvd[i] = cum;
  }
  const W = 50;
  for (let i = W; i < n; i++) {
    let sd = 0, sv = 0, sr = 0;
    for (let j = i - W; j < i; j++) { sd += Math.abs(delta[j]); sv += c[j].v; sr += c[j].h - c[j].l; }
    const avgD = sd / W, avgV = sv / W, avgR = sr / W;
    if (!(avgD > 0) || !(avgV > 0) || !(avgR > 0)) continue;
    // CVD slope over the last 8 bars, normalised by average volume
    const slope = (cvd[i] - cvd[i - 8]) / (avgV * 8);
    const x = c[i];
    const rng = x.h - x.l;
    const closePos = rng > 0 ? (x.c - x.l) / rng : 0.5; // 0 = closed on the low, 1 = on the high
    // aggressive imbalance in the direction of the candle
    if (ratio[i] > 0.12 && delta[i] > avgD && slope > 0 && x.c > x.o) dir[i] = 1;
    else if (ratio[i] < -0.12 && delta[i] < -avgD && slope < 0 && x.c < x.o) dir[i] = -1;
    // absorption: heavy volume, small range, aggressive flow one way but price refuses to follow
    if (x.v > 1.4 * avgV && rng < 0.9 * avgR) {
      if (ratio[i] < -0.15 && closePos > 0.5) { absorb[i] = 1; if (!dir[i]) dir[i] = 1; }
      else if (ratio[i] > 0.15 && closePos < 0.5) { absorb[i] = -1; if (!dir[i]) dir[i] = -1; }
    }
  }
  // CVD divergence: compare the last 3 bars' extreme with the previous swing extreme (bars i-20 … i-4)
  const L = 20;
  for (let i = L + 4; i < n; i++) {
    let jl = i - L, jh = i - L;
    for (let j = i - L; j <= i - 4; j++) {
      if (c[j].l < c[jl].l) jl = j;
      if (c[j].h > c[jh].h) jh = j;
    }
    let kl = i, kh = i;
    for (let k = i - 2; k <= i; k++) {
      if (c[k].l < c[kl].l) kl = k;
      if (c[k].h > c[kh].h) kh = k;
    }
    let cvdLow = Infinity, cvdHigh = -Infinity;
    for (let k = i - 2; k <= i; k++) { cvdLow = Math.min(cvdLow, cvd[k]); cvdHigh = Math.max(cvdHigh, cvd[k]); }
    const margin = 0.0005 * c[i].c;
    if (c[kl].l < c[jl].l - margin && cvdLow > cvd[jl]) cdiv[i] = 1;
    else if (c[kh].h > c[jh].h + margin && cvdHigh < cvd[jh]) cdiv[i] = -1;
  }
  return { has, delta, cvd, ratio, dir, absorb, cdiv };
}

// ------------------------------------------------------------------ live layer
export interface BigWall { side: "bid" | "ask"; price: number; notional: number }
export interface LiveOF {
  available: boolean;
  source: string;
  tapeBuy: number; // $ aggressive buys in window
  tapeSell: number;
  tapeWindowSec: number;
  bigPrints: { t: number; price: number; quote: number; side: "buy" | "sell" }[];
  walls: BigWall[];
  proxyOf?: string;
  footprint?: { stackedBuyLevels: number; stackedSellLevels: number; unfinishedLow: boolean; unfinishedHigh: boolean; absorption: "buy" | "sell" | null };
}

/** Large resting orders: z-score of bucketed notional (same rule as the chart's whale layer). */
export function bookWalls(book: OrderBook, minNotional: number, buckets = 80): BigWall[] {
  const best = (lv: [number, number][]) => (lv.length ? lv[0][0] : 0);
  const bid = best(book.bids), ask = best(book.asks);
  const mid = bid && ask ? (bid + ask) / 2 : bid || ask;
  if (!mid) return [];
  const span = mid * 0.012; // ±1.2 % around price
  const step = (span * 2) / buckets;
  const sideWalls = (lv: [number, number][], side: "bid" | "ask"): BigWall[] => {
    const m = new Map<number, number>();
    for (const [p, s] of lv) {
      if (Math.abs(p - mid) > span) continue;
      const k = Math.round(p / step) * step;
      m.set(k, (m.get(k) ?? 0) + p * s);
    }
    const arr = [...m.entries()];
    if (arr.length < 8) return [];
    const mean = arr.reduce((a, [, v]) => a + v, 0) / arr.length;
    const sd = Math.sqrt(arr.reduce((a, [, v]) => a + (v - mean) ** 2, 0) / arr.length);
    return arr.filter(([, v]) => v >= mean + 2.5 * sd && v >= minNotional).map(([price, notional]) => ({ side, price, notional })).sort((a, b) => b.notional - a.notional).slice(0, 6);
  };
  return [...sideWalls(book.bids, "bid"), ...sideWalls(book.asks, "ask")];
}

export function buildLiveOF(book: OrderBook | null, trades: TradePrint[] | null, minNotional: number, source: string, proxyOf?: string): LiveOF {
  const out: LiveOF = { available: false, source, tapeBuy: 0, tapeSell: 0, tapeWindowSec: 0, bigPrints: [], walls: [], proxyOf };
  if (book) { out.walls = bookWalls(book, minNotional); out.available = true; }
  if (trades && trades.length) {
    const ts = trades.map((t) => t.t);
    out.tapeWindowSec = Math.max(1, Math.round((Math.max(...ts) - Math.min(...ts)) / 1000));
    for (const t of trades) { if (t.side === "buy") out.tapeBuy += t.quote; else out.tapeSell += t.quote; }
    const sorted = [...trades].sort((a, b) => b.quote - a.quote);
    const thr = Math.max(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.02))]?.quote ?? 0, minNotional * 0.25);
    out.bigPrints = sorted.filter((t) => t.quote >= thr).slice(0, 30);
    // Build an honest recent-tape footprint from observed executions only.
    const px = trades.map((t) => t.price).filter((v) => Number.isFinite(v) && v > 0);
    const lastPrice = px[px.length - 1] ?? 0;
    const tick = lastPrice >= 10000 ? 1 : lastPrice >= 100 ? 0.1 : lastPrice >= 1 ? 0.01 : 0.0001;
    const buckets = new Map<number, { buy: number; sell: number }>();
    for (const t of trades) {
      const p = Math.round(t.price / tick) * tick;
      const b = buckets.get(p) ?? { buy: 0, sell: 0 };
      if (t.side === "buy") b.buy += t.quote; else b.sell += t.quote;
      buckets.set(p, b);
    }
    const rows = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
    let buyRun = 0, sellRun = 0, stackedBuyLevels = 0, stackedSellLevels = 0;
    for (const [, b] of rows) {
      buyRun = b.buy >= Math.max(1, b.sell) * 3 ? buyRun + 1 : 0;
      sellRun = b.sell >= Math.max(1, b.buy) * 3 ? sellRun + 1 : 0;
      stackedBuyLevels = Math.max(stackedBuyLevels, buyRun);
      stackedSellLevels = Math.max(stackedSellLevels, sellRun);
    }
    const low = rows[0]?.[1], high = rows[rows.length - 1]?.[1];
    const top = [...rows].sort((a, b) => (b[1].buy + b[1].sell) - (a[1].buy + a[1].sell))[0];
    const avg = rows.length ? rows.reduce((n, [, b]) => n + b.buy + b.sell, 0) / rows.length : 0;
    const absorption = top && avg > 0 && top[1].buy + top[1].sell >= avg * 2.5
      ? top[1].sell > top[1].buy && lastPrice >= top[0] ? "buy" : top[1].buy > top[1].sell && lastPrice <= top[0] ? "sell" : null
      : null;
    out.footprint = { stackedBuyLevels, stackedSellLevels, unfinishedLow: !!low && low.buy > 0 && low.sell === 0, unfinishedHigh: !!high && high.sell > 0 && high.buy === 0, absorption };
    out.available = true;
  }
  return out;
}

// ------------------------------------------------------------------ scoring input
export interface OFReading {
  /** −1..+1 : how strongly orderflow supports the trade direction (null = no orderflow data at all) */
  bias: number | null;
  aligned: boolean; // candle-delta confirms the direction
  parts: { label: string; pts: number; max: number }[]; // for the 25-point orderflow bucket
  notes: string[];
}

/**
 * Orderflow contribution for a signal in direction `d` (+1 BUY / −1 SELL) at bar `i`. Max 25 pts, can go to −10.
 */
export function readOrderflow(of: OFSeries, i: number, d: 1 | -1, entry: number, atr: number, live: LiveOF | null): OFReading {
  const parts: OFReading["parts"] = [];
  const notes: string[] = [];
  let any = false;
  let bias = 0;
  let aligned = false;
  if (of.has) {
    any = true;
    // 1) candle delta over the last 3 closed bars (0-10)
    let agree = 0;
    for (let k = 0; k < 3; k++) if (of.dir[i - k] === d) agree++;
    const rr = of.ratio[i] * d;
    const cvdUp = of.cvd[i] - of.cvd[Math.max(0, i - 8)];
    const cvdOk = cvdUp * d > 0;
    let p1 = 0;
    if (agree > 0) { p1 += 6; aligned = true; notes.push(of.absorb[i] === d || of.absorb[i - 1] === d ? "absorption confirms" : "aggressive delta confirms"); }
    if (rr > 0.05) p1 += 2;
    if (cvdOk) p1 += 2;
    if (rr < -0.15 && !cvdOk) { p1 = -6; notes.push("delta against the trade"); }
    parts.push({ label: "Candle delta / CVD", pts: p1, max: 10 });
    // 1b) CVD divergence on the last 3 closed bars (0-5): price makes a new extreme, aggressive flow does not follow
    let pd = 0;
    for (let k = 0; k < 3; k++) if (of.cdiv[i - k] === d) pd = 5;
    if (pd) { notes.push(d === 1 ? "bullish CVD divergence" : "bearish CVD divergence"); aligned = true; }
    parts.push({ label: "CVD divergence", pts: pd, max: 5 });
    bias += Math.max(-1, Math.min(1, (rr * 3 + (cvdOk ? 0.5 : -0.5)) / 2));
  }
  if (live?.available) {
    any = true;
    const tot = live.tapeBuy + live.tapeSell;
    let p2 = 0;
    if (tot > 0) {
      const share = (d === 1 ? live.tapeBuy : live.tapeSell) / tot;
      p2 = share >= 0.62 ? 7 : share >= 0.55 ? 4 : share <= 0.38 ? -4 : 0;
      if (p2 > 0) notes.push(`tape ${Math.round(share * 100)}% aggressive ${d === 1 ? "buys" : "sells"}`);
      else if (p2 < 0) notes.push("tape flow against the trade");
      bias += (share - 0.5) * 2;
    }
    parts.push({ label: "Live tape", pts: p2, max: 7 });
    // big resting orders: support behind the trade (+) / wall in the way (−)
    let p3 = 0;
    const behind = live.walls.filter((w) => (d === 1 ? w.side === "bid" && w.price < entry && entry - w.price <= 2.5 * atr : w.side === "ask" && w.price > entry && w.price - entry <= 2.5 * atr));
    const front = live.walls.filter((w) => (d === 1 ? w.side === "ask" && w.price > entry && w.price - entry <= 1.5 * atr : w.side === "bid" && w.price < entry && entry - w.price <= 1.5 * atr));
    if (behind.length) { p3 += 8; notes.push(`big ${d === 1 ? "bid" : "ask"} wall $${Math.round(behind[0].notional / 1000)}k behind`); }
    if (front.length) { p3 -= 6; notes.push(`big ${d === 1 ? "ask" : "bid"} wall $${Math.round(front[0].notional / 1000)}k in the way`); }
    parts.push({ label: "Big orders / walls", pts: p3, max: 8 });
    const fp = live.footprint;
    if (fp) {
      const stacked = d === 1 ? fp.stackedBuyLevels : fp.stackedSellLevels;
      const oppositeStack = d === 1 ? fp.stackedSellLevels : fp.stackedBuyLevels;
      const p4 = stacked >= 3 ? 4 : stacked >= 2 ? 2 : oppositeStack >= 3 ? -3 : 0;
      parts.push({ label: "Footprint stacked imbalance (live tape)", pts: p4, max: 4 });
      if (p4) notes.push(p4 > 0 ? `${stacked} consecutive 3:1 diagonal imbalance levels` : "stacked imbalance opposes trade");
      const unfinished = d === 1 ? fp.unfinishedLow : fp.unfinishedHigh;
      parts.push({ label: "Unfinished auction (tape extreme)", pts: unfinished ? 1 : 0, max: 1 });
      if (unfinished) notes.push("one-sided executions at the captured tape extreme");
      const absorption = fp.absorption === (d === 1 ? "buy" : "sell");
      parts.push({ label: "Price-level absorption candidate", pts: absorption ? 2 : 0, max: 2 });
      if (absorption) notes.push("heavy aggressive flow with limited follow-through (candidate, not confirmed exchange auction data)");
    }
  }
  return { bias: any ? Math.max(-1, Math.min(1, bias)) : null, aligned, parts, notes };
}
