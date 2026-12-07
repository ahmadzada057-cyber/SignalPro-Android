import { getOrderBook, getTrades, ProviderError } from "@/lib/server/providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = (u.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  const depth = Math.min(1000, Math.max(20, Number(u.searchParams.get("depth") ?? 500)));
  const withTrades = u.searchParams.get("trades") === "1";
  if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
  try {
    const book = await getOrderBook(symbol, depth);
    let trades = null;
    let tradesError: string | null = null;
    if (withTrades) {
      try {
        trades = (await getTrades(symbol)).trades;
      } catch (e) {
        tradesError = (e as Error).message;
      }
    }
    return Response.json({ book, trades, tradesError });
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 500;
    return Response.json({ error: (e as Error).message }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
