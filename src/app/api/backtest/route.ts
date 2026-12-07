import { db } from "@/db";
import { backtestRuns } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { getCandles } from "@/lib/server/providers";
import { INTRADAY_TFS, SCALP_TFS, classify, defaultCosts } from "@/lib/markets";
import { runBacktest } from "@/lib/engine/backtest";
import type { Candle, Costs, TF } from "@/lib/types";
import { rateLimit, sameOrigin } from "@/lib/server/security";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
  try {
    const rows = await db.select().from(backtestRuns).where(eq(backtestRuns.symbol, symbol)).orderBy(desc(backtestRuns.createdAt)).limit(1);
    if (!rows.length) return Response.json({ run: null });
    const r = rows[0];
    return Response.json({ run: { id: r.id, symbol: r.symbol, createdAt: r.createdAt, summary: r.summary, results: r.results } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "backtest", 2, 10 * 60_000);
  if (limited) return limited;
  let body: { symbol?: string; scope?: "both" | "scalping" | "intraday"; costs?: Partial<Costs> } = {};
  try { body = await req.json(); } catch { /* defaults */ }
  const symbol = (body.symbol ?? "BTCUSDT").toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
  const scope = body.scope ?? "both";
  const tfs: TF[] = scope === "scalping" ? SCALP_TFS : scope === "intraday" ? INTRADAY_TFS : [...SCALP_TFS, ...INTRADAY_TFS];
  const base = defaultCosts(classify(symbol));
  const costs: Costs = {
    feePct: Number(body.costs?.feePct ?? base.feePct),
    spreadPct: Number(body.costs?.spreadPct ?? base.spreadPct),
    slipPct: Number(body.costs?.slipPct ?? base.slipPct),
  };
  if (![costs.feePct, costs.spreadPct, costs.slipPct].every((x) => Number.isFinite(x) && x >= 0 && x <= 10)) return Response.json({ error: "Costs must be finite percentages between 0 and 10" }, { status: 400 });
  // Bound provider load and memory on Vercel Hobby. Fetch sequentially to avoid six concurrent upstream bursts.
  const fetched: PromiseSettledResult<Awaited<ReturnType<typeof getCandles>>>[] = [];
  for (const tf of tfs) {
    try { fetched.push({ status: "fulfilled", value: await getCandles(symbol, tf, 600) }); }
    catch (reason) { fetched.push({ status: "rejected", reason }); }
  }
  const data: Partial<Record<TF, Candle[]>> = {};
  const errors: string[] = [];
  let source = "";
  fetched.forEach((r, i) => {
    if (r.status === "fulfilled") {
      // drop the still-forming last candle
      data[tfs[i]] = r.value.candles.slice(-600, -1);
      source = r.value.source;
    } else errors.push(`${tfs[i]}: ${r.reason.message}`);
  });
  if (!Object.keys(data).length) return Response.json({ error: `No candle data available — ${errors.join("; ")}` }, { status: 502 });
  try {
    const { summary, results } = runBacktest(data, costs, symbol);
    const [row] = await db
      .insert(backtestRuns)
      .values({ symbol, timeframes: Object.keys(data), costs, summary, results })
      .returning({ id: backtestRuns.id, createdAt: backtestRuns.createdAt });
    return Response.json({ run: { id: row.id, symbol, createdAt: row.createdAt, summary, results }, errors, source });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
