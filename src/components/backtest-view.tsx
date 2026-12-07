"use client";

import { useMemo, useState } from "react";
import { useApp } from "./app-context";
import { Badge, Btn, Card, Empty, ErrorBox, Loading, Notice, SectionTitle, Seg, Stat, cn, fmtNum, fmtPct, timeAgo } from "./ui";
import { useApi } from "@/lib/client/hooks";
import { displaySymbol } from "@/lib/markets";
import { CANDLE_SOURCE_ID, EXIT_MODEL, MIN_WIN_RATE, POOL, STRATEGIES, STRATEGY_MAP } from "@/lib/engine/strategies";
import { CANDLE_PATTERN_TABLE } from "@/lib/engine/candlePatterns";
import { CHART_PATTERN_NAMES } from "@/lib/engine/chartPatterns";
import type { BacktestSummary, GroupResult, Metrics, TestResult } from "@/lib/engine/backtest";
import { STATUS_LABEL, type TrackRow } from "@/lib/client/track";

interface Run { id: number; symbol: string; createdAt: string; summary: BacktestSummary; results: TestResult[] }
type Sub = "selection" | "combos" | "history" | "defs";
type Grp = "scalping" | "intraday";

const nm = (id: string) => STRATEGY_MAP[id]?.name ?? id;
const testName = (r: TestResult) => r.sources.map(nm).join(" + ") + (r.of ? " + Orderflow" : "");

export default function BacktestView() {
  const { symbol, settings, costsFor } = useApp();
  const [sub, setSub] = useState<Sub>("selection");
  const [grp, setGrp] = useState<Grp>("scalping");
  const [running, setRunning] = useState(false);
  const [runErr, setRunErr] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ run: Run; errors: string[] } | null>(null);
  const saved = useApi<{ run: Run | null }>(`/api/backtest?symbol=${symbol}`);
  const track = useApi<{ rows: TrackRow[] }>("/api/track", { interval: 60000 });
  const run: Run | null = fresh && fresh.run.symbol === symbol ? fresh.run : saved.data?.run ?? null;

  const start = async () => {
    setRunning(true);
    setRunErr(null);
    try {
      const res = await fetch("/api/backtest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol, scope: "both", costs: costsFor(symbol) }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setFresh({ run: j.run, errors: j.errors ?? [] });
    } catch (e) {
      setRunErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const core = run?.summary.core;
  const kept = run ? POOL.filter((p) => run.summary.pool?.find((r) => r.id === p.id)?.[grp]?.enabled).length : 0;

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="Strategy Engine — 3 sources" sub={`${displaySymbol(symbol)} · the 24 candidates are tested once, only those above ${MIN_WIN_RATE}% stay. Then Engulfing + Pattern and the two winners are tested alone, in pairs, all three, each with and without orderflow.`} />
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Candidates" value="20" tone="accent" />
          <Stat label={`Kept >${MIN_WIN_RATE}%`} value={run ? `${kept}/20` : "–"} tone="up" sub={grp === "scalping" ? "scalping" : "intraday"} />
          <Stat label="Combo tests" value={run ? run.summary.tests : "14"} tone="gold" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn onClick={start} disabled={running} className="flex-1">{running ? "Running selection + combo tests…" : run ? "↻ Re-run selection + tests" : "▶ Run selection + tests"}</Btn>
        </div>
        {running && <Loading label="Downloading history (with taker-buy volume) and simulating…" />}
        {runErr && <div className="mt-2"><ErrorBox title="Backtest failed" message={runErr} onRetry={start} /></div>}
        {fresh?.errors?.length ? <div className="mt-2"><Notice tone="gold">Some timeframes had no data and were skipped: {fresh.errors.join(" · ")}</Notice></div> : null}
        {run && (
          <div className="mt-3 text-[10px] leading-relaxed text-muted">
            Run #{run.id} · {timeAgo(run.createdAt)} · {Object.entries(run.summary.tfs).map(([tf, v]) => `${tf}: ${v.bars} bars${v.delta ? " Δ" : ""}`).join(" · ")} · costs: fee {run.summary.costs.feePct}%/side, spread {run.summary.costs.spreadPct}%, slippage {run.summary.costs.slipPct}%/side. Δ = real orderflow (taker-buy) data available.
          </div>
        )}
      </Card>

      <Seg value={sub} onChange={setSub} options={[{ id: "selection", label: "Selection" }, { id: "combos", label: "Combos" }, { id: "history", label: "History" }, { id: "defs", label: "Rules" }]} />
      {(sub === "selection" || sub === "combos") && (
        <Seg small value={grp} onChange={setGrp} options={[{ id: "scalping", label: "Scalping (1m·5m·15m)" }, { id: "intraday", label: "Intraday (30m·1h·4h)" }]} />
      )}

      {(sub === "selection" || sub === "combos") && (saved.loading && !run ? <Loading label="Loading saved backtest…" lines={3} /> : saved.error && !run ? <ErrorBox message={saved.error} onRetry={saved.reload} /> : !run ? <Empty title="No backtest for this symbol yet" sub="Run it once: the engine keeps only the strategies above 50% and tests the 3 sources with orderflow. Until then signals are marked unvalidated." /> : null)}

      {sub === "selection" && run && <Selection run={run} grp={grp} picks={core?.[grp] ?? []} />}
      {sub === "combos" && run && <Combos run={run} grp={grp} rows={track.data?.rows ?? []} />}
      {sub === "history" && <History rows={track.data?.rows ?? []} loading={track.loading && !track.data} error={track.error} reload={track.reload} />}
      {sub === "defs" && <Rules balance={settings.balance} />}
    </div>
  );
}

// ------------------------------------------------------------------ helpers
const pfTone = (pf: number, n: number) => (n === 0 ? "text-muted" : pf >= 1.3 ? "text-up" : pf >= 1 ? "text-gold" : "text-down");
const rTone = (r: number) => (r > 0 ? "text-up" : r < 0 ? "text-down" : "text-muted");
const qTone = (q: number) => (q >= 70 ? "text-up" : q >= 50 ? "text-gold" : "text-down");
const wrTone = (wr: number, n: number) => (n === 0 ? "text-muted" : wr > MIN_WIN_RATE ? "text-up" : "text-down");

const KV = ({ k, v, c }: { k: string; v: string; c?: string }) => (
  <div><div className="text-[8.5px] uppercase text-muted">{k}</div><div className={cn("font-semibold", c ?? "text-white")}>{v}</div></div>
);

function MetricsGrid({ title, m }: { title: string; m: Metrics }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 p-2.5">
      <div className="mb-1.5 flex items-center justify-between"><span className="text-[10px] font-semibold uppercase tracking-wider text-soft">{title}</span><span className="font-mono text-[10px] text-muted">{m.n} trades</span></div>
      <div className="grid grid-cols-3 gap-x-2 gap-y-1 font-mono text-[11px]">
        <KV k="Win rate" v={fmtPct(m.wr, 1)} c={wrTone(m.wr, m.n)} />
        <KV k="Profit factor" v={m.n ? (m.pf >= 99 ? "∞" : fmtNum(m.pf, 2)) : "–"} c={pfTone(m.pf, m.n)} />
        <KV k="Net R" v={fmtNum(m.netR, 1)} c={rTone(m.netR)} />
        <KV k="Net % (1%/trade)" v={fmtPct(m.netPct, 1, true)} c={rTone(m.netR)} />
        <KV k="Max DD" v={`${fmtNum(m.mdd, 1)}R`} c="text-down" />
        <KV k="Avg R:R" v={m.n ? fmtNum(m.avgRR, 2) : "–"} />
        <KV k="TP1 hit" v={String(m.tp1)} c="text-up" />
        <KV k="TP2 hit" v={String(m.tp2)} c="text-up" />
        <KV k="BE / Trail / SL" v={`${m.be} / ${m.trail} / ${m.sl}`} />
      </div>
    </div>
  );
}

function StatusBadge({ g }: { g: GroupResult | null }) {
  if (!g) return <Badge tone="muted">no data</Badge>;
  return g.enabled ? <Badge tone="up">ABOVE 50% · ON</Badge> : <Badge tone="down">REMOVED</Badge>;
}

function Detail({ g, live }: { g: GroupResult | null; live?: TrackRow[] }) {
  if (!g) return <p className="text-xs text-muted">No data for this timeframe group (history unavailable).</p>;
  const closed = (live ?? []).filter((x) => x.resultR !== null);
  const liveR = closed.reduce((a, x) => a + (x.resultR ?? 0), 0);
  const liveW = closed.filter((x) => (x.resultR ?? 0) > 0).length;
  return (
    <div className="fade-in mt-2 flex flex-col gap-2">
      <div className={cn("rounded-lg px-2.5 py-2 text-[11px]", g.enabled ? "bg-up/10 text-up" : "bg-down/10 text-down")}>{g.enabled ? "✓ " : "✕ "}{g.reason}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        <MetricsGrid title="In-sample (first 60%)" m={g.is} />
        <MetricsGrid title="Out-of-sample (next 25%)" m={g.oos} />
        <MetricsGrid title="Forward holdout (last 15%)" m={g.fwd} />
        <MetricsGrid title="All data" m={g.all} />
      </div>
      {live && (
        <div className="rounded-xl border border-line bg-panel2 p-2.5 text-[11px]">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-soft">Backtest vs live signals</div>
          <div className="grid grid-cols-3 gap-2 font-mono">
            <KV k="Backtest (IS+OOS) R" v={fmtNum(g.is.netR + g.oos.netR, 1)} c={rTone(g.is.netR + g.oos.netR)} />
            <KV k="Holdout R" v={fmtNum(g.fwd.netR, 1)} c={rTone(g.fwd.netR)} />
            <KV k={`Live (${closed.length} closed)`} v={closed.length ? `${fmtNum(liveR, 1)}R · ${((liveW / closed.length) * 100).toFixed(0)}%` : "none yet"} c={closed.length ? rTone(liveR) : "text-muted"} />
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ selection (20 → kept)
function Selection({ run, grp, picks }: { run: Run; grp: Grp; picks: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const pool = run.summary.pool ?? [];
  const keptRows = pool.filter((r) => r[grp]?.enabled).sort((a, b) => b[grp]!.is.netR + b[grp]!.oos.netR - (a[grp]!.is.netR + a[grp]!.oos.netR));
  const removed = pool.filter((r) => !r[grp]?.enabled).sort((a, b) => (b[grp]?.all.wr ?? 0) - (a[grp]?.all.wr ?? 0));
  const Row = ({ r, dim }: { r: (typeof pool)[number]; dim?: boolean }) => {
    const g = r[grp];
    const m = g?.all;
    const slot = picks.indexOf(r.id);
    return (
      <Card className={cn("p-3", dim && "opacity-75")}>
        <button className="w-full text-left" onClick={() => setOpen(open === r.id ? null : r.id)}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5"><span className="truncate text-[13px] font-semibold text-white">{nm(r.id)}</span>{slot >= 0 && <Badge tone="gold">SOURCE #{slot + 2}</Badge>}</div>
              <div className="text-[10px] text-muted">{STRATEGY_MAP[r.id]?.group}</div>
            </div>
            <div className="text-right"><StatusBadge g={g} />{g && <div className={cn("mt-1 font-mono text-[11px] font-bold", qTone(g.quality))}>score {g.quality}/100</div>}</div>
          </div>
          {m && (
            <div className="mt-2 grid grid-cols-5 gap-1 font-mono text-[11px]">
              <KV k="Trades" v={String(m.n)} />
              <KV k="Win %" v={m.n ? m.wr.toFixed(0) : "–"} c={wrTone(m.wr, m.n)} />
              <KV k="PF" v={m.n ? (m.pf >= 99 ? "∞" : m.pf.toFixed(2)) : "–"} c={pfTone(m.pf, m.n)} />
              <KV k="Net R" v={m.netR.toFixed(1)} c={rTone(m.netR)} />
              <KV k="OOS PF" v={g!.oos.n ? g!.oos.pf.toFixed(2) : "–"} c={pfTone(g!.oos.pf, g!.oos.n)} />
            </div>
          )}
        </button>
        {open === r.id && <Detail g={g} />}
      </Card>
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <Card glow={picks.length ? "up" : undefined}>
        <SectionTitle title="Your 3 signal sources" sub={grp === "scalping" ? "Scalping 1m · 5m · 15m" : "Intraday 30m · 1h · 4h"} />
        <div className="flex flex-col gap-1.5 text-[12px]">
          <div className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-2"><span className="text-white"><span className="mr-1.5 font-mono text-muted">#1</span>{nm(CANDLE_SOURCE_ID)}</span><Badge tone="accent">fixed</Badge></div>
          {[0, 1].map((k) => (
            <div key={k} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-2">
              <span className="text-white"><span className="mr-1.5 font-mono text-muted">#{k + 2}</span>{picks[k] ? nm(picks[k]) : "— none above 50% —"}</span>
              {picks[k] ? <Badge tone="up">&gt;{MIN_WIN_RATE}%</Badge> : <Badge tone="muted">empty</Badge>}
            </div>
          ))}
        </div>
        {picks.length < 2 && <p className="mt-2 text-[11px] text-gold">Fewer than two candidates passed for this mode, so only the sources above are used — nothing is forced.</p>}
      </Card>
      <Notice tone="gold">Picks are ranked on in-sample + out-of-sample net R, so the last 15% holdout stays untouched. The other strategies are removed from signals. With 24 candidates some pass by chance — confirm on the Dashboard (forward results).</Notice>
      <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-soft">Kept — above {MIN_WIN_RATE}% ({keptRows.length})</div>
      {keptRows.length === 0 ? <p className="px-1 text-xs text-muted">No strategy passed for this symbol and mode.</p> : keptRows.map((r) => <Row key={r.id} r={r} />)}
      <button onClick={() => setShowRemoved(!showRemoved)} className="flex items-center justify-between rounded-xl border border-line bg-panel px-3 py-2.5 text-left text-[11px] text-soft">
        <span>Removed ({removed.length})</span><span className="text-muted">{showRemoved ? "Hide" : "Show"}</span>
      </button>
      {showRemoved && removed.map((r) => <Row key={r.id} r={r} dim />)}
    </div>
  );
}

// ------------------------------------------------------------------ combos
function Combos({ run, grp, rows }: { run: Run; grp: Grp; rows: TrackRow[] }) {
  const [sel, setSel] = useState<string | null>(null);
  const list = useMemo(() => run.results.filter((r) => r[grp]).sort((a, b) => (b[grp]!.quality) - (a[grp]!.quality)), [run, grp]);
  const on = list.filter((r) => r[grp]!.enabled);
  const noDelta = Object.values(run.summary.tfs).every((v) => !v.delta);
  const liveFor = (r: TestResult) => rows.filter((x) => x.mode === grp && r.sources.every((id) => x.strategies.includes(id)) && (!r.of || x.ofState === "confirmed"));
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Above 50% · ON" value={`${on.length}/${list.length}`} tone="up" />
        <Stat label="Removed" value={list.length - on.length} tone="down" />
        <Stat label="Best score" value={list.length ? `${list[0][grp]!.quality}/100` : "–"} tone="gold" />
      </div>
      {noDelta && <Notice tone="gold">This symbol&apos;s candle feed has no taker-buy volume (OKX / Yahoo), so the orderflow variants could not be tested. Signals here are scored without orderflow.</Notice>}
      {list.length === 0 ? <Empty title="No combination had enough data" /> : list.map((r) => {
        const g = r[grp]!;
        return (
          <Card key={r.id} className="p-3" glow={g.enabled ? "up" : undefined}>
            <button className="w-full text-left" onClick={() => setSel(sel === r.id ? null : r.id)}>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold leading-tight text-white">{r.sources.map(nm).join(" + ")}</div>
                  <div className="mt-1 flex gap-1">{r.sources.length > 1 && <Badge tone="muted">{r.sources.length} sources</Badge>}{r.of ? <Badge tone="accent">+ Orderflow</Badge> : <Badge tone="muted">no orderflow</Badge>}</div>
                </div>
                <div className="text-right"><StatusBadge g={g} /><div className={cn("mt-1 font-mono text-[11px] font-bold", qTone(g.quality))}>score {g.quality}/100</div></div>
              </div>
              <div className="mt-2 grid grid-cols-5 gap-1 font-mono text-[11px]">
                <KV k="Trades" v={String(g.all.n)} />
                <KV k="Win %" v={g.all.n ? g.all.wr.toFixed(0) : "–"} c={wrTone(g.all.wr, g.all.n)} />
                <KV k="PF" v={g.all.n ? (g.all.pf >= 99 ? "∞" : g.all.pf.toFixed(2)) : "–"} c={pfTone(g.all.pf, g.all.n)} />
                <KV k="Net R" v={g.all.netR.toFixed(1)} c={rTone(g.all.netR)} />
                <KV k="OOS PF" v={g.oos.n ? g.oos.pf.toFixed(2) : "–"} c={pfTone(g.oos.pf, g.oos.n)} />
              </div>
            </button>
            {sel === r.id && <Detail g={g} live={liveFor(r)} />}
          </Card>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ signal history
function History({ rows, loading, error, reload }: { rows: TrackRow[]; loading: boolean; error: string | null; reload: () => void }) {
  if (loading) return <Loading label="Loading history…" lines={3} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!rows.length) return <Empty title="No signals logged yet" sub="Run a scan in the Signals tab. Every setup at or above the minimum score is recorded automatically — the Dashboard there shows TP hit / running / SL hit." />;
  return (
    <Card>
      <SectionTitle title="Signal history" sub="Newest first · real results on later candles" />
      <div className="flex max-h-[34rem] flex-col gap-1.5 overflow-y-auto">
        {rows.slice(0, 120).map((r) => (
          <div key={r.id} className="rounded-xl border border-line bg-panel2 px-3 py-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5"><span className="text-xs font-semibold text-white">{displaySymbol(r.symbol)}</span><Badge tone="muted">{r.tf}</Badge><Badge tone={r.direction === "BUY" ? "up" : "down"}>{r.direction}</Badge><Badge tone="accent">{r.score}/100</Badge></div>
              <Badge tone={r.status === "tp2" || r.status === "tp1be" || r.status === "tp1trail" ? "up" : r.status === "sl" ? "down" : r.status === "tp1" || r.status === "open" ? "gold" : "muted"}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted">
              <span className="truncate">{r.strategies.map(nm).join(" + ")}{r.ofState === "confirmed" ? " + Orderflow" : ""}</span>
              <span className="shrink-0 font-mono">{r.resultR !== null ? <b className={rTone(r.resultR)}>{r.resultR.toFixed(2)}R</b> : timeAgo(r.createdAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ rules / definitions
function Rules({ balance }: { balance: number }) {
  void balance;
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="How signals are built" />
        <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-soft">
          <li><b className="text-white">Selection:</b> the 24 candidate strategies are backtested once per symbol. Only those with a win rate above {MIN_WIN_RATE}% that also pass the out-of-sample + holdout gates stay; the best two become sources #2 and #3.</li>
          <li><b className="text-white">Source #1</b> is always Engulfing + Pattern. Engulfing is the only candle pattern kept, and it never fires alone.</li>
          <li><b className="text-white">Combos:</b> the 3 sources are tested alone, in pairs and together, each with and without orderflow (14 tests). Only combinations above {MIN_WIN_RATE}% are enabled.</li>
          <li><b className="text-white">Score 0–100:</b> sources 35 · engulfing/pattern 15 · orderflow 25 · trend 15 · backtest quality 10. Signals show only at or above your minimum score (default 50).</li>
        </ol>
      </Card>
      <Card>
        <SectionTitle title="Exit & cost model (identical for backtest and live)" />
        <p className="text-[11px] leading-relaxed text-soft">{EXIT_MODEL}</p>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">Entry = next candle open (no look-ahead). Costs = 2×fee + spread + 2×slippage, converted to R. Split: 60% in-sample · 25% out-of-sample · 15% forward holdout. ENABLED needs ≥20 trades, win rate &gt; {MIN_WIN_RATE}%, ≥8 OOS+forward trades, OOS PF ≥ 1.10, OOS+forward net R &gt; 0, in-sample PF ≥ 0.90 and a non-losing holdout. A win counts any trade that closes above 0R (TP1 + break-even counts), so a win rate near 50% is close to a coin flip — that is why the profit-factor gates stay on. No profit is guaranteed.</p>
      </Card>
      <Card>
        <SectionTitle title="Orderflow" sub="What is real and what is not" />
        <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-soft">
          <li><b className="text-white">Candle delta / CVD / absorption</b> — from Binance taker-buy volume per candle. Real, and backtested.</li>
          <li><b className="text-white">Live tape + big orders</b> — aggressive prints and large resting orders from the public order book. Live only (exchanges do not publish history), so they affect the live score but are not in the backtest.</li>
          <li>Gold / forex candles carry no taker data; the score is rescaled and marked “No orderflow feed”.</li>
        </ul>
      </Card>
      <Card>
        <SectionTitle title="Candidates & Source #1" sub="Entry rules" />
        <div className="flex flex-col gap-1.5">
          {STRATEGIES.map((s) => (
            <div key={s.id} className="rounded-xl border border-line bg-panel2 p-2.5">
              <div className="flex items-center justify-between"><span className="text-xs font-semibold text-white">{s.name}</span><Badge tone={s.id === CANDLE_SOURCE_ID ? "gold" : "accent"}>{s.id === CANDLE_SOURCE_ID ? "SOURCE #1" : s.group}</Badge></div>
              <p className="mt-1 text-[11px] leading-snug text-muted">{s.entry}</p>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <SectionTitle title="Candlestick (only Engulfing is kept)" />
        <div className="grid grid-cols-1 gap-1">{CANDLE_PATTERN_TABLE.map((p) => <div key={p.name} className="flex justify-between rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]"><span className="text-white">{p.name}</span><span className={p.direction.includes("BUY") ? "text-up" : "text-down"}>{p.direction}</span></div>)}</div>
      </Card>
      <Card>
        <SectionTitle title="Chart pattern recognition" sub="Auto-drawn with breakout, retest, entry, SL and targets." />
        <div className="flex flex-wrap gap-1.5">{CHART_PATTERN_NAMES.map((n) => <Badge key={n} tone="gold">{n}</Badge>)}</div>
      </Card>
    </div>
  );
}
