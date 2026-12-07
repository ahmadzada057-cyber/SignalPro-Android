import type { Candle, Level, MarketItem, OrderBook, TF } from "../types";
import { GOLD_SYMBOL, FOREX_PAIRS, classify, tfMs } from "../markets";

const UA = "Mozilla/5.0 (compatible; SignalProVIP/1.0)";

export class ProviderError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export async function getJson<T = unknown>(url: string, timeoutMs = 9000, headers: Record<string, string> = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { "user-agent": UA, accept: "application/json", ...headers }, cache: "no-store" });
    if (!res.ok) throw new ProviderError(`HTTP ${res.status} from ${new URL(url).host}`, res.status);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as Error).name === "AbortError") throw new ProviderError(`Timeout from ${new URL(url).host}`, 504);
    throw new ProviderError(`Network error from ${new URL(url).host}: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Hyperliquid public info endpoint (read-only; no API key or wallet required). */
async function hyperliquidInfo<T>(payload: Record<string, unknown>, timeoutMs = 9000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", signal: ctl.signal, cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new ProviderError(`HTTP ${res.status} from api.hyperliquid.xyz`, res.status);
    return await res.json() as T;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as Error).name === "AbortError") throw new ProviderError("Timeout from api.hyperliquid.xyz", 504);
    throw new ProviderError(`Hyperliquid network error: ${(e as Error).message}`);
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- cache
const store = new Map<string, { exp: number; val: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.exp > Date.now()) return hit.val as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = fn()
    .then((v) => {
      store.set(key, { exp: Date.now() + ttlMs, val: v });
      if (store.size > 400) for (const k of store.keys()) { store.delete(k); if (store.size < 300) break; }
      return v;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function firstOk<T>(attempts: { name: string; fn: () => Promise<T> }[]): Promise<{ value: T; source: string }> {
  const errors: string[] = [];
  for (const a of attempts) {
    try {
      return { value: await a.fn(), source: a.name };
    } catch (e) {
      errors.push(`${a.name}: ${(e as Error).message}`);
    }
  }
  throw new ProviderError(`All data providers failed — ${errors.join(" | ")}`);
}

const BINANCE_HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"];
const baseOf = (symbol: string) => symbol.replace(/USDT$/, "");
const okxInst = (symbol: string) => `${baseOf(symbol)}-USDT`;

// ---------------------------------------------------------------- candles
type Raw = [number, string, string, string, string, string, ...unknown[]];

async function binanceKlines(symbol: string, tf: TF, limit: number, end?: number): Promise<Candle[]> {
  let lastErr: Error | null = null;
  for (const host of BINANCE_HOSTS) {
    try {
      let out: Candle[] = [];
      let endTime = end;
      while (out.length < limit) {
        const need = Math.min(1000, limit - out.length);
        const url = `${host}/api/v3/klines?symbol=${symbol}&interval=${tf}&limit=${need}${endTime ? `&endTime=${endTime}` : ""}`;
        const rows = await getJson<Raw[]>(url);
        if (!rows.length) break;
        const part = rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], tb: +(r[9] as string) }));
        out = [...part, ...out];
        endTime = part[0].t - 1;
        if (rows.length < need) break;
      }
      if (!out.length) throw new ProviderError("empty klines");
      return out;
    } catch (e) {
      lastErr = e as Error;
    }
  }
  throw lastErr ?? new ProviderError("binance failed");
}

const OKX_BAR: Record<TF, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1H", "4h": "4H", "1d": "1Dutc" };

async function okxKlines(symbol: string, tf: TF, limit: number, end?: number): Promise<Candle[]> {
  const inst = okxInst(symbol);
  let out: Candle[] = [];
  let after = end ? String(end) : undefined;
  let first = !end;
  const cap = Math.min(limit, 700);
  while (out.length < cap) {
    const url = first
      ? `https://www.okx.com/api/v5/market/candles?instId=${inst}&bar=${OKX_BAR[tf]}&limit=300`
      : `https://www.okx.com/api/v5/market/history-candles?instId=${inst}&bar=${OKX_BAR[tf]}&limit=100${after ? `&after=${after}` : ""}`;
    const j = await getJson<{ code: string; msg: string; data: string[][] }>(url);
    if (j.code !== "0") throw new ProviderError(`OKX: ${j.msg || j.code}`);
    if (!j.data.length) break;
    const part = j.data.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })).reverse();
    out = [...part, ...out];
    after = String(part[0].t);
    first = false;
  }
  if (!out.length) throw new ProviderError("empty OKX candles");
  return out.slice(-limit);
}

const YH_INTERVAL: Record<TF, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "60m", "4h": "60m", "1d": "1d" };
const YH_RANGE: Record<TF, string> = { "1m": "7d", "5m": "60d", "15m": "60d", "30m": "60d", "1h": "730d", "4h": "730d", "1d": "10y" };

export const yahooSymbol = (symbol: string) => (symbol === GOLD_SYMBOL ? "GC=F" : `${symbol}=X`);

async function yahooCandles(symbol: string, tf: TF, limit: number, end?: number): Promise<Candle[]> {
  const ys = encodeURIComponent(yahooSymbol(symbol));
  const span = end ? `period1=${Math.floor((end - Math.min(limit, 1500) * tfMs(tf) * 1.8) / 1000)}&period2=${Math.floor(end / 1000)}` : `range=${YH_RANGE[tf]}`;
  const hosts = ["query1", "query2"];
  let lastErr: Error | null = null;
  for (const h of hosts) {
    try {
      const j = await getJson<{
        chart: { result: { timestamp?: number[]; indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] } }[] | null; error?: { description: string } };
      }>(`https://${h}.finance.yahoo.com/v8/finance/chart/${ys}?interval=${YH_INTERVAL[tf]}&${span}&includePrePost=false`);
      const r = j.chart.result?.[0];
      if (!r || !r.timestamp) throw new ProviderError(j.chart.error?.description ?? "Yahoo returned no data");
      const q = r.indicators.quote[0];
      let out: Candle[] = [];
      r.timestamp.forEach((ts, i) => {
        const o = q.open[i], hh = q.high[i], l = q.low[i], c = q.close[i];
        if (o == null || hh == null || l == null || c == null) return;
        out.push({ t: ts * 1000, o, h: hh, l, c, v: q.volume[i] ?? 0 });
      });
      if (tf === "4h") {
        const b = 4 * 3_600_000;
        const m = new Map<number, Candle>();
        for (const x of out) {
          const k = Math.floor(x.t / b) * b;
          const e = m.get(k);
          if (!e) m.set(k, { ...x, t: k });
          else { e.h = Math.max(e.h, x.h); e.l = Math.min(e.l, x.l); e.c = x.c; e.v += x.v; }
        }
        out = [...m.values()].sort((a, b2) => a.t - b2.t);
      }
      if (!out.length) throw new ProviderError("Yahoo returned empty series");
      return out.slice(-limit);
    } catch (e) {
      lastErr = e as Error;
    }
  }
  throw lastErr ?? new ProviderError("yahoo failed");
}

export async function getCandles(symbol: string, tf: TF, limit = 500, end?: number) {
  const cls = classify(symbol);
  const key = `c:${symbol}:${tf}:${limit}:${end ?? "latest"}`;
  const ttl = end ? 600_000 : limit <= 10 ? 1500 : 4000;
  return cached(key, ttl, async () => {
    const raw = cls === "crypto"
      ? await firstOk([
          { name: "Binance", fn: () => binanceKlines(symbol, tf, limit, end) },
          { name: "OKX", fn: () => okxKlines(symbol, tf, limit, end) },
        ]).then((r) => ({ candles: r.value, source: r.source }))
      : { candles: await yahooCandles(symbol, tf, limit, end), source: cls === "gold" ? "Yahoo Finance (COMEX GC=F gold futures)" : "Yahoo Finance (spot FX)" };
    // Normalize and reject malformed/stale provider responses before they reach indicators.
    const byTime = new Map<number, Candle>();
    for (const c of raw.candles) {
      if (![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite) || c.t <= 0 || c.h < c.l || c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c)) continue;
      byTime.set(c.t, c);
    }
    const candles = [...byTime.values()].sort((a, b) => a.t - b.t).slice(-limit);
    if (candles.length < 2) throw new ProviderError(`Insufficient valid candles from ${raw.source}`);
    const last = candles[candles.length - 1];
    if (!end && Date.now() - (last.t + tfMs(tf)) > Math.max(tfMs(tf) * 4, 15 * 60_000)) {
      throw new ProviderError(`Stale candle feed from ${raw.source}`, 504);
    }
    return { candles, source: raw.source };
  });
}

// ---------------------------------------------------------------- markets list
export async function getCryptoMarkets(): Promise<{ items: MarketItem[]; source: string }> {
  return cached("markets:crypto", 60_000, async () => {
    const r = await firstOk<MarketItem[]>([
      {
        name: "Binance",
        fn: async () => {
          let lastErr: Error | null = null;
          for (const host of BINANCE_HOSTS) {
            try {
              const rows = await getJson<{ symbol: string; lastPrice: string; priceChangePercent: string; quoteVolume: string }[]>(`${host}/api/v3/ticker/24hr`, 15000);
              return rows
                .filter((x) => x.symbol.endsWith("USDT") && !/(UP|DOWN|BULL|BEAR)USDT$/.test(x.symbol) && +x.quoteVolume > 500_000)
                .map((x) => ({ symbol: x.symbol, cls: "crypto" as const, price: +x.lastPrice, change: +x.priceChangePercent, quoteVolume: +x.quoteVolume }));
            } catch (e) {
              lastErr = e as Error;
            }
          }
          throw lastErr ?? new ProviderError("binance tickers failed");
        },
      },
      {
        name: "OKX",
        fn: async () => {
          const j = await getJson<{ data: { instId: string; last: string; open24h: string; volCcy24h: string }[] }>("https://www.okx.com/api/v5/market/tickers?instType=SPOT", 15000);
          return j.data
            .filter((x) => x.instId.endsWith("-USDT") && +x.volCcy24h > 500_000)
            .map((x) => ({
              symbol: x.instId.replace("-", ""), cls: "crypto" as const, price: +x.last,
              change: +x.open24h ? ((+x.last - +x.open24h) / +x.open24h) * 100 : 0, quoteVolume: +x.volCcy24h,
            }));
        },
      },
    ]);
    return { items: r.value.sort((a, b) => (b.quoteVolume ?? 0) - (a.quoteVolume ?? 0)), source: r.source };
  });
}

export function staticMarkets(): MarketItem[] {
  return [{ symbol: GOLD_SYMBOL, cls: "gold" }, ...FOREX_PAIRS.map((s) => ({ symbol: s, cls: "forex" as const }))];
}

// ---------------------------------------------------------------- order book & trades
export const GOLD_PROXY = "PAXGUSDT";

export async function getOrderBook(symbol: string, depth = 500): Promise<OrderBook> {
  const cls = classify(symbol);
  if (cls === "forex") throw new ProviderError("Spot FX is OTC — there is no public order book. An institutional/prime-broker feed is required.", 422);
  const real = cls === "gold" ? GOLD_PROXY : symbol;
  return cached(`ob:${symbol}:${depth}`, 1200, async () => {
    const attempts: { name: string; fn: () => Promise<{ bids: Level[]; asks: Level[] }> }[] = [];
    if (cls === "gold") attempts.push({
      name: "Hyperliquid xyz:GOLD perpetual",
      fn: async () => {
        const j = await hyperliquidInfo<{ levels: { px: string; sz: string }[][] }>({ type: "l2Book", coin: "xyz:GOLD" });
        if (!j.levels?.[0] || !j.levels?.[1]) throw new ProviderError("Hyperliquid xyz:GOLD order book is unavailable");
        const convert = (rows: { px: string; sz: string }[]) => rows.slice(0, Math.min(depth, 500)).map((x) => [+x.px, +x.sz] as Level);
        return { bids: convert(j.levels[0]), asks: convert(j.levels[1]) };
      },
    });
    attempts.push(
      {
        name: cls === "gold" ? "Binance PAXGUSDT proxy" : "Binance",
        fn: async () => {
          let lastErr: Error | null = null;
          for (const host of BINANCE_HOSTS) {
            try {
              const j = await getJson<{ bids: string[][]; asks: string[][] }>(`${host}/api/v3/depth?symbol=${real}&limit=${Math.min(depth, 1000)}`);
              return { bids: j.bids.map((x) => [+x[0], +x[1]] as Level), asks: j.asks.map((x) => [+x[0], +x[1]] as Level) };
            } catch (e) { lastErr = e as Error; }
          }
          throw lastErr ?? new ProviderError("binance depth failed");
        },
      },
      {
        name: "OKX",
        fn: async () => {
          const j = await getJson<{ code: string; msg: string; data: { bids: string[][]; asks: string[][] }[] }>(`https://www.okx.com/api/v5/market/books?instId=${okxInst(real)}&sz=400`);
          if (j.code !== "0" || !j.data[0]) throw new ProviderError(`OKX: ${j.msg || "no book"}`);
          return { bids: j.data[0].bids.map((x) => [+x[0], +x[1]] as Level), asks: j.data[0].asks.map((x) => [+x[0], +x[1]] as Level) };
        },
      },
    );
    const r = await firstOk(attempts);
    const isHlGold = cls === "gold" && r.source.startsWith("Hyperliquid");
    return { symbol, source: r.source, ts: Date.now(), bids: r.value.bids, asks: r.value.asks, proxyOf: cls === "gold" && !isHlGold ? GOLD_PROXY : undefined };
  });
}

export interface TradePrint {
  t: number;
  price: number;
  qty: number;
  quote: number;
  side: "buy" | "sell"; // aggressor
}

export async function getTrades(symbol: string): Promise<{ trades: TradePrint[]; source: string; proxyOf?: string }> {
  const cls = classify(symbol);
  if (cls === "forex") throw new ProviderError("Spot FX has no public trade tape (OTC market).", 422);
  const real = cls === "gold" ? GOLD_PROXY : symbol;
  return cached(`tr:${symbol}`, 1500, async () => {
    const attempts: { name: string; fn: () => Promise<TradePrint[]> }[] = [];
    if (cls === "gold") attempts.push({
      name: "Hyperliquid xyz:GOLD perpetual",
      fn: async () => {
        const rows = await hyperliquidInfo<{ time: number; px: string; sz: string; side: string }[]>({ type: "recentTrades", coin: "xyz:GOLD" });
        if (!Array.isArray(rows) || !rows.length) throw new ProviderError("Hyperliquid xyz:GOLD recent trades are unavailable");
        return rows.map((x) => ({ t: x.time, price: +x.px, qty: +x.sz, quote: +x.px * +x.sz, side: x.side === "B" ? "buy" as const : "sell" as const }));
      },
    });
    attempts.push(
      {
        name: cls === "gold" ? "Binance PAXGUSDT proxy" : "Binance",
        fn: async () => {
          let lastErr: Error | null = null;
          for (const host of BINANCE_HOSTS) {
            try {
              const j = await getJson<{ price: string; qty: string; quoteQty: string; time: number; isBuyerMaker: boolean }[]>(`${host}/api/v3/trades?symbol=${real}&limit=1000`);
              return j.map((x) => ({ t: x.time, price: +x.price, qty: +x.qty, quote: +x.quoteQty, side: x.isBuyerMaker ? "sell" as const : "buy" as const }));
            } catch (e) { lastErr = e as Error; }
          }
          throw lastErr ?? new ProviderError("binance trades failed");
        },
      },
      {
        name: "OKX",
        fn: async () => {
          const j = await getJson<{ data: { px: string; sz: string; side: string; ts: string }[] }>(`https://www.okx.com/api/v5/market/trades?instId=${okxInst(real)}&limit=500`);
          return j.data.map((x) => ({ t: +x.ts, price: +x.px, qty: +x.sz, quote: +x.px * +x.sz, side: x.side === "buy" ? "buy" as const : "sell" as const }));
        },
      },
    );
    const r = await firstOk(attempts);
    const isHlGold = cls === "gold" && r.source.startsWith("Hyperliquid");
    return { trades: r.value, source: r.source, proxyOf: cls === "gold" && !isHlGold ? GOLD_PROXY : undefined };
  });
}

// ---------------------------------------------------------------- derivatives (OKX public)
export interface Derivs {
  source: string;
  inst: string;
  oi?: { contracts: number; usd: number; ts: number };
  ls: { t: number; ratio: number }[];
  liquidations: { t: number; price: number; side: "long" | "short"; notional: number }[];
  errors: string[];
}

export async function getDerivs(symbol: string): Promise<Derivs> {
  if (classify(symbol) !== "crypto") throw new ProviderError("Derivatives data (OI, liquidations, long/short) is only available for crypto perpetuals.", 422);
  const base = baseOf(symbol);
  const inst = `${base}-USDT-SWAP`;
  return cached(`dv:${symbol}`, 15_000, async () => {
    const errors: string[] = [];
    const out: Derivs = { source: "OKX public derivatives", inst, ls: [], liquidations: [], errors };
    const [oi, ls, liq, ins] = await Promise.allSettled([
      getJson<{ code: string; data: { oi: string; oiUsd: string; ts: string }[] }>(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${inst}`),
      getJson<{ code: string; data: string[][] }>(`https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${base}&period=5m`),
      getJson<{ code: string; data: { details: { bkPx: string; posSide: string; sz: string; ts: string }[] }[] }>(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${base}-USDT&state=filled`),
      getJson<{ code: string; data: { ctVal: string }[] }>(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${inst}`),
    ]);
    if (oi.status === "fulfilled" && oi.value.code === "0" && oi.value.data[0]) {
      const d = oi.value.data[0];
      out.oi = { contracts: +d.oi, usd: +d.oiUsd, ts: +d.ts };
    } else errors.push(`Open interest: ${oi.status === "rejected" ? oi.reason.message : "no data"}`);
    if (ls.status === "fulfilled" && ls.value.code === "0") out.ls = ls.value.data.map((r) => ({ t: +r[0], ratio: +r[1] })).reverse();
    else errors.push(`Long/short ratio: ${ls.status === "rejected" ? ls.reason.message : "no data"}`);
    const ctVal = ins.status === "fulfilled" && ins.value.data[0] ? +ins.value.data[0].ctVal : NaN;
    if (liq.status === "fulfilled" && liq.value.code === "0" && Number.isFinite(ctVal)) {
      for (const g of liq.value.data) {
        for (const d of g.details) {
          const price = +d.bkPx;
          out.liquidations.push({ t: +d.ts, price, side: d.posSide === "short" ? "short" : "long", notional: +d.sz * ctVal * price });
        }
      }
    } else errors.push(`Liquidations: ${liq.status === "rejected" ? liq.reason.message : "no data / unknown contract size"}`);
    if (!out.oi && !out.ls.length && !out.liquidations.length) throw new ProviderError(`No OKX derivatives data for ${inst}: ${errors.join("; ")}`, 404);
    return out;
  });
}

// ---------------------------------------------------------------- health
export async function pingProvider(name: string, url: string, okStatuses: number[] = [200]) {
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    const res = await fetch(url, { signal: ctl.signal, headers: { "user-agent": UA }, cache: "no-store" });
    clearTimeout(timer);
    const ms = Date.now() - t0;
    const ok = okStatuses.includes(res.status);
    return { name, url: new URL(url).host, ok, status: res.status, ms, note: ok ? "reachable" : res.status === 451 ? "geo-restricted (451)" : res.status === 403 ? "blocked / key required (403)" : `HTTP ${res.status}` };
  } catch (e) {
    return { name, url: new URL(url).host, ok: false, status: 0, ms: Date.now() - t0, note: (e as Error).name === "AbortError" ? "timeout" : "network error" };
  }
}
