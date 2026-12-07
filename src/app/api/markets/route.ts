import { getCryptoMarkets, staticMarkets } from "@/lib/server/providers";

export const dynamic = "force-dynamic";

export async function GET() {
  const stat = staticMarkets();
  try {
    const c = await getCryptoMarkets();
    return Response.json({ items: [...stat, ...c.items], cryptoSource: c.source, fetchedAt: Date.now() });
  } catch (e) {
    return Response.json({ items: stat, cryptoSource: null, cryptoError: (e as Error).message, fetchedAt: Date.now() });
  }
}
