import { getCandles, ProviderError } from "@/lib/server/providers";
import { TIMEFRAMES } from "@/lib/markets";
import type { TF } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = (u.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  const tf = (u.searchParams.get("tf") ?? "5m") as TF;
  const limit = Math.max(2, Math.min(2000, Number(u.searchParams.get("limit") ?? 500)));
  const end = u.searchParams.get("end") ? Number(u.searchParams.get("end")) : undefined;
  if (!TIMEFRAMES.some((t) => t.id === tf) || !/^[A-Z0-9]{3,20}$/.test(symbol)) {
    return Response.json({ error: "Invalid symbol or timeframe" }, { status: 400 });
  }
  try {
    const r = await getCandles(symbol, tf, limit, end);
    return Response.json({ symbol, tf, source: r.source, fetchedAt: Date.now(), candles: r.candles });
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 500;
    return Response.json({ error: (e as Error).message }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
