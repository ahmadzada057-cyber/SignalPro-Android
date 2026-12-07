import { runScan, type ScanBody } from "@/lib/server/scan";
import { rateLimit, sameOrigin } from "@/lib/server/security";
import { TIMEFRAMES } from "@/lib/markets";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request blocked" }, { status: 403 });
  const limited = rateLimit(req, "scan", 8, 60_000);
  if (limited) return limited;
  let body: ScanBody = {};
  try { body = await req.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 12) return Response.json({ error: "Provide 1–12 scan items" }, { status: 400 });
  const allowed = new Set(TIMEFRAMES.map((t) => t.id));
  if (body.items.some((x) => !x || !/^[A-Z0-9]{3,20}$/.test(x.symbol) || !allowed.has(x.tf))) return Response.json({ error: "Invalid symbol or timeframe in scan items" }, { status: 400 });
  if (body.costs && ![body.costs.feePct, body.costs.spreadPct, body.costs.slipPct].filter((x) => x !== undefined).every((x) => Number.isFinite(x) && Number(x) >= 0 && Number(x) <= 10)) return Response.json({ error: "Costs must be finite percentages between 0 and 10" }, { status: 400 });
  return Response.json(await runScan(body, { persist: true, alert: true }));
}
