"use client";

import { useEffect, useState } from "react";
import { useApp } from "./app-context";
import { Badge, Btn, Card, Dot, ErrorBox, Loading, Notice, SectionTitle, Stat, cn, fmtNum, timeAgo } from "./ui";
import { useApi } from "@/lib/client/hooks";
import { classify, defaultCosts, fmtPrice } from "@/lib/markets";

interface Health { checkedAt: number; checks: { name: string; url: string; ok: boolean; status: number; ms: number; note: string }[] }

export default function ToolsView() {
  const { settings, updateSettings, symbol } = useApp();
  const health = useApi<Health>("/api/health/providers", { interval: 30000 });
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [ws, setWs] = useState<string>("not tested");
  const [calc, setCalc] = useState({ entry: "", sl: "" });
  const [journalForm, setJournalForm] = useState({ direction: "BUY", entry: "", exit: "", size: "", resultR: "", notes: "" });
  const [journalMsg, setJournalMsg] = useState("");
  const [journalBusy, setJournalBusy] = useState(false);
  const [newsForm, setNewsForm] = useState({ name: "", eventAt: "", symbols: "BTCUSDT,ETHUSDT", beforeMinutes: "15", afterMinutes: "15" });
  const [newsMsg, setNewsMsg] = useState("");
  const [newsBusy, setNewsBusy] = useState(false);
  const news = useApi<{ rows: { id: number; name: string; eventAt: string; symbols: string[]; beforeMinutes: number; afterMinutes: number }[] }>("/api/news-windows", { interval: 60000 });
  const journal = useApi<{ rows: { id: number; symbol: string; direction: string; entry: number; exit: number | null; resultR: number | null; notes: string; createdAt: string }[] }>("/api/journal", { interval: 60000 });
  const base = defaultCosts(classify(symbol));

  const testKey = async () => {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch("/api/coinversa?path=market/book/coverage", { headers: { "x-coinversa-key": settings.coinversaKey.trim() } });
      const j = await res.json();
      if (j.ok) setTest({ ok: true, text: `Key valid · tier ${j.meta?.tier ?? "?"} · ${j.meta?.remaining ?? "?"} req/min left · ${j.meta?.ms}ms` });
      else setTest({ ok: false, text: j.error ?? `HTTP ${j.status}` });
    } catch (e) {
      setTest({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const testWs = () => {
    setWs("connecting…");
    const hosts = ["wss://data-stream.binance.vision/ws/btcusdt@trade", "wss://stream.binance.com:9443/ws/btcusdt@trade"];
    const tryHost = (i: number) => {
      if (i >= hosts.length) { setWs("✕ Binance WebSocket unreachable (REST polling fallback is active)"); return; }
      let ok = false;
      const s = new WebSocket(hosts[i]);
      const to = setTimeout(() => { if (!ok) { s.close(); } }, 6000);
      s.onmessage = () => { if (!ok) { ok = true; setWs(`✓ Live — ${new URL(hosts[i]).host}`); clearTimeout(to); setTimeout(() => s.close(), 500); } };
      s.onerror = () => s.close();
      s.onclose = () => { clearTimeout(to); if (!ok) tryHost(i + 1); };
    };
    tryHost(0);
  };

  useEffect(() => { setTest(null); }, [settings.coinversaKey]);

  const e = parseFloat(calc.entry), sl = parseFloat(calc.sl);
  const risk$ = (settings.balance * settings.riskPct) / 100;
  const units = e && sl && e !== sl ? risk$ / Math.abs(e - sl) : 0;

  const num = (v: string) => (v === "" ? 0 : parseFloat(v) || 0);
  const field = "w-full rounded-lg border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent";

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="API Keys" sub="Direct in-app settings. No Render/backend account is needed." />
        <label className="mb-1 block text-[11px] text-soft">Coinversa Pulse API key <span className="text-muted">(cvsa_…)</span></label>
        <div className="flex gap-2">
          <input type={show ? "text" : "password"} value={settings.coinversaKey} onChange={(ev) => updateSettings({ coinversaKey: ev.target.value })} placeholder="cvsa_your_key_here" autoComplete="off" spellCheck={false} className={field} />
          <Btn tone="ghost" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</Btn>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Btn onClick={testKey} disabled={!settings.coinversaKey.trim() || testing}>{testing ? "Testing…" : "Test key"}</Btn>
          {settings.coinversaKey && <Btn tone="danger" onClick={() => updateSettings({ coinversaKey: "" })}>Remove</Btn>}
          {settings.coinversaKey && !settings.coinversaKey.trim().startsWith("cvsa_") && <Badge tone="gold">key should start with cvsa_</Badge>}
        </div>
        {test && <div className="mt-2"><Notice tone={test.ok ? "accent" : "down"}>{test.text}</Notice></div>}
        <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-muted">
          <li>Stored only in this browser (localStorage). Sent to this app’s server proxy per request as a header — never saved server-side or logged.</li>
          <li>Use a <b className="text-soft">read-only</b> key. Coinversa keys are analytics-only. SIGNAL PRO never needs exchange trading/withdrawal permissions — do not paste exchange secrets.</li>
          <li>Exchange market data (Binance Vision, OKX) and Yahoo Finance (FX/Gold) are public and need no key.</li>
          <li>Coinversa free tier: 30 req/min, 1,000/day. Liquidation-heatmap, risk and L4 whale endpoints need Pro — the app shows the tier limitation instead of faking data.</li>
        </ul>
      </Card>

      <Card>
        <SectionTitle title="API health monitor" sub="Live reachability and latency of every data provider" right={<Btn tone="ghost" onClick={health.reload}>{health.loading ? "…" : "Refresh"}</Btn>} />
        {health.loading && !health.data ? <Loading lines={4} /> : health.error ? <ErrorBox message={health.error} onRetry={health.reload} /> : (
          <div className="flex flex-col gap-1.5">
            {health.data?.checks.map((c) => (
              <div key={c.name} className="flex items-center justify-between rounded-xl bg-panel2 px-3 py-2">
                <div className="min-w-0"><div className="flex items-center gap-2 text-xs font-semibold text-white"><Dot tone={c.ok ? "up" : "down"} />{c.name}</div><div className="truncate text-[10px] text-muted">{c.url} · {c.note}</div></div>
                <div className={cn("font-mono text-xs", c.ok ? (c.ms < 600 ? "text-up" : "text-gold") : "text-down")}>{c.ok ? `${c.ms}ms` : c.status || "—"}</div>
              </div>
            ))}
            <div className="text-[10px] text-muted">Checked {timeAgo(health.data?.checkedAt)} · auto-refresh 30s. Geo-restricted hosts (e.g. api.binance.com 451) are skipped automatically via fallback chain.</div>
          </div>
        )}
        <div className="mt-3 flex items-center justify-between rounded-xl bg-panel2 px-3 py-2">
          <div><div className="text-xs font-semibold text-white">Browser WebSocket</div><div className="text-[10px] text-muted">{ws}</div></div>
          <Btn tone="ghost" onClick={testWs}>Test</Btn>
        </div>
      </Card>

      <Card>
        <SectionTitle title="Trading costs (backtest & signals)" sub={`Defaults for ${symbol}: fee ${base.feePct}%/side · spread ${base.spreadPct}% · slippage ${base.slipPct}%/side`} />
        <label className="mb-2 flex items-center justify-between text-xs text-soft">Override defaults
          <input type="checkbox" checked={settings.costOverride} onChange={(ev) => updateSettings({ costOverride: ev.target.checked, costs: settings.costOverride ? settings.costs : base })} className="h-4 w-4 accent-[#4f8cff]" />
        </label>
        <div className="grid grid-cols-3 gap-2">
          {(["feePct", "spreadPct", "slipPct"] as const).map((k) => (
            <div key={k}>
              <label className="mb-1 block text-[10px] uppercase text-muted">{k === "feePct" ? "Fee % / side" : k === "spreadPct" ? "Spread %" : "Slippage % / side"}</label>
              <input disabled={!settings.costOverride} type="number" step="0.001" value={settings.costs[k]} onChange={(ev) => updateSettings({ costs: { ...settings.costs, [k]: num(ev.target.value) } })} className={cn(field, !settings.costOverride && "opacity-50")} />
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title="Position size calculator" sub="Risk-based sizing. Informational only." />
        <div className="grid grid-cols-2 gap-2">
          <div><label className="mb-1 block text-[10px] uppercase text-muted">Balance ($)</label><input type="number" value={settings.balance} onChange={(ev) => updateSettings({ balance: num(ev.target.value) })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] uppercase text-muted">Risk per trade (%)</label><input type="number" step="0.1" value={settings.riskPct} onChange={(ev) => updateSettings({ riskPct: num(ev.target.value) })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] uppercase text-muted">Entry</label><input type="number" value={calc.entry} onChange={(ev) => setCalc({ ...calc, entry: ev.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] uppercase text-muted">Stop-loss</label><input type="number" value={calc.sl} onChange={(ev) => setCalc({ ...calc, sl: ev.target.value })} className={field} /></div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <Stat label="Risk $" value={fmtNum(risk$, 2)} tone="down" />
          <Stat label="Units" value={units ? (units >= 1 ? fmtNum(units, 3) : units.toPrecision(3)) : "–"} tone="accent" />
          <Stat label="Notional $" value={units && e ? fmtNum(units * e, 2) : "–"} sub={e ? fmtPrice(e) : undefined} />
        </div>
      </Card>

      <Card>
        <SectionTitle title="Manual trade journal" sub="Record trades yourself; SIGNAL PRO never places orders." right={<Btn tone="ghost" onClick={journal.reload}>Refresh</Btn>} />
        <div className="grid grid-cols-2 gap-2">
          <div><label className="mb-1 block text-[10px] text-muted">Direction</label><select value={journalForm.direction} onChange={(e) => setJournalForm({ ...journalForm, direction: e.target.value })} className={field}><option value="BUY">BUY</option><option value="SELL">SELL</option></select></div>
          <div><label className="mb-1 block text-[10px] text-muted">Entry</label><input type="number" value={journalForm.entry} onChange={(e) => setJournalForm({ ...journalForm, entry: e.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] text-muted">Exit (optional)</label><input type="number" value={journalForm.exit} onChange={(e) => setJournalForm({ ...journalForm, exit: e.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] text-muted">Size (optional)</label><input type="number" value={journalForm.size} onChange={(e) => setJournalForm({ ...journalForm, size: e.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] text-muted">Result (R, optional)</label><input type="number" step="0.1" value={journalForm.resultR} onChange={(e) => setJournalForm({ ...journalForm, resultR: e.target.value })} className={field} /></div>
          <div className="col-span-2"><label className="mb-1 block text-[10px] text-muted">Notes</label><input value={journalForm.notes} onChange={(e) => setJournalForm({ ...journalForm, notes: e.target.value })} maxLength={2000} placeholder="Reason, execution notes…" className={field} /></div>
        </div>
        <Btn disabled={journalBusy || !(Number(journalForm.entry) > 0)} onClick={async () => {
          setJournalBusy(true); setJournalMsg("");
          try {
            const r = await fetch("/api/journal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol, direction: journalForm.direction, entry: Number(journalForm.entry), exit: journalForm.exit ? Number(journalForm.exit) : null, size: journalForm.size ? Number(journalForm.size) : 0, resultR: journalForm.resultR ? Number(journalForm.resultR) : null, notes: journalForm.notes }) });
            const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Could not save journal entry");
            setJournalForm({ direction: "BUY", entry: "", exit: "", size: "", resultR: "", notes: "" }); setJournalMsg("Trade saved."); journal.reload();
          } catch (e) { setJournalMsg((e as Error).message); } finally { setJournalBusy(false); }
        }}>{journalBusy ? "Saving…" : `Save ${symbol} trade`}</Btn>
        {journalMsg && <p className="mt-1 text-[10px] text-soft">{journalMsg}</p>}
        <div className="mt-2 space-y-1">{(journal.data?.rows ?? []).slice(0, 8).map((r) => <div key={r.id} className="rounded-lg bg-panel2 px-2.5 py-2"><div className="flex justify-between text-[11px]"><b className="text-white">{r.direction} {r.symbol}</b><span className="text-muted">{new Date(r.createdAt).toLocaleDateString()}</span></div><div className="text-[10px] text-soft">Entry {r.entry}{r.exit ? ` · Exit ${r.exit}` : " · Open"}{r.resultR !== null ? ` · ${r.resultR.toFixed(2)}R` : ""}</div>{r.notes && <div className="text-[10px] text-muted">{r.notes}</div>}</div>)}</div>
      </Card>

      <Card>
        <SectionTitle title="Manual news blackout windows" sub="Add known high-impact event times yourself; no paid calendar or fabricated news feed." right={<Btn tone="ghost" onClick={news.reload}>Refresh</Btn>} />
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2"><label className="mb-1 block text-[10px] text-muted">Event name</label><input value={newsForm.name} onChange={(e) => setNewsForm({ ...newsForm, name: e.target.value })} placeholder="US CPI / FOMC / NFP" className={field} /></div>
          <div className="col-span-2"><label className="mb-1 block text-[10px] text-muted">Event date & time (your local time)</label><input type="datetime-local" value={newsForm.eventAt} onChange={(e) => setNewsForm({ ...newsForm, eventAt: e.target.value })} className={field} /></div>
          <div className="col-span-2"><label className="mb-1 block text-[10px] text-muted">Symbols (comma separated; * = all)</label><input value={newsForm.symbols} onChange={(e) => setNewsForm({ ...newsForm, symbols: e.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] text-muted">Before (minutes)</label><input type="number" value={newsForm.beforeMinutes} onChange={(e) => setNewsForm({ ...newsForm, beforeMinutes: e.target.value })} className={field} /></div>
          <div><label className="mb-1 block text-[10px] text-muted">After (minutes)</label><input type="number" value={newsForm.afterMinutes} onChange={(e) => setNewsForm({ ...newsForm, afterMinutes: e.target.value })} className={field} /></div>
        </div>
        <Btn disabled={newsBusy || !newsForm.name.trim() || !newsForm.eventAt} onClick={async () => {
          setNewsBusy(true); setNewsMsg("");
          try {
            const symbols = newsForm.symbols.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
            const r = await fetch("/api/news-windows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: newsForm.name, eventAt: new Date(newsForm.eventAt).toISOString(), symbols, beforeMinutes: Number(newsForm.beforeMinutes), afterMinutes: Number(newsForm.afterMinutes) }) });
            const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Could not save event");
            setNewsMsg("News blackout saved. Matching signals will be paused during its window."); setNewsForm({ ...newsForm, name: "", eventAt: "" }); news.reload();
          } catch (e) { setNewsMsg((e as Error).message); } finally { setNewsBusy(false); }
        }}>{newsBusy ? "Saving…" : "Add blackout"}</Btn>
        {newsMsg && <p className="mt-1 text-[10px] text-soft">{newsMsg}</p>}
        <div className="mt-2 space-y-1">{(news.data?.rows ?? []).filter((x) => new Date(x.eventAt).getTime() > Date.now() - (x.afterMinutes + 30) * 60000).slice(0, 6).map((x) => <div key={x.id} className="rounded-lg bg-panel2 px-2.5 py-2 text-[10px]"><b className="text-white">{x.name}</b><div className="text-muted">{new Date(x.eventAt).toLocaleString()} · {x.symbols.join(", ")} · −{x.beforeMinutes}/+{x.afterMinutes}m</div></div>)}</div>
      </Card>

      <Card>
        <SectionTitle title="Data coverage & provider limitations" />
        <div className="flex flex-col gap-1.5 text-[11px]">
          {[
            ["Crypto candles / live", "Binance Vision → OKX (REST + WebSocket)", "up"],
            ["Gold (XAUUSD)", "Yahoo Finance COMEX gold futures (GC=F). Spot-OTC quote differs slightly. Liquidity proxy: PAXG/USDT.", "gold"],
            ["Forex (28 pairs)", "Yahoo Finance spot FX. Volume = 0 (VWAP is time-weighted); no order book — OTC market.", "gold"],
            ["Liquidity heatmap & whales", "Crypto spot books (+ PAXG for gold). Not available for Forex.", "gold"],
            ["Orderflow", "Candle delta / CVD / absorption = Binance taker-buy volume (crypto only, backtested). Live tape + big orders = public order book, live only. Gold / forex: no taker data.", "accent"],
            ["Liquidation heatmap", "Model from candles + real OKX liquidation events. Not exchange-reported clusters.", "gold"],
            ["Coinversa", "Hyperliquid data; endpoint access depends on your key tier.", "accent"],
            ["1m history", "Limited to ~1,500 bars (≈25h crypto, 7 days FX). Small samples are flagged in backtests.", "gold"],
          ].map(([a, b, t]) => (
            <div key={a} className="flex gap-2 rounded-lg bg-panel2 px-2.5 py-2"><Badge tone={t as "up" | "gold" | "accent"} className="shrink-0 self-start">{a}</Badge><span className="leading-snug text-muted">{b}</span></div>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title="About & disclaimer" />
        <p className="text-[11px] leading-relaxed text-muted">SIGNAL PRO VIP is an analysis tool. It generates signals only — <b className="text-soft">no automatic trading</b>. Backtests are historical simulations with modelled costs; they do not guarantee future results and no profit is promised. Accuracy depends on out-of-sample validation; strategies that fail the gates are disabled automatically. No fake or simulated market data is used anywhere — if a feed fails you see an error state.</p>
        <p className="mt-2 text-[10px] text-muted">Android: open in Chrome → ⋮ → “Add to Home screen” for a full-screen app experience. See README.md for installation and deployment.</p>
      </Card>
    </div>
  );
}
