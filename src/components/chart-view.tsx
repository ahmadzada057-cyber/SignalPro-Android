"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType, CrosshairMode, LineStyle, createChart, createSeriesMarkers, CandlestickSeries, HistogramSeries, LineSeries,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type IPriceLine, type Logical, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { useApp } from "./app-context";
import { Badge, Card, Chip, Dot, ErrorBox, Loading, SectionTitle, cn, fmtCompact, timeAgo } from "./ui";
import { useCandles, useOrderBookFeed } from "@/lib/client/hooks";
import { TIMEFRAMES, classify, displaySymbol, fmtPrice, tfMs } from "@/lib/markets";
import type { Candle, TF } from "@/lib/types";
import { atr as atrFn, bollinger, ema, lastValid, macd as macdFn, rsi as rsiFn, volumeProfile, vwap as vwapFn } from "@/lib/engine/indicators";
import { scanPatterns, type CandlePattern } from "@/lib/engine/candlePatterns";
import { analyzeSMC, type SMC } from "@/lib/engine/smc";
import { detectChartPatterns, type ChartPattern } from "@/lib/engine/chartPatterns";
import { orderflowSeries, type OFSeries } from "@/lib/engine/orderflow";

const C = { up: "#26a69a", down: "#ef5350", gold: "#f2b84b", accent: "#2962ff", purple: "#b784ff", white: "#d1d4dc", muted: "#787b86" };
const TV_BG = "#131722";

interface Toggles {
  ema9: boolean; ema20: boolean; ema50: boolean; ema200: boolean; vwap: boolean; bb: boolean; vol: boolean; vp: boolean;
  rsi: boolean; macd: boolean; atr: boolean; sr: boolean; fib: boolean; smc: boolean; pat: boolean; candle: boolean; whale: boolean;
  of: boolean; big: boolean;
}
const DEFAULT_TOGGLES: Toggles = {
  ema9: false, ema20: true, ema50: true, ema200: true, vwap: false, bb: false, vol: true, vp: false,
  rsi: false, macd: false, atr: false, sr: true, fib: false, smc: true, pat: true, candle: true, whale: true,
  of: true, big: true,
};
const TOGGLE_LABELS: [keyof Toggles, string][] = [
  ["ema9", "EMA 9"], ["ema20", "EMA 20"], ["ema50", "EMA 50"], ["ema200", "EMA 200"], ["vwap", "VWAP"], ["bb", "BB"], ["vol", "Volume"], ["vp", "Vol Profile"],
  ["rsi", "RSI"], ["macd", "MACD"], ["atr", "ATR"], ["sr", "S/R"], ["fib", "Fib"], ["smc", "SMC"], ["pat", "Patterns"], ["candle", "Engulfing"], ["of", "Orderflow"], ["big", "Big orders"], ["whale", "Whale walls"],
];

type Tool = "cursor" | "trend" | "ray" | "hline" | "rect" | "fib";
interface DPt { t: number; p: number }
interface Drawing { id: number; type: Exclude<Tool, "cursor">; a: DPt; b?: DPt }
const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: "cursor", label: "Cursor", icon: "✥" }, { id: "trend", label: "Trend", icon: "╱" }, { id: "ray", label: "Ray", icon: "↗" },
  { id: "hline", label: "H-Line", icon: "─" }, { id: "rect", label: "Zone", icon: "▭" }, { id: "fib", label: "Fib", icon: "φ" },
];
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

const ts = (t: number) => (t / 1000) as UTCTimestamp;
const SHORT: Record<string, string> = { "Bullish Engulfing": "Bull Eng", "Bearish Engulfing": "Bear Eng" };

interface Analysis { atr: number[]; smc: SMC; cps: CandlePattern[]; pats: ChartPattern[]; lastATR: number; of: OFSeries }

export default function ChartView() {
  const { symbol, tf, setTf, activeSignal, clearActiveSignal } = useApp();
  const { candles, loading, error, source, live, lastTick, reload, loadOlder, loadingOlder } = useCandles(symbol, tf, 1000);
  const [toggles, setToggles] = useState<Toggles>(DEFAULT_TOGGLES);
  const [tool, setTool] = useState<Tool>("cursor");
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [fs, setFs] = useState(false);
  const [mode, setMode] = useState<"pro" | "tv">("pro");
  const [legend, setLegend] = useState<{ o: number; h: number; l: number; c: number; v: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeries = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const ind = useRef<Map<string, ISeriesApi<SeriesType>>>(new Map());
  const priceLines = useRef<IPriceLine[]>([]);
  const prev = useRef<{ key: string; firstT: number; len: number } | null>(null);
  const dirty = useRef(true);
  const pending = useRef<DPt | null>(null);
  const hover = useRef<DPt | null>(null);
  const loadOlderRef = useRef(loadOlder);
  loadOlderRef.current = loadOlder;

  // restore toggles
  useEffect(() => {
    try {
      const s = localStorage.getItem("signalpro.chart.toggles");
      if (s) setToggles({ ...DEFAULT_TOGGLES, ...JSON.parse(s) });
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    localStorage.setItem("signalpro.chart.toggles", JSON.stringify(toggles));
    dirty.current = true;
  }, [toggles]);
  // drawings per symbol
  useEffect(() => {
    try {
      const s = localStorage.getItem(`signalpro.draw.${symbol}`);
      setDrawings(s ? JSON.parse(s) : []);
    } catch { setDrawings([]); }
    pending.current = null;
  }, [symbol]);
  useEffect(() => {
    localStorage.setItem(`signalpro.draw.${symbol}`, JSON.stringify(drawings));
    dirty.current = true;
  }, [drawings, symbol]);

  const ms = tfMs(tf);
  const closedLen = candles.length && candles[candles.length - 1].t + ms > Date.now() ? candles.length - 1 : candles.length;
  const firstT = candles[0]?.t ?? 0;
  const lastClosedT = candles[closedLen - 1]?.t ?? 0;
  const analysis = useMemo<Analysis | null>(() => {
    if (closedLen < 60) return null;
    const closed = candles.slice(0, closedLen);
    const atr = atrFn(closed, 14);
    return {
      atr, smc: analyzeSMC(closed, atr, 3), cps: scanPatterns(closed, Math.max(5, closedLen - 400)),
      pats: detectChartPatterns(closed), lastATR: lastValid(atr), of: orderflowSeries(closed),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedLen, firstT, lastClosedT, symbol, tf]);

  const indData = useMemo(() => {
    const close = candles.map((c) => c.c);
    const bb = bollinger(close, 20, 2);
    const m = macdFn(close);
    return {
      ema9: ema(close, 9), ema20: ema(close, 20), ema50: ema(close, 50), ema200: ema(close, 200), vwap: vwapFn(candles, ms),
      bbUp: bb.up, bbMid: bb.mid, bbLo: bb.lo, rsi: rsiFn(close, 14), macd: m.line, sig: m.signal, hist: m.hist, atr: atrFn(candles, 14), of: orderflowSeries(candles),
    };
  }, [candles, ms]);

  const whale = useOrderBookFeed(symbol, 6000, (toggles.whale || toggles.big) && classify(symbol) !== "forex");
  // big prints ("bubbles"): the trade tape is polled, so keep the large aggressive prints we have seen
  const bigPrints = useRef<{ t: number; price: number; quote: number; side: "buy" | "sell" }[]>([]);
  const bigKey = useRef("");
  useEffect(() => {
    if (bigKey.current !== symbol) { bigKey.current = symbol; bigPrints.current = []; }
    const tr = whale.feed?.trades;
    if (!tr || !tr.length) return;
    const q = tr.map((x) => x.quote).sort((a, b) => a - b);
    const thr = Math.max(q[Math.floor(q.length * 0.97)] ?? 0, classify(symbol) === "crypto" ? 20_000 : 40_000);
    const seen = new Set(bigPrints.current.map((x) => `${x.t}|${x.price}|${x.quote}`));
    for (const x of tr) if (x.quote >= thr && !seen.has(`${x.t}|${x.price}|${x.quote}`)) bigPrints.current.push({ t: x.t, price: x.price, quote: x.quote, side: x.side });
    bigPrints.current = bigPrints.current.slice(-250);
    dirty.current = true;
  }, [whale.feed, symbol]);

  // ---------------------------------------------------------------- state mirror for the draw loop
  const mirror = useRef({ candles, analysis, toggles, drawings, tool, whale: whale.feed?.walls ?? [], prints: bigPrints.current, tf, symbol });
  mirror.current = { candles, analysis, toggles, drawings, tool, whale: whale.feed?.walls ?? [], prints: bigPrints.current, tf, symbol };

  // ---------------------------------------------------------------- chart creation
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: TV_BG }, textColor: "#787b86", fontSize: 11, fontFamily: "-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif", panes: { separatorColor: "#2a2e39", enableResize: true } },
      grid: { vertLines: { color: "#1e222d" }, horzLines: { color: "#1e222d" } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#758696", style: LineStyle.Dashed, width: 1, labelBackgroundColor: "#363a45" }, horzLine: { color: "#758696", style: LineStyle.Dashed, width: 1, labelBackgroundColor: "#363a45" } },
      rightPriceScale: { borderColor: "#2a2e39", scaleMargins: { top: 0.06, bottom: 0.2 } },
      timeScale: { borderColor: "#2a2e39", timeVisible: true, secondsVisible: false, rightOffset: 10, barSpacing: 8, minBarSpacing: 1.5 },
      handleScale: { axisPressedMouseMove: true, pinch: true, mouseWheel: true },
      handleScroll: { pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const cs = chart.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down,
      priceLineColor: "#787b86", priceLineStyle: LineStyle.Dotted,
    });
    const vs = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "vol", priceLineVisible: false, lastValueVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chartRef.current = chart;
    candleSeries.current = cs;
    volSeries.current = vs;
    markersRef.current = createSeriesMarkers(cs, []);
    prev.current = null;

    chart.subscribeCrosshairMove((p) => {
      const d = p.seriesData.get(cs) as { open: number; high: number; low: number; close: number } | undefined;
      const vd = p.seriesData.get(vs) as { value: number } | undefined;
      if (d) setLegend({ o: d.open, h: d.high, l: d.low, c: d.close, v: vd?.value ?? 0 });
      else setLegend(null);
      dirty.current = true;
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      dirty.current = true;
      if (r && r.from < 30) loadOlderRef.current();
    });

    let raf = 0;
    let lastSig = "";
    const loop = () => {
      const cv = canvasRef.current;
      if (cv && chartRef.current && candleSeries.current) {
        const r = chart.timeScale().getVisibleLogicalRange();
        const sig = `${r ? r.from.toFixed(2) + r.to.toFixed(2) : ""}|${cv.clientWidth}x${cv.clientHeight}|${cs.priceToCoordinate(mirror.current.candles[mirror.current.candles.length - 1]?.c ?? 0)}|${cs.coordinateToPrice(0)}|${cs.coordinateToPrice(300)}|${mirror.current.candles.length}`;
        if (sig !== lastSig || dirty.current) {
          lastSig = sig;
          dirty.current = false;
          drawOverlay(cv, chart, cs, mirror.current, pending.current, hover.current);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      chart.remove();
      chartRef.current = null;
      candleSeries.current = null;
      volSeries.current = null;
      markersRef.current = null;
      ind.current = new Map();
      priceLines.current = [];
    };
  }, []);

  // ---------------------------------------------------------------- indicator series (rebuild on toggle change)
  const indKey = `${toggles.ema9}${toggles.ema20}${toggles.ema50}${toggles.ema200}${toggles.vwap}${toggles.bb}${toggles.rsi}${toggles.macd}${toggles.atr}${toggles.of}`;
  const dataRef = useRef(indData);
  dataRef.current = indData;
  const candlesRef = useRef(candles);
  candlesRef.current = candles;
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of ind.current.values()) chart.removeSeries(s);
    ind.current = new Map();
    const t = mirror.current.toggles;
    const mk = (id: string, color: string, pane: number, opts: Record<string, unknown> = {}) => {
      const s = chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...opts }, pane);
      ind.current.set(id, s as ISeriesApi<SeriesType>);
      return s;
    };
    if (t.ema9) mk("ema9", C.gold, 0);
    if (t.ema20) mk("ema20", C.accent, 0);
    if (t.ema50) mk("ema50", C.purple, 0);
    if (t.ema200) mk("ema200", C.white, 0, { lineWidth: 2 });
    if (t.vwap) mk("vwap", "#2dd4ff", 0, { lineStyle: LineStyle.Dashed });
    if (t.bb) { mk("bbUp", "#4f8cff88", 0); mk("bbMid", "#4f8cff55", 0, { lineStyle: LineStyle.Dotted }); mk("bbLo", "#4f8cff88", 0); }
    let pane = 1;
    if (t.rsi) {
      const s = mk("rsi", "#b784ff", pane, { lastValueVisible: true });
      s.createPriceLine({ price: 70, color: "#ff4d6a66", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
      s.createPriceLine({ price: 30, color: "#16d39a66", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
      pane++;
    }
    if (t.macd) {
      const hs = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      ind.current.set("hist", hs as ISeriesApi<SeriesType>);
      mk("macd", "#4f8cff", pane);
      mk("sig", "#f2b84b", pane);
      pane++;
    }
    if (t.atr) { mk("atr", "#2dd4ff", pane, { lastValueVisible: true }); pane++; }
    if (t.of) {
      const ds = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "volume" } }, pane);
      ind.current.set("delta", ds as ISeriesApi<SeriesType>);
      pane++;
      mk("cvd", "#2dd4ff", pane, { lastValueVisible: true, lineWidth: 2 });
      pane++;
    }
    chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 4.2 : 1.1));
    fillAll();
    dirty.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indKey]);

  const pts = (arr: number[], c: Candle[], from = 0) => {
    const out: { time: UTCTimestamp; value: number }[] = [];
    for (let i = from; i < c.length; i++) if (arr[i] === arr[i] && isFinite(arr[i])) out.push({ time: ts(c[i].t), value: arr[i] });
    return out;
  };
  const fillAll = () => {
    const c = candlesRef.current;
    const d = dataRef.current;
    const map: Record<string, number[]> = { ema9: d.ema9, ema20: d.ema20, ema50: d.ema50, ema200: d.ema200, vwap: d.vwap, bbUp: d.bbUp, bbMid: d.bbMid, bbLo: d.bbLo, rsi: d.rsi, macd: d.macd, sig: d.sig, atr: d.atr, cvd: d.of.cvd };
    for (const [id, s] of ind.current) {
      if (id === "delta") {
        (s as ISeriesApi<"Histogram">).setData(c.map((x, i) => ({ time: ts(x.t), value: d.of.delta[i], color: d.of.delta[i] >= 0 ? "#26a69acc" : "#ef5350cc" })).filter((x) => x.value === x.value));
      } else if (id === "hist") {
        (s as ISeriesApi<"Histogram">).setData(c.map((x, i) => ({ time: ts(x.t), value: d.hist[i], color: d.hist[i] >= 0 ? "#16d39a99" : "#ff4d6a99" })).filter((x) => x.value === x.value));
      } else if (map[id]) (s as ISeriesApi<"Line">).setData(pts(map[id], c));
    }
  };
  const updateLast = () => {
    const c = candlesRef.current;
    const d = dataRef.current;
    const i = c.length - 1;
    const map: Record<string, number[]> = { ema9: d.ema9, ema20: d.ema20, ema50: d.ema50, ema200: d.ema200, vwap: d.vwap, bbUp: d.bbUp, bbMid: d.bbMid, bbLo: d.bbLo, rsi: d.rsi, macd: d.macd, sig: d.sig, atr: d.atr, cvd: d.of.cvd };
    for (const [id, s] of ind.current) {
      if (id === "delta") {
        if (d.of.delta[i] === d.of.delta[i]) (s as ISeriesApi<"Histogram">).update({ time: ts(c[i].t), value: d.of.delta[i], color: d.of.delta[i] >= 0 ? "#26a69acc" : "#ef5350cc" });
      } else if (id === "hist") {
        if (d.hist[i] === d.hist[i]) (s as ISeriesApi<"Histogram">).update({ time: ts(c[i].t), value: d.hist[i], color: d.hist[i] >= 0 ? "#16d39a99" : "#ff4d6a99" });
      } else if (map[id] && map[id][i] === map[id][i]) (s as ISeriesApi<"Line">).update({ time: ts(c[i].t), value: map[id][i] });
    }
  };

  // ---------------------------------------------------------------- data feed into series
  useEffect(() => {
    const cs = candleSeries.current;
    const vs = volSeries.current;
    const chart = chartRef.current;
    if (!cs || !vs || !chart) return;
    if (!candles.length) {
      cs.setData([]);
      vs.setData([]);
      prev.current = null;
      return;
    }
    const key = `${symbol}|${tf}`;
    const p = prev.current;
    const bar = (c: Candle) => ({ time: ts(c.t), open: c.o, high: c.h, low: c.l, close: c.c });
    const volBar = (c: Candle) => ({ time: ts(c.t), value: c.v, color: c.c >= c.o ? "#26a69a55" : "#ef535055" });
    const full = () => {
      cs.setData(candles.map(bar));
      vs.setData(toggles.vol ? candles.map(volBar) : []);
      fillAll();
    };
    if (!p || p.key !== key) {
      full();
      const n = candles.length;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 10 } as { from: Logical; to: Logical });
    } else if (candles[0].t < p.firstT) {
      const added = candles.filter((c) => c.t < p.firstT).length;
      const r = chart.timeScale().getVisibleLogicalRange();
      full();
      if (r) chart.timeScale().setVisibleLogicalRange({ from: (r.from + added) as Logical, to: (r.to + added) as Logical });
    } else if (candles.length - p.len > 1 || candles.length < p.len) {
      full();
    } else {
      const last = candles[candles.length - 1];
      cs.update(bar(last));
      if (toggles.vol) vs.update(volBar(last));
      updateLast();
    }
    prev.current = { key, firstT: candles[0].t, len: candles.length };
    dirty.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, symbol, tf]);

  useEffect(() => {
    const vs = volSeries.current;
    if (!vs) return;
    vs.setData(toggles.vol ? candles.map((c) => ({ time: ts(c.t), value: c.v, color: c.c >= c.o ? "#26a69a55" : "#ef535055" })) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggles.vol]);

  // markers: engulfing (the only candle pattern kept) + orderflow absorption
  useEffect(() => {
    const m = markersRef.current;
    if (!m) return;
    if (!analysis) { m.setMarkers([]); return; }
    const mk: SeriesMarker<Time>[] = [];
    if (toggles.candle) {
      for (const p of analysis.cps.slice(-30)) {
        mk.push({
          time: ts(p.t), position: p.dir === "SELL" ? "aboveBar" : "belowBar", color: p.dir === "BUY" ? C.up : C.down,
          shape: p.dir === "BUY" ? "arrowUp" : "arrowDown", text: SHORT[p.name] ?? p.name, size: 1,
        });
      }
    }
    if (toggles.of && analysis.of.has) {
      const cc = candlesRef.current;
      for (let i = Math.max(0, analysis.of.absorb.length - 300); i < analysis.of.absorb.length; i++) {
        const a2 = analysis.of.absorb[i];
        if (!a2 || !cc[i]) continue;
        mk.push({ time: ts(cc[i].t), position: a2 === 1 ? "belowBar" : "aboveBar", color: "#2dd4ff", shape: "circle", text: "ABS", size: 0.6 });
      }
    }
    mk.sort((a, b) => (a.time as number) - (b.time as number));
    // lightweight-charts needs unique, ascending times per marker list entry order only — duplicates are allowed
    m.setMarkers(mk);
  }, [analysis, toggles.candle, toggles.of]);

  // signal levels as native price lines
  useEffect(() => {
    const cs = candleSeries.current;
    if (!cs) return;
    for (const l of priceLines.current) cs.removePriceLine(l);
    priceLines.current = [];
    if (activeSignal && activeSignal.symbol === symbol && activeSignal.tf === tf) {
      const s = activeSignal;
      const add = (price: number, color: string, title: string, style: LineStyle = LineStyle.Dashed) =>
        priceLines.current.push(cs.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
      add(s.entry, C.accent, `${s.dir} ENTRY`, LineStyle.Solid);
      add(s.sl, C.down, "SL");
      add(s.tp1, "#5be3b9", "TP1");
      add(s.tp2, C.up, "TP2");
    }
  }, [activeSignal, symbol, tf, candles.length > 0]);

  // fullscreen
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFs(false); };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFs = () => {
    if (!fs) {
      setFs(true);
      wrapRef.current?.requestFullscreen?.().catch(() => { /* CSS fullscreen fallback is already active */ });
    } else {
      setFs(false);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined);
    }
  };
  useEffect(() => { dirty.current = true; }, [fs]);

  // ---------------------------------------------------------------- drawing interaction
  const idxToT = useCallback((idx: number) => {
    const c = candlesRef.current;
    const n = c.length;
    if (!n) return Date.now();
    if (idx >= n - 1) return c[n - 1].t + (idx - (n - 1)) * ms;
    if (idx <= 0) return c[0].t + idx * ms;
    const i = Math.floor(idx);
    return c[i].t + (c[i + 1].t - c[i].t) * (idx - i);
  }, [ms]);

  const evPoint = (e: React.PointerEvent<HTMLCanvasElement>): DPt | null => {
    const chart = chartRef.current;
    const cs = candleSeries.current;
    const cv = canvasRef.current;
    if (!chart || !cs || !cv) return null;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const li = chart.timeScale().coordinateToLogical(x);
    const price = cs.coordinateToPrice(y);
    if (li === null || price === null) return null;
    return { t: idxToT(li as number), p: price as number };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === "cursor") return;
    const pt = evPoint(e);
    if (!pt) return;
    if (tool === "hline") {
      setDrawings((d) => [...d, { id: Date.now(), type: "hline", a: pt }]);
      setTool("cursor");
    } else if (!pending.current) {
      pending.current = pt;
      hover.current = pt;
    } else {
      const a = pending.current;
      setDrawings((d) => [...d, { id: Date.now(), type: tool, a, b: pt }]);
      pending.current = null;
      hover.current = null;
      setTool("cursor");
    }
    dirty.current = true;
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === "cursor" || !pending.current) return;
    hover.current = evPoint(e);
    dirty.current = true;
  };
  useEffect(() => { if (tool === "cursor") { pending.current = null; hover.current = null; dirty.current = true; } }, [tool]);

  const last = candles[candles.length - 1];
  const prevC = candles[candles.length - 2];
  const shown = legend ?? (last ? { o: last.o, h: last.h, l: last.l, c: last.c, v: last.v } : null);
  const chg = shown && prevC ? ((shown.c - (legend ? shown.o : prevC.c)) / (legend ? shown.o : prevC.c)) * 100 : 0;
  const liveTone = live === "ws" ? "up" : live === "poll" ? "gold" : "muted";
  const stale = lastTick ? Date.now() - lastTick > 30000 : false;

  return (
    <div ref={wrapRef} className={cn("flex flex-col gap-2", fs && "fixed inset-0 z-[60] bg-bg p-2 pt-[max(8px,env(safe-area-inset-top))]")}>
      <div className="flex items-center gap-2">
        <div className="no-scrollbar flex flex-1 gap-1 overflow-x-auto rounded-xl border border-line bg-panel2 p-1">
          {TIMEFRAMES.map((t) => (
            <button key={t.id} onClick={() => setTf(t.id as TF)} className={cn("shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold active:scale-95", tf === t.id ? "bg-accent text-white" : "text-muted")}>
              {t.label}
            </button>
          ))}
        </div>
        <button onClick={() => setMode((m) => (m === "pro" ? "tv" : "pro"))} aria-label="TradingView widget" className={cn("rounded-xl border px-3 py-2 text-[11px] font-bold active:scale-95", mode === "tv" ? "border-accent bg-accent/20 text-accent" : "border-line bg-panel2 text-soft")}>TV</button>
        <button onClick={toggleFs} aria-label="Fullscreen" className="rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-soft active:scale-95">{fs ? "✕" : "⛶"}</button>
      </div>

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {TOGGLE_LABELS.map(([k, label]) => (
          <Chip key={k} active={toggles[k]} onClick={() => setToggles((t) => ({ ...t, [k]: !t[k] }))} tone={k === "whale" || k === "big" || k === "of" ? "gold" : k === "smc" || k === "pat" ? "up" : "accent"}>{label}</Chip>
        ))}
      </div>

      <div className={cn("relative overflow-hidden rounded-2xl border border-line bg-[#131722]", fs ? "flex-1" : "h-[62dvh] min-h-[400px]")}>
        <div ref={boxRef} className="absolute inset-0" />
        <canvas
          ref={canvasRef}
          onPointerDown={onDown}
          onPointerMove={onMove}
          className={cn("absolute inset-0 h-full w-full", tool === "cursor" ? "pointer-events-none" : "pointer-events-auto cursor-crosshair")}
          style={{ touchAction: tool === "cursor" ? "auto" : "none" }}
        />
        <div className="absolute left-1 top-[52px] z-10 flex flex-col gap-1 rounded-lg border border-[#2a2e39] bg-[#1e222d]/90 p-0.5">
          {TOOLS.map((t) => (
            <button key={t.id} title={t.label} aria-label={t.label} onClick={() => setTool(t.id)} className={cn("flex h-7 w-7 items-center justify-center rounded-md text-[13px] active:scale-90", tool === t.id ? "bg-accent text-white" : "text-[#b2b5be]")}>{t.icon}</button>
          ))}
          <div className="mx-1 h-px bg-[#2a2e39]" />
          <button title="Undo" aria-label="Undo" onClick={() => setDrawings((d) => d.slice(0, -1))} className="flex h-7 w-7 items-center justify-center rounded-md text-[13px] text-[#b2b5be] active:scale-90">↶</button>
          <button title="Clear drawings" aria-label="Clear drawings" onClick={() => setDrawings([])} className="flex h-7 w-7 items-center justify-center rounded-md text-[13px] text-[#b2b5be] active:scale-90">⌫</button>
        </div>
        {tool !== "cursor" && <div className="pointer-events-none absolute bottom-2 left-12 z-10 rounded bg-black/60 px-2 py-0.5 text-[10px] text-gold">{tool === "hline" ? "Tap chart to place" : pending.current ? "Tap second point" : "Tap first point"}</div>}
        {mode === "tv" && (
          <div className="absolute inset-0 z-30 bg-[#131722]">
            <TvWidget symbol={symbol} tf={tf} />
            <div className="pointer-events-none absolute bottom-1 left-2 rounded bg-black/60 px-2 py-0.5 text-[9px] text-muted">TradingView widget — our signals, whales and orderflow layers are on the PRO chart (tap TV again)</div>
          </div>
        )}
        <div className="pointer-events-none absolute left-2 top-1.5 z-10 max-w-[92%] text-[10.5px] leading-tight">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[12px] font-bold text-white">{displaySymbol(symbol)}</span>
            <span className="text-muted">{tf}</span>
            <span className="inline-flex items-center gap-1 rounded bg-black/40 px-1 py-0.5"><Dot tone={liveTone} /><span className={cn(live === "ws" ? "text-up" : "text-muted")}>{live === "ws" ? "LIVE WS" : live === "poll" ? (stale ? "STALE" : "LIVE POLL") : live === "connecting" ? "CONNECTING" : "OFFLINE"}</span></span>
            {loadingOlder && <span className="text-muted">loading history…</span>}
          </div>
          {shown && (
            <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-soft">
              <span>O <b className="text-white">{fmtPrice(shown.o, last?.c)}</b></span>
              <span>H <b className="text-up">{fmtPrice(shown.h, last?.c)}</b></span>
              <span>L <b className="text-down">{fmtPrice(shown.l, last?.c)}</b></span>
              <span>C <b className={shown.c >= shown.o ? "text-up" : "text-down"}>{fmtPrice(shown.c, last?.c)}</b></span>
              <span className={chg >= 0 ? "text-up" : "text-down"}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>
              {classify(symbol) === "crypto" && <span className="text-muted">V {fmtCompact(shown.v)}</span>}
              {toggles.of && indData.of.has && last && <span className={indData.of.delta[candles.length - 1] >= 0 ? "text-up" : "text-down"}>Δ {fmtCompact(indData.of.delta[candles.length - 1])}</span>}
            </div>
          )}
        </div>
        {loading && <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]/85"><Loading label={`Loading ${displaySymbol(symbol)} ${tf} candles…`} /></div>}
        {error && !loading && <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]/92 p-4"><div className="w-full max-w-sm"><ErrorBox title="Could not load candles" message={error} onRetry={reload} hint="No placeholder data is ever shown — the chart only renders real exchange candles." /></div></div>}
      </div>

      <div className="flex items-center justify-between text-[10px] text-muted">
        <span>Source: {source || "–"}</span>
        <span>{lastTick ? `Updated ${timeAgo(lastTick)}` : ""}</span>
      </div>
      {!fs && <ChartAlertControl symbol={symbol} tf={tf} price={last?.c} />}

      {!fs && (
        <>
          {activeSignal && activeSignal.symbol === symbol && activeSignal.tf === tf && (
            <Card glow={activeSignal.dir === "BUY" ? "up" : "down"}>
              <SectionTitle title="Signal on chart" sub="Entry, SL, TP1 and TP2 are plotted as chart markers." right={<button onClick={clearActiveSignal} className="text-xs text-muted">Remove</button>} />
              <div className="grid grid-cols-4 gap-2 font-mono text-[11px]">
                <Lv label="Entry" v={activeSignal.entry} c="text-accent" ref0={last?.c} />
                <Lv label="SL" v={activeSignal.sl} c="text-down" ref0={last?.c} />
                <Lv label="TP1" v={activeSignal.tp1} c="text-up" ref0={last?.c} />
                <Lv label="TP2" v={activeSignal.tp2} c="text-up" ref0={last?.c} />
              </div>
            </Card>
          )}
          <OrderflowPanel symbol={symbol} candles={candles} of={indData.of} trades={whale.feed?.trades ?? []} walls={whale.feed?.walls ?? []} error={whale.error} />
          <Intelligence analysis={analysis} candles={candles} loading={loading} whaleWalls={whale.feed?.walls ?? []} />
        </>
      )}
    </div>
  );
}

function ChartAlertControl({ symbol, tf, price }: { symbol: string; tf: TF; price?: number }) {
  const [level, setLevel] = useState("");
  const [direction, setDirection] = useState("cross");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [alerts, setAlerts] = useState<{ id: number; price: number; direction: string; active: string }[]>([]);
  const load = useCallback(async () => {
    try { const r = await fetch(`/api/chart-alerts?symbol=${encodeURIComponent(symbol)}`); const j = await r.json(); if (r.ok) setAlerts(j.rows ?? []); } catch { /* keep current alert list */ }
  }, [symbol]);
  useEffect(() => { load(); }, [load]);
  const add = async () => {
    const p = Number(level);
    if (!(p > 0) || !Number.isFinite(p)) { setMessage("Enter a valid price level."); return; }
    setBusy(true); setMessage("");
    try {
      const r = await fetch("/api/chart-alerts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol, tf, price: p, direction }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Could not save alert");
      setMessage(j.duplicate ? "This alert already exists." : "Price alert saved."); setLevel(""); await load();
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  const deactivate = async (id: number) => {
    await fetch("/api/chart-alerts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, active: false }) }); await load();
  };
  return <Card><SectionTitle title="Chart price alerts" sub={`One-time alert for ${displaySymbol(symbol)} · ${tf} · checked by the scheduled scan`} />
    <div className="grid grid-cols-[1fr_auto_auto] gap-2">
      <input value={level} onChange={(e) => setLevel(e.target.value)} inputMode="decimal" placeholder={price ? `Current ${fmtPrice(price)}` : "Price level"} className="min-w-0 rounded-lg border border-line bg-panel2 px-2 py-2 text-xs text-white" />
      <select value={direction} onChange={(e) => setDirection(e.target.value)} className="rounded-lg border border-line bg-panel2 px-2 text-xs text-white"><option value="cross">Cross</option><option value="above">Above</option><option value="below">Below</option></select>
      <button disabled={busy} onClick={add} className="rounded-lg bg-accent px-3 text-xs font-semibold text-white disabled:opacity-50">{busy ? "…" : "Add"}</button>
    </div>
    {message && <p className="mt-1 text-[10px] text-soft">{message}</p>}
    {alerts.filter((a) => a.active === "true").length > 0 && <div className="mt-2 space-y-1">{alerts.filter((a) => a.active === "true").slice(0, 5).map((a) => <div key={a.id} className="flex items-center justify-between rounded-lg bg-panel2 px-2 py-1.5 text-[10px]"><span className="text-soft">{a.direction} {fmtPrice(a.price, price)}</span><button onClick={() => deactivate(a.id)} className="text-down">Remove</button></div>)}</div>}
  </Card>;
}

function Lv({ label, v, c, ref0 }: { label: string; v: number; c: string; ref0?: number }) {
  return (
    <div className="rounded-lg bg-panel2 px-2 py-1.5">
      <div className="text-[9px] uppercase text-muted">{label}</div>
      <div className={cn("font-semibold", c)}>{fmtPrice(v, ref0)}</div>
    </div>
  );
}

function Intelligence({ analysis, candles, loading, whaleWalls }: { analysis: Analysis | null; candles: Candle[]; loading: boolean; whaleWalls: { side: string; price: number; notional: number }[] }) {
  const [open, setOpen] = useState(true);
  if (loading) return null;
  if (!analysis) return <Card><SectionTitle title="Chart Intelligence" /><p className="text-xs text-muted">Needs at least 60 closed candles to analyse.</p></Card>;
  const ref0 = candles[candles.length - 1]?.c;
  const { pats, cps, smc } = analysis;
  const recentCps = cps.slice(-8).reverse();
  const ev = [
    ...smc.events.map((e) => ({ i: e.i, label: `${e.type} ${e.dir === 1 ? "↑" : "↓"}`, tone: e.dir === 1 ? "up" : "down", note: `level ${fmtPrice(e.level, ref0)}` })),
    ...smc.sweeps.map((s) => ({ i: s.i, label: `Liquidity sweep ${s.dir === 1 ? "of lows" : "of highs"}`, tone: s.dir === 1 ? "up" : "down", note: `level ${fmtPrice(s.level, ref0)}` })),
  ].sort((a, b) => b.i - a.i).slice(0, 7);
  const act = smc.zones.filter((z) => z.iEnd === null);
  return (
    <Card>
      <SectionTitle title="Chart Intelligence" sub="Auto-detected on closed candles only (no repainting)." right={<button onClick={() => setOpen(!open)} className="text-xs text-muted">{open ? "Hide" : "Show"}</button>} />
      {open && (
        <div className="flex flex-col gap-3">
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">Chart patterns</div>
            {pats.length === 0 ? <p className="text-xs text-muted">No valid chart pattern forming right now.</p> : (
              <div className="flex flex-col gap-1.5">
                {pats.slice(0, 5).map((p) => (
                  <div key={p.id} className="rounded-xl border border-line bg-panel2 p-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-white">{p.name}</span>
                      <Badge tone={p.dir === "BUY" ? "up" : p.dir === "SELL" ? "down" : "neutral"}>{p.dir}</Badge>
                      <Badge tone={p.status === "breakout" || p.status === "retest" ? "gold" : "muted"}>{p.status}</Badge>
                      {p.fresh && <Badge tone="up">fresh breakout</Badge>}
                    </div>
                    {p.entry !== undefined && p.sl !== undefined && p.tp1 !== undefined && p.tp2 !== undefined && (
                      <div className="mt-1.5 grid grid-cols-5 gap-1 font-mono text-[10px]">
                        <Lv label="Level" v={p.level} c="text-gold" ref0={ref0} />
                        <Lv label="Entry" v={p.entry} c="text-accent" ref0={ref0} />
                        <Lv label="SL" v={p.sl} c="text-down" ref0={ref0} />
                        <Lv label="TP1" v={p.tp1} c="text-up" ref0={ref0} />
                        <Lv label="TP2" v={p.tp2} c="text-up" ref0={ref0} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">Engulfing candles (close-confirmed · only used together with a strategy)</div>
            {recentCps.length === 0 ? <p className="text-xs text-muted">None in the recent window.</p> : (
              <div className="flex flex-wrap gap-1.5">
                {recentCps.map((p, i) => (
                  <Badge key={i} tone={p.dir === "BUY" ? "up" : p.dir === "SELL" ? "down" : "muted"}>{p.name} · {p.label} · {new Date(p.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Badge>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">Smart-money structure</div>
            <div className="mb-1.5 flex flex-wrap gap-1.5">
              <Badge tone="accent">{act.filter((z) => z.kind === "OB").length} active OB</Badge>
              <Badge tone="accent">{act.filter((z) => z.kind === "FVG").length} open FVG</Badge>
              <Badge tone="muted">{smc.events.length} BOS/CHoCH</Badge>
              <Badge tone="muted">{smc.sweeps.length} sweeps</Badge>
            </div>
            <div className="flex flex-col gap-1">
              {ev.map((e, i) => (
                <div key={i} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]">
                  <span className={e.tone === "up" ? "text-up" : "text-down"}>{e.label}</span>
                  <span className="font-mono text-muted">{e.note} · {new Date(candles[Math.min(e.i, candles.length - 1)].t).toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
              ))}
            </div>
          </div>
          {whaleWalls.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">Whale overlay (live order-book walls)</div>
              <div className="flex flex-wrap gap-1.5">
                {whaleWalls.slice(0, 8).map((w, i) => <Badge key={i} tone={w.side === "bid" ? "up" : "down"}>{w.side === "bid" ? "BID" : "ASK"} {fmtPrice(w.price, ref0)} · ${fmtCompact(w.notional)}</Badge>)}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ====================================================================== TradingView widget + orderflow panel
const TV_INTERVAL: Record<TF, string> = { "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60", "4h": "240", "1d": "D" };
function tvSymbol(symbol: string): string {
  const cls = classify(symbol);
  if (cls === "gold") return "OANDA:XAUUSD";
  if (cls === "forex") return `FX:${symbol}`;
  return `BINANCE:${symbol}`;
}

/** Official TradingView Advanced Chart widget (full TradingView tools). Custom overlays cannot be drawn inside it. */
function TvWidget({ symbol, tf }: { symbol: string; tf: TF }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = "";
    const inner = document.createElement("div");
    inner.className = "tradingview-widget-container__widget";
    inner.style.height = "100%";
    inner.style.width = "100%";
    el.appendChild(inner);
    const sc = document.createElement("script");
    sc.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    sc.async = true;
    sc.innerHTML = JSON.stringify({
      autosize: true, symbol: tvSymbol(symbol), interval: TV_INTERVAL[tf], timezone: "Etc/UTC", theme: "dark", style: "1", locale: "en",
      backgroundColor: TV_BG, gridColor: "#1e222d", allow_symbol_change: true, hide_side_toolbar: false, withdateranges: true, save_image: true, calendar: false,
    });
    el.appendChild(sc);
    return () => { el.innerHTML = ""; };
  }, [symbol, tf]);
  return <div ref={ref} className="tradingview-widget-container h-full w-full" />;
}

function OrderflowPanel({ symbol, candles, of, trades, walls, error }: {
  symbol: string; candles: Candle[]; of: OFSeries;
  trades: { t: number; price: number; quote: number; side: "buy" | "sell" }[];
  walls: { side: string; price: number; notional: number }[]; error: string | null;
}) {
  const cls = classify(symbol);
  const n = candles.length;
  if (cls === "forex") return <Card><SectionTitle title="Orderflow" /><p className="text-xs text-muted">Spot FX is OTC — there is no public trade tape or order book, so no orderflow is shown (nothing is faked).</p></Card>;
  const buy = trades.filter((t) => t.side === "buy").reduce((a, t) => a + t.quote, 0);
  const sell = trades.filter((t) => t.side === "sell").reduce((a, t) => a + t.quote, 0);
  const tot = buy + sell;
  const bigs = [...trades].sort((a, b) => b.quote - a.quote).slice(0, 5);
  const ref0 = candles[n - 1]?.c;
  const i = n - 2; // last closed candle
  const cvd8 = of.has && i >= 8 ? of.cvd[i] - of.cvd[i - 8] : 0;
  const ratio = of.has && i >= 0 ? of.ratio[i] : 0;
  return (
    <Card>
      <SectionTitle title="Orderflow" sub={of.has ? "Candle delta = real taker-buy minus taker-sell volume (Binance). Tape and walls are live." : "Live tape and walls only — this candle feed carries no taker-buy volume."} />
      <div className="flex flex-col gap-2">
        {of.has && i >= 0 && (
          <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
            <div className="rounded-lg bg-panel2 px-2 py-1.5"><div className="text-[9px] uppercase text-muted">Last candle Δ</div><div className={cn("font-semibold", of.delta[i] >= 0 ? "text-up" : "text-down")}>{fmtCompact(of.delta[i])} <span className="text-muted">({(ratio * 100).toFixed(0)}%)</span></div></div>
            <div className="rounded-lg bg-panel2 px-2 py-1.5"><div className="text-[9px] uppercase text-muted">CVD 8 bars</div><div className={cn("font-semibold", cvd8 >= 0 ? "text-up" : "text-down")}>{cvd8 >= 0 ? "▲ buyers" : "▼ sellers"}</div></div>
            <div className="rounded-lg bg-panel2 px-2 py-1.5"><div className="text-[9px] uppercase text-muted">Absorption</div><div className="font-semibold text-white">{of.absorb[i] === 1 ? "sellers absorbed" : of.absorb[i] === -1 ? "buyers absorbed" : "none"}</div></div>
          </div>
        )}
        {tot > 0 ? (
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-muted"><span>Live tape (aggressor) · last {trades.length} prints</span><span className="font-mono">${fmtCompact(tot)}</span></div>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-panel2"><div className="bg-up" style={{ width: `${(buy / tot) * 100}%` }} /><div className="bg-down" style={{ width: `${(sell / tot) * 100}%` }} /></div>
            <div className="mt-1 flex justify-between font-mono text-[10px]"><span className="text-up">Buy {((buy / tot) * 100).toFixed(0)}% · ${fmtCompact(buy)}</span><span className="text-down">Sell {((sell / tot) * 100).toFixed(0)}% · ${fmtCompact(sell)}</span></div>
          </div>
        ) : <p className="text-[11px] text-muted">{error ? `Live feed unavailable: ${error}` : "Waiting for the live order-book / tape feed (turn on “Big orders” or “Whale walls”)…"}</p>}
        {bigs.length > 0 && (
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">Largest recent prints</div>
            <div className="flex flex-wrap gap-1.5">{bigs.map((b, k) => <Badge key={k} tone={b.side === "buy" ? "up" : "down"}>{b.side.toUpperCase()} {fmtPrice(b.price, ref0)} · ${fmtCompact(b.quote)}</Badge>)}</div>
          </div>
        )}
        {walls.length > 0 && <div className="text-[10px] text-muted">{walls.length} big resting orders on the book (bid {walls.filter((w) => w.side === "bid").length} · ask {walls.filter((w) => w.side === "ask").length}) — drawn on the chart as whale walls.</div>}
      </div>
    </Card>
  );
}

// ====================================================================== overlay renderer
interface Mirror {
  candles: Candle[]; analysis: Analysis | null; toggles: Toggles; drawings: Drawing[]; tool: Tool;
  whale: { side: "bid" | "ask"; price: number; notional: number }[]; prints: { t: number; price: number; quote: number; side: "buy" | "sell" }[]; tf: TF; symbol: string;
}

function drawOverlay(cv: HTMLCanvasElement, chart: IChartApi, cs: ISeriesApi<"Candlestick">, m: Mirror, pending: DPt | null, hover: DPt | null) {
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth;
  const H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const c = m.candles;
  const n = c.length;
  if (!n) return;
  const tsApi = chart.timeScale();
  const range = tsApi.getVisibleLogicalRange();
  if (!range) return;
  const scaleW = chart.priceScale("right").width();
  const plotW = W - scaleW;
  const paneH = chart.panes()[0].getHeight();
  const X = (i: number) => tsApi.logicalToCoordinate(i as Logical);
  const Y = (p: number) => cs.priceToCoordinate(p);
  const ref0 = c[n - 1].c;
  const ms = tfMs(m.tf);
  const tToIdx = (t: number) => {
    if (t >= c[n - 1].t) return n - 1 + (t - c[n - 1].t) / ms;
    if (t <= c[0].t) return (t - c[0].t) / ms;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid].t <= t) lo = mid; else hi = mid; }
    return lo + (t - c[lo].t) / (c[hi].t - c[lo].t || 1);
  };
  g.save();
  g.beginPath();
  g.rect(0, 0, plotW, paneH);
  g.clip();
  g.font = "10px ui-monospace, Menlo, monospace";
  g.textBaseline = "middle";

  const label = (txt: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") => {
    g.fillStyle = color;
    g.textAlign = align;
    g.fillText(txt, x, y);
  };
  const hline = (price: number, x0: number, color: string, text?: string, dash = [4, 4], w = 1) => {
    const y = Y(price);
    if (y === null) return;
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash);
    g.beginPath(); g.moveTo(Math.max(0, x0), y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]);
    if (text) label(text, plotW - 4, y - 7, color, "right");
  };
  const t = m.toggles;
  const from = Math.max(0, Math.floor(range.from));
  const to = Math.min(n - 1, Math.ceil(range.to));

  // ---- volume profile (visible range)
  if (t.vp && to - from > 5) {
    const vp = volumeProfile(c.slice(from, to + 1), 44);
    if (vp) {
      const maxV = Math.max(...vp.bins.map((b) => b.vol));
      const step = vp.bins.length > 1 ? vp.bins[1].price - vp.bins[0].price : 1;
      for (const b of vp.bins) {
        const y1 = Y(b.price + step / 2), y2 = Y(b.price - step / 2);
        if (y1 === null || y2 === null) continue;
        const w = (b.vol / maxV) * plotW * 0.22;
        g.fillStyle = Math.abs(b.price - vp.poc) < step / 2 ? "rgba(242,184,75,0.55)" : b.price <= vp.vah && b.price >= vp.val ? "rgba(79,140,255,0.32)" : "rgba(125,138,156,0.22)";
        g.fillRect(plotW - w, y2, w, Math.max(1, y1 - y2 - 0.5));
      }
      hline(vp.poc, plotW * 0.55, "#f2b84b", "POC", [2, 3]);
      hline(vp.vah, plotW * 0.8, "#4f8cff99", "VAH", [2, 3]);
      hline(vp.val, plotW * 0.8, "#4f8cff99", "VAL", [2, 3]);
    }
  }

  const A = m.analysis;
  // ---- support / resistance
  if (t.sr && A) {
    const atr = A.lastATR || ref0 * 0.003;
    const sw = A.smc.swings.slice(-70);
    const pick = (type: "H" | "L") => {
      const arr = sw.filter((s) => s.type === type && (type === "H" ? s.price > ref0 : s.price < ref0)).sort((a, b) => Math.abs(a.price - ref0) - Math.abs(b.price - ref0));
      const out: typeof arr = [];
      for (const s of arr) if (out.every((o) => Math.abs(o.price - s.price) > atr * 0.6)) out.push(s);
      return out.slice(0, 3);
    };
    for (const s of pick("H")) hline(s.price, X(s.i) ?? 0, "rgba(255,77,106,0.55)", `R ${fmtPrice(s.price, ref0)}`);
    for (const s of pick("L")) hline(s.price, X(s.i) ?? 0, "rgba(22,211,154,0.55)", `S ${fmtPrice(s.price, ref0)}`);
  }

  // ---- fibonacci (auto from last swing leg)
  if (t.fib && A) {
    const sw = A.smc.swings;
    const lastH = [...sw].reverse().find((s) => s.type === "H");
    const lastL = [...sw].reverse().find((s) => s.type === "L");
    if (lastH && lastL) {
      const up = lastL.i < lastH.i; // up-leg → retracement measured from high down
      const hi = lastH.price, lo = lastL.price;
      const x0 = X(Math.min(lastH.i, lastL.i)) ?? 0;
      FIB.forEach((f, k) => {
        const price = up ? hi - (hi - lo) * f : lo + (hi - lo) * f;
        const col = ["#7d8a9c", "#b784ff", "#4f8cff", "#2dd4ff", "#f2b84b", "#ff9f43", "#7d8a9c"][k];
        hline(price, x0, col + "bb", `${(f * 100).toFixed(1)}%  ${fmtPrice(price, ref0)}`, [3, 3]);
      });
    }
  }

  // ---- SMC overlays
  if (t.smc && A) {
    const zs = A.smc.zones.filter((z) => z.iEnd === null || n - 1 - z.iEnd < 25);
    const fv = zs.filter((z) => z.kind === "FVG").slice(-10);
    const ob = zs.filter((z) => z.kind === "OB").slice(-6);
    for (const z of [...fv, ...ob]) {
      const x1 = X(z.i0);
      const x2 = z.iEnd === null ? plotW : X(z.iEnd);
      const y1 = Y(z.top), y2 = Y(z.bottom);
      if (x1 === null || y1 === null || y2 === null) continue;
      const xe = x2 === null ? plotW : x2;
      const bull = z.dir === 1;
      g.fillStyle = z.kind === "OB" ? (bull ? "rgba(22,211,154,0.20)" : "rgba(255,77,106,0.20)") : (bull ? "rgba(79,140,255,0.15)" : "rgba(255,159,67,0.15)");
      g.strokeStyle = z.kind === "OB" ? (bull ? "rgba(22,211,154,0.6)" : "rgba(255,77,106,0.6)") : (bull ? "rgba(79,140,255,0.5)" : "rgba(255,159,67,0.5)");
      g.lineWidth = 1;
      g.fillRect(x1, y1, xe - x1, y2 - y1);
      g.strokeRect(x1, y1, xe - x1, y2 - y1);
      label(`${z.kind}${bull ? "+" : "−"}`, x1 + 3, Math.min(y1, y2) + 8, g.strokeStyle as string);
    }
    for (const e of A.smc.events.slice(-8)) {
      const x1 = X(e.iLevel), x2 = X(e.i), y = Y(e.level);
      if (x1 === null || x2 === null || y === null) continue;
      const col = e.type === "CHoCH" ? "#f2b84b" : e.dir === 1 ? "#16d39a" : "#ff4d6a";
      g.strokeStyle = col; g.lineWidth = 1; g.setLineDash([5, 3]);
      g.beginPath(); g.moveTo(x1, y); g.lineTo(x2, y); g.stroke(); g.setLineDash([]);
      label(e.type, (x1 + x2) / 2, e.dir === 1 ? y - 7 : y + 8, col, "center");
    }
    for (const s of A.smc.sweeps.slice(-8)) {
      const x = X(s.i), y = Y(s.dir === 1 ? c[s.i].l : c[s.i].h);
      if (x === null || y === null) continue;
      const col = s.dir === 1 ? "#16d39a" : "#ff4d6a";
      g.fillStyle = col;
      g.beginPath();
      if (s.dir === 1) { g.moveTo(x, y + 4); g.lineTo(x - 4, y + 11); g.lineTo(x + 4, y + 11); }
      else { g.moveTo(x, y - 4); g.lineTo(x - 4, y - 11); g.lineTo(x + 4, y - 11); }
      g.fill();
      label("SWEEP", x, s.dir === 1 ? y + 18 : y - 18, col, "center");
    }
  }

  // ---- chart patterns
  if (t.pat && A && A.pats.length) {
    const list = [...A.pats].sort((a, b) => b.end - a.end).slice(0, 3);
    list.forEach((p, k) => {
      const col = p.dir === "BUY" ? "#16d39a" : p.dir === "SELL" ? "#ff4d6a" : "#f2b84b";
      g.lineWidth = 1.5;
      if (p.points.length > 1 && !p.lines.some((l) => l.kind === "pole")) {
        g.strokeStyle = col + "99";
        g.setLineDash([2, 3]);
        g.beginPath();
        const ps = [...p.points].sort((a, b) => a.i - b.i);
        ps.forEach((pt, j) => { const x = X(pt.i), y = Y(pt.price); if (x === null || y === null) return; if (j === 0) g.moveTo(x, y); else g.lineTo(x, y); });
        g.stroke(); g.setLineDash([]);
      }
      for (const l of p.lines) {
        const x1 = X(l.a.i), y1 = Y(l.a.price), x2 = X(l.b.i), y2 = Y(l.b.price);
        if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
        g.strokeStyle = l.kind === "neck" ? "#f2b84b" : l.kind === "pole" ? "#7d8a9c" : "#4f8cff";
        g.setLineDash(l.kind === "pole" ? [3, 3] : []);
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
      }
      for (const pt of p.points) {
        const x = X(pt.i), y = Y(pt.price);
        if (x === null || y === null) continue;
        g.fillStyle = col; g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
        if (pt.label) label(pt.label, x, y - 9, col, "center");
      }
      const lx = X(p.points[0]?.i ?? p.start), ly = Y(p.points[0]?.price ?? p.level);
      if (lx !== null && ly !== null) label(`${p.name} · ${p.status}`, Math.max(4, lx), Math.max(10, ly - 16 - k * 0), col);
      if (k === 0 && p.entry !== undefined && p.sl !== undefined && p.tp1 !== undefined && p.tp2 !== undefined) {
        const x0 = X(p.breakoutIdx ?? p.end) ?? plotW * 0.7;
        hline(p.entry, x0, "#4f8cff", "ENTRY", [6, 3]);
        hline(p.sl, x0, "#ff4d6a", "SL", [6, 3]);
        hline(p.tp1, x0, "#5be3b9", "TP1", [6, 3]);
        hline(p.tp2, x0, "#16d39a", "TP2", [6, 3]);
        if (p.retestIdx !== undefined) {
          const rx = X(p.retestIdx), ry = Y(c[p.retestIdx].h);
          if (rx !== null && ry !== null) label("RETEST", rx, ry - 10, "#f2b84b", "center");
        }
        if (p.breakoutIdx !== undefined) {
          const bx = X(p.breakoutIdx), by = Y(c[p.breakoutIdx].c);
          if (bx !== null && by !== null) label("BREAKOUT", bx, by + (p.dir === "SELL" ? 14 : -14), col, "center");
        }
      }
    });
  }

  // ---- whale walls
  if (t.whale && m.whale.length) {
    const maxN = Math.max(...m.whale.map((w) => w.notional));
    for (const w of m.whale) {
      const y = Y(w.price);
      if (y === null) continue;
      const bw = Math.max(18, (w.notional / maxN) * plotW * 0.3);
      g.fillStyle = w.side === "bid" ? "rgba(38,166,154,0.35)" : "rgba(239,83,80,0.35)";
      g.fillRect(plotW - bw, y - 3, bw, 6);
      g.strokeStyle = w.side === "bid" ? "rgba(22,211,154,0.45)" : "rgba(255,77,106,0.45)";
      g.setLineDash([2, 4]); g.beginPath(); g.moveTo(plotW - bw, y); g.lineTo(0, y); g.stroke(); g.setLineDash([]);
      label(`🐋 $${fmtCompact(w.notional)}`, plotW - bw - 4, y - 8, w.side === "bid" ? "#16d39a" : "#ff4d6a", "right");
    }
  }

  // ---- big orders: large aggressive prints as bubbles (size = $ notional)
  if (t.big && m.prints.length) {
    const maxQ = Math.max(...m.prints.map((p) => p.quote));
    const top = new Set([...m.prints].sort((a, b) => b.quote - a.quote).slice(0, 5).map((p) => `${p.t}|${p.price}|${p.quote}`));
    for (const p of m.prints) {
      const x = X(tToIdx(p.t)), y = Y(p.price);
      if (x === null || y === null) continue;
      const r = Math.max(3, Math.min(15, Math.sqrt(p.quote / maxQ) * 15));
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = p.side === "buy" ? "rgba(38,166,154,0.42)" : "rgba(239,83,80,0.42)"; g.fill();
      g.strokeStyle = p.side === "buy" ? "#26a69a" : "#ef5350"; g.lineWidth = 1; g.stroke();
      if (top.has(`${p.t}|${p.price}|${p.quote}`)) label(`$${fmtCompact(p.quote)}`, x - r - 3, y, p.side === "buy" ? "#26a69a" : "#ef5350", "right");
    }
  }

  // ---- user drawings
  const pxy = (p: DPt) => { const x = X(tToIdx(p.t)), y = Y(p.p); return x === null || y === null ? null : { x, y }; };
  const drawShape = (d: Drawing, preview = false) => {
    const a = pxy(d.a);
    if (!a) return;
    g.lineWidth = 1.5;
    g.strokeStyle = preview ? "#f2b84b99" : "#f2b84b";
    if (d.type === "hline") {
      g.beginPath(); g.moveTo(0, a.y); g.lineTo(plotW, a.y); g.stroke();
      label(fmtPrice(d.a.p, ref0), 4, a.y - 7, "#f2b84b");
      return;
    }
    const b = d.b ? pxy(d.b) : null;
    if (!b) return;
    if (d.type === "trend") { g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
    else if (d.type === "ray") {
      const dx = b.x - a.x || 0.0001;
      const k = (b.y - a.y) / dx;
      const xe = dx > 0 ? plotW + 2000 : -2000;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(xe, a.y + k * (xe - a.x)); g.stroke();
    } else if (d.type === "rect") {
      g.fillStyle = "rgba(242,184,75,0.12)";
      g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    } else if (d.type === "fib") {
      const hi = d.a.p, lo = d.b!.p;
      FIB.forEach((f, k) => {
        const price = hi + (lo - hi) * f;
        const y = Y(price);
        if (y === null) return;
        const col = ["#7d8a9c", "#b784ff", "#4f8cff", "#2dd4ff", "#f2b84b", "#ff9f43", "#7d8a9c"][k];
        g.strokeStyle = col; g.lineWidth = 1;
        g.beginPath(); g.moveTo(Math.min(a.x, b.x), y); g.lineTo(plotW, y); g.stroke();
        label(`${(f * 100).toFixed(1)}%  ${fmtPrice(price, ref0)}`, Math.min(a.x, b.x) + 3, y - 7, col);
      });
      g.strokeStyle = "#f2b84b88"; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.setLineDash([]);
    }
    g.fillStyle = "#f2b84b";
    for (const p of [a, b]) { g.beginPath(); g.arc(p.x, p.y, 3, 0, Math.PI * 2); g.fill(); }
  };
  for (const d of m.drawings) drawShape(d);
  if (pending && hover && m.tool !== "cursor" && m.tool !== "hline") drawShape({ id: 0, type: m.tool, a: pending, b: hover }, true);
  g.restore();
}
