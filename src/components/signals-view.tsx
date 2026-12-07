"use client";

import { useMemo, useState } from "react";
import { useApp } from "./app-context";
import { Badge, Btn, Card, Chip, Empty, ErrorBox, Loading, Notice, SectionTitle, Seg, cn, fmtNum, timeAgo } from "./ui";
import Dashboard from "./dashboard";
import { displaySymbol, fmtPrice, tfMs } from "@/lib/markets";
import { STRATEGY_MAP } from "@/lib/engine/strategies";
import type { LiveSignal } from "@/lib/engine/signals";

export default function SignalsView() {
  const { scan, runScan, settings, updateSettings, marketsLoading, marketsError } = useApp();
  const [dir, setDir] = useState<"ALL" | "BUY" | "SELL">("ALL");
  const [mode, setMode] = useState<"ALL" | "scalping" | "intraday">("ALL");
  const [showDash, setShowDash] = useState(true);
  const [showErr, setShowErr] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const list = useMemo(
    () => scan.signals.filter((s) => (dir === "ALL" || s.dir === dir) && (mode === "ALL" || s.mode === mode)),
    [scan.signals, dir, mode],
  );
  const pct = scan.total ? Math.round((scan.progress / scan.total) * 100) : 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">Dashboard</span>
        <button onClick={() => setShowDash(!showDash)} className="text-[11px] text-muted">{showDash ? "Hide" : "Show"}</button>
      </div>
      {showDash && <Dashboard />}

      <Card>
        <SectionTitle title="Signal Scanner" sub="Scans live markets on closed candles. Signals only — SIGNAL PRO never places trades." right={<Badge tone={settings.autoScan ? "up" : "muted"}>{settings.autoScan ? "AUTO 60s" : "MANUAL"}</Badge>} />
        <div className="flex flex-col gap-2.5">
          <Seg value={settings.scanMode} onChange={(v) => updateSettings({ scanMode: v })} options={[
            { id: "both", label: "Scalp + Intraday" }, { id: "scalping", label: "Scalping 1m·5m·15m" }, { id: "intraday", label: "Intraday 30m·1h·4h" },
          ]} />
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted">Crypto top</span>
            {[5, 10, 20, 30].map((n) => <Chip key={n} active={settings.cryptoCount === n} onClick={() => updateSettings({ cryptoCount: n })}>{n}</Chip>)}
            <Chip active={settings.includeGold} onClick={() => updateSettings({ includeGold: !settings.includeGold })} tone="gold">Gold</Chip>
            <Chip active={settings.includeForex} onClick={() => updateSettings({ includeForex: !settings.includeForex })} tone="up">Forex</Chip>
            <Chip active={settings.autoScan} onClick={() => updateSettings({ autoScan: !settings.autoScan })} tone="up">Auto-scan</Chip>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-panel2 px-3 py-2">
            <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted">Min score</span>
            <input type="range" min={30} max={90} step={5} value={settings.minScore} onChange={(e) => updateSettings({ minScore: Number(e.target.value) })} className="h-1 flex-1 accent-[#4f8cff]" />
            <span className="w-10 text-right font-mono text-sm font-bold text-accent">{settings.minScore}+</span>
          </div>
          <div className="flex items-center gap-2">
            <Btn onClick={runScan} disabled={scan.running || marketsLoading} className="flex-1">
              {scan.running ? `Scanning… ${pct}%` : "⚡ Scan market now"}
            </Btn>
            <Btn tone="ghost" onClick={() => setShowRules(!showRules)}>Rules</Btn>
          </div>
          {scan.running && <div className="h-1.5 overflow-hidden rounded-full bg-panel2"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} /></div>}
          {marketsError && <Notice tone="gold">Crypto market list unavailable ({marketsError}). Falling back to BTC/ETH/SOL.</Notice>}
          {scan.scannedAt && <div className="text-[10px] text-muted">Last scan {timeAgo(scan.scannedAt)} · {scan.total} market/timeframe pairs · {scan.signals.length} setups held</div>}
        </div>
        {showRules && (
          <div className="fade-in mt-3 rounded-xl border border-line bg-panel2 p-3 text-[11px] leading-relaxed text-soft">
            <b className="text-white">Signals come from 3 strategies only:</b>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li><b>#1 Engulfing + Pattern</b> — an engulfing candle never signals alone; it needs a chart-pattern breakout, swing S/R or an OB/FVG retest.</li>
              <li><b>#2 and #3</b> — the two strategies that stayed above 50% win rate in the Backtest tab (the other 18 are removed).</li>
              <li><b>Orderflow</b> — real candle delta / CVD / absorption, live aggressive tape and big resting orders add to (or subtract from) the score.</li>
              <li><b>Score 0–100</b> = sources 35 + engulfing/pattern 15 + orderflow 25 + trend 15 + backtest quality 10. A setup shows only at or above your minimum score (default 50).</li>
              <li>Minimum reward:risk 1:2 to TP2 (TP1 = 1R → SL to break-even). Costs must stay below 0.35R.</li>
              <li>“Validated” = this source combination passed the backtest (win rate &gt; 50% + out-of-sample + holdout gates) for this symbol.</li>
            </ul>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Seg small value={dir} onChange={setDir} options={[{ id: "ALL", label: "All" }, { id: "BUY", label: "BUY" }, { id: "SELL", label: "SELL" }]} />
        <Seg small value={mode} onChange={setMode} options={[{ id: "ALL", label: "Any" }, { id: "scalping", label: "Scalping" }, { id: "intraday", label: "Intraday" }]} />
        <Chip active={settings.strict} onClick={() => updateSettings({ strict: !settings.strict })} tone="up">Backtest &gt;50% only</Chip>
      </div>

      {scan.running && scan.signals.length === 0 && <Loading label="Scanning markets…" lines={3} />}
      {!scan.running && scan.scannedAt && list.length === 0 && <Empty title="No fresh setups right now" sub="Nothing reached your minimum score on the latest closed candles (or no combination passed the backtest). That is normal — signals are never forced." />}
      {!scan.scannedAt && !scan.running && <Empty title="Run your first scan" sub="Tap “Scan market now” to check the 3 signal strategies + orderflow on live data." />}

      <div className="flex flex-col gap-2.5">
        {list.map((s) => <SignalCard key={s.key} s={s} />)}
      </div>

      {scan.errors.length > 0 && (
        <Card>
          <button onClick={() => setShowErr(!showErr)} className="flex w-full items-center justify-between text-left text-xs">
            <span className="font-semibold text-down">⚠ {scan.errors.length} fetch failure{scan.errors.length > 1 ? "s" : ""}</span>
            <span className="text-muted">{showErr ? "Hide" : "Details"}</span>
          </button>
          {showErr && (
            <div className="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto">
              {scan.errors.slice(0, 40).map((e, i) => <div key={i} className="rounded bg-panel2 px-2 py-1 text-[10px] text-muted"><b className="text-soft">{e.symbol} {e.tf}</b> — {e.error}</div>)}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

const scoreTone = (n: number) => (n >= 75 ? "text-up" : n >= 60 ? "text-accent" : "text-gold");
const OF_LABEL: Record<string, { text: string; tone: "up" | "down" | "muted" | "gold" }> = {
  confirmed: { text: "Orderflow ✓", tone: "up" }, against: { text: "Orderflow ✕", tone: "down" }, neutral: { text: "Orderflow ~", tone: "gold" }, "n/a": { text: "No orderflow feed", tone: "muted" },
};

function SignalCard({ s }: { s: LiveSignal }) {
  const { openOnChart, settings } = useApp();
  const [open, setOpen] = useState(false);
  const buy = s.dir === "BUY";
  const closeAt = s.candleTime + tfMs(s.tf);
  const age = Date.now() - closeAt;
  const stale = age > 2 * tfMs(s.tf);
  const risk = Math.abs(s.entry - s.sl);
  const units = risk > 0 ? (settings.balance * settings.riskPct) / 100 / risk : 0;
  const of = OF_LABEL[s.ofState] ?? OF_LABEL["n/a"];
  const copy = () => navigator.clipboard?.writeText(`${s.dir} ${displaySymbol(s.symbol)} ${s.tf} · score ${s.score}/100\nEntry ${fmtPrice(s.entry)}\nSL ${fmtPrice(s.sl, s.entry)}\nTP1 ${fmtPrice(s.tp1, s.entry)}\nTP2 ${fmtPrice(s.tp2, s.entry)}\nR:R 1:${s.rr.toFixed(1)}`);
  return (
    <Card glow={stale ? undefined : buy ? "up" : "down"} className={cn("fade-in", stale && "opacity-70")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[15px] font-bold text-white">{displaySymbol(s.symbol)}</span>
            <Badge tone="muted">{s.tf}</Badge>
            <Badge tone={s.mode === "scalping" ? "gold" : "accent"}>{s.mode}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={buy ? "up" : "down"} className="px-2 py-1 text-[11px]">{buy ? "▲ BUY" : "▼ SELL"}</Badge>
            <Badge tone={of.tone}>{of.text}</Badge>
            <Badge tone={s.validated === "validated" ? "up" : "muted"}>{s.validated === "validated" ? "✓ backtest >50%" : "unvalidated"}</Badge>
            {stale ? <Badge tone="down">aging</Badge> : <Badge tone="up">fresh</Badge>}
          </div>
        </div>
        <button onClick={() => setOpen(!open)} className="text-right active:scale-95" aria-label="Score breakdown">
          <div className={cn("font-mono text-[26px] font-black leading-none", scoreTone(s.score))}>{s.score}<span className="text-[11px] font-semibold text-muted">/100</span></div>
          <div className="mt-0.5 text-[9px] text-muted">closed {timeAgo(closeAt)} · <span className="text-gold">1:{fmtNum(s.rr, 1)}</span></div>
        </button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel2"><div className={cn("h-full rounded-full", s.score >= 75 ? "bg-up" : s.score >= 60 ? "bg-accent" : "bg-gold")} style={{ width: `${s.score}%` }} /></div>
      {open && (
        <div className="fade-in mt-2 flex flex-col gap-1 rounded-xl bg-panel2 p-2.5 text-[11px]">
          {s.scoreParts.map((p) => (
            <div key={p.label} className="flex items-center justify-between gap-2">
              <span className="text-soft">{p.label}</span>
              <span className="flex items-center gap-2 font-mono"><span className="h-1 w-16 overflow-hidden rounded-full bg-black/40"><span className={cn("block h-full", p.pts < 0 ? "bg-down" : "bg-accent")} style={{ width: `${Math.max(0, Math.min(100, (p.pts / p.max) * 100))}%` }} /></span><b className={p.pts < 0 ? "text-down" : "text-white"}>{p.pts}</b><span className="text-muted">/{p.max}</span></span>
            </div>
          ))}
          {s.ofState === "n/a" && <div className="text-[10px] text-muted">No orderflow feed for this market (OKX / Yahoo candles carry no taker data) — score rescaled to 100.</div>}
        </div>
      )}
      <div className="mt-3 grid grid-cols-4 gap-1.5 font-mono text-[11px]">
        <Lvl label="Entry" v={fmtPrice(s.entry)} c="text-accent" />
        <Lvl label="SL" v={fmtPrice(s.sl, s.entry)} c="text-down" />
        <Lvl label="TP1" v={fmtPrice(s.tp1, s.entry)} c="text-up" />
        <Lvl label="TP2" v={fmtPrice(s.tp2, s.entry)} c="text-up" />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {s.strategies.map((id) => <Badge key={id} tone="accent">{STRATEGY_MAP[id]?.name ?? id}</Badge>)}
        {s.candlePatterns.slice(0, 2).map((p) => <Badge key={p} tone={buy ? "up" : "down"}>🕯 {p}</Badge>)}
        {s.chartPattern && <Badge tone="gold">◭ {s.chartPattern}</Badge>}
      </div>
      <div className="mt-2 text-[10px] leading-snug text-muted">
        {s.notes.join(" · ")}
        {units > 0 && <> · Size for {settings.riskPct}% of ${fmtNum(settings.balance, 0)} risk ≈ <b className="text-soft">{units >= 1 ? fmtNum(units, 2) : units.toPrecision(3)}</b> units</>}
      </div>
      <div className="mt-3 flex gap-2">
        <Btn className="flex-1" onClick={() => openOnChart(s)}>Open on chart</Btn>
        <Btn tone="ghost" onClick={copy}>Copy</Btn>
      </div>
    </Card>
  );
}

function Lvl({ label, v, c }: { label: string; v: string; c: string }) {
  return (
    <div className="rounded-lg bg-panel2 px-2 py-1.5">
      <div className="text-[9px] uppercase text-muted">{label}</div>
      <div className={cn("truncate font-semibold", c)}>{v}</div>
    </div>
  );
}

export { ErrorBox };
