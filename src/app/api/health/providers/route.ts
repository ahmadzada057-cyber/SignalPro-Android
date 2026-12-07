import { pingProvider } from "@/lib/server/providers";

export const dynamic = "force-dynamic";

export async function GET() {
  const checks = await Promise.all([
    pingProvider("Binance Market Data (vision)", "https://data-api.binance.vision/api/v3/ping"),
    pingProvider("Binance Spot API", "https://api.binance.com/api/v3/ping"),
    pingProvider("OKX Public API", "https://www.okx.com/api/v5/public/time"),
    pingProvider("Bybit Public API", "https://api.bybit.com/v5/market/time"),
    pingProvider("Yahoo Finance (FX / Gold)", "https://query1.finance.yahoo.com/v8/finance/chart/EURUSD=X?interval=1d&range=1d"),
    // Coinversa rejects keyless calls with 403 — a 403 still proves the API is reachable.
    pingProvider("Coinversa API", "https://api.coinversa.ai/api/public/v1/market/book/coverage", [200, 403]),
  ]);
  return Response.json({ checkedAt: Date.now(), checks });
}
