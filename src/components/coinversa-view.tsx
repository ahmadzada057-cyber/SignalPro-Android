"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "./app-context";
import HeatmapCanvas from "./heatmap-canvas";
import { Badge, Btn, Card, Chip, Empty, Loading, Notice, SectionTitle, Seg, Stat, cn, fmtCompact, fmtNum, timeAgo } from "./ui";
import { pushSnapshot, type BookFeed } from "@/lib/client/hooks";
import type { Level } from "@/lib/types";

interface Env<T = unknown> {
  ok: boolean; status: number; data?: T; error?: string; code?: string | null; reason?: string | null;
  requiredTier?: string | null; currentTier?: string | null; fetchedAt?: number;
  meta?: { tier: string | null; remaining: string | null; daily: string | null; retryAfter: string | null; ms: number };
}

const COINS = ["BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "xyz:GOLD"];

function useCv(path: string | null, params: Record<string, string | number> = {}, interval?: number) {
  const { settings } = useApp();
  const [env, setEnv] = useState<Env | null>(null);
  const [loading, setLoading] = useState(false);
  const qs = new URLSearchParams({ path: path ?? "", ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) }).toString();
  const key = settings.coinversaKey.trim();
  const load = useCallback(async () => {
    if (!path) return;
    if (!key) { setEnv({ ok: false, status: 401, code: "NO_KEY", error: "No API key" }); return; }
    setLoading(true);
    try {
      const res = await fetch(`/api/coinversa?${qs}`, { headers: { "x-coinversa-key": key }, cache: "no-store" });
      setEnv((await res.json()) as Env);
    } catch (e) {
      setEnv({ ok: false, status: 0, error: `Network error: ${(e as Error).message}` });
    } finally {
      setLoading(false);
    }
  }, [path, qs, key]);
  useEffect(() => {
    setEnv(null);
    load();
    if (!interval) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, interval);
    return () => clearInterval(t);
  }, [load, interval]);
  return { env, loading, reload: load };
}

function Gate<T>({ env, loading, reload, children }: { env: Env<T> | null; loading: boolean; reload: () => void; children: (d: T) => React.ReactNode }) {
  const { setTab } = useApp();
  if (!env) return <Loading label="Contacting Coinversa…" lines={2} />;
  if (env.code === "NO_KEY") return (
    <div className="rounded-xl border border-accent/30 bg-accent/8 p-3 text-xs">
      <div className="font-semibold text-accent">Coinversa API key required</div>
      <p className="mt-1 leading-relaxed text-soft">Every Coinversa endpoint needs a key (a free key works for the Long/Short, order-book and coverage endpoints). Add yours in Tools → API Keys.</p>
      <Btn className="mt-2" onClick={() => setTab("tools")}>Open API settings</Btn>
    </div>
  );
  if (!env.ok) {
    const tier = env.code === "TIER_GATE" || env.reason === "insufficient_tier";
    return (
      <div className={cn("rounded-xl border p-3 text-xs", tier ? "border-gold/30 bg-gold/8" : "border-down/30 bg-down/8")}>
        <div className={cn("font-semibold", tier ? "text-gold" : "text-down")}>
          {tier ? `Provider limitation — requires ${env.requiredTier ?? "a higher"} tier` : env.status === 429 ? "Rate limit reached" : "Coinversa request failed"}
        </div>
        <p className="mt-1 leading-relaxed text-soft">{env.error}</p>
        {tier && <p className="mt-1 text-[11px] text-muted">Your key tier: <b>{env.currentTier ?? "?"}</b>. This data is gated by Coinversa, not by SIGNAL PRO. Upgrade at coinversa.ai/developers#pricing.</p>}
        {env.status === 429 && env.meta?.retryAfter && <p className="mt-1 text-[11px] text-muted">Retry in {env.meta.retryAfter}s.</p>}
        <Btn tone="ghost" className="mt-2" onClick={reload}>{loading ? "Retrying…" : "Retry"}</Btn>
      </div>
    );
  }
  return <>{children(env.data as T)}</>;
}

// ------------------------------------------------------------------ generic renderers
type Row = Record<string, unknown>;
function findRows(d: unknown): Row[] | null {
  if (Array.isArray(d)) return d.length && typeof d[0] === "object" && d[0] !== null ? (d as Row[]) : null;
  if (d && typeof d === "object") {
    for (const v of Object.values(d as Row)) {
      if (Array.isArray(v) && v.length && typeof v[0] === "object" && v[0] !== null) return v as Row[];
    }
  }
  return null;
}
const fmtVal = (v: unknown): string => {
  if (typeof v === "number") return Math.abs(v) >= 1000 ? fmtCompact(v) : Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 1 ? 4 : 2);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return v.length > 16 ? `${v.slice(0, 6)}…${v.slice(-4)}` : v;
  return "";
};
function GenericTable({ data, limit = 20 }: { data: unknown; limit?: number }) {
  const rows = findRows(data);
  if (!rows) return <KVList data={data} />;
  const cols = Object.keys(rows[0]).filter((k) => ["number", "string", "boolean"].includes(typeof rows[0][k])).slice(0, 6);
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-left font-mono text-[10.5px]">
        <thead className="bg-panel2 text-[9px] uppercase text-muted"><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1.5">{c}</th>)}</tr></thead>
        <tbody>{rows.slice(0, limit).map((r, i) => <tr key={i} className="border-t border-line">{cols.map((c) => <td key={c} className="whitespace-nowrap px-2 py-1 text-soft">{fmtVal(r[c])}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
function KVList({ data }: { data: unknown }) {
  if (!data || typeof data !== "object") return <p className="text-xs text-muted">{String(data)}</p>;
  const ent = Object.entries(data as Row).filter(([k, v]) => !k.startsWith("$") && ["number", "string", "boolean"].includes(typeof v));
  if (!ent.length) return <p className="text-xs text-muted">No scalar fields in response.</p>;
  return <div className="grid grid-cols-2 gap-1.5">{ent.slice(0, 24).map(([k, v]) => <div key={k} className="rounded-lg bg-panel2 px-2.5 py-1.5"><div className="truncate text-[9px] uppercase text-muted">{k}</div><div className="truncate font-mono text-[11px] text-white">{fmtVal(v)}</div></div>)}</div>;
}

function normSide(arr: unknown): Level[] {
  if (!Array.isArray(arr)) return [];
  const out: Level[] = [];
  for (const x of arr) {
    let p = NaN, s = NaN;
    if (Array.isArray(x)) { p = +x[0]; s = +x[1]; }
    else if (x && typeof x === "object") {
      const o = x as Row;
      p = +(o.price ?? o.px ?? o.p ?? NaN);
      s = +(o.size ?? o.sz ?? o.qty ?? o.s ?? o.amount ?? o.total ?? NaN);
    }
    if (isFinite(p) && isFinite(s) && s > 0) out.push([p, s]);
  }
  return out;
}

// ------------------------------------------------------------------ main
type Sub = "dash" | "heat" | "liq" | "ls" | "book" | "whale";

export default function CoinversaView() {
  const { settings, updateSettings } = useApp();
  const [showKey, setShowKey] = useState(false);
  const [sub, setSub] = useState<Sub>("dash");
  const [coin, setCoin] = useState("BTC");
  const [custom, setCustom] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="COINVERSA PULSE · API CONNECTION" sub="Separate data connection. Add your API key once; it is saved in this app's local settings." right={<Badge tone={settings.coinversaKey ? "up" : "gold"}>{settings.coinversaKey ? "KEY SAVED" : "KEY REQUIRED"}</Badge>} />
        <label className="mb-1 block text-[11px] text-soft">Coinversa API key</label>
        <div className="flex gap-2">
          <input type={showKey ? "text" : "password"} value={settings.coinversaKey} onChange={(e) => updateSettings({ coinversaKey: e.target.value })} placeholder="Paste Coinversa API key" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 rounded-lg border border-line bg-panel2 px-3 py-2 text-xs text-white outline-none focus:border-accent" />
          <Btn tone="ghost" onClick={() => setShowKey((v) => !v)}>{showKey ? "Hide" : "Show"}</Btn>
        </div>
        <p className="mt-2 text-[10px] text-muted">The key is stored in this browser's local storage and sent with Coinversa requests. Client-side keys can be extracted; use a restricted/read-only key and never paste a wallet seed, private key or trading password.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn tone="ghost" onClick={() => updateSettings({ coinversaKey: "" })}>Clear key</Btn>
          <span className="self-center text-[10px] text-muted">Automatic refresh follows endpoint limits (typically 30–60 seconds).</span>
        </div>
      </Card>
      <div className="rounded-2xl border border-accent/25 bg-gradient-to-br from-accent/12 to-transparent p-3.5">
        <div className="flex items-center justify-between">
          <div><div className="text-sm font-bold tracking-wide text-white">COINVERSA PULSE</div><div className="text-[11px] text-muted">Hyperliquid on-chain derivatives intelligence · independent from SIGNAL PRO feeds</div></div>
          <Badge tone="accent">SEPARATE</Badge>
        </div>
        <div className="no-scrollbar mt-2.5 flex gap-1.5 overflow-x-auto">
          {COINS.map((c) => <Chip key={c} active={coin === c} onClick={() => setCoin(c)}>{c}</Chip>)}
        </div>
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { setCoin(custom.trim()); setCustom(""); } }}>
          <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other coin (case-sensitive, e.g. xyz:GOLD)" className="min-w-0 flex-1 rounded-lg border border-line bg-panel2 px-3 py-1.5 text-xs text-white outline-none focus:border-accent" />
          <Btn type="submit" tone="ghost">Use</Btn>
        </form>
        <div className="mt-1.5 text-[10px] text-muted">Active coin: <b className="text-soft">{coin}</b> (Coinversa coin names are case-sensitive)</div>
      </div>
      <Seg value={sub} onChange={setSub} options={[
        { id: "dash", label: "Dashboard" }, { id: "heat", label: "Liquidity Heatmap" }, { id: "liq", label: "Liquidations" },
        { id: "ls", label: "Long/Short" }, { id: "book", label: "Order Book" }, { id: "whale", label: "Whales" },
      ]} />
      {sub === "dash" && <Dashboard coin={coin} />}
      {sub === "heat" && <CvHeat coin={coin} />}
      {sub === "liq" && <CvLiq coin={coin} />}
      {sub === "ls" && <CvLs coin={coin} />}
      {sub === "book" && <CvBook coin={coin} />}
      {sub === "whale" && <CvWhale coin={coin} />}
    </div>
  );
}

// ------------------------------------------------------------------ dashboard / coverage
const PROBES: { label: string; path: (c: string) => string; params?: Record<string, string> }[] = [
  { label: "Book coverage (freshness)", path: () => "market/book/coverage" },
  { label: "Global long/short", path: () => "live/long-short" },
  { label: "Coin long/short", path: (c) => `live/coins/${c}/long-short` },
  { label: "Order book (L2)", path: (c) => `market/orderbook/${c}`, params: { depth: "20" } },
  { label: "Liquidation heatmap", path: (c) => `live/liquidation-heatmap/${c}`, params: { buckets: "30", range: "20" } },
  { label: "Liquidation summary", path: () => "live/risk/liquidations/summary" },
  { label: "L4 book summary", path: (c) => `market/book/summary/${c}` },
  { label: "L4 whale orders", path: (c) => `market/book/whales/${c}` },
];

function Dashboard({ coin }: { coin: string }) {
  const { settings } = useApp();
  const cov = useCv("market/book/coverage");
  const gl = useCv("live/long-short", {}, 60000);
  const [probe, setProbe] = useState<Record<string, Env | "loading">>({});
  const [probing, setProbing] = useState(false);
  const runProbe = async () => {
    setProbing(true);
    setProbe({});
    for (const p of PROBES) {
      setProbe((s) => ({ ...s, [p.label]: "loading" }));
      const qs = new URLSearchParams({ path: p.path(coin), ...(p.params ?? {}) }).toString();
      try {
        const res = await fetch(`/api/coinversa?${qs}`, { headers: { "x-coinversa-key": settings.coinversaKey.trim() }, cache: "no-store" });
        const j = (await res.json()) as Env;
        setProbe((s) => ({ ...s, [p.label]: j }));
        if (j.status === 429) break;
      } catch (e) {
        setProbe((s) => ({ ...s, [p.label]: { ok: false, status: 0, error: (e as Error).message } }));
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    setProbing(false);
  };
  const tier = cov.env?.meta?.tier ?? gl.env?.meta?.tier;
  const rem = cov.env?.meta?.remaining ?? gl.env?.meta?.remaining;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Key tier" value={tier ?? (settings.coinversaKey ? "…" : "no key")} tone="accent" />
        <Stat label="Rate remaining" value={rem ?? "–"} sub="requests/min" />
        <Stat label="API latency" value={cov.env?.meta ? `${cov.env.meta.ms} ms` : "–"} />
        <Stat label="Daily left" value={cov.env?.meta?.daily ?? gl.env?.meta?.daily ?? "–"} />
      </div>
      <Card>
        <SectionTitle title="Data freshness" sub="L4 order-book rollup coverage (free endpoint)" right={cov.env?.fetchedAt ? <Badge tone="up">{timeAgo(cov.env.fetchedAt)}</Badge> : undefined} />
        <Gate env={cov.env} loading={cov.loading} reload={cov.reload}>{(d) => <GenericTable data={d} />}</Gate>
      </Card>
      <Card>
        <SectionTitle title="Global long / short" sub="Wallet-count and notional ratio across traders" />
        <Gate env={gl.env} loading={gl.loading} reload={gl.reload}>{(d) => <GenericTable data={d} limit={12} />}</Gate>
      </Card>
      <Card>
        <SectionTitle title="API coverage probe" sub={`Tests each Coinversa endpoint used by this app with your key for ${coin}. Uses ${PROBES.length} requests.`} right={<Btn onClick={runProbe} disabled={probing || !settings.coinversaKey}>{probing ? "Probing…" : "Run probe"}</Btn>} />
        {!settings.coinversaKey && <Notice tone="accent">Add your Coinversa key in Tools to run the probe.</Notice>}
        <div className="mt-2 flex flex-col gap-1">
          {PROBES.map((p) => {
            const r = probe[p.label];
            return (
              <div key={p.label} className="flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 text-[11px]">
                <span className="text-soft">{p.label}</span>
                {!r ? <Badge tone="muted">not tested</Badge> : r === "loading" ? <Badge tone="accent">testing…</Badge> : r.ok ? <Badge tone="up">OK · {r.meta?.ms}ms</Badge> : r.code === "TIER_GATE" ? <Badge tone="gold">needs {r.requiredTier ?? "paid"} tier</Badge> : <Badge tone="down">{r.status || "ERR"} {r.status === 404 ? "no data" : ""}</Badge>}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ order-book feed + heatmap
const cvFeeds = new Map<string, BookFeed>();
function useCvBook(coin: string, interval = 5000) {
  const { env, loading, reload } = useCv(`market/orderbook/${coin}`, { depth: 100 }, interval);
  const [feed, setFeed] = useState<BookFeed | null>(null);
  const [lastBook, setLastBook] = useState<{ bids: Level[]; asks: Level[] } | null>(null);
  useEffect(() => { setFeed(cvFeeds.get(coin) ?? null); setLastBook(null); }, [coin]);
  useEffect(() => {
    if (!env?.ok) return;
    const d = env.data as Row;
    const bids = normSide(d.bids), asks = normSide(d.asks);
    if (!bids.length || !asks.length) return;
    const f = pushSnapshot(`cv:${coin}`, { bids, asks }, null, 20_000);
    cvFeeds.set(coin, { ...f });
    setFeed({ ...f });
    setLastBook({ bids: bids.sort((a, b) => b[0] - a[0]), asks: asks.sort((a, b) => a[0] - b[0]) });
  }, [env, coin]);
  return { env, loading, reload, feed, lastBook };
}

function CvHeat({ coin }: { coin: string }) {
  const { env, loading, reload, feed } = useCvBook(coin, 4000);
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="accent">Coinversa Liquidity Heatmap is built only from Coinversa order-book snapshots (Hyperliquid perps). It is independent from the SIGNAL PRO heatmap, which uses exchange spot books.</Notice>
      <Card>
        <SectionTitle title={`Coinversa Liquidity Heatmap — ${coin}`} sub="History accumulates while this screen is open (5s snapshots)." right={<Badge tone="accent">COINVERSA</Badge>} />
        {feed && feed.snaps.length > 1 ? <HeatmapCanvas snaps={feed.snaps} step={feed.step} walls={feed.walls} height={340} accent="#8b5cf6" /> : (
          <Gate env={env} loading={loading} reload={reload}>{() => <Loading label="Collecting snapshots… (need a few)" />}</Gate>
        )}
      </Card>
      {feed && feed.walls.length > 0 && (
        <Card>
          <SectionTitle title="Strong walls (Coinversa book)" />
          {feed.walls.map((w, i) => <div key={i} className="mb-1 flex items-center justify-between rounded-lg bg-panel2 px-2.5 py-1.5 font-mono text-[11px]"><Badge tone={w.side === "bid" ? "up" : "down"}>{w.side === "bid" ? "BID" : "ASK"}</Badge><span className="text-white">{fmtNum(w.price, 2)}</span><span className="text-soft">${fmtCompact(w.notional)}</span></div>)}
        </Card>
      )}
    </div>
  );
}

function CvBook({ coin }: { coin: string }) {
  const { env, loading, reload, lastBook } = useCvBook(coin, 4000);
  const sum = useCv(`market/book/summary/${coin}`, {}, 30000);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title={`Order book — ${coin}`} sub="Coinversa L2 snapshot, refreshed every 4s" right={env?.fetchedAt ? <Badge tone="up">{timeAgo(env.fetchedAt)}</Badge> : undefined} />
        <Gate env={env} loading={loading} reload={reload}>{() => lastBook ? <CvLadder book={lastBook} /> : <Empty title="Empty book" />}</Gate>
      </Card>
      <Card>
        <SectionTitle title="L4 book summary" sub="Depth within 0.5–10% of mid, imbalance, wallet counts (Pro tier)" />
        <Gate env={sum.env} loading={sum.loading} reload={sum.reload}>{(d) => <KVList data={d} />}</Gate>
      </Card>
    </div>
  );
}

function CvLadder({ book }: { book: { bids: Level[]; asks: Level[] } }) {
  const asks = book.asks.slice(0, 12);
  const bids = book.bids.slice(0, 12);
  const max = Math.max(...asks.map((a) => a[1]), ...bids.map((b) => b[1]), 1e-9);
  const row = (p: number, q: number, ask: boolean) => (
    <div key={`${ask}${p}`} className="relative flex justify-between px-2 py-[3px] font-mono text-[11px]">
      <div className={cn("absolute inset-y-0 right-0", ask ? "bg-down/15" : "bg-up/15")} style={{ width: `${(q / max) * 100}%` }} />
      <span className={cn("relative", ask ? "text-down" : "text-up")}>{p}</span><span className="relative text-soft">{fmtCompact(q)}</span><span className="relative text-muted">${fmtCompact(p * q)}</span>
    </div>
  );
  return <div className="overflow-hidden rounded-xl border border-line bg-panel2">{[...asks].reverse().map((a) => row(a[0], a[1], true))}<div className="border-y border-line bg-black/30 px-2 py-1 text-center font-mono text-xs text-white">spread {fmtNum(asks[0][0] - bids[0][0], 4)}</div>{bids.map((b) => row(b[0], b[1], false))}</div>;
}

// ------------------------------------------------------------------ liquidation
function CvLiq({ coin }: { coin: string }) {
  const hm = useCv(`live/liquidation-heatmap/${coin}`, { buckets: 60, range: 20 }, 30000);
  const sm = useCv("live/risk/liquidations/summary", {}, 60000);
  const rc = useCv("live/risk/liquidations/recent", {}, 30000);
  const [raw, setRaw] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title={`Liquidation exposure — ${coin}`} sub="Potential liquidation notional by price (positions indexed by Coinversa). Exposure, not realised liquidations or a forecast." right={<Chip active={raw} onClick={() => setRaw(!raw)}>Raw</Chip>} />
        <Gate env={hm.env} loading={hm.loading} reload={hm.reload}>
          {(d) => raw ? <pre className="max-h-72 overflow-auto rounded-lg bg-panel2 p-2 text-[10px] text-soft">{JSON.stringify(d, null, 1).slice(0, 6000)}</pre> : <LiqBars data={d} />}
        </Gate>
      </Card>
      <Card>
        <SectionTitle title="Liquidation summary" sub="Recent totals by side (Pro tier)" />
        <Gate env={sm.env} loading={sm.loading} reload={sm.reload}>{(d) => <GenericTable data={d} />}</Gate>
      </Card>
      <Card>
        <SectionTitle title="Recent liquidations" sub="Coinversa liquidation data (Pro tier)" />
        <Gate env={rc.env} loading={rc.loading} reload={rc.reload}>{(d) => <GenericTable data={d} limit={25} />}</Gate>
      </Card>
    </div>
  );
}

function LiqBars({ data }: { data: unknown }) {
  const rows = findRows(data);
  const d = data as Row;
  const cur = Number(d?.currentPrice ?? d?.price ?? d?.markPrice ?? NaN);
  const parsed = useMemo(() => {
    if (!rows) return [];
    return rows.map((r) => {
      const keys = Object.keys(r).filter((k) => typeof r[k] === "number");
      const priceKey = keys.find((k) => /^(price|level|mid|priceLevel|bucketPrice)$/i.test(k)) ?? keys.find((k) => /price|level/i.test(k) && !/(high|max)/i.test(k)) ?? keys[0];
      const lk = keys.find((k) => /long/i.test(k)), sk = keys.find((k) => /short/i.test(k));
      const nk = keys.find((k) => /notional|risk|value|volume|size|usd/i.test(k) && k !== priceKey);
      const price = Number(r[priceKey]);
      const long = lk ? Number(r[lk]) : 0, short = sk ? Number(r[sk]) : 0;
      const total = lk || sk ? long + short : nk ? Number(r[nk]) : 0;
      return { price, long, short, total, split: !!(lk || sk) };
    }).filter((x) => isFinite(x.price)).sort((a, b) => b.price - a.price);
  }, [rows]);
  if (!parsed.length) return <><Empty title="No buckets returned" sub="Empty buckets with currentPrice 0 mean Coinversa has no indexed positions for this coin." /><KVList data={data} /></>;
  const max = Math.max(...parsed.map((p) => p.total), 1e-9);
  return (
    <div className="flex flex-col gap-[2px]">
      {isFinite(cur) && cur > 0 && <div className="mb-1 text-[11px] text-muted">Current mark: <b className="text-white">{cur}</b></div>}
      {parsed.map((p, i) => {
        const above = isFinite(cur) && p.price > cur;
        return (
          <div key={i} className="flex items-center gap-2 font-mono text-[10px]">
            <span className="w-16 shrink-0 text-right text-muted">{p.price >= 100 ? p.price.toFixed(0) : p.price.toPrecision(4)}</span>
            <div className="relative h-3 flex-1 overflow-hidden rounded-sm bg-panel2">
              {p.split ? (
                <><div className="absolute inset-y-0 left-0 bg-down/80" style={{ width: `${(p.long / max) * 100}%` }} /><div className="absolute inset-y-0 bg-up/80" style={{ left: `${(p.long / max) * 100}%`, width: `${(p.short / max) * 100}%` }} /></>
              ) : <div className={cn("absolute inset-y-0 left-0", above ? "bg-up/80" : "bg-down/80")} style={{ width: `${(p.total / max) * 100}%` }} />}
            </div>
            <span className="w-14 shrink-0 text-soft">${fmtCompact(p.total)}</span>
          </div>
        );
      })}
      <div className="mt-1.5 flex gap-3 text-[10px] text-muted"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-down/80" />long-liq exposure</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-up/80" />short-liq exposure</span></div>
    </div>
  );
}

// ------------------------------------------------------------------ long/short
function CvLs({ coin }: { coin: string }) {
  const ls = useCv(`live/coins/${coin}/long-short`, {}, 30000);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title={`Long / Short ratio — ${coin}`} sub="Hyperliquid wallets, free tier" />
        <Gate env={ls.env} loading={ls.loading} reload={ls.reload}>
          {(d) => {
            const o = d as Row;
            const la = Number(o.longAccounts ?? 0), sa = Number(o.shortAccounts ?? 0);
            const lv = Number(o.longVolume ?? 0), sv = Number(o.shortVolume ?? 0);
            const accPct = la + sa ? (la / (la + sa)) * 100 : 50;
            const volPct = lv + sv ? (lv / (lv + sv)) * 100 : 50;
            return (
              <div className="flex flex-col gap-3">
                <Bar label="By wallets" long={accPct} left={`${la.toLocaleString()} long`} right={`${sa.toLocaleString()} short`} />
                <Bar label="By notional" long={volPct} left={`$${fmtCompact(lv)} long`} right={`$${fmtCompact(sv)} short`} />
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="Ratio (wallets)" value={fmtNum(Number(o.ratio), 2)} />
                  <Stat label="Ratio (volume)" value={fmtNum(Number(o.volumeRatio), 2)} />
                  <Stat label="Net bias" value={fmtNum(Number(o.netBias), 3)} tone={Number(o.netBias) >= 0 ? "up" : "down"} />
                  <Stat label="Top-5 concentration" value={fmtNum(Number(o.concentrationTop5), 2)} />
                  <Stat label="Avg long lev." value={fmtNum(Number(o.avgLongLeverage), 1)} />
                  <Stat label="Avg short lev." value={fmtNum(Number(o.avgShortLeverage), 1)} />
                </div>
                {Array.isArray(o.topLongs) && o.topLongs.length > 0 && <div><div className="mb-1 text-[10px] uppercase text-muted">Top longs</div><GenericTable data={o.topLongs} limit={6} /></div>}
                {Array.isArray(o.topShorts) && o.topShorts.length > 0 && <div><div className="mb-1 text-[10px] uppercase text-muted">Top shorts</div><GenericTable data={o.topShorts} limit={6} /></div>}
              </div>
            );
          }}
        </Gate>
      </Card>
    </div>
  );
}

function Bar({ label, long, left, right }: { label: string; long: number; left: string; right: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[10px] uppercase tracking-wider text-muted"><span>{label}</span><span>{long.toFixed(1)}% long</span></div>
      <div className="flex h-3 overflow-hidden rounded-full bg-down/70"><div className="bg-up transition-all" style={{ width: `${long}%` }} /></div>
      <div className="mt-1 flex justify-between font-mono text-[10px]"><span className="text-up">{left}</span><span className="text-down">{right}</span></div>
    </div>
  );
}

// ------------------------------------------------------------------ whales
function CvWhale({ coin }: { coin: string }) {
  const w = useCv(`market/book/whales/${coin}`, {}, 30000);
  const l = useCv(`market/book/levels/${coin}`, {}, 30000);
  const s = useCv(`market/book/stops/${coin}`, {}, 60000);
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="gold">Whale intelligence uses Coinversa’s order-level (L4) book, where every resting order carries the wallet behind it. These endpoints are Pro-tier at Coinversa — if your key is lower, the limitation is shown below instead of fake data.</Notice>
      <Card><SectionTitle title="Largest resting orders by wallet" /><Gate env={w.env} loading={w.loading} reload={w.reload}>{(d) => <GenericTable data={d} limit={20} />}</Gate></Card>
      <Card><SectionTitle title="Price levels (size · orders · distinct wallets)" /><Gate env={l.env} loading={l.loading} reload={l.reload}>{(d) => <GenericTable data={d} limit={20} />}</Gate></Card>
      <Card><SectionTitle title="Stop map" sub="Untriggered stops & take-profits by distance from mid" /><Gate env={s.env} loading={s.loading} reload={s.reload}>{(d) => <GenericTable data={d} limit={20} />}</Gate></Card>
    </div>
  );
}
