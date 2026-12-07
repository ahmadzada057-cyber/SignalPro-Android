"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Btn, Card, Chip, Empty, ErrorBox, Loading, SectionTitle, Stat, cn, fmtNum, fmtPct, timeAgo } from "./ui";
import { useApi } from "@/lib/client/hooks";
import { displaySymbol, fmtPrice } from "@/lib/markets";
import { STRATEGY_MAP } from "@/lib/engine/strategies";
import { SCORE_BANDS, STATUS_LABEL, inPeriod, summarize, type Period, type TrackRow } from "@/lib/client/track";

const rTone = (r: number) => (r > 0 ? "text-up" : r < 0 ? "text-down" : "text-muted");

/** Signal dashboard: how many TP hit, how many still running, how many SL hit — from the real forward track record. */
export default function Dashboard() {
  const track = useApi<{ rows: TrackRow[] }>("/api/track", { interval: 30000 });
  const [period, setPeriod] = useState<Period>("7d");
  const [resolving, setResolving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const busy = useRef(false);

  const resolve = useCallback(async (silent = false) => {
    if (busy.current) return;
    busy.current = true;
    if (!silent) { setResolving(true); setMsg(null); }
    try {
      const res = await fetch("/api/track", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      if (!silent) setMsg(`${j.checked} open signals checked · ${j.resolved} resolved${j.errors?.length ? ` · ${j.errors.length} fetch errors` : ""}`);
      track.reload();
    } catch (e) {
      if (!silent) setMsg(`Resolve failed: ${(e as Error).message}`);
    } finally {
      busy.current = false;
      if (!silent) setResolving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // auto-resolve against real candles: once on open, then every 60 s while visible
  useEffect(() => {
    const t0 = setTimeout(() => resolve(true), 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") resolve(true); }, 60_000);
    return () => { clearTimeout(t0); clearInterval(t); };
  }, [resolve]);

  const rows = useMemo(() => (track.data?.rows ?? []).filter((r) => inPeriod(r, period)), [track.data, period]);
  const s = useMemo(() => summarize(rows), [rows]);
  const bands = useMemo(() => SCORE_BANDS.map((b) => {
    const list = rows.filter((r) => r.score >= b.min && r.score <= b.max);
    return { ...b, ...summarize(list) };
  }), [rows]);
  const bySource = useMemo(() => {
    const m = new Map<string, { n: number; w: number; r: number }>();
    for (const r of rows.filter((x) => x.resultR !== null)) for (const id of r.strategies) {
      const e = m.get(id) ?? { n: 0, w: 0, r: 0 };
      e.n++; e.r += r.resultR ?? 0; if ((r.resultR ?? 0) > 0) e.w++;
      m.set(id, e);
    }
    return [...m.entries()].sort((a, b) => b[1].r - a[1].r);
  }, [rows]);
  const running = rows.filter((r) => r.status === "open" || r.status === "tp1");
  const pctOf = (n: number) => (s.total ? (n / s.total) * 100 : 0);

  return (
    <Card>
      <SectionTitle
        title="Signal Dashboard"
        sub="Real forward results — every signal is saved and judged on candles that printed after it."
        right={<div className="flex gap-1">{(["today", "7d", "all"] as Period[]).map((p) => <Chip key={p} active={period === p} onClick={() => setPeriod(p)}>{p === "today" ? "Today" : p === "7d" ? "7 days" : "All"}</Chip>)}</div>}
      />
      {track.loading && !track.data ? <Loading label="Loading results…" lines={2} /> : track.error && !track.data ? <ErrorBox message={track.error} onRetry={track.reload} /> : (
        <div className="flex flex-col gap-2.5">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="TP hit" value={s.tpHit} tone="up" sub={`TP2 ${s.tp2} · BE ${s.tp1be} · trail ${s.tp1trail}`} />
            <Stat label="Running" value={s.running} tone="gold" sub={`${s.tp1run} past TP1 · ${s.open} waiting`} />
            <Stat label="SL hit" value={s.sl} tone="down" sub={s.expired ? `${s.expired} expired` : undefined} />
          </div>
          {s.total > 0 && (
            <div className="flex h-2 overflow-hidden rounded-full bg-panel2">
              <div className="bg-up" style={{ width: `${pctOf(s.tpHit)}%` }} />
              <div className="bg-gold" style={{ width: `${pctOf(s.running)}%` }} />
              <div className="bg-down" style={{ width: `${pctOf(s.sl)}%` }} />
              <div className="bg-white/15" style={{ width: `${pctOf(s.expired)}%` }} />
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Signals" value={s.total} />
            <Stat label="Win rate" value={s.winRate === null ? "–" : fmtPct(s.winRate, 0)} tone={s.winRate !== null && s.winRate > 50 ? "up" : undefined} sub={`${s.closed} closed`} />
            <Stat label="Net R" value={fmtNum(s.netR, 1)} tone={s.netR >= 0 ? "up" : "down"} />
          </div>

          {s.total === 0 ? <Empty title="No signals in this period" sub="Run a scan — every signal at or above the minimum score is recorded here automatically." /> : (
            <>
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Win rate by score</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {bands.map((b) => (
                    <div key={b.id} className="rounded-lg bg-panel2 px-2 py-1.5 text-center">
                      <div className="font-mono text-[10px] text-soft">{b.label}</div>
                      <div className={cn("font-mono text-[13px] font-bold", b.winRate === null ? "text-muted" : b.winRate > 50 ? "text-up" : "text-down")}>{b.winRate === null ? "–" : `${b.winRate.toFixed(0)}%`}</div>
                      <div className="text-[9px] text-muted">{b.total} sig · {fmtNum(b.netR, 1)}R</div>
                    </div>
                  ))}
                </div>
              </div>
              {bySource.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">By strategy</div>
                  {bySource.map(([id, e]) => (
                    <div key={id} className="mb-1 flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]">
                      <span className="truncate text-white">{STRATEGY_MAP[id]?.name ?? id}</span>
                      <span className="shrink-0 font-mono text-muted">{e.n} · {((e.w / e.n) * 100).toFixed(0)}% · <b className={rTone(e.r)}>{e.r.toFixed(1)}R</b></span>
                    </div>
                  ))}
                </div>
              )}
              <button onClick={() => setShowList(!showList)} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-2 text-left text-[11px] text-soft">
                <span>{running.length} running signal{running.length === 1 ? "" : "s"} · {rows.length} in period</span><span className="text-muted">{showList ? "Hide" : "Show list"}</span>
              </button>
              {showList && (
                <div className="fade-in flex max-h-80 flex-col gap-1.5 overflow-y-auto">
                  {[...running, ...rows.filter((r) => r.status !== "open" && r.status !== "tp1")].slice(0, 60).map((r) => (
                    <div key={r.id} className="rounded-xl border border-line bg-panel2 px-3 py-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5"><span className="text-xs font-semibold text-white">{displaySymbol(r.symbol)}</span><Badge tone="muted">{r.tf}</Badge><Badge tone={r.direction === "BUY" ? "up" : "down"}>{r.direction}</Badge><Badge tone="accent">{r.score}/100</Badge></div>
                        <Badge tone={r.status === "tp2" || r.status === "tp1be" || r.status === "tp1trail" ? "up" : r.status === "sl" ? "down" : r.status === "open" || r.status === "tp1" ? "gold" : "muted"}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted">
                        <span>E {fmtPrice(r.entry)} · SL {fmtPrice(r.sl, r.entry)} · TP {fmtPrice(r.tp2, r.entry)}</span>
                        <span>{r.resultR !== null ? <b className={rTone(r.resultR)}>{r.resultR.toFixed(2)}R</b> : timeAgo(r.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          <div className="flex items-center gap-2">
            <Btn tone="ghost" onClick={() => resolve(false)} disabled={resolving} className="flex-1">{resolving ? "Checking real candles…" : "↻ Update results now"}</Btn>
          </div>
          {msg && <div className="text-[10px] text-muted">{msg}</div>}
        </div>
      )}
    </Card>
  );
}
