import type { Candle } from "../types";
import {
  adx as adxFn, atr as atrFn, bollinger, donchian, ema, macd as macdFn, rsi as rsiFn,
  sma, stochastic, supertrend, vwap as vwapFn,
} from "./indicators";
import { engulfDir } from "./candlePatterns";
import { detectChartPatterns } from "./chartPatterns";
import { orderflowSeries, type OFSeries } from "./orderflow";
import { analyzeSMC, type SMC } from "./smc";

export interface Ctx {
  c: Candle[];
  n: number;
  close: number[];
  atr: number[];
  ema9: number[];
  ema20: number[];
  ema50: number[];
  ema200: number[];
  rsi: number[];
  macd: number[];
  macdSig: number[];
  bbUp: number[];
  bbLo: number[];
  bbWidth: number[];
  bbWidthAvg: number[];
  vwap: number[];
  stK: number[];
  stD: number[];
  adx: number[];
  pdi: number[];
  mdi: number[];
  stDir: number[];
  donHi: number[];
  donLo: number[];
  smc: SMC;
  cpDir: Int8Array; // engulfing direction on bar i (engulfing is the only candle pattern kept)
  engDir: Int8Array;
  of: OFSeries; // real candle delta / CVD / absorption (Binance klines)
  /** fresh chart-pattern breakout direction on bar i (+1/-1/0). Lazy + memoised (≈0.4 ms/bar), causal (sees only bars ≤ i). */
  chartAt: (i: number) => 0 | 1 | -1;
}

export function buildContext(c: Candle[], barMs: number): Ctx {
  const close = c.map((x) => x.c);
  const atr = atrFn(c, 14);
  const m = macdFn(close);
  const bb = bollinger(close, 20, 2);
  const st = stochastic(c, 14, 3);
  const ad = adxFn(c, 14);
  const sup = supertrend(c, atr, 3);
  const don = donchian(c, 20);
  const smc = analyzeSMC(c, atr, 3);
  const engDir = new Int8Array(c.length);
  for (let i = 5; i < c.length; i++) engDir[i] = engulfDir(c, i);
  const cpDir = engDir;
  const chartMemo = new Int8Array(c.length);
  const chartDone = new Uint8Array(c.length);
  const chartAt = (i: number): 0 | 1 | -1 => {
    if (i < 210 || i >= c.length) return 0;
    if (chartDone[i]) return chartMemo[i] as 0 | 1 | -1;
    const found = detectChartPatterns(c.slice(Math.max(0, i - 249), i + 1)).filter((p) => p.fresh && p.status !== "failed" && p.dir !== "NEUTRAL");
    const hasB = found.some((p) => p.dir === "BUY");
    const hasS = found.some((p) => p.dir === "SELL");
    chartMemo[i] = hasB && !hasS ? 1 : hasS && !hasB ? -1 : 0;
    chartDone[i] = 1;
    return chartMemo[i] as 0 | 1 | -1;
  };
  return {
    c, n: c.length, close, atr,
    ema9: ema(close, 9), ema20: ema(close, 20), ema50: ema(close, 50), ema200: ema(close, 200),
    rsi: rsiFn(close, 14), macd: m.line, macdSig: m.signal,
    bbUp: bb.up, bbLo: bb.lo, bbWidth: bb.width, bbWidthAvg: sma(bb.width, 50),
    vwap: vwapFn(c, barMs), stK: st.k, stD: st.d,
    adx: ad.adx, pdi: ad.pdi, mdi: ad.mdi, stDir: sup.dir,
    donHi: don.hi, donLo: don.lo, smc, cpDir, engDir, of: orderflowSeries(c), chartAt,
  };
}

export type StrategyGroup = "Trend" | "Momentum" | "Mean-reversion" | "Breakout" | "Smart-money" | "Price-action";

export interface Strategy {
  id: string;
  name: string;
  group: StrategyGroup;
  entry: string;
  signal: (x: Ctx, i: number) => 0 | 1 | -1;
}

const ok = (...v: number[]) => v.every((a) => a === a);
const crossUp = (a: number[], b: number[], i: number) => ok(a[i], b[i], a[i - 1], b[i - 1]) && a[i - 1] <= b[i - 1] && a[i] > b[i];
const crossDn = (a: number[], b: number[], i: number) => ok(a[i], b[i], a[i - 1], b[i - 1]) && a[i - 1] >= b[i - 1] && a[i] < b[i];
const lvlUp = (a: number[], lvl: number, i: number) => ok(a[i], a[i - 1]) && a[i - 1] <= lvl && a[i] > lvl;
const lvlDn = (a: number[], lvl: number, i: number) => ok(a[i], a[i - 1]) && a[i - 1] >= lvl && a[i] < lvl;
const sg = (up: boolean, dn: boolean): 0 | 1 | -1 => (up ? 1 : dn ? -1 : 0);

/** Candidate pool — used ONLY by the one-time selection run (Backtest tab). Strategies that do not beat 50% are dropped from signals. */
export const POOL: Strategy[] = [
  { id: "ema_cross", name: "EMA 9/20 Cross", group: "Trend",
    entry: "EMA9 crosses EMA20 on candle close, price on the correct side of EMA50.",
    signal: (x, i) => sg(crossUp(x.ema9, x.ema20, i) && x.close[i] > x.ema50[i], crossDn(x.ema9, x.ema20, i) && x.close[i] < x.ema50[i]) },
  { id: "ema_pullback", name: "EMA20 Trend Pullback", group: "Trend",
    entry: "EMA20>EMA50 (or <) trend; candle wicks into EMA20 and closes back in trend direction.",
    signal: (x, i) => sg(
      x.ema20[i] > x.ema50[i] && x.c[i].l <= x.ema20[i] && x.close[i] > x.ema20[i] && x.close[i] > x.c[i].o,
      x.ema20[i] < x.ema50[i] && x.c[i].h >= x.ema20[i] && x.close[i] < x.ema20[i] && x.close[i] < x.c[i].o) },
  { id: "ema200_reclaim", name: "EMA200 Reclaim", group: "Trend",
    entry: "Close crosses the EMA200 with RSI confirming (>50 long / <50 short).",
    signal: (x, i) => sg(crossUp(x.close, x.ema200, i) && x.rsi[i] > 50, crossDn(x.close, x.ema200, i) && x.rsi[i] < 50) },
  { id: "vwap_reclaim", name: "VWAP Reclaim / Reject", group: "Trend",
    entry: "Close crosses session VWAP in the direction of EMA50 slope.",
    signal: (x, i) => sg(crossUp(x.close, x.vwap, i) && x.ema20[i] > x.ema50[i], crossDn(x.close, x.vwap, i) && x.ema20[i] < x.ema50[i]) },
  { id: "rsi_reversal", name: "RSI 30/70 Reversal", group: "Mean-reversion",
    entry: "RSI crosses back above 30 (long) / below 70 (short) with a confirming candle colour.",
    signal: (x, i) => sg(lvlUp(x.rsi, 30, i) && x.close[i] > x.c[i].o, lvlDn(x.rsi, 70, i) && x.close[i] < x.c[i].o) },
  { id: "rsi_momentum", name: "RSI 50 Momentum", group: "Momentum",
    entry: "RSI crosses 50 in the direction of the EMA20/EMA50 trend.",
    signal: (x, i) => sg(lvlUp(x.rsi, 50, i) && x.ema20[i] > x.ema50[i], lvlDn(x.rsi, 50, i) && x.ema20[i] < x.ema50[i]) },
  { id: "macd_cross", name: "MACD Signal Cross", group: "Momentum",
    entry: "MACD line crosses signal line while price is above (long) / below (short) EMA200.",
    signal: (x, i) => sg(crossUp(x.macd, x.macdSig, i) && x.close[i] > x.ema200[i], crossDn(x.macd, x.macdSig, i) && x.close[i] < x.ema200[i]) },
  { id: "adx_di", name: "ADX / DI Trend Start", group: "Trend",
    entry: "+DI crosses −DI (or reverse) while ADX > 20 and rising.",
    signal: (x, i) => sg(crossUp(x.pdi, x.mdi, i) && x.adx[i] > 20 && x.adx[i] > x.adx[i - 1], crossDn(x.pdi, x.mdi, i) && x.adx[i] > 20 && x.adx[i] > x.adx[i - 1]) },
  { id: "bb_reversion", name: "Bollinger Mean Reversion", group: "Mean-reversion",
    entry: "Prior close outside band and current close back inside, RSI not extended against the trade.",
    signal: (x, i) => sg(
      ok(x.bbLo[i], x.bbLo[i - 1]) && x.close[i - 1] < x.bbLo[i - 1] && x.close[i] > x.bbLo[i] && x.rsi[i] < 45,
      ok(x.bbUp[i], x.bbUp[i - 1]) && x.close[i - 1] > x.bbUp[i - 1] && x.close[i] < x.bbUp[i] && x.rsi[i] > 55) },
  { id: "bb_squeeze", name: "Bollinger Squeeze Breakout", group: "Breakout",
    entry: "Band width < 75% of its 50-bar average, then close breaks outside the band.",
    signal: (x, i) => {
      if (!ok(x.bbWidth[i - 1], x.bbWidthAvg[i - 1], x.bbUp[i], x.bbLo[i])) return 0;
      if (x.bbWidth[i - 1] > 0.75 * x.bbWidthAvg[i - 1]) return 0;
      return sg(x.close[i] > x.bbUp[i], x.close[i] < x.bbLo[i]);
    } },
  { id: "donchian", name: "Donchian 20 Breakout", group: "Breakout",
    entry: "Close breaks the previous 20-bar high/low for the first time.",
    signal: (x, i) => sg(
      ok(x.donHi[i], x.donHi[i - 1]) && x.close[i] > x.donHi[i] && x.close[i - 1] <= x.donHi[i - 1],
      ok(x.donLo[i], x.donLo[i - 1]) && x.close[i] < x.donLo[i] && x.close[i - 1] >= x.donLo[i - 1]) },
  { id: "supertrend", name: "Supertrend Flip", group: "Trend",
    entry: "Supertrend (10, 3) changes direction on candle close.",
    signal: (x, i) => sg(x.stDir[i] === 1 && x.stDir[i - 1] === -1, x.stDir[i] === -1 && x.stDir[i - 1] === 1) },
  { id: "stoch_extreme", name: "Stochastic Extreme Cross", group: "Mean-reversion",
    entry: "%K crosses %D below 20 (long) or above 80 (short).",
    signal: (x, i) => sg(crossUp(x.stK, x.stD, i) && x.stK[i] < 25, crossDn(x.stK, x.stD, i) && x.stK[i] > 75) },
  { id: "liq_sweep", name: "Liquidity Sweep Reversal", group: "Smart-money",
    entry: "Wick takes out a confirmed swing high/low and the candle closes back inside the range.",
    signal: (x, i) => (x.smc.sweepDir[i] as 0 | 1 | -1) },
  { id: "ob_retest", name: "Order Block Retest", group: "Smart-money",
    entry: "Price returns to the last opposing candle before a BOS and closes away from it.",
    signal: (x, i) => (x.smc.obRetest[i] as 0 | 1 | -1) },
  { id: "fvg_retest", name: "FVG Retest", group: "Smart-money",
    entry: "Price retraces into an unfilled Fair Value Gap and closes back in the gap direction.",
    signal: (x, i) => (x.smc.fvgRetest[i] as 0 | 1 | -1) },
  { id: "bos_continuation", name: "BOS Continuation", group: "Smart-money",
    entry: "Break of structure close that agrees with the EMA50 side (trend continuation).",
    signal: (x, i) => {
      const b = x.smc.bosDir[i];
      if (!b || !ok(x.ema50[i])) return 0;
      return (b === 1 && x.close[i] > x.ema50[i]) || (b === -1 && x.close[i] < x.ema50[i]) ? (b as 1 | -1) : 0;
    } },
  { id: "choch_reversal", name: "CHoCH Reversal", group: "Smart-money",
    entry: "Change of character: first close beyond the opposite swing after a trend.",
    signal: (x, i) => (x.smc.chochDir[i] as 0 | 1 | -1) },
  { id: "candle_at_sr", name: "Candlestick at Swing S/R", group: "Price-action",
    entry: "Confirmed reversal candle pattern forming within 0.6 ATR of the latest swing low/high.",
    signal: (x, i) => {
      const d = x.cpDir[i];
      const a = x.atr[i];
      if (!d || !ok(a)) return 0;
      if (d === 1 && ok(x.smc.lastSL[i]) && Math.abs(x.c[i].l - x.smc.lastSL[i]) <= 0.6 * a) return 1;
      if (d === -1 && ok(x.smc.lastSH[i]) && Math.abs(x.c[i].h - x.smc.lastSH[i]) <= 0.6 * a) return -1;
      return 0;
    } },
  { id: "inside_bar", name: "Inside Bar Breakout", group: "Price-action",
    entry: "Close breaks the mother bar of an inside bar in the direction of the EMA20/EMA50 trend.",
    signal: (x, i) => {
      if (i < 3) return 0;
      const m = x.c[i - 2];
      const p = x.c[i - 1];
      if (!(p.h < m.h && p.l > m.l)) return 0;
      return sg(x.close[i] > m.h && x.ema20[i] > x.ema50[i], x.close[i] < m.l && x.ema20[i] < x.ema50[i]);
    } },

  // ---- added strategies (orderflow-native + divergence + volume-confirmed breakout)
  { id: "rsi_divergence", name: "RSI Divergence", group: "Mean-reversion",
    entry: "Price makes a new low (high) vs the swing of the last 20 bars while RSI makes a higher low (lower high); entry on a confirming candle close.",
    signal: (x, i) => {
      if (i < 30) return 0;
      let jl = i - 20, jh = i - 20;
      for (let j = i - 20; j <= i - 4; j++) { if (x.c[j].l < x.c[jl].l) jl = j; if (x.c[j].h > x.c[jh].h) jh = j; }
      let kl = i, kh = i;
      for (let k = i - 2; k <= i; k++) { if (x.c[k].l < x.c[kl].l) kl = k; if (x.c[k].h > x.c[kh].h) kh = k; }
      const k = x.c[i];
      if (ok(x.rsi[kl], x.rsi[jl]) && x.c[kl].l < x.c[jl].l && x.rsi[kl] > x.rsi[jl] + 2 && x.rsi[jl] < 45 && k.c > k.o) return 1;
      if (ok(x.rsi[kh], x.rsi[jh]) && x.c[kh].h > x.c[jh].h && x.rsi[kh] < x.rsi[jh] - 2 && x.rsi[jh] > 55 && k.c < k.o) return -1;
      return 0;
    } },
  { id: "cvd_divergence", name: "CVD Divergence", group: "Smart-money",
    entry: "Price sets a new swing extreme but cumulative volume delta does not confirm it (real taker flow, Binance candles); entry on a confirming candle close.",
    signal: (x, i) => {
      const d = x.of.cdiv[i] as 0 | 1 | -1;
      if (!d) return 0;
      const k = x.c[i];
      return d === 1 ? (k.c >= k.o ? 1 : 0) : k.c <= k.o ? -1 : 0;
    } },
  { id: "delta_absorption", name: "Delta Absorption Reversal", group: "Smart-money",
    entry: "Heavy volume, small range, aggressive flow one way but price refuses to follow (absorption), then a confirming candle.",
    signal: (x, i) => {
      const a = x.of.absorb[i] as 0 | 1 | -1;
      if (!a) return 0;
      const k = x.c[i];
      return a === 1 ? (k.c >= k.o ? 1 : 0) : k.c <= k.o ? -1 : 0;
    } },
  { id: "volume_breakout", name: "Volume-confirmed Donchian Breakout", group: "Breakout",
    entry: "Close beyond the previous 20-bar Donchian channel with volume ≥ 1.8× its 20-bar average and the candle closing in its outer quarter.",
    signal: (x, i) => {
      if (i < 25) return 0;
      let sv = 0;
      for (let j = i - 20; j < i; j++) sv += x.c[j].v;
      const avg = sv / 20;
      const k = x.c[i];
      const rng = k.h - k.l;
      if (!(avg > 0) || !(rng > 0) || k.v < 1.8 * avg) return 0;
      const pos = (k.c - k.l) / rng;
      if (ok(x.donHi[i - 1]) && k.c > x.donHi[i - 1] && pos > 0.75) return 1;
      if (ok(x.donLo[i - 1]) && k.c < x.donLo[i - 1] && pos < 0.25) return -1;
      return 0;
    } },
];

/** Source #1 (fixed): Engulfing candle + pattern. Engulfing never fires alone. */
export const ENGULF_PATTERN: Strategy = {
  id: "engulf_pattern", name: "Engulfing + Pattern", group: "Price-action",
  entry: "Engulfing candle on close AND (a fresh aligned chart-pattern breakout OR engulfing at swing S/R OR order-block / FVG retest in the same direction).",
  signal: (x, i) => {
    const d = x.engDir[i] as 0 | 1 | -1;
    if (!d) return 0;
    if (x.chartAt(i) === d) return d;
    const a = x.atr[i];
    if (a === a) {
      if (d === 1 && ok(x.smc.lastSL[i]) && Math.abs(x.c[i].l - x.smc.lastSL[i]) <= 0.6 * a) return 1;
      if (d === -1 && ok(x.smc.lastSH[i]) && Math.abs(x.c[i].h - x.smc.lastSH[i]) <= 0.6 * a) return -1;
    }
    if (x.smc.obRetest[i] === d || x.smc.fvgRetest[i] === d || (i > 0 && (x.smc.obRetest[i - 1] === d || x.smc.fvgRetest[i - 1] === d))) return d;
    return 0;
  },
};

/** Full registry (names for history rows). Only ENGULF_PATTERN + the two selected strategies ever produce signals. */
export const STRATEGIES: Strategy[] = [ENGULF_PATTERN, ...POOL];
export const STRATEGY_MAP: Record<string, Strategy> = Object.fromEntries(STRATEGIES.map((s) => [s.id, s]));

export const CANDLE_SOURCE_ID = ENGULF_PATTERN.id;
/** Provisional picks until a Backtest selection run stores the real top-2 (flagged "unvalidated"). */
export const DEFAULT_PICKS = ["liq_sweep", "ob_retest"];
export const MIN_WIN_RATE = 50; // % — strategies / combinations at or below this are dropped

export const EXIT_MODEL =
  "Stop-loss 1.5×ATR(14) from entry. TP1 = 1R (50% closed, stop moved to break-even). TP2 = 2R. Max hold 100 bars. Conservative fill: if SL and TP are both touched in one candle, SL is assumed first.";

export const warmupBars = 210;

export function signalArray(s: Strategy, x: Ctx): Int8Array {
  const out = new Int8Array(x.n);
  for (let i = 3; i < x.n; i++) {
    if (!(x.atr[i] > 0)) continue;
    out[i] = s.signal(x, i);
  }
  return out;
}
