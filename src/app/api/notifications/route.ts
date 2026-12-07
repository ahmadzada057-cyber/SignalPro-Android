import { db } from "@/db";
import { notifications } from "@/db/schema";
import { desc, eq, isNull } from "drizzle-orm";
import { rateLimit, sameOrigin } from "@/lib/server/security";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [rows, unread] = await Promise.all([
      db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(50),
      db.select({ id: notifications.id }).from(notifications).where(isNull(notifications.readAt)).limit(100),
    ]);
    return Response.json({ rows, unread: unread.length });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "notifications-read", 20, 60_000);
  if (limited) return limited;
  let body: { id?: number; all?: boolean };
  try { body = await req.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  try {
    if (body.all === true) await db.update(notifications).set({ readAt: new Date() }).where(isNull(notifications.readAt));
    else if (Number.isInteger(body.id) && Number(body.id) > 0) await db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, Number(body.id)));
    else return Response.json({ error: "Provide a valid notification id or all=true" }, { status: 400 });
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
