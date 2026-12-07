"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Candle, Level, OrderBook, TF } from "../types";
import { classify, tfMs } from "../markets";

export function useApi<T>(url: string | null, opts: { interval?: number; headers?: Record<string, string> } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const hdr = JSON.stringify(opts.headers ?? {});
  const reqId = useRef(0);

  const load = useCallback(async () => {
    if (!url) return;
    const id = ++reqId.current;
    setLoading(true);
    try {
      const res = await fetch(url, { headers: JSON.parse(hdr), cache: "no-store" });
      const j = await res.json().catch(() => ({ error: `Invalid response (${res.status})` }));
      if (id !== reqId.current) return;
      if (!res.ok || (j && j.error && !j.ok && res.status >= 400)) {
        setError(j?.error ?? `HTTP ${res.status}`);
        setData(null);
      } else {
        setData(j as T);
        setError(null);
        setUpdatedAt(Date.now());
      }
    } catch (e) {
      if (id === reqId.current) setError(`Network error: ${(e as Error).message}`);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [url, hdr]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!url) return;
    load();
    if (!opts.interval) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, opts.interval);
    return () => clearInterval(t);
  }, [url, load, opts.interval]);

  return { data, error, loading, updatedAt, reload: load };
}

export function mergeCandles(prev: Candle[], inc: Candle[]): Candle[] {
  if (!inc.length) return prev;
  const out = prev.slice();
  for (const c of inc) {
    const last = out[out.length - 1];
    if (!last || c.t > last.t) out.push(c);
    else if (c.t === last.t) out[out.length - 1] = c;
    else {
      let lo = 0, hi = out.length - 1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (out[m].t === c.t) { out[m] = c; break; }
        if (out[m].t < c.t) lo = m + 1; else hi = m - 1;
      }
    }
  }
  return out;
}

export type LiveState = "ws" | "poll" | "connecting" | "off";

export function useCandles(symbol: string, tf: TF, initial = 1000) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [live, setLive] = useState<LiveState>("connecting");
  const [lastTick, setLastTick] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [noMoreOlder, setNoMoreOlder] = useState(false);
  const keyRef = useRef("");
  const candlesRef = useRef<Candle[]>([]);
  candlesRef.current = candles;

  const load = useCallback(async () => {
    const key = `${symbol}|${tf}`;
    keyRef.current = key;
    setLoading(true);
    setError(null);
    setCandles([]);
    setNoMoreOlder(false);
    try {
      const res = await fetch(`/api/candles?symbol=${symbol}&tf=${tf}&limit=${initial}`, { cache: "no-store" });
      const j = await res.json();
      if (keyRef.current !== key) return;
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setCandles(j.candles as Candle[]);
      setSource(j.source);
      setLastTick(Date.now());
    } catch (e) {
      if (keyRef.current === key) {
        setError((e as Error).message);
        setCandles([]);
      }
    } finally {
      if (keyRef.current === key) setLoading(false);
    }
  }, [symbol, tf, initial]);

  useEffect(() => {
    load();
  }, [load]);

  const loadOlder = useCallback(async () => {
    const cur = candlesRef.current;
    if (!cur.length || loadingOlder || noMoreOlder) return;
    const key = keyRef.current;
    setLoadingOlder(true);
    try {
      const res = await fetch(`/api/candles?symbol=${symbol}&tf=${tf}&limit=600&end=${cur[0].t - 1}`, { cache: "no-store" });
      const j = await res.json();
      if (keyRef.current !== key) return;
      if (!res.ok || !j.candles?.length) { setNoMoreOlder(true); return; }
      const older = (j.candles as Candle[]).filter((c) => c.t < cur[0].t);
      if (!older.length) setNoMoreOlder(true);
      else setCandles((p) => [...older, ...p]);
    } catch {
      setNoMoreOlder(true);
    } finally {
      setLoadingOlder(false);
    }
  }, [symbol, tf, loadingOlder, noMoreOlder]);

  // live updates: WebSocket (Binance market-data streams) with REST polling fallback
  useEffect(() => {
    if (loading || error) return;
    const key = `${symbol}|${tf}`;
    let ws: WebSocket | null = null;
    let alive = true;
    let wsOk = false;
    let hostIdx = 0;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const cls = classify(symbol);
    const hosts = ["wss://data-stream.binance.vision/ws", "wss://stream.binance.com:9443/ws"];

    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/candles?symbol=${symbol}&tf=${tf}&limit=3`, { cache: "no-store" });
        const j = await res.json();
        if (!alive || keyRef.current !== key || !res.ok) return;
        setCandles((p) => mergeCandles(p, j.candles as Candle[]));
        setLastTick(Date.now());
      } catch { /* keep last data; badge shows staleness */ }
    };
    const pollMs = cls === "crypto" ? 4000 : 12000;
    const pollTimer = setInterval(() => {
      if (!wsOk || Date.now() - (lastWsMsg.current || 0) > 15000) poll();
    }, pollMs);
    const gapTimer = setInterval(poll, 45000);
    const lastWsMsg = { current: 0 };
    setLive(cls === "crypto" ? "connecting" : "poll");

    const connect = () => {
      if (!alive || cls !== "crypto") return;
      if (hostIdx >= hosts.length) { setLive("poll"); return; }
      try {
        ws = new WebSocket(`${hosts[hostIdx]}/${symbol.toLowerCase()}@kline_${tf}`);
      } catch { hostIdx++; connect(); return; }
      watchdog = setTimeout(() => { if (!wsOk) { ws?.close(); } }, 6000);
      ws.onopen = () => { wsOk = true; setLive("ws"); };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data as string);
          const k = m.k;
          if (!k || keyRef.current !== key) return;
          lastWsMsg.current = Date.now();
          const c: Candle = { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, tb: +k.V };
          setCandles((p) => mergeCandles(p, [c]));
          setLastTick(Date.now());
        } catch { /* ignore */ }
      };
      ws.onerror = () => { ws?.close(); };
      ws.onclose = () => {
        clearTimeout(watchdog);
        if (!alive) return;
        if (!wsOk) { hostIdx++; connect(); }
        else { wsOk = false; setLive("poll"); setTimeout(() => { hostIdx = 0; connect(); }, 4000); }
      };
    };
    connect();
    void tfMs;
    return () => {
      alive = false;
      clearTimeout(watchdog);
      clearInterval(pollTimer);
      clearInterval(gapTimer);
      ws?.close();
      setLive("off");
    };
  }, [symbol, tf, loading, error]);

  return { candles, loading, error, source, live, lastTick, reload: load, loadOlder, loadingOlder, noMoreOlder };
}

// ------------------------------------------------------------------ order-book snapshot store (heatmap history)
export interface Snapshot {
  t: number;
  mid: number;
  bids: Level[]; // bucketed [price, size(base units)]
  asks: Level[];
}

export interface WhaleEvent {
  t: number;
  kind: "new" | "grow" | "shrink" | "pulled" | "absorbed";
  side: "bid" | "ask";
  price: number;
  notional: number;
  note: string;
}

export interface Wall {
  side: "bid" | "ask";
  price: number;
  size: number;
  notional: number;
  firstSeen: number;
  delta: number; // % change vs ~30s ago
}

export interface BookFeed {
  snaps: Snapshot[];
  events: WhaleEvent[];
  walls: Wall[];
  trades: { t: number; price: number; qty: number; quote: number; side: "buy" | "sell" }[];
  step: number;
}

export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const n = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return n * p;
}

export function bucketize(levels: Level[], step: number, side: "bid" | "ask"): Level[] {
  const m = new Map<number, number>();
  for (const [p, s] of levels) {
    const k = side === "bid" ? Math.floor(p / step) * step : Math.ceil(p / step) * step;
    const kk = Math.round(k / step) * step;
    m.set(kk, (m.get(kk) ?? 0) + s);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

const feedStore = new Map<string, BookFeed>();
export const MAX_SNAPS = 300;

/** Pushes a snapshot into the store and derives walls / whale events (shared by SIGNAL PRO and Coinversa feeds). */
export function pushSnapshot(key: string, book: { bids: Level[]; asks: Level[] }, trades?: BookFeed["trades"] | null, minNotional = 50_000): BookFeed {
  let feed = feedStore.get(key);
  const bestBid = book.bids.length ? Math.max(...book.bids.map((x) => x[0])) : 0;
  const bestAsk = book.asks.length ? Math.min(...book.asks.map((x) => x[0])) : 0;
  const mid = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : bestBid || bestAsk;
  if (!feed) feed = { snaps: [], events: [], walls: [], trades: [], step: 0 };
  // choose a bucket size once (0.02% of price) so columns stay comparable
  if (!feed.step) {
    const span = Math.max(
      ...book.bids.map((x) => mid - x[0]), ...book.asks.map((x) => x[0] - mid), mid * 0.0005,
    );
    feed.step = niceStep(Math.max(span / 70, mid * 0.00005));
  }
  const step = feed.step;
  const snap: Snapshot = { t: Date.now(), mid, bids: bucketize(book.bids, step, "bid"), asks: bucketize(book.asks, step, "ask") };
  feed.snaps = [...feed.snaps.slice(-(MAX_SNAPS - 1)), snap];
  if (trades) feed.trades = trades;

  // ---- wall detection (notional z-score) on the new snapshot
  const detect = (lv: Level[], side: "bid" | "ask") => {
    const notionals = lv.map(([p, s]) => p * s);
    if (notionals.length < 8) return [] as Wall[];
    const mean = notionals.reduce((a, b) => a + b, 0) / notionals.length;
    const sd = Math.sqrt(notionals.reduce((a, b) => a + (b - mean) ** 2, 0) / notionals.length);
    return lv
      .map(([p, s]) => ({ side, price: p, size: s, notional: p * s, firstSeen: snap.t, delta: 0 }))
      .filter((w) => w.notional >= mean + 2.5 * sd && w.notional >= minNotional)
      .sort((a, b) => b.notional - a.notional)
      .slice(0, 8);
  };
  const prev = feed.walls;
  const next = [...detect(snap.bids, "bid"), ...detect(snap.asks, "ask")];
  const old = feed.snaps.length > 10 ? feed.snaps[feed.snaps.length - 10] : feed.snaps[0];
  const sizeAt = (s: Snapshot, side: "bid" | "ask", price: number) => (side === "bid" ? s.bids : s.asks).find((x) => Math.abs(x[0] - price) < step / 2)?.[1] ?? 0;
  const ev: WhaleEvent[] = [];
  for (const w of next) {
    const p = prev.find((x) => x.side === w.side && Math.abs(x.price - w.price) < step / 2);
    if (p) {
      w.firstSeen = p.firstSeen;
      const before = sizeAt(old, w.side, w.price);
      w.delta = before > 0 ? ((w.size - before) / before) * 100 : 0;
      if (w.size > p.size * 1.35) ev.push({ t: snap.t, kind: "grow", side: w.side, price: w.price, notional: w.notional, note: `Wall grew +${(((w.size - p.size) / p.size) * 100).toFixed(0)}%` });
    } else ev.push({ t: snap.t, kind: "new", side: w.side, price: w.price, notional: w.notional, note: "New large resting order" });
    // absorption: aggressive flow hits the wall while it still holds
    if (trades && trades.length) {
      const hit = trades.filter((tr) => snap.t - tr.t < 60_000 && Math.abs(tr.price - w.price) <= step && tr.side === (w.side === "bid" ? "sell" : "buy")).reduce((a, tr) => a + tr.quote, 0);
      if (hit > 0.25 * w.notional && (!p || w.size >= p.size * 0.7)) ev.push({ t: snap.t, kind: "absorbed", side: w.side, price: w.price, notional: hit, note: `$${Math.round(hit).toLocaleString()} aggressive flow absorbed, wall holding` });
    }
  }
  for (const p of prev) {
    const still = next.find((x) => x.side === p.side && Math.abs(x.price - p.price) < step / 2);
    if (!still) {
      const touched = Math.abs(mid - p.price) <= step * 2;
      ev.push({ t: snap.t, kind: touched ? "shrink" : "pulled", side: p.side, price: p.price, notional: p.notional, note: touched ? "Wall consumed as price reached it" : "Wall pulled before price arrived (possible spoof)" });
    }
  }
  feed.walls = next;
  feed.events = [...ev.reverse(), ...feed.events].slice(0, 80);
  feedStore.set(key, feed);
  return feed;
}

export function getFeed(key: string): BookFeed | undefined {
  const cached = feedStore.get(key);
  if (cached) return cached;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(`signalpro.heatmap.history.${key}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as BookFeed;
    if (!parsed || !Array.isArray(parsed.snaps) || !Array.isArray(parsed.walls)) return undefined;
    const restored = { ...parsed, snaps: parsed.snaps.slice(-MAX_SNAPS), events: (parsed.events ?? []).slice(-300), trades: (parsed.trades ?? []).slice(-1000) };
    feedStore.set(key, restored);
    return restored;
  } catch { return undefined; }
}

export function useOrderBookFeed(symbol: string, interval = 3000, enabled = true) {
  const [feed, setFeed] = useState<BookFeed | null>(() => getFeed(symbol) ?? null);
  const [book, setBook] = useState<OrderBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tradesError, setTradesError] = useState<string | null>(null);

  useEffect(() => {
    setFeed(getFeed(symbol) ?? null);
    setBook(null);
    setError(null);
    setLoading(true);
    if (!enabled) return;
    let alive = true;
    const run = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/orderbook?symbol=${symbol}&depth=1000&trades=1`, { cache: "no-store" });
        const j = await res.json();
        if (!alive) return;
        if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
        const b = j.book as OrderBook;
        const trades = (j.trades as { t: number; price: number; qty: number; quote: number; side: "buy" | "sell" }[] | null) ?? null;
        const min = classify(symbol) === "crypto" ? 50_000 : 80_000;
        const nextFeed = pushSnapshot(symbol, b, trades, min);
        setFeed({ ...nextFeed });
        try { localStorage.setItem(`signalpro.heatmap.history.${symbol}`, JSON.stringify(nextFeed)); } catch { /* keep live session feed if storage is full */ }
        setBook(b);
        setTradesError(j.tradesError ?? null);
        setError(null);
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    };
    run();
    const t = setInterval(run, interval);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [symbol, interval, enabled]);

  return { feed, book, error, loading, tradesError };
}
