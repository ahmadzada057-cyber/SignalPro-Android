import { db } from "@/db";
import { chartAlerts } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { TIMEFRAMES } from "@/lib/markets";
import { rateLimit, sameOrigin } from "@/lib/server/security";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const symbol = new URL(req.url).searchParams.get("symbol")?.toUpperCase();
  try {
    const rows = await db.select().from(chartAlerts).orderBy(desc(chartAlerts.createdAt)).limit(100);
    return Response.json({ rows: symbol ? rows.filter((r) => r.symbol === symbol) : rows });
  } catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "chart-alert", 20, 60_000); if (limited) return limited;
  let b: { symbol?: string; tf?: string; price?: number; direction?: string; active?: boolean; id?: number };
  try { b = await req.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  try {
    if (Number.isInteger(b.id) && b.active === false) {
      await db.update(chartAlerts).set({ active: "false" }).where(eq(chartAlerts.id, Number(b.id)));
      return Response.json({ ok: true });
    }
    const symbol = String(b.symbol ?? "").toUpperCase(); const tf = String(b.tf ?? ""); const direction = b.direction ?? "cross";
    if (!/^[A-Z0-9]{3,20}$/.test(symbol) || !TIMEFRAMES.some((x) => x.id === tf) || !Number.isFinite(b.price) || Number(b.price) <= 0 || !["cross", "above", "below"].includes(direction)) return Response.json({ error: "Invalid alert fields" }, { status: 400 });
    const dedupeKey = `${symbol}|${tf}|${direction}|${Number(b.price).toPrecision(12)}`;
    const [row] = await db.insert(chartAlerts).values({ symbol, tf, price: Number(b.price), direction, active: "true", dedupeKey }).onConflictDoNothing({ target: chartAlerts.dedupeKey }).returning();
    return Response.json({ row: row ?? null, duplicate: !row }, { status: 201 });
  } catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
