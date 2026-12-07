import { db } from "@/db";
import { notifications, capturedBarAggregates, newsWindows } from "@/db/schema";
import { backtestRuns, signals } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { cached, getCandles, getDerivs, getOrderBook, getTrades } from "@/lib/server/providers";
import { classify, defaultCosts, tfMode, tfMs } from "@/lib/markets";
import { DEFAULT_MIN_SCORE, generateSignals, type DerivsRead, type LiveSignal, type ValidationSet } from "@/lib/engine/signals";
import { buildLiveOF, type LiveOF } from "@/lib/engine/orderflow";
import { ema } from "@/lib/engine/indicators";
import type { BacktestSummary, TestResult } from "@/lib/engine/backtest";
import type { Candle, Costs, Mode, TF } from "@/lib/types";

export interface ScanItem { symbol: string; tf: TF }
export interface ScanBody { items?: ScanItem[]; costs?: Partial<Costs>; minScore?: number; strict?: boolean }
export interface ScanResult { signals: LiveSignal[]; errors: { symbol: string; tf: string; error: string }[]; scannedAt: number; alerted: number; newsBlocked: number }

/** Next higher timeframe used for the trend filter. */
const HTF: Partial<Record<TF, TF>> = { "1m": "15m", "5m": "1h", "15m": "1h", "30m": "4h", "1h": "4h", "4h": "1d" };
const MIN_SCORE_FOREX = 65; // forex has no volume / orderflow → demand more from price action

/** Enabled combinations + the selected strategies from the latest stored backtest of this symbol. */
async function validationFor(symbol: string): Promise<Record<Mode, ValidationSet> | null> {
  return cached(`val:${symbol}`, 60_000, async () => {
    const rows = await db.select({ results: backtestRuns.results, summary: backtestRuns.summary }).from(backtestRuns).where(eq(backtestRuns.symbol, symbol)).orderBy(desc(backtestRuns.createdAt)).limit(1);
    if (!rows.length) return null;
    const res = rows[0].results as TestResult[];
    const sum = rows[0].summary as BacktestSummary;
    const mk = (m: Mode): ValidationSet => {
      const enabled = new Set<string>();
      const quality = new Map<string, number>();
      for (const r of res) {
        const g = r[m];
        if (g?.enabled) { enabled.add(r.id); quality.set(r.id, g.quality ?? 0); }
      }
      return { enabled, quality, core: sum.core?.[m] ?? null };
    };
    return { scalping: mk("scalping"), intraday: mk("intraday") };
  });
}


/** Prior completed daily high/low plus confirmed local pivots from the next higher timeframe. */
async function keyLevelsOf(symbol: string, tf: TF): Promise<number[]> {
  const htf = HTF[tf];
  const [daily, higher] = await Promise.allSettled([
    getCandles(symbol, "1d", 4),
    htf ? getCandles(symbol, htf, 120) : Promise.resolve(null),
  ]);
  const levels: number[] = [];
  if (daily.status === "fulfilled") {
    const bars = daily.value.candles;
    const previous = bars.length >= 2 ? bars[bars.length - 2] : null;
    if (previous) levels.push(previous.h, previous.l);
  }
  if (higher.status === "fulfilled" && higher.value) {
    const bars = higher.value.candles;
    // Only confirmed pivots with two bars on either side; exclude the currently forming bar.
    const end = Math.max(2, bars.length - 3);
    for (let i = Math.max(2, end - 60); i < end; i++) {
      const w = bars.slice(i - 2, i + 3);
      if (w.every((x, k) => k === 2 || bars[i].h >= x.h) && w.filter((x, k) => k !== 2).every((x) => bars[i].h > x.h)) levels.push(bars[i].h);
      if (w.every((x, k) => k === 2 || bars[i].l <= x.l) && w.filter((x, k) => k !== 2).every((x) => bars[i].l < x.l)) levels.push(bars[i].l);
    }
  }
  return [...new Set(levels.filter((x) => Number.isFinite(x) && x > 0))].slice(-24);
}

/** Live orderflow: aggressive tape + big resting orders (public order book). Crypto and gold (PAXG proxy) only. */
async function liveOF(symbol: string): Promise<LiveOF | null> {
  const cls = classify(symbol);
  if (cls === "forex") return null;
  return cached(`liveof:${symbol}`, 4000, async () => {
    const [b, t] = await Promise.allSettled([getOrderBook(symbol, 1000), getTrades(symbol)]);
    const book = b.status === "fulfilled" ? b.value : null;
    const trades = t.status === "fulfilled" ? t.value : null;
    if (!book && !trades) return null;
    return buildLiveOF(book, trades?.trades ?? null, cls === "crypto" ? 50_000 : 80_000, book?.source ?? trades?.source ?? "", book?.proxyOf ?? trades?.proxyOf);
  }).catch(() => null);
}

/** Trend of a market on a timeframe from CLOSED candles: +1 (above EMA200 and EMA50 > EMA200), −1 (mirror), else 0. */
async function trendOf(symbol: string, tf: TF): Promise<-1 | 0 | 1 | undefined> {
  return cached(`trend:${symbol}:${tf}`, 60_000, async () => {
    const { candles } = await getCandles(symbol, tf, 320);
    const ms = tfMs(tf);
    const closed: Candle[] = candles.length && candles[candles.length - 1].t + ms > Date.now() ? candles.slice(0, -1) : candles;
    if (closed.length < 210) return undefined;
    const close = closed.map((c) => c.c);
    const e50 = ema(close, 50), e200 = ema(close, 200);
    const i = close.length - 1;
    if (!(e200[i] > 0) || !(e50[i] > 0)) return undefined;
    if (close[i] > e200[i] && e50[i] > e200[i]) return 1;
    if (close[i] < e200[i] && e50[i] < e200[i]) return -1;
    return 0;
  }).catch(() => undefined);
}

async function derivsFor(symbol: string): Promise<DerivsRead | null> {
  if (classify(symbol) !== "crypto") return null;
  try {
    const d = await getDerivs(symbol);
    const last = d.ls.length ? d.ls[d.ls.length - 1].ratio : NaN;
    return { lsRatio: Number.isFinite(last) ? last : null };
  } catch {
    return null;
  }
}

const MAJORS = new Set(["BTCUSDT", "ETHUSDT"]);

/** Limit correlated exposure: at most 3 same-direction alt-coin setups per mode (best scores kept). */
function limitCorrelated(list: LiveSignal[]): LiveSignal[] {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  const seen = new Map<string, number>();
  return sorted.filter((s) => {
    if (classify(s.symbol) !== "crypto" || MAJORS.has(s.symbol)) return true;
    const k = `${s.mode}|${s.dir}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n < 3;
  });
}

export async function runScan(body: ScanBody, opts: { persist?: boolean; alert?: boolean } = {}): Promise<ScanResult> {
  const persist = opts.persist !== false;
  const items = (body.items ?? []).slice(0, 12);
  const userMin = Math.max(0, Math.min(100, Number(body.minScore ?? DEFAULT_MIN_SCORE)));
  const strict = body.strict !== false;
  const out: LiveSignal[] = [];
  const errors: ScanResult["errors"] = [];
  let newsRows: { name: string; eventAt: Date; symbols: string[]; beforeMinutes: number; afterMinutes: number }[] = [];
  try { newsRows = await db.select({ name: newsWindows.name, eventAt: newsWindows.eventAt, symbols: newsWindows.symbols, beforeMinutes: newsWindows.beforeMinutes, afterMinutes: newsWindows.afterMinutes }).from(newsWindows).limit(100); } catch { newsRows = []; }
  let newsBlocked = 0;
  let idx = 0;
  const worker = async () => {
    while (idx < items.length) {
      const it = items[idx++];
      try {
        if (!/^[A-Z0-9]{3,20}$/.test(it.symbol)) throw new Error("Invalid symbol");
        const now = Date.now();
        const blackout = newsRows.find((w) => (w.symbols.includes("*") || w.symbols.includes(it.symbol)) && now >= w.eventAt.getTime() - w.beforeMinutes * 60_000 && now <= w.eventAt.getTime() + w.afterMinutes * 60_000);
        if (blackout) { newsBlocked++; continue; }
        const cls = classify(it.symbol);
        const minScore = cls === "forex" ? Math.max(userMin, MIN_SCORE_FOREX) : userMin;
        const marketData = await getCandles(it.symbol, it.tf, 420);
        const candles = marketData.candles;
        // Persist only provider-observed closed-bar aggregates from this point forward; never backfill fabricated history.
        const closedBar = candles.length > 1 ? candles[candles.length - 2] : null;
        if (closedBar) {
          try {
            await db.insert(capturedBarAggregates).values({
              symbol: it.symbol, tf: it.tf, barTime: closedBar.t, source: marketData.source,
              footprint: { volume: closedBar.v, takerBuyBaseVolume: closedBar.tb ?? null, delta: typeof closedBar.tb === "number" ? 2 * closedBar.tb - closedBar.v : null, quality: typeof closedBar.tb === "number" ? "provider-taker-buy-volume" : "volume-only-no-side-data" },
            }).onConflictDoNothing({ target: [capturedBarAggregates.symbol, capturedBarAggregates.tf, capturedBarAggregates.barTime] });
          } catch { /* data capture is optional; a database outage must not hide a live candidate */ }
        }
        const base = defaultCosts(cls);
        const costs: Costs = { feePct: body.costs?.feePct ?? base.feePct, spreadPct: body.costs?.spreadPct ?? base.spreadPct, slipPct: body.costs?.slipPct ?? base.slipPct };
        const sets = await validationFor(it.symbol).catch(() => null);
        const val: ValidationSet = sets ? sets[tfMode(it.tf)] : { enabled: null, core: null };
        const price = candles.length ? candles[candles.length - 1].c : undefined;
        // pass 1 (candle data only) → only when a candidate exists do we spend requests on HTF / BTC / derivatives / live tape
        const first = generateSignals(it.symbol, it.tf, candles, costs, val, { minScore: 0, strict, price, cls });
        if (!first.length) continue;
        const htfTf = HTF[it.tf];
        const btcTf: TF = tfMode(it.tf) === "scalping" ? "1h" : "4h";
        const [htf, btc, derivs, live, keyLevels] = await Promise.all([
          htfTf ? trendOf(it.symbol, htfTf) : Promise.resolve(undefined),
          cls === "crypto" && !MAJORS.has(it.symbol) ? trendOf("BTCUSDT", btcTf) : Promise.resolve(undefined),
          derivsFor(it.symbol),
          liveOF(it.symbol),
          keyLevelsOf(it.symbol, it.tf),
        ]);
        out.push(...generateSignals(it.symbol, it.tf, candles, costs, val, { live, minScore, strict, price, cls, htf, btc, derivs, keyLevels }));
      } catch (e) {
        errors.push({ symbol: it.symbol, tf: it.tf, error: (e as Error).message });
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const final = limitCorrelated(out);

  let alerted = 0;
  if (persist && final.length) {
    try {
      const inserted = await db
        .insert(signals)
        .values(final.map((s) => ({
          key: s.key, symbol: s.symbol, tf: s.tf, mode: s.mode, direction: s.dir, entry: s.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, rr: s.rr,
          tier: s.score >= 75 ? "A" : s.score >= 60 ? "B" : "C", score: s.score, scoreParts: s.scoreParts, ofState: s.ofState,
          strategies: s.strategies, candlePatterns: s.candlePatterns, chartPattern: s.chartPattern, validated: s.validated, candleTime: s.candleTime,
        })))
        .onConflictDoNothing({ target: signals.key })
        .returning({ key: signals.key });
      if (inserted.length) {
        const fresh = new Set(inserted.map((x) => x.key));
        const notifyRows = final.filter((s) => fresh.has(s.key)).map((s) => ({
          dedupeKey: `signal:${s.key}`, kind: "signal", title: `${s.dir} ${s.symbol} · ${s.tf}`,
          body: `Score ${s.score}/100 · Entry ${s.entry} · SL ${s.sl} · TP1 ${s.tp1} · TP2 ${s.tp2}`,
          payload: { key: s.key, symbol: s.symbol, tf: s.tf, direction: s.dir, score: s.score },
        }));
        if (notifyRows.length) {
          const created = await db.insert(notifications).values(notifyRows).onConflictDoNothing({ target: notifications.dedupeKey }).returning({ id: notifications.id });
          alerted = created.length;
        }
      }
    } catch (e) {
      errors.push({ symbol: "-", tf: "-", error: `Track-record save failed: ${(e as Error).message}` });
    }
  }
  return { signals: final, errors, scannedAt: Date.now(), alerted, newsBlocked };
}
