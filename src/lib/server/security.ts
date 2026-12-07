/** Lightweight per-instance abuse guard. On Vercel this is best-effort, not a distributed rate limiter. */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export function rateLimit(req: Request, key: string, limit: number, windowMs: number): Response | null {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const id = `${key}:${forwarded}`;
  const now = Date.now();
  const cur = buckets.get(id);
  if (!cur || cur.resetAt <= now) buckets.set(id, { count: 1, resetAt: now + windowMs });
  else if (++cur.count > limit) {
    return Response.json({ error: "Rate limit exceeded. Please wait and retry." }, { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil((cur.resetAt - now) / 1000))) } });
  }
  if (buckets.size > 2000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  return null;
}

export function hasValidCronAuth(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? new URL(req.url).searchParams.get("key");
  return Boolean(given && given === secret);
}

/** Browser mutation endpoints accept only same-origin requests when Origin is present. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false; // server-to-server mutations must use CRON_SECRET
  try { return new URL(origin).origin === new URL(req.url).origin; } catch { return false; }
}
