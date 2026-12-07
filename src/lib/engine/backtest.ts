import type { Candle, Costs, Mode, TF } from "../types";
import { INTRADAY_TFS, SCALP_TFS, tfMode, tfMs } from "../markets";
import { ENGULF_PATTERN, MIN_WIN_RATE, POOL, STRATEGY_MAP, buildContext, signalArray, warmupBars } from "./strategies";

export const SL_ATR = 1.5;
export const TP1_R = 1;
export const TP2_R = 2;
export const MAX_HOLD = 100;
export const RISK_PCT = 1; // % of equity risked per trade for net-profit % figures

export type Outcome = "TP2" | "TP1BE" | "TP1TRAIL" | "SL" | "TIME";

export interface Trade {
  i: number; // signal bar
  t: number;
  dir: 1 | -1;
  r: number;
  out: Outcome;
  exit: number;
}

export interface Metrics {
  n: number;
  wr: number;
  pf: number;
  netR: number;
  netPct: number;
  mdd: number; // in R
  avgRR: number;
  tp1: number;
  tp2: number;
  be: number;
  trail: number;
  sl: number;
  exp: number; // expectancy in R
  /** win rate where a TP1+break-even exit counts as half a win (the plain `wr` counts it as a full win) */
  wrStrict?: number;
}

export const emptyMetrics = (): Metrics => ({ n: 0, wr: 0, pf: 0, netR: 0, netPct: 0, mdd: 0, avgRR: 0, tp1: 0, tp2: 0, be: 0, trail: 0, sl: 0, exp: 0 });

export function computeMetrics(trades: Trade[]): Metrics {
  const m = emptyMetrics();
  if (!trades.length) return m;
  const sorted = [...trades].sort((a, b) => a.t - b.t);
  let gw = 0, gl = 0, wins = 0, losses = 0, cum = 0, peak = 0, mdd = 0, fullWins = 0, partWins = 0;
  for (const t of sorted) {
    if (t.r > 0) { gw += t.r; wins++; if (t.r >= 1) fullWins++; else partWins++; } else { gl += -t.r; losses++; }
    cum += t.r;
    peak = Math.max(peak, cum);
    mdd = Math.max(mdd, peak - cum);
    if (t.out === "TP2") { m.tp2++; m.tp1++; }
    else if (t.out === "TP1BE") { m.be++; m.tp1++; }
    else if (t.out === "TP1TRAIL") { m.trail++; m.tp1++; }
    else if (t.out === "SL") m.sl++;
  }
  m.n = sorted.length;
  m.wr = (wins / m.n) * 100;
  m.wrStrict = ((fullWins + 0.5 * partWins) / m.n) * 100;
  m.pf = gl === 0 ? (gw > 0 ? 99 : 0) : gw / gl;
  m.netR = cum;
  m.netPct = cum * RISK_PCT;
  m.mdd = mdd;
  const aw = wins ? gw / wins : 0;
  const al = losses ? gl / losses : 0;
  m.avgRR = al ? aw / al : aw ? 99 : 0;
  m.exp = cum / m.n;
  return m;
}

export function costPct(cs: Costs): number {
  return 2 * cs.feePct + cs.spreadPct + 2 * cs.slipPct;
}

/** Single-position-at-a-time simulation. Entry = next bar open (no look-ahead). */
export function simulate(c: Candle[], sig: Int8Array, atr: number[], cs: Costs, from: number, to: number): Trade[] {
  const trades: Trade[] = [];
  const cp = costPct(cs) / 100;
  let busy = -1;
  const n = c.length;
  for (let i = from; i < Math.min(to, n - 1); i++) {
    if (i <= busy || sig[i] === 0) continue;
    const dir = sig[i] as 1 | -1;
    const a = atr[i];
    if (!(a > 0)) continue;
    const entry = c[i + 1].o;
    let risk = SL_ATR * a;
    let sl = entry - dir * risk;
    // Match the live engine's causal recent-swing stop where it is within the accepted ATR band.
    let extreme = dir === 1 ? Infinity : -Infinity;
    for (let j = Math.max(0, i - 5); j <= i; j++) extreme = dir === 1 ? Math.min(extreme, c[j].l) : Math.max(extreme, c[j].h);
    const structureStop = extreme - dir * 0.15 * a;
    const structureRisk = Math.abs(entry - structureStop);
    if (structureRisk >= 0.8 * a && structureRisk <= 2.2 * a && (dir === 1 ? structureStop < entry : structureStop > entry)) { sl = structureStop; risk = structureRisk; }
    const costR = (cp * entry) / risk;
    if (costR > 0.5) continue; // untradeable: costs eat >50% of the risk
    const tp1 = entry + dir * risk * TP1_R;
    const tp2 = entry + dir * risk * TP2_R;
    let state = 0;
    let r = 0;
    let out: Outcome = "TIME";
    let exit = Math.min(n - 1, i + 1 + MAX_HOLD);
    let done = false;
    for (let k = i + 1; k <= Math.min(n - 1, i + 1 + MAX_HOLD); k++) {
      const hi = c[k].h;
      const lo = c[k].l;
      const hitSL = dir === 1 ? lo <= sl : hi >= sl;
      const hitTP1 = dir === 1 ? hi >= tp1 : lo <= tp1;
      const hitTP2 = dir === 1 ? hi >= tp2 : lo <= tp2;
      if (state === 0) {
        if (hitSL) { r = -1; out = "SL"; exit = k; done = true; }
        else if (hitTP2) { r = 0.5 * TP1_R + 0.5 * TP2_R; out = "TP2"; exit = k; done = true; }
        else if (hitTP1) { state = 1; sl = entry; }
      } else if (hitSL) { r = 0.5 * TP1_R + 0.5 * ((sl - entry) * dir / risk); out = sl === entry ? "TP1BE" : "TP1TRAIL"; exit = k; done = true; }
      else if (hitTP2) { r = 0.5 * TP1_R + 0.5 * TP2_R; out = "TP2"; exit = k; done = true; }
      if (done) break;
      // Update a structure trail only after this candle closes; it becomes active on the next candle.
      if (state === 1 && k + 1 < n) {
        let trailExtreme = dir === 1 ? Infinity : -Infinity;
        for (let j = Math.max(i + 1, k - 4); j <= k; j++) trailExtreme = dir === 1 ? Math.min(trailExtreme, c[j].l) : Math.max(trailExtreme, c[j].h);
        const trail = trailExtreme - dir * 0.15 * (atr[k] > 0 ? atr[k] : a);
        sl = dir === 1 ? Math.max(sl, entry, trail) : Math.min(sl, entry, trail);
      }
    }
    if (!done) {
      const mkt = ((c[exit].c - entry) * dir) / risk;
      r = state === 0 ? mkt : 0.5 * TP1_R + 0.5 * mkt;
    }
    trades.push({ i, t: c[i].t, dir, r: r - costR, out, exit });
    busy = exit;
  }
  return trades;
}

export interface GroupResult {
  is: Metrics;
  oos: Metrics;
  fwd: Metrics;
  all: Metrics;
  enabled: boolean;
  reason: string;
  /** 0-100 quality score of this strategy / combination (win rate, PF, out-of-sample, holdout, sample size) */
  quality: number;
}

/** One backtested combination of the 3 signal sources (± orderflow confirmation). */
export interface TestResult {
  id: string; // "engulf_pattern+liq_sweep+of"
  sources: string[];
  of: boolean;
  scalping: GroupResult | null;
  intraday: GroupResult | null;
}

/** One of the 20 candidate strategies in the selection run. */
export interface PoolRow {
  id: string;
  scalping: GroupResult | null;
  intraday: GroupResult | null;
}

export type CorePicks = Record<Mode, string[]>;

export interface BacktestSummary {
  symbol: string;
  tfs: Record<string, { bars: number; from: number; to: number; delta: boolean }>;
  tests: number;
  enabledScalping: number;
  enabledIntraday: number;
  costs: Costs;
  /** the two strategies (besides Engulfing + Pattern) that stayed above 50 % — per mode */
  core: CorePicks;
  pool: PoolRow[];
}

type Buckets = { is: Trade[]; oos: Trade[]; fwd: Trade[] };

/** 0-100 quality score. */
export function qualityScore(g: { is: Metrics; oos: Metrics; fwd: Metrics; all: Metrics }): number {
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  if (g.all.n < 5) return 0;
  const wr = clamp(((g.all.wr - 40) / 25) * 30, 0, 30); // 40 % → 0, 65 % → 30
  const pf = clamp(((Math.min(g.all.pf, 3) - 0.8) / 1.6) * 25, 0, 25); // 0.8 → 0, 2.4 → 25
  const oosPf = g.oos.n >= 3 ? clamp(((Math.min(g.oos.pf, 3) - 0.9) / 1.5) * 20, 0, 20) : 0;
  const fwd = g.fwd.n >= 3 ? (g.fwd.netR > 0 ? 15 : g.fwd.netR > -1 ? 5 : 0) : 0;
  const size = clamp((g.all.n / 60) * 10, 0, 10);
  return Math.round(wr + pf + oosPf + fwd + size);
}

function judge(g: Omit<GroupResult, "quality">): GroupResult {
  const quality = qualityScore(g);
  const n = g.oos.n + g.fwd.n;
  const nets = g.oos.netR + g.fwd.netR;
  const fail = (reason: string): GroupResult => ({ ...g, enabled: false, reason, quality });
  if (g.all.n < 30) return fail(`Sample too small (${g.all.n} trades, need ≥30)`);
  if (g.all.wr <= MIN_WIN_RATE) return fail(`Win rate ${g.all.wr.toFixed(1)}% is not above ${MIN_WIN_RATE}%`);
  if ((g.all.wrStrict ?? 0) < 40) return fail(`Strict win rate ${(g.all.wrStrict ?? 0).toFixed(1)}% < 40% (break-even exits counted as half a win)`);
  if (g.all.exp < 0.05) return fail(`Expectancy ${g.all.exp.toFixed(2)}R < 0.05R after costs`);
  if (n < 8) return fail(`Out-of-sample sample too small (${n} trades, need ≥8)`);
  if (g.oos.pf < 1.1) return fail(`OOS profit factor ${g.oos.pf.toFixed(2)} < 1.10`);
  if (nets <= 0) return fail("OOS + forward net R is not positive");
  if (g.is.pf < 0.9) return fail("In-sample edge absent (PF < 0.90)");
  if (g.fwd.n >= 5 && g.fwd.netR < -1) return fail("Forward holdout losing");
  return { ...g, enabled: true, reason: `Passed: win rate ${g.all.wr.toFixed(0)}% > ${MIN_WIN_RATE}% + OOS / forward gates`, quality };
}

function groupFrom(list: Buckets[]): GroupResult | null {
  if (!list.length) return null;
  const is = list.flatMap((b) => b.is);
  const oos = list.flatMap((b) => b.oos);
  const fwd = list.flatMap((b) => b.fwd);
  return judge({ is: computeMetrics(is), oos: computeMetrics(oos), fwd: computeMetrics(fwd), all: computeMetrics([...is, ...oos, ...fwd]), enabled: false, reason: "" });
}

const W = 3; // a source counts as "recent" if it fired within the last W bars (same direction)

function recentOf(sa: Int8Array): Int8Array {
  const n = sa.length;
  const r = new Int8Array(n);
  let last = 0, age = 99;
  for (let i = 0; i < n; i++) {
    if (sa[i] !== 0) { last = sa[i]; age = 0; } else age++;
    r[i] = age < W ? last : 0;
  }
  return r;
}

function bucket(c: Candle[], sig: Int8Array, atr: number[], costs: Costs, start: number, split1: number, split2: number): Buckets {
  const tr = simulate(c, sig, atr, costs, start, c.length - 1);
  return { is: tr.filter((t) => t.i < split1), oos: tr.filter((t) => t.i >= split1 && t.i < split2), fwd: tr.filter((t) => t.i >= split2) };
}

export const comboId = (sources: string[], of: boolean) => [...sources].sort().join("+") + (of ? "+of" : "");

/** Every non-empty subset of the 3 sources. */
function subsets(src: string[]): string[][] {
  const out: string[][] = [];
  for (let m = 1; m < 1 << src.length; m++) out.push(src.filter((_, k) => m & (1 << k)));
  return out;
}

/**
 * Stage 1 — SELECTION: tests the 20 candidate strategies alone; only those above 50 % win rate that also pass the
 * out-of-sample + holdout gates are kept. The best two (ranked on in-sample + OOS net R, so the final 15 % holdout
 * stays untouched) become signal sources #2 and #3 for each mode.
 * Stage 2 — COMBOS: the 3 sources (Engulfing + Pattern, pick 1, pick 2) are tested alone, in pairs and all together,
 * each with and without the orderflow confirmation → 14 tests. Only results above 50 % are enabled.
 */

/** Select at most two validated sources from different strategy families. */
export function selectDiversePicks<T extends { id: string; score: number; family: string }>(rows: T[]): T[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  if (sorted.length < 2) return sorted.slice(0, 2);
  const first = sorted[0];
  const second = sorted.find((r) => r.family !== first.family);
  return second ? [first, second] : [first];
}
export function runBacktest(
  data: Partial<Record<TF, Candle[]>>,
  costs: Costs,
  symbol: string,
): { summary: BacktestSummary; results: TestResult[] } {
  const perTfPool: Record<string, Buckets>[] = POOL.map(() => ({}));
  const summaryTfs: BacktestSummary["tfs"] = {};
  const prepared: { tf: TF; c: Candle[]; ctx: ReturnType<typeof buildContext>; sigs: Int8Array[]; engulf: Int8Array; start: number; s1: number; s2: number }[] = [];

  for (const tf of Object.keys(data) as TF[]) {
    const c = data[tf]!;
    if (c.length < warmupBars + 150) continue;
    const ctx = buildContext(c, tfMs(tf));
    const n = c.length;
    summaryTfs[tf] = { bars: n, from: c[0].t, to: c[n - 1].t, delta: ctx.of.has };
    const start = warmupBars;
    const s1 = start + Math.floor((n - start) * 0.6);
    const s2 = start + Math.floor((n - start) * 0.85);
    const sigs = POOL.map((st) => signalArray(st, ctx));
    const engulf = signalArray(ENGULF_PATTERN, ctx);
    POOL.forEach((_, idx) => { perTfPool[idx][tf] = bucket(c, sigs[idx], ctx.atr, costs, start, s1, s2); });
    prepared.push({ tf, c, ctx, sigs, engulf, start, s1, s2 });
  }

  // ---- stage 1: selection
  const modeTfs = (m: Mode) => (m === "scalping" ? SCALP_TFS : INTRADAY_TFS);
  const pool: PoolRow[] = POOL.map((st, idx) => ({
    id: st.id,
    scalping: groupFrom(SCALP_TFS.filter((t) => perTfPool[idx][t]).map((t) => perTfPool[idx][t])),
    intraday: groupFrom(INTRADAY_TFS.filter((t) => perTfPool[idx][t]).map((t) => perTfPool[idx][t])),
  }));
  const core: CorePicks = { scalping: [], intraday: [] };
  for (const m of ["scalping", "intraday"] as Mode[]) {
    const eligible = pool.filter((r) => r[m]?.enabled).map((r) => ({
      id: r.id,
      score: r[m]!.is.netR + r[m]!.oos.netR,
      family: STRATEGY_MAP[r.id]?.group ?? "unknown",
    }));
    core[m] = selectDiversePicks(eligible).map((r) => r.id);
  }

  // ---- stage 2: combos of the 3 sources ± orderflow
  const perTfCombo = new Map<string, { sources: string[]; of: boolean; perTf: Record<string, Buckets> }>();
  for (const pr of prepared) {
    const mode = tfMode(pr.tf);
    const picks = core[mode];
    const srcIds = [ENGULF_PATTERN.id, ...picks];
    const sigOf = (id: string) => (id === ENGULF_PATTERN.id ? pr.engulf : pr.sigs[POOL.findIndex((p) => p.id === id)]);
    const arrs = srcIds.map(sigOf);
    const recents = arrs.map(recentOf);
    const n = pr.c.length;
    // orderflow confirmation: candle delta aligned with the trade on this bar or within the last W bars
    const ofRecent = recentOf(pr.ctx.of.dir);
    for (const sub of subsets(srcIds)) {
      const idxs = sub.map((id) => srcIds.indexOf(id));
      const base = new Int8Array(n);
      for (let i = pr.start; i < n; i++) {
        for (const a of idxs) {
          const d = arrs[a][i];
          if (d !== 0 && idxs.every((b) => b === a || recents[b][i] === d)) { base[i] = d; break; }
        }
      }
      for (const withOF of [false, true]) {
        if (withOF && !pr.ctx.of.has) continue; // no taker-buy data on this feed → orderflow variant not testable
        let sig = base;
        if (withOF) {
          sig = new Int8Array(n);
          for (let i = pr.start; i < n; i++) if (base[i] !== 0 && ofRecent[i] === base[i]) sig[i] = base[i];
        }
        const id = comboId(sub, withOF);
        const e = perTfCombo.get(`${mode}|${id}`) ?? { sources: sub, of: withOF, perTf: {} };
        e.perTf[pr.tf] = bucket(pr.c, sig, pr.ctx.atr, costs, pr.start, pr.s1, pr.s2);
        perTfCombo.set(`${mode}|${id}`, e);
      }
    }
  }
  const byId = new Map<string, TestResult>();
  for (const [key, e] of perTfCombo) {
    const mode = key.split("|")[0] as Mode;
    const id = comboId(e.sources, e.of);
    const r = byId.get(`${mode}|${id}`) ?? { id, sources: e.sources, of: e.of, scalping: null, intraday: null };
    r[mode] = groupFrom(modeTfs(mode).filter((t) => e.perTf[t]).map((t) => e.perTf[t]));
    byId.set(`${mode}|${id}`, r);
  }
  // merge scalping + intraday rows that share the same id (their source sets differ per mode, so ids can differ too)
  const merged = new Map<string, TestResult>();
  for (const r of byId.values()) {
    const prev = merged.get(r.id);
    if (!prev) merged.set(r.id, { ...r });
    else { prev.scalping = prev.scalping ?? r.scalping; prev.intraday = prev.intraday ?? r.intraday; }
  }
  const results = [...merged.values()];

  const summary: BacktestSummary = {
    symbol, tfs: summaryTfs, tests: results.length,
    enabledScalping: results.filter((r) => r.scalping?.enabled).length,
    enabledIntraday: results.filter((r) => r.intraday?.enabled).length,
    costs, core, pool,
  };
  void STRATEGY_MAP;
  return { summary, results };
}
