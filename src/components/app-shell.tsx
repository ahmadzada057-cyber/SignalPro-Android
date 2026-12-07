"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/client/hooks";
import { AppProvider, useApp, type TabId } from "./app-context";
import { Badge, Loading, cn, fmtCompact } from "./ui";
import SignalsView from "./signals-view";
import HeatmapView from "./heatmap-view";
import FootprintView from "./footprint-view";
import CoinversaView from "./coinversa-view";
import BacktestView from "./backtest-view";
import ToolsView from "./tools-view";
import { displaySymbol, fmtPrice } from "@/lib/markets";

const ChartView = dynamic(() => import("./chart-view"), { ssr: false, loading: () => <Loading label="Loading chart engine…" /> });

const ICONS: Record<TabId, string> = {
  signals: "M13 2 4 14h7l-1 8 9-12h-7z",
  chart: "M3 3v18h18M7 15l4-5 3 3 5-7",
  heatmap: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  footprint: "M4 5h16M4 9h10M4 13h16M4 17h12M4 21h8",
  coinversa: "M2 12h4l3-8 4 16 3-8h6",
  backtest: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3",
  tools: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1",
};
const TABS: { id: TabId; label: string }[] = [
  { id: "signals", label: "Signals" }, { id: "chart", label: "Chart" }, { id: "heatmap", label: "Heatmap" }, { id: "footprint", label: "Flow" },
  { id: "coinversa", label: "Coinversa" }, { id: "backtest", label: "Backtest" }, { id: "tools", label: "Tools" },
];

function Shell() {
  const { tab, setTab, symbol, setSymbol, markets, marketsLoading, scan } = useApp();
  const [picker, setPicker] = useState(false);
  const item = markets.find((m) => m.symbol === symbol);
  return (
    <div className="mx-auto flex h-dvh max-w-3xl flex-col bg-bg">
      <header className="flex items-center justify-between gap-2 border-b border-line bg-panel/90 px-3 pb-2 pt-[max(8px,env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-[#8b5cf6] text-sm font-black text-white">⚡</div>
          <div className="leading-tight"><div className="text-[13px] font-extrabold tracking-wider text-white">SIGNAL PRO</div><div className="text-[9px] font-semibold tracking-[0.25em] text-gold">VIP</div></div>
        </div>
        <NotificationBell />
        <button onClick={() => setPicker(true)} className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-panel2 px-3 py-1.5 active:scale-95">
          <span className="truncate text-[13px] font-bold text-white">{displaySymbol(symbol)}</span>
          {item?.price !== undefined && <span className="font-mono text-[11px] text-soft">{fmtPrice(item.price, item.price)}</span>}
          {item?.change !== undefined && <span className={cn("font-mono text-[10px]", item.change >= 0 ? "text-up" : "text-down")}>{item.change >= 0 ? "+" : ""}{item.change.toFixed(2)}%</span>}
          <span className="text-muted">▾</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto overflow-x-hidden px-3 pb-6 pt-3">
        <div key={tab} className="fade-in">
          {tab === "signals" && <SignalsView />}
          {tab === "chart" && <ChartView />}
          {tab === "heatmap" && <HeatmapView />}
          {tab === "footprint" && <FootprintView />}
          {tab === "coinversa" && <CoinversaView />}
          {tab === "backtest" && <BacktestView />}
          {tab === "tools" && <ToolsView />}
        </div>
      </main>

      <nav className="safe-bottom grid grid-cols-7 border-t border-line bg-panel/95 backdrop-blur">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={cn("relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition active:scale-95", tab === t.id ? "text-accent" : "text-muted")}>
            {tab === t.id && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-accent" />}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[t.id]} /></svg>
            {t.label}
            {t.id === "signals" && scan.signals.length > 0 && <span className="absolute right-3 top-1 rounded-full bg-up px-1 text-[8px] font-bold leading-3 text-black">{scan.signals.length}</span>}
          </button>
        ))}
      </nav>
      {picker && <Picker onClose={() => setPicker(false)} loading={marketsLoading} onPick={(s) => { setSymbol(s); setPicker(false); }} />}
    </div>
  );
}

type NoticeRow = { id: number; title: string; body: string; readAt: string | null; createdAt: string };
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const notices = useApi<{ rows: NoticeRow[]; unread: number }>("/api/notifications", { interval: 30000 });
  const markRead = async (id?: number) => {
    await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(id ? { id } : { all: true }) });
    notices.reload();
  };
  return <div className="relative">
    <button onClick={() => setOpen((v) => !v)} aria-label="Notifications" className="relative rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white">♢
      {!!notices.data?.unread && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-down px-1 text-[9px] font-bold text-white">{notices.data.unread}</span>}
    </button>
    {open && <div className="absolute right-0 top-11 z-[80] w-[min(88vw,360px)] rounded-xl border border-line bg-panel p-2 shadow-2xl">
      <div className="mb-2 flex items-center justify-between px-1"><b className="text-xs text-white">In-app alerts</b><button onClick={() => markRead()} className="text-[10px] text-accent">Mark all read</button></div>
      <div className="max-h-[55dvh] space-y-1 overflow-y-auto">
        {(notices.data?.rows ?? []).length ? notices.data!.rows.map((n) => <button key={n.id} onClick={() => markRead(n.id)} className={`block w-full rounded-lg p-2 text-left ${n.readAt ? "bg-panel2/50" : "bg-accent/10"}`}>
          <div className="text-[11px] font-semibold text-white">{n.title}</div><div className="mt-0.5 text-[10px] leading-relaxed text-soft">{n.body}</div><div className="mt-1 text-[9px] text-muted">{new Date(n.createdAt).toLocaleString()}</div>
        </button>) : <div className="p-5 text-center text-xs text-muted">No alerts yet. New signals will appear here.</div>}
      </div>
    </div>}
  </div>;
}

function Picker({ onClose, onPick, loading }: { onClose: () => void; onPick: (s: string) => void; loading: boolean }) {
  const { markets, marketsError, reloadMarkets } = useApp();
  const [q, setQ] = useState("");
  const [cls, setCls] = useState<"all" | "crypto" | "gold" | "forex">("all");
  const list = useMemo(() => {
    const s = q.trim().toUpperCase().replace("/", "");
    return markets.filter((m) => (cls === "all" || m.cls === cls) && (!s || m.symbol.includes(s))).slice(0, 150);
  }, [markets, q, cls]);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="fade-in flex max-h-[82dvh] w-full max-w-3xl flex-col rounded-t-3xl border border-line bg-panel p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search BTC, ETH, XAUUSD, EURUSD…" className="mb-2 rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm text-white outline-none focus:border-accent" />
        <div className="mb-2 flex gap-1.5">
          {(["all", "crypto", "gold", "forex"] as const).map((c) => (
            <button key={c} onClick={() => setCls(c)} className={cn("rounded-lg border px-3 py-1 text-[11px] font-semibold capitalize", cls === c ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-panel2 text-muted")}>{c}</button>
          ))}
        </div>
        {marketsError && <div className="mb-2 rounded-lg border border-gold/30 bg-gold/8 p-2 text-[11px] text-gold">Crypto list unavailable: {marketsError} <button onClick={reloadMarkets} className="ml-1 underline">retry</button></div>}
        <div className="flex-1 overflow-y-auto">
          {loading && !markets.length ? <Loading label="Loading markets…" lines={4} /> : list.length === 0 ? <div className="py-8 text-center text-xs text-muted">No markets match.</div> : list.map((m) => (
            <button key={m.symbol} onClick={() => onPick(m.symbol)} className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left active:bg-panel2">
              <div className="flex items-center gap-2"><span className="text-[13px] font-semibold text-white">{displaySymbol(m.symbol)}</span><Badge tone={m.cls === "crypto" ? "accent" : m.cls === "gold" ? "gold" : "up"}>{m.cls}</Badge></div>
              <div className="text-right font-mono text-[11px]">{m.price !== undefined ? <><div className="text-soft">{fmtPrice(m.price, m.price)}</div><div className={m.change! >= 0 ? "text-up" : "text-down"}>{m.change! >= 0 ? "+" : ""}{m.change!.toFixed(2)}% · ${fmtCompact(m.quoteVolume)}</div></> : <span className="text-muted">live</span>}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function AppShell() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
