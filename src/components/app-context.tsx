"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Costs, MarketItem, TF } from "@/lib/types";
import type { LiveSignal } from "@/lib/engine/signals";
import { GOLD_SYMBOL, INTRADAY_TFS, SCALP_TFS, classify, defaultCosts } from "@/lib/markets";

export type TabId = "signals" | "chart" | "heatmap" | "footprint" | "coinversa" | "backtest" | "tools";

export interface Settings {
  coinversaKey: string;
  costOverride: boolean;
  costs: Costs;
  scanMode: "both" | "scalping" | "intraday";
  cryptoCount: number;
  includeGold: boolean;
  includeForex: boolean;
  autoScan: boolean;
  balance: number;
  riskPct: number;
  /** a signal is shown only when its 0-100 score is at or above this */
  minScore: number;
  /** once a backtest exists, only combinations that passed it (> 50 % win rate + gates) */
  strict: boolean;
}

const DEFAULT_SETTINGS: Settings = {
  coinversaKey: "",
  costOverride: false,
  costs: { feePct: 0.04, spreadPct: 0.01, slipPct: 0.01 },
  scanMode: "both",
  cryptoCount: 10,
  includeGold: true,
  includeForex: true,
  autoScan: false,
  balance: 1000,
  riskPct: 1,
  minScore: 50,
  strict: true,
};

export interface ScanState {
  signals: LiveSignal[];
  errors: { symbol: string; tf: string; error: string }[];
  scannedAt: number | null;
  running: boolean;
  progress: number;
  total: number;
}

interface AppCtx {
  symbol: string;
  tf: TF;
  setSymbol: (s: string) => void;
  setTf: (t: TF) => void;
  tab: TabId;
  setTab: (t: TabId) => void;
  settings: Settings;
  updateSettings: (p: Partial<Settings>) => void;
  markets: MarketItem[];
  marketsLoading: boolean;
  marketsError: string | null;
  reloadMarkets: () => void;
  activeSignal: LiveSignal | null;
  openOnChart: (s: LiveSignal) => void;
  clearActiveSignal: () => void;
  scan: ScanState;
  runScan: () => Promise<void>;
  costsFor: (symbol: string) => Costs;
}

const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside provider");
  return c;
};

const LS = "signalpro.v1";

export function AppProvider({ children }: { children: ReactNode }) {
  const [symbol, setSymbolState] = useState("BTCUSDT");
  const [tf, setTfState] = useState<TF>("15m");
  const [tab, setTab] = useState<TabId>("signals");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);
  const [markets, setMarkets] = useState<MarketItem[]>([]);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [marketsError, setMarketsError] = useState<string | null>(null);
  const [activeSignal, setActiveSignal] = useState<LiveSignal | null>(null);
  const [scan, setScan] = useState<ScanState>({ signals: [], errors: [], scannedAt: null, running: false, progress: 0, total: 0 });
  const runningRef = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS);
      if (raw) {
        const j = JSON.parse(raw);
        if (j.symbol) setSymbolState(j.symbol);
        if (j.tf) setTfState(j.tf);
        if (j.settings) setSettings({ ...DEFAULT_SETTINGS, ...j.settings });
        if (j.tab) setTab(j.tab);
      }
    } catch { /* ignore corrupted storage */ }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(LS, JSON.stringify({ symbol, tf, settings, tab }));
  }, [symbol, tf, settings, tab, hydrated]);

  const loadMarkets = useCallback(async () => {
    setMarketsLoading(true);
    try {
      const res = await fetch("/api/markets", { cache: "no-store" });
      const j = await res.json();
      setMarkets(j.items ?? []);
      setMarketsError(j.cryptoError ?? null);
    } catch (e) {
      setMarketsError((e as Error).message);
    } finally {
      setMarketsLoading(false);
    }
  }, []);
  useEffect(() => {
    loadMarkets();
  }, [loadMarkets]);

  const costsFor = useCallback(
    (sym: string): Costs => (settings.costOverride ? settings.costs : defaultCosts(classify(sym))),
    [settings.costOverride, settings.costs],
  );

  const runScan = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    const crypto = markets.filter((m) => m.cls === "crypto").slice(0, settings.cryptoCount).map((m) => m.symbol);
    const syms = [...(crypto.length ? crypto : ["BTCUSDT", "ETHUSDT", "SOLUSDT"].slice(0, settings.cryptoCount))];
    if (settings.includeGold) syms.push(GOLD_SYMBOL);
    if (settings.includeForex) syms.push("EURUSD", "GBPUSD", "USDJPY", "AUDUSD");
    const tfs: TF[] = settings.scanMode === "scalping" ? SCALP_TFS : settings.scanMode === "intraday" ? INTRADAY_TFS : [...SCALP_TFS, ...INTRADAY_TFS];
    const items = syms.flatMap((s) => tfs.map((t) => ({ symbol: s, tf: t })));
    const chunks: typeof items[] = [];
    for (let i = 0; i < items.length; i += 9) chunks.push(items.slice(i, i + 9));
    setScan((p) => ({ ...p, running: true, progress: 0, total: items.length, errors: [] }));
    const found: LiveSignal[] = [];
    const errs: ScanState["errors"] = [];
    let done = 0;
    let ci = 0;
    const worker = async () => {
      while (ci < chunks.length) {
        const chunk = chunks[ci++];
        try {
          const res = await fetch("/api/scan", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ items: chunk, costs: settings.costOverride ? settings.costs : undefined, minScore: settings.minScore, strict: settings.strict }),
          });
          const j = await res.json();
          if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
          found.push(...(j.signals as LiveSignal[]));
          errs.push(...j.errors);
        } catch (e) {
          chunk.forEach((c) => errs.push({ symbol: c.symbol, tf: c.tf, error: (e as Error).message }));
        }
        done += chunk.length;
        setScan((p) => ({ ...p, progress: done }));
      }
    };
    await Promise.all([worker(), worker()]);
    setScan((p) => {
      const map = new Map<string, LiveSignal>();
      for (const s of p.signals) if (Date.now() - s.candleTime < 6 * 3600_000) map.set(s.key, s);
      for (const s of found) map.set(s.key, s);
      return { signals: [...map.values()].sort((a, b) => b.score - a.score || b.candleTime - a.candleTime), errors: errs, scannedAt: Date.now(), running: false, progress: items.length, total: items.length };
    });
    runningRef.current = false;
  }, [markets, settings]);

  // auto scan
  const runRef = useRef(runScan);
  runRef.current = runScan;
  useEffect(() => {
    if (!settings.autoScan || marketsLoading) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") runRef.current();
    }, 60_000);
    return () => clearInterval(t);
  }, [settings.autoScan, marketsLoading]);

  const value = useMemo<AppCtx>(
    () => ({
      symbol, tf,
      setSymbol: setSymbolState, setTf: setTfState,
      tab, setTab,
      settings,
      updateSettings: (p) => setSettings((s) => ({ ...s, ...p })),
      markets, marketsLoading, marketsError, reloadMarkets: loadMarkets,
      activeSignal,
      openOnChart: (s) => {
        setSymbolState(s.symbol);
        setTfState(s.tf);
        setActiveSignal(s);
        setTab("chart");
      },
      clearActiveSignal: () => setActiveSignal(null),
      scan, runScan, costsFor,
    }),
    [symbol, tf, tab, settings, markets, marketsLoading, marketsError, loadMarkets, activeSignal, scan, runScan, costsFor],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
