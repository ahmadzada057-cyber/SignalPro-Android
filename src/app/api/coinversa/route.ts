export const dynamic = "force-dynamic";

const BASE = "https://api.coinversa.ai/api/public/v1/";

/**
 * Thin server-side proxy for the Coinversa Pulse REST API.
 * The user's key is supplied per request (x-coinversa-key) from the in-app settings and is never stored on the server.
 * Always answers HTTP 200 with an envelope so the UI can show tier/limit information precisely.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const path = u.searchParams.get("path") ?? "";
  const key = req.headers.get("x-coinversa-key") ?? "";
  if (!/^(live|market|pulse)\/[A-Za-z0-9_:#.\/%-]+$/.test(path) || path.includes("..")) {
    return Response.json({ ok: false, status: 400, error: "Path not allowed" });
  }
  if (!key) return Response.json({ ok: false, status: 401, code: "NO_KEY", error: "No Coinversa API key configured. Add one in Tools → API Keys." });

  const target = new URL(BASE + path.split("/").map((s) => encodeURIComponent(decodeURIComponent(s))).join("/"));
  for (const [k, v] of u.searchParams) if (k !== "path") target.searchParams.set(k, v);
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    const res = await fetch(target, { headers: { "X-API-Key": key, accept: "application/json" }, signal: ctl.signal, cache: "no-store" });
    clearTimeout(timer);
    const text = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
    const meta = {
      tier: res.headers.get("x-ratelimit-tier"),
      remaining: res.headers.get("x-ratelimit-remaining"),
      daily: res.headers.get("x-ratelimit-daily"),
      retryAfter: res.headers.get("retry-after"),
      ms: Date.now() - t0,
    };
    if (!res.ok) {
      const b = (body ?? {}) as Record<string, unknown>;
      return Response.json({
        ok: false, status: res.status, meta,
        code: b.code ?? null, reason: b.reason ?? null,
        requiredTier: b.required_tier ?? null, currentTier: b.current_tier ?? null,
        error: (b.detail as string) ?? `HTTP ${res.status}`,
      });
    }
    return Response.json({ ok: true, status: res.status, meta, fetchedAt: Date.now(), data: body });
  } catch (e) {
    return Response.json({ ok: false, status: 504, error: (e as Error).name === "AbortError" ? "Coinversa request timed out" : `Network error: ${(e as Error).message}` });
  }
}
