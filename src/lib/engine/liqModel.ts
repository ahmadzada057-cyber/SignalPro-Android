import type { Candle } from "../types";

export interface LiqHeat {
  cols: number;
  rows: number;
  /** grid[col*rows+row] — notional (USD) of modelled liquidation levels resting in the bucket at that time */
  grid: Float32Array;
  pMin: number;
  pMax: number;
  max: number;
  t0: number;
  t1: number;
  price: number;
  longClusters: { price: number; notional: number }[]; // below price (long liquidations)
  shortClusters: { price: number; notional: number }[]; // above price (short liquidations)
}

const LEV = [5, 10, 25, 50, 100];
const WEIGHT = [0.1, 0.3, 0.3, 0.2, 0.1];
const MMR = 0.004;

/**
 * Modelled liquidation heatmap. Every candle is assumed to open long/short positions at its close with
 * volume-proportional size spread over common leverage tiers; a level is removed once price trades through it.
 * This is an ESTIMATE built from public candles — it is not exchange-reported data.
 */
export function buildLiqHeat(c: Candle[], cols = 120, rows = 90): LiqHeat | null {
  const n = c.length;
  if (n < 50) return null;
  let lo = Infinity, hi = -Infinity;
  for (const x of c) { lo = Math.min(lo, x.l); hi = Math.max(hi, x.h); }
  const price = c[n - 1].c;
  const pad = (hi - lo) * 0.12;
  const pMin = Math.max(lo - pad, price * 0.5);
  const pMax = hi + pad;
  const step = (pMax - pMin) / rows;
  const grid = new Float32Array(cols * rows);
  type L = { p: number; w: number; long: boolean };
  let active: L[] = [];
  const colOf = (i: number) => Math.min(cols - 1, Math.floor((i / n) * cols));
  let lastCol = -1;
  let long: Float64Array = new Float64Array(rows);
  let short: Float64Array = new Float64Array(rows);
  for (let i = 0; i < n; i++) {
    const x = c[i];
    // consume levels hit by this candle
    active = active.filter((a) => (a.long ? x.l > a.p : x.h < a.p));
    const notional = (x.v > 0 ? x.v : 1) * x.c;
    const longShare = x.c >= x.o ? 0.55 : 0.45;
    for (let k = 0; k < LEV.length; k++) {
      const f = 1 / LEV[k] - MMR;
      active.push({ p: x.c * (1 - f), w: notional * WEIGHT[k] * longShare, long: true });
      active.push({ p: x.c * (1 + f), w: notional * WEIGHT[k] * (1 - longShare), long: false });
    }
    const col = colOf(i);
    if (col !== lastCol || i === n - 1) {
      lastCol = col;
      long = new Float64Array(rows);
      short = new Float64Array(rows);
      for (const a of active) {
        const r = Math.floor((a.p - pMin) / step);
        if (r < 0 || r >= rows) continue;
        if (a.long) long[r] += a.w; else short[r] += a.w;
        grid[col * rows + r] += a.w;
      }
    }
  }
  let max = 0;
  for (let i = 0; i < grid.length; i++) max = Math.max(max, grid[i]);
  const pick = (arr: Float64Array, below: boolean) => {
    const out: { price: number; notional: number }[] = [];
    for (let r = 0; r < rows; r++) {
      const p = pMin + step * (r + 0.5);
      if (below ? p < price : p > price) out.push({ price: p, notional: arr[r] });
    }
    return out.sort((a, b) => b.notional - a.notional).slice(0, 5);
  };
  return { cols, rows, grid, pMin, pMax, max, t0: c[0].t, t1: c[n - 1].t, price, longClusters: pick(long, true), shortClusters: pick(short, false) };
}
