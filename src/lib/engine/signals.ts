import type { Candle, Costs, Dir, MarketClass, Mode, TF } from "../types";
import { tfMode, tfMs } from "../markets";
import { detectAt } from "./candlePatterns";
import { detectChartPatterns } from "./chartPatterns";
import { SL_ATR, TP1_R, TP2_R, comboId, costPct } from "./backtest";
import { CANDLE_SOURCE_ID, DEFAULT_PICKS, STRATEGY_MAP, buildContext, warmupBars } from "./strategies";
import { readOrderflow, type LiveOF } from "./orderflow";

export interface ScorePart { label: string; pts: number; max: number }
export type OFState = "confirmed" | "against" | "neutral" | "n/a";

export interface LiveSignal {
  key: string;
  symbol: string;
  tf: TF;
  mode: Mode;
  dir: Dir;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  rr: number;
  atr: number;
  candleTime: number;
  /** which of the 3 signal sources are active (engulf_pattern + the two selected strategies) */
  strategies: string[];
  candlePatterns: string[];
  chartPattern: string | null;
  /** 0-100 */
  score: number;
  scoreParts: ScorePart[];
  ofState: OFState;
  validated: "validated" | "unvalidated";
  notes: string[];
}

export interface ValidationSet {
  /** enabled combination ids ("engulf_pattern+liq_sweep+of") for the signal's mode. null = no backtest stored yet */
  enabled: Set<string> | null;
  /** quality score (0-100) per enabled combination id */
  quality?: Map<string, number>;
  /** the two selected strategies for this mode. null = provisional defaults */
  core: string[] | null;
}

export interface DerivsRead {
  /** OKX long/short ACCOUNT ratio (>1 = more accounts long). null = unavailable */
  lsRatio: number | null;
}

export interface GenOptions {
  live?: LiveOF | null;
  /** latest traded price (forming candle). A setup is dropped when price has already run > 0.6 ATR from its entry */
  price?: number;
  /** trend direction of the next higher timeframe: +1 up / -1 down / 0 neutral. undefined = not checked */
  htf?: -1 | 0 | 1;
  /** block trades against the higher-timeframe trend (default true) */
  htfBlock?: boolean;
  /** BTC regime (for crypto alts): +1 / -1 / 0. undefined = not checked */
  btc?: -1 | 0 | 1;
  derivs?: DerivsRead | null;
  /** Causally observed prior-day and higher-timeframe swing levels from closed candles. */
  keyLevels?: number[];
  cls?: MarketClass;
  minScore?: number; // default 50
  /** when a backtest exists, only emit combinations that passed it (> 50 % + gates). Default true */
  strict?: boolean;
}

export const DEFAULT_MIN_SCORE = 50;
const W = 3; // a source stays "active" for W bars (identical to the backtest)

const subsetsOf = (src: string[]): string[][] => {
  const out: string[][] = [];
  for (let m = 1; m < 1 << src.length; m++) out.push(src.filter((_, k) => m & (1 << k)));
  return out;
};

/**
 * Signals come from exactly 3 sources:
 *   #1 Engulfing + Pattern (a candle never signals alone), #2 and #3 = the two strategies that stayed above 50 %.
 * Orderflow (real candle delta / CVD / absorption, live tape and big resting orders) is scored on top.
 * A setup is emitted only when its 0-100 score ≥ minScore (default 50) and — once a backtest exists — only for
 * source combinations that passed it.
 */
export function generateSignals(
  symbol: string,
  tf: TF,
  candles: Candle[],
  costs: Costs,
  validation: ValidationSet = { enabled: null, core: null },
  opts: GenOptions = {},
  now = Date.now(),
): LiveSignal[] {
  const minScore = opts.minScore ?? DEFAULT_MIN_SCORE;
  const strict = opts.strict ?? true;
  const ms = tfMs(tf);
  const closed = candles.length && candles[candles.length - 1].t + ms > now ? candles.slice(0, -1) : candles;
  const n = closed.length;
  if (n < warmupBars) return [];
  const i = n - 1;
  if (now - (closed[i].t + ms) > 3 * ms) return []; // stale feed / market closed
  const ctx = buildContext(closed, ms);
  const atr = ctx.atr[i];
  if (!(atr > 0)) return [];

  const sourceIds = [CANDLE_SOURCE_ID, ...(validation.core ?? DEFAULT_PICKS)];
  // direction of each source on each of the last W bars
  const dirAt = (id: string, k: number): number => (i - k >= 3 ? STRATEGY_MAP[id].signal(ctx, i - k) : 0);
  const now0: Record<string, number> = {};
  const recent: Record<string, number> = {};
  for (const id of sourceIds) {
    now0[id] = dirAt(id, 0);
    let r = 0;
    for (let k = 0; k < W && !r; k++) r = dirAt(id, k);
    recent[id] = r;
  }
  const ofRecentDir = (d: 1 | -1) => [0, 1, 2].some((k) => ctx.of.dir[i - k] === d);
  // the live tape / order book describe "now": only valid for a setup from the last (or just-closed) bar
  const barsOld = Math.floor((now - (closed[i].t + ms)) / ms);
  const liveOk = barsOld <= 1 ? opts.live ?? null : null;
  const hourUtc = new Date(now).getUTCHours();
  const asiaPair = /JPY|AUD|NZD/.test(symbol);

  const cps = [...detectAt(closed, i), ...detectAt(closed, i - 1), ...detectAt(closed, i - 2)];
  const charts = detectChartPatterns(closed).filter((p) => p.fresh && p.status !== "failed");

  const out: LiveSignal[] = [];
  for (const d of [1, -1] as const) {
    const dir: Dir = d === 1 ? "BUY" : "SELL";
    const firingNow = sourceIds.filter((id) => now0[id] === d);
    if (!firingNow.length) continue;
    const active = sourceIds.filter((id) => recent[id] === d);
    const cp = cps.filter((p) => p.dir === dir).map((p) => p.name);
    const ch = charts.find((p) => p.dir === dir) ?? null;
    const ofAligned = ctx.of.has ? ofRecentDir(d) : false;

    // ---------- validation against the stored backtest
    let validated = false;
    let quality = 0;
    if (validation.enabled) {
      for (const T of subsetsOf(active)) {
        if (!T.some((id) => firingNow.includes(id))) continue;
        for (const withOF of ofAligned ? [false, true] : [false]) {
          const id = comboId(T, withOF);
          if (validation.enabled.has(id)) { validated = true; quality = Math.max(quality, validation.quality?.get(id) ?? 0); }
        }
      }
      if (strict && !validated) continue;
    }

    // ---------- higher-timeframe trend filter
    if (opts.htf !== undefined && opts.htf === -d && (opts.htfBlock ?? true)) continue;

    // ---------- levels
    const entry = closed[i].c;
    if (opts.price !== undefined && Number.isFinite(opts.price) && Math.abs(opts.price - entry) > 0.6 * atr) continue; // price already moved away
    let risk = SL_ATR * atr;
    let sl = entry - d * risk;
    let tp1 = entry + d * risk * TP1_R;
    let tp2 = entry + d * risk * TP2_R;
    const notes: string[] = [];
    // structure stop: just beyond the last 6 bars' swing extreme (sweep wick / order-block edge), when within 0.8–2.2 ATR
    {
      let ext = d === 1 ? Infinity : -Infinity;
      for (let k = i - 5; k <= i; k++) ext = d === 1 ? Math.min(ext, closed[k].l) : Math.max(ext, closed[k].h);
      const slS = ext - d * 0.15 * atr;
      const rS = Math.abs(entry - slS);
      if (rS >= 0.8 * atr && rS <= 2.2 * atr && (d === 1 ? slS < entry : slS > entry)) {
        risk = rS; sl = slS; tp1 = entry + d * risk * TP1_R; tp2 = entry + d * risk * TP2_R;
        notes.push("Stop beyond the recent swing extreme");
      }
    }
    if (ch && ch.sl !== undefined && ch.tp2 !== undefined && ch.tp1 !== undefined) {
      const pr = Math.abs(entry - ch.sl);
      const rr = Math.abs(ch.tp2 - entry) / pr;
      const slOk = d === 1 ? ch.sl < entry : ch.sl > entry;
      if (slOk && pr > 0.5 * atr && pr < 4 * atr && rr >= 2) { risk = pr; sl = ch.sl; tp1 = ch.tp1; tp2 = ch.tp2; notes.push(`Levels from ${ch.name} measured move`); }
    }
    risk = Math.abs(entry - sl);
    const rr = Math.abs(tp2 - entry) / risk;
    if (rr < 1.99) continue;
    const costR = ((costPct(costs) / 100) * entry) / risk;
    if (costR > 0.35) continue;
    notes.push(`Round-trip cost ≈ ${costR.toFixed(2)}R`);

    // ---------- 0-100 score
    const parts: ScorePart[] = [];
    const srcPts = active.length >= 3 ? 35 : active.length === 2 ? 28 : 18;
    parts.push({ label: `Sources (${active.length}/3 active)`, pts: srcPts, max: 35 });
    const candlePts = (cp.length ? 7 : 0) + (ch ? 8 : 0);
    parts.push({ label: "Engulfing / chart pattern", pts: candlePts, max: 15 });

    const ofRead = readOrderflow(ctx.of, i, d, entry, atr, liveOk);
    const ofHas = ofRead.bias !== null;
    let ofState: OFState = "n/a";
    if (ofHas) {
      const raw = ofRead.parts.reduce((a, p) => a + p.pts, 0);
      const mx = ofRead.parts.reduce((a, p) => a + p.max, 0) || 1;
      let pts = Math.round(Math.max(-10, Math.min(25, (raw / mx) * 25)));
      // A1: orderflow only receives full credit close to a causal, already-known key level.
      const levels: number[] = [ctx.smc.lastSH[i], ctx.smc.lastSL[i], ...(opts.keyLevels ?? [])];
      for (const z of ctx.smc.zones) if (z.i0 <= i && (z.iEnd === null || z.iEnd > i)) levels.push(z.top, z.bottom, (z.top + z.bottom) / 2);
      const nearKeyLevel = levels.some((v) => Number.isFinite(v) && Math.abs(entry - v) <= 0.5 * atr);
      if (!nearKeyLevel) {
        pts = Math.min(pts, Math.floor(25 * 0.30));
        notes.push("Orderflow discounted: price is more than 0.5 ATR from a known swing / OB / FVG key level");
      } else notes.push("Orderflow key-level gate passed (within 0.5 ATR)");
      // Gold tape is a proxy venue/feed, never weighted like native crypto orderflow.
      if (opts.cls === "gold" && liveOk?.available) {
        pts = Math.min(pts, 12);
        notes.push("Gold orderflow is a proxy (Hyperliquid xyz:GOLD / PAXG), capped below native crypto weight");
      }
      parts.push({ label: nearKeyLevel ? "Orderflow (key-level gated)" : "Orderflow (30% cap: away from key level)", pts, max: 25 });
      ofState = raw >= mx * 0.4 ? "confirmed" : raw < 0 ? "against" : "neutral";
      notes.push(...ofRead.notes);
    }

    const e = (a: number[]) => a[i];
    let trend = 0;
    if (d === 1 ? e(ctx.ema20) > e(ctx.ema50) : e(ctx.ema20) < e(ctx.ema50)) trend += 5;
    if (d === 1 ? ctx.close[i] > e(ctx.ema200) : ctx.close[i] < e(ctx.ema200)) trend += 4;
    if (e(ctx.adx) > 20 && (d === 1 ? e(ctx.pdi) > e(ctx.mdi) : e(ctx.mdi) > e(ctx.pdi))) trend += 3;
    if (d === 1 ? e(ctx.rsi) < 75 : e(ctx.rsi) > 25) trend += 3;
    parts.push({ label: "Trend / momentum", pts: trend, max: 15 });

    const valPts = validated ? Math.round(quality / 10) : 0;
    parts.push({ label: validation.enabled ? "Backtest quality" : "Backtest (not run yet)", pts: valPts, max: 10 });

    if (opts.htf !== undefined) {
      const hp = opts.htf === d ? 10 : opts.htf === 0 ? 4 : -10;
      parts.push({ label: "Higher-TF trend", pts: hp, max: 10 });
      notes.push(opts.htf === d ? "higher timeframe trend agrees" : opts.htf === 0 ? "higher timeframe neutral" : "AGAINST higher timeframe trend");
    }
    if (opts.btc !== undefined && opts.btc === -d) {
      parts.push({ label: "BTC regime", pts: -6, max: 0 });
      notes.push("BTC trend is against this trade");
    }
    const ls = opts.derivs?.lsRatio;
    if (typeof ls === "number" && Number.isFinite(ls) && ls > 0) {
      // contrarian: do not join a crowded side, lean against it
      const crowdedLong = ls >= 1.6, crowdedShort = ls <= 0.75;
      const dp = (crowdedLong && d === 1) || (crowdedShort && d === -1) ? -4 : (crowdedLong && d === -1) || (crowdedShort && d === 1) ? 4 : 0;
      if (dp) { parts.push({ label: "Derivatives (L/S crowding)", pts: dp, max: 4 }); notes.push(dp > 0 ? `crowd is ${crowdedLong ? "long" : "short"} (L/S ${ls.toFixed(2)}) — contrarian edge` : `crowded ${crowdedLong ? "longs" : "shorts"} (L/S ${ls.toFixed(2)}) — risk of squeeze`); }
    }
    if (opts.cls && opts.cls !== "crypto" && tfMode(tf) === "scalping") {
      const day = new Date(now).getUTCDay();
      const inSession = asiaPair ? !(hourUtc >= 21 && hourUtc < 23) : hourUtc >= 7 && hourUtc < 20;
      if (day === 0 || day === 6 || !inSession) { parts.push({ label: "Session", pts: -6, max: 0 }); notes.push("off-session / thin liquidity"); }
    }

    // score = points earned / points available (parts with max 0 are pure penalties)
    const maxTotal = parts.reduce((a, p) => a + p.max, 0) || 1;
    let score = (parts.reduce((a, p) => a + p.pts, 0) / maxTotal) * 100;
    score = Math.max(0, Math.min(100, Math.round(score)));
    if (score < minScore) continue;

    out.push({
      key: `${symbol}|${tf}|${dir}|${closed[i].t}`,
      symbol, tf, mode: tfMode(tf), dir, entry, sl, tp1, tp2, rr, atr,
      candleTime: closed[i].t, strategies: active, candlePatterns: cp, chartPattern: ch ? ch.name : null,
      score, scoreParts: parts, ofState, validated: validated ? "validated" : "unvalidated", notes,
    });
  }
  if (out.length === 2) {
    if (out[0].score === out[1].score) return [];
    return [out[0].score > out[1].score ? out[0] : out[1]];
  }
  return out;
}
