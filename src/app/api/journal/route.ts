import { db } from "@/db";
import { tradeJournal } from "@/db/schema";
import { desc } from "drizzle-orm";
import { rateLimit, sameOrigin } from "@/lib/server/security";

export const dynamic = "force-dynamic";
export async function GET() {
  try { return Response.json({ rows: await db.select().from(tradeJournal).orderBy(desc(tradeJournal.createdAt)).limit(200) }); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "journal", 20, 60_000); if (limited) return limited;
  let b: { signalId?: number; symbol?: string; direction?: string; entry?: number; exit?: number | null; size?: number; resultR?: number | null; notes?: string };
  try { b = await req.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const symbol = String(b.symbol ?? "").toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(symbol) || !["BUY", "SELL"].includes(String(b.direction)) || !Number.isFinite(b.entry) || Number(b.entry) <= 0 || !Number.isFinite(b.size ?? 0) || Number(b.size ?? 0) < 0 || (b.exit != null && (!Number.isFinite(b.exit) || b.exit <= 0)) || (b.resultR != null && !Number.isFinite(b.resultR))) return Response.json({ error: "Invalid journal fields" }, { status: 400 });
  try {
    const [row] = await db.insert(tradeJournal).values({ signalId: Number.isInteger(b.signalId) ? b.signalId : null, symbol, direction: String(b.direction), entry: Number(b.entry), exit: b.exit ?? null, size: Number(b.size ?? 0), resultR: b.resultR ?? null, notes: String(b.notes ?? "").slice(0, 2000) }).returning();
    return Response.json({ row }, { status: 201 });
  } catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
