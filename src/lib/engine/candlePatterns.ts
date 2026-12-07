import type { Candle } from "../types";

export type PatternDir = "BUY" | "SELL" | "NEUTRAL";

export interface CandlePattern {
  name: string;
  dir: PatternDir;
  label: string;
  index: number;
  t: number;
}

const body = (x: Candle) => Math.abs(x.c - x.o);
const bull = (x: Candle) => x.c > x.o;
const bear = (x: Candle) => x.c < x.o;

/**
 * Engulfing is the ONLY candlestick pattern kept (all other candle patterns were removed).
 * It is never a signal on its own — signals.ts / strategies.ts always combine it with a pattern /
 * level / orderflow confirmation.
 *
 * Returns +1 (bullish engulfing), -1 (bearish engulfing) or 0. Candle `i` must be closed.
 */
export function engulfDir(c: Candle[], i: number): 1 | -1 | 0 {
  if (i < 5) return 0;
  const x = c[i];
  const p = c[i - 1];
  const downtrend = c[i - 1].c < c[i - 4].c;
  const uptrend = c[i - 1].c > c[i - 4].c;
  if (bear(p) && bull(x) && x.o <= p.c && x.c >= p.o && body(x) > body(p) * 1.05 && downtrend) return 1;
  if (bull(p) && bear(x) && x.o >= p.c && x.c <= p.o && body(x) > body(p) * 1.05 && uptrend) return -1;
  return 0;
}

/** Engulfing completed by candle `i`. */
export function detectAt(c: Candle[], i: number): CandlePattern[] {
  const d = engulfDir(c, i);
  if (!d) return [];
  return [{ name: d === 1 ? "Bullish Engulfing" : "Bearish Engulfing", dir: d === 1 ? "BUY" : "SELL", label: d === 1 ? "BUY" : "SELL", index: i, t: c[i].t }];
}

export function scanPatterns(c: Candle[], from = 5, to = c.length - 1): CandlePattern[] {
  const out: CandlePattern[] = [];
  for (let i = Math.max(5, from); i <= to; i++) out.push(...detectAt(c, i));
  return out;
}

export const CANDLE_PATTERN_TABLE: { name: string; direction: string }[] = [
  { name: "Bullish Engulfing", direction: "BUY (needs pattern / level / orderflow)" },
  { name: "Bearish Engulfing", direction: "SELL (needs pattern / level / orderflow)" },
];
