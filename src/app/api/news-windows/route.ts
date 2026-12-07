import { db } from "@/db";
import { newsWindows } from "@/db/schema";
import { asc } from "drizzle-orm";
import { rateLimit, sameOrigin } from "@/lib/server/security";

export const dynamic = "force-dynamic";
export async function GET() {
  try { return Response.json({ rows: await db.select().from(newsWindows).orderBy(asc(newsWindows.eventAt)).limit(100) }); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "news-window", 15, 60_000); if (limited) return limited;
  let b: { name?: string; eventAt?: string; symbols?: string[]; beforeMinutes?: number; afterMinutes?: number };
  try { b = await req.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const at = new Date(String(b.eventAt ?? "")); const symbols = Array.isArray(b.symbols) ? b.symbols.map((s) => String(s).toUpperCase()) : [];
  const before = Number(b.beforeMinutes ?? 15), after = Number(b.afterMinutes ?? 15);
  if (!String(b.name ?? "").trim() || !Number.isFinite(at.getTime()) || !symbols.length || symbols.length > 30 || symbols.some((s) => s !== "*" && !/^[A-Z0-9]{3,20}$/.test(s)) || !Number.isInteger(before) || !Number.isInteger(after) || before < 0 || after < 0 || before > 1440 || after > 1440) return Response.json({ error: "Invalid news window. Use a name, ISO event time, 1–30 symbols (or *), and 0–1440 minute buffers." }, { status: 400 });
  try {
    const [row] = await db.insert(newsWindows).values({ name: String(b.name).trim().slice(0, 120), eventAt: at, symbols, beforeMinutes: before, afterMinutes: after }).returning();
    return Response.json({ row }, { status: 201 });
  } catch (e) { return Response.json({ error: (e as Error).message }, { status: 500 }); }
}
