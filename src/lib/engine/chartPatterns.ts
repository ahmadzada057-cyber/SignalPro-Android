import type { Candle } from "../types";
import { atr as atrFn, lastValid } from "./indicators";

export interface PPoint {
  i: number;
  price: number;
  label?: string;
}
export interface PLine {
  a: PPoint;
  b: PPoint;
  kind: "neck" | "upper" | "lower" | "pole" | "target";
}
export interface ChartPattern {
  id: string;
  name: string;
  dir: "BUY" | "SELL" | "NEUTRAL";
  status: "forming" | "breakout" | "retest" | "failed";
  start: number;
  end: number;
  points: PPoint[];
  lines: PLine[];
  level: number; // breakout level at the latest bar
  breakoutIdx?: number;
  retestIdx?: number;
  entry?: number;
  sl?: number;
  tp1?: number;
  tp2?: number;
  height: number;
  /** breakout confirmed within the last 3 closed bars */
  fresh: boolean;
}

interface Piv {
  i: number;
  price: number;
  type: "H" | "L";
}

export const CHART_PATTERN_NAMES = [
  "Head & Shoulders", "Inverse Head & Shoulders", "Double Top", "Double Bottom",
  "Triple Top", "Triple Bottom", "Ascending Triangle", "Descending Triangle",
  "Symmetrical Triangle", "Bull Flag", "Bear Flag", "Bull Pennant", "Bear Pennant",
  "Rising Wedge", "Falling Wedge", "Cup & Handle", "Inverse Cup & Handle",
];

const MIRROR: Record<string, string> = {
  "Head & Shoulders": "Inverse Head & Shoulders",
  "Double Top": "Double Bottom",
  "Triple Top": "Triple Bottom",
  "Descending Triangle": "Ascending Triangle",
  "Rising Wedge": "Falling Wedge",
  "Bear Flag": "Bull Flag",
  "Bear Pennant": "Bull Pennant",
  "Cup & Handle": "Inverse Cup & Handle",
};

function zigzag(c: Candle[], thr: number): Piv[] {
  const piv: Piv[] = [];
  if (c.length < 3) return piv;
  let dir = 0;
  let hiI = 0;
  let loI = 0;
  for (let i = 1; i < c.length; i++) {
    if (c[i].h > c[hiI].h) hiI = i;
    if (c[i].l < c[loI].l) loI = i;
    if (dir === 0) {
      if (c[hiI].h - c[i].l >= thr && hiI < i) {
        piv.push({ i: hiI, price: c[hiI].h, type: "H" });
        dir = -1;
        loI = i;
      } else if (c[i].h - c[loI].l >= thr && loI < i) {
        piv.push({ i: loI, price: c[loI].l, type: "L" });
        dir = 1;
        hiI = i;
      }
    } else if (dir === 1) {
      if (c[i].h >= c[hiI].h) hiI = i;
      if (c[hiI].h - c[i].l >= thr) {
        piv.push({ i: hiI, price: c[hiI].h, type: "H" });
        dir = -1;
        loI = i;
      }
    } else {
      if (c[i].l <= c[loI].l) loI = i;
      if (c[i].h - c[loI].l >= thr) {
        piv.push({ i: loI, price: c[loI].l, type: "L" });
        dir = 1;
        hiI = i;
      }
    }
  }
  return piv;
}

const lineAt = (a: PPoint, b: PPoint) => {
  const s = b.i === a.i ? 0 : (b.price - a.price) / (b.i - a.i);
  return (i: number) => a.price + s * (i - a.i);
};

function mirrorPattern(p: ChartPattern): ChartPattern {
  const mp = (x: PPoint): PPoint => ({ ...x, price: -x.price });
  const m = (x?: number) => (x === undefined ? undefined : -x);
  const name = MIRROR[p.name] ?? p.name;
  return {
    ...p,
    id: p.id.replace(p.name, name),
    name,
    dir: p.dir === "SELL" ? "BUY" : p.dir === "BUY" ? "SELL" : "NEUTRAL",
    points: p.points.map(mp),
    lines: p.lines.map((l) => ({ ...l, a: mp(l.a), b: mp(l.b) })),
    level: -p.level,
    entry: m(p.entry),
    sl: m(p.sl),
    tp1: m(p.tp1),
    tp2: m(p.tp2),
  };
}

function finalize(
  c: Candle[],
  a: number,
  base: Omit<ChartPattern, "status" | "fresh" | "level" | "entry" | "sl" | "tp1" | "tp2" | "breakoutIdx" | "retestIdx">,
  neck: (i: number) => number,
  fromIdx: number,
  slPrice: number,
  bearish: boolean,
): ChartPattern | null {
  const n = c.length;
  let breakoutIdx: number | undefined;
  for (let j = Math.max(fromIdx, 1); j < n; j++) {
    if (c[j].c < neck(j) - 0.1 * a) {
      breakoutIdx = j;
      break;
    }
  }
  let retestIdx: number | undefined;
  let status: ChartPattern["status"] = "forming";
  if (breakoutIdx !== undefined) {
    status = "breakout";
    for (let j = breakoutIdx + 1; j < n; j++) {
      if (c[j].c > slPrice) {
        status = "failed";
        break;
      }
      if (c[j].h >= neck(j) - 0.3 * a && c[j].c < neck(j)) {
        retestIdx = j;
        status = "retest";
      }
    }
    if (n - 1 - breakoutIdx > 60) return null;
  } else {
    // forming: price must still be near the neckline and below the stop
    const dist = neck(n - 1) - c[n - 1].c;
    if (dist < -0.3 * a || dist > base.height * 1.2 || c[n - 1].c > slPrice) return null;
    if (n - 1 - base.end > 50) return null;
  }
  const level = neck(n - 1);
  const entry = breakoutIdx !== undefined ? Math.min(c[n - 1].c, level) : level - 0.1 * a;
  const tp1 = entry - base.height * 0.5;
  const tp2 = entry - base.height;
  void bearish;
  return {
    ...base,
    status,
    level,
    breakoutIdx,
    retestIdx,
    entry,
    sl: slPrice + 0.25 * a,
    tp1,
    tp2,
    fresh: breakoutIdx !== undefined && n - 1 - breakoutIdx <= 2 && status !== "failed",
  };
}

/** Detect bearish-oriented patterns. Mirrored data produces the bullish counterparts. */
function detectBearish(c: Candle[], piv: Piv[], a: number): ChartPattern[] {
  const out: ChartPattern[] = [];
  const n = c.length;
  const P = (p: Piv, label?: string): PPoint => ({ i: p.i, price: p.price, label });
  const len = piv.length;

  // Head & Shoulders
  for (let e = len - 1; e >= Math.max(4, len - 6); e--) {
    const w = piv.slice(e - 4, e + 1);
    if (w[0].type !== "H" || w[4].type !== "H") continue;
    const [ls, l1, hd, l2, rs] = w;
    if (hd.price - Math.max(ls.price, rs.price) < 0.5 * a) continue;
    const neckAvg = (l1.price + l2.price) / 2;
    const height = hd.price - neckAvg;
    if (Math.abs(ls.price - rs.price) > 0.35 * height || height < 2 * a) continue;
    const r = (rs.i - hd.i) / (hd.i - ls.i);
    if (r < 0.4 || r > 2.5) continue;
    const neck = lineAt(P(l1), P(l2));
    const f = finalize(c, a, {
      id: `Head & Shoulders-${rs.i}`, name: "Head & Shoulders", dir: "SELL", start: ls.i, end: rs.i, height,
      points: [P(ls, "LS"), P(l1), P(hd, "H"), P(l2), P(rs, "RS")],
      lines: [{ a: P(l1), b: { i: n - 1, price: neck(n - 1) }, kind: "neck" }],
    }, neck, rs.i + 1, rs.price, true);
    if (f) {
      out.push(f);
      break;
    }
  }

  // Triple top, then Double top
  let tripleEnd = -1;
  for (let e = len - 1; e >= Math.max(4, len - 5); e--) {
    const w = piv.slice(e - 4, e + 1);
    if (w[0].type !== "H" || w[4].type !== "H") continue;
    const [h1, l1, h2, l2, h3] = w;
    const hAvg = (h1.price + h2.price + h3.price) / 3;
    const nk = Math.min(l1.price, l2.price);
    const height = hAvg - nk;
    if (height < 2 * a) continue;
    if (Math.max(h1.price, h2.price, h3.price) - Math.min(h1.price, h2.price, h3.price) > 0.2 * height) continue;
    if (Math.abs(l1.price - l2.price) > 0.3 * height) continue;
    const neck = () => nk;
    const f = finalize(c, a, {
      id: `Triple Top-${h3.i}`, name: "Triple Top", dir: "SELL", start: h1.i, end: h3.i, height,
      points: [P(h1), P(l1), P(h2), P(l2), P(h3)],
      lines: [{ a: { i: l1.i, price: nk }, b: { i: n - 1, price: nk }, kind: "neck" }],
    }, neck, h3.i + 1, Math.max(h1.price, h2.price, h3.price), true);
    if (f) {
      out.push(f);
      tripleEnd = h3.i;
      break;
    }
  }
  for (let e = len - 1; e >= Math.max(2, len - 4); e--) {
    const w = piv.slice(e - 2, e + 1);
    if (w[0].type !== "H" || w[2].type !== "H") continue;
    if (w[2].i === tripleEnd) continue;
    const [h1, lo, h2] = w;
    const hAvg = (h1.price + h2.price) / 2;
    const height = hAvg - lo.price;
    if (height < 1.8 * a || h2.i - h1.i < 6) continue;
    if (Math.abs(h1.price - h2.price) > 0.15 * height) continue;
    const nk = lo.price;
    const f = finalize(c, a, {
      id: `Double Top-${h2.i}`, name: "Double Top", dir: "SELL", start: h1.i, end: h2.i, height,
      points: [P(h1), P(lo), P(h2)],
      lines: [{ a: P(lo), b: { i: n - 1, price: nk }, kind: "neck" }],
    }, () => nk, h2.i + 1, Math.max(h1.price, h2.price), true);
    if (f) {
      out.push(f);
      break;
    }
  }

  // Triangles / wedges built from the last pivots
  const recent = piv.slice(-8);
  const highs = recent.filter((p) => p.type === "H").slice(-4);
  const lows = recent.filter((p) => p.type === "L").slice(-4);
  if (highs.length >= 2 && lows.length >= 2) {
    const u = lineAt(P(highs[0]), P(highs[highs.length - 1]));
    const l = lineAt(P(lows[0]), P(lows[lows.length - 1]));
    const s = Math.min(highs[0].i, lows[0].i);
    const e = Math.max(highs[highs.length - 1].i, lows[lows.length - 1].i);
    const w0 = u(s) - l(s);
    const w1 = u(e) - l(e);
    const dU = u(e) - u(s);
    const dL = l(e) - l(s);
    if (w0 > 2 * a && w1 > 0 && w1 < 0.8 * w0 && e - s >= 10) {
      const mk = (name: string, sl: number) =>
        finalize(c, a, {
          id: `${name}-${e}`, name, dir: "SELL", start: s, end: e, height: w0,
          points: [...highs.map((p) => P(p)), ...lows.map((p) => P(p))],
          lines: [
            { a: { i: s, price: u(s) }, b: { i: n - 1, price: u(n - 1) }, kind: "upper" },
            { a: { i: s, price: l(s) }, b: { i: n - 1, price: l(n - 1) }, kind: "lower" },
          ],
        }, l, e + 1, sl, true);
      if (Math.abs(dL) <= 0.15 * w0 && dU <= -0.25 * w0) {
        const f = mk("Descending Triangle", highs[highs.length - 1].price);
        if (f) out.push(f);
      } else if (dU > 0.15 * w0 && dL > 0.15 * w0 && dL > dU) {
        const f = mk("Rising Wedge", highs[highs.length - 1].price);
        if (f) out.push(f);
      }
    }
  }

  // Bear flag / bear pennant (down pole + counter-trend consolidation)
  outer: for (let e0 = n - 7; e0 >= Math.max(15, n - 45); e0--) {
    for (let pl = 5; pl <= 15; pl++) {
      const s0 = e0 - pl;
      if (s0 < 0) continue;
      const pole = c[s0].c - c[e0].c;
      if (pole < 4 * a) continue;
      let path = 0;
      for (let j = s0 + 1; j <= e0; j++) path += Math.abs(c[j].c - c[j - 1].c);
      if (pole / path < 0.55) continue;
      for (const endB of [n - 1, n - 2, n - 3]) {
        const cs = e0 + 1;
        const ce = endB - 1;
        if (ce - cs < 4) continue;
        let mh = -Infinity;
        for (let j = cs; j <= ce; j++) mh = Math.max(mh, c[j].h);
        if ((mh - c[e0].c) / pole > 0.5) continue;
        const reg = (sel: (x: Candle) => number) => {
          let sx = 0, sy = 0, sxy = 0, sxx = 0;
          const m = ce - cs + 1;
          for (let j = cs; j <= ce; j++) {
            const x = j - cs;
            const y = sel(c[j]);
            sx += x; sy += y; sxy += x * y; sxx += x * x;
          }
          const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx || 1);
          return { slope, icpt: (sy - slope * sx) / m };
        };
        const rh = reg((x) => x.h);
        const rl = reg((x) => x.l);
        const up = (j: number) => rh.icpt + rh.slope * (j - cs);
        const lo = (j: number) => rl.icpt + rl.slope * (j - cs);
        const w0 = up(cs) - lo(cs);
        const w1 = up(ce) - lo(ce);
        if (w0 <= 0 || w1 <= 0) continue;
        const flag = rh.slope >= 0 && rl.slope >= 0 && Math.abs(rh.slope - rl.slope) * (ce - cs) <= 0.35 * w0;
        const pennant = rh.slope < 0 && rl.slope > 0 && w1 < 0.65 * w0;
        if (!flag && !pennant) continue;
        if (!(c[endB].c < lo(endB) - 0.1 * a)) {
          if (endB !== n - 1) continue;
          if (c[n - 1].c < lo(n - 1) - 0.1 * a) continue;
        }
        const broke = c[endB].c < lo(endB) - 0.1 * a;
        const name = flag ? "Bear Flag" : "Bear Pennant";
        const entry = broke ? c[n - 1].c : lo(n - 1) - 0.1 * a;
        out.push({
          id: `${name}-${ce}`, name, dir: "SELL", start: s0, end: endB,
          status: broke ? "breakout" : "forming",
          points: [{ i: s0, price: c[s0].c, label: "Pole" }, { i: e0, price: c[e0].c }],
          lines: [
            { a: { i: s0, price: c[s0].h }, b: { i: e0, price: c[e0].l }, kind: "pole" },
            { a: { i: cs, price: up(cs) }, b: { i: n - 1, price: up(n - 1) }, kind: "upper" },
            { a: { i: cs, price: lo(cs) }, b: { i: n - 1, price: lo(n - 1) }, kind: "lower" },
          ],
          level: lo(n - 1), breakoutIdx: broke ? endB : undefined, entry,
          sl: mh + 0.25 * a, tp1: entry - pole * 0.5, tp2: entry - pole, height: pole,
          fresh: broke && n - 1 - endB <= 2,
        });
        break outer;
      }
    }
  }

  // Inverse cup & handle (bearish) is produced by mirrored bullish cup — handled in detectCup
  return out;
}

/** Bullish cup & handle (on mirrored data → inverse cup & handle). */
function detectCup(c: Candle[], a: number): ChartPattern[] {
  const n = c.length;
  const out: ChartPattern[] = [];
  const win = Math.min(n, 140);
  const base = n - win;
  for (const span of [100, 70, 45, 30]) {
    if (span + 6 > win) continue;
    const s = n - span - 8;
    if (s < base) continue;
    let lI = s;
    let hI = s;
    for (let j = s; j < n; j++) {
      if (c[j].h > c[hI].h && j < s + span * 0.35) hI = j;
    }
    // left rim = highest high in first third; bottom = lowest low after it
    let bI = hI;
    for (let j = hI; j < s + span; j++) if (c[j].l < c[bI].l) bI = j;
    lI = hI;
    const depth = c[lI].h - c[bI].l;
    if (depth < 3 * a) continue;
    // right rim: highest high after bottom up to s+span
    let rI = bI;
    for (let j = bI; j < Math.min(n - 2, s + span + 6); j++) if (c[j].h > c[rI].h) rI = j;
    if (rI - bI < 6 || bI - lI < 6) continue;
    const pos = (bI - lI) / (rI - lI);
    if (pos < 0.3 || pos > 0.7) continue;
    if (Math.abs(c[rI].h - c[lI].h) > 0.2 * depth) continue;
    // roundness: quarter points should be well above the bottom and below the rims
    const q1 = c[Math.round(lI + (bI - lI) / 2)].c;
    const q3 = c[Math.round(bI + (rI - bI) / 2)].c;
    if (q1 < c[bI].l + depth * 0.25 || q1 > c[lI].h - depth * 0.1) continue;
    if (q3 < c[bI].l + depth * 0.25 || q3 > c[rI].h - depth * 0.05) continue;
    // handle: pullback after right rim (<= 50% depth), staying above mid-cup
    let hl = Infinity;
    for (let j = rI + 1; j < n; j++) hl = Math.min(hl, c[j].l);
    if (rI >= n - 2) continue;
    const pull = c[rI].h - hl;
    if (pull < 0.1 * depth || pull > 0.5 * depth) continue;
    const rim = Math.max(c[lI].h, c[rI].h);
    let breakoutIdx: number | undefined;
    for (let j = rI + 2; j < n; j++) if (c[j].c > rim + 0.1 * a) { breakoutIdx = j; break; }
    if (breakoutIdx === undefined && c[n - 1].c < rim - depth * 0.45) continue;
    if (breakoutIdx !== undefined && n - 1 - breakoutIdx > 40) continue;
    const entry = breakoutIdx !== undefined ? c[n - 1].c : rim + 0.1 * a;
    out.push({
      id: `Cup & Handle-${rI}`, name: "Cup & Handle", dir: "BUY", status: breakoutIdx !== undefined ? "breakout" : "forming",
      start: lI, end: n - 1,
      points: [{ i: lI, price: c[lI].h, label: "L" }, { i: bI, price: c[bI].l, label: "Cup" }, { i: rI, price: c[rI].h, label: "R" }],
      lines: [{ a: { i: lI, price: rim }, b: { i: n - 1, price: rim }, kind: "neck" }],
      level: rim, breakoutIdx, entry, sl: hl - 0.25 * a, tp1: entry + depth * 0.5, tp2: entry + depth, height: depth,
      fresh: breakoutIdx !== undefined && n - 1 - breakoutIdx <= 2,
    });
    break;
  }
  return out;
}

function detectSymmetrical(c: Candle[], piv: Piv[], a: number): ChartPattern[] {
  const n = c.length;
  const recent = piv.slice(-8);
  const highs = recent.filter((p) => p.type === "H").slice(-4);
  const lows = recent.filter((p) => p.type === "L").slice(-4);
  if (highs.length < 2 || lows.length < 2) return [];
  const pt = (p: Piv): PPoint => ({ i: p.i, price: p.price });
  const u = lineAt(pt(highs[0]), pt(highs[highs.length - 1]));
  const l = lineAt(pt(lows[0]), pt(lows[lows.length - 1]));
  const s = Math.min(highs[0].i, lows[0].i);
  const e = Math.max(highs[highs.length - 1].i, lows[lows.length - 1].i);
  const w0 = u(s) - l(s);
  const w1 = u(e) - l(e);
  if (!(w0 > 2 * a && w1 > 0 && w1 < 0.8 * w0 && e - s >= 10)) return [];
  const dU = u(e) - u(s);
  const dL = l(e) - l(s);
  if (!(dU <= -0.2 * w0 && dL >= 0.2 * w0)) return [];
  let breakoutIdx: number | undefined;
  let dir: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
  for (let j = e + 1; j < n; j++) {
    if (c[j].c > u(j) + 0.1 * a) { breakoutIdx = j; dir = "BUY"; break; }
    if (c[j].c < l(j) - 0.1 * a) { breakoutIdx = j; dir = "SELL"; break; }
  }
  if (breakoutIdx === undefined && (c[n - 1].c > u(n - 1) + a || c[n - 1].c < l(n - 1) - a)) return [];
  if (breakoutIdx !== undefined && n - 1 - breakoutIdx > 40) return [];
  const bs = dir === "BUY" ? 1 : -1;
  const entry = breakoutIdx !== undefined ? c[n - 1].c : (u(n - 1) + l(n - 1)) / 2;
  return [{
    id: `Symmetrical Triangle-${e}`, name: "Symmetrical Triangle", dir,
    status: breakoutIdx !== undefined ? "breakout" : "forming", start: s, end: e,
    points: [...highs, ...lows].map(pt),
    lines: [
      { a: { i: s, price: u(s) }, b: { i: n - 1, price: u(n - 1) }, kind: "upper" },
      { a: { i: s, price: l(s) }, b: { i: n - 1, price: l(n - 1) }, kind: "lower" },
    ],
    level: dir === "BUY" ? u(n - 1) : l(n - 1), breakoutIdx,
    entry: breakoutIdx !== undefined ? entry : undefined,
    sl: breakoutIdx !== undefined ? (dir === "BUY" ? l(n - 1) - 0.25 * a : u(n - 1) + 0.25 * a) : undefined,
    tp1: breakoutIdx !== undefined ? entry + bs * w0 * 0.5 : undefined,
    tp2: breakoutIdx !== undefined ? entry + bs * w0 : undefined,
    height: w0, fresh: breakoutIdx !== undefined && n - 1 - breakoutIdx <= 2,
  }];
}

const mirrorCandles = (c: Candle[]): Candle[] =>
  c.map((x) => ({ t: x.t, o: -x.o, h: -x.l, l: -x.h, c: -x.c, v: x.v }));

/** Detect all supported chart patterns on closed candles (analyses the most recent ~250 bars). */
export function detectChartPatterns(all: Candle[], lookback = 250): ChartPattern[] {
  const offset = Math.max(0, all.length - lookback);
  const c = offset ? all.slice(offset) : all;
  if (c.length < 40) return [];
  const a = lastValid(atrFn(c, 14));
  if (!(a > 0)) return [];
  const m = mirrorCandles(c);
  const res: ChartPattern[] = [];
  const pivA = zigzag(c, a * 2);
  const pivM = zigzag(m, a * 2);
  res.push(...detectBearish(c, pivA, a));
  res.push(...detectBearish(m, pivM, a).map(mirrorPattern));
  res.push(...detectCup(c, a));
  res.push(...detectCup(m, a).map((p) => ({ ...mirrorPattern(p), name: "Inverse Cup & Handle", id: p.id.replace("Cup & Handle", "Inverse Cup & Handle") })));
  res.push(...detectSymmetrical(c, pivA, a));
  const shift = (p: PPoint): PPoint => ({ ...p, i: p.i + offset });
  return res
    .filter((p) => p.status !== "failed")
    .map((p) => ({
      ...p,
      start: p.start + offset,
      end: p.end + offset,
      points: p.points.map(shift),
      lines: p.lines.map((l) => ({ ...l, a: shift(l.a), b: shift(l.b) })),
      breakoutIdx: p.breakoutIdx === undefined ? undefined : p.breakoutIdx + offset,
      retestIdx: p.retestIdx === undefined ? undefined : p.retestIdx + offset,
    }));
}
