import { getDerivs, ProviderError } from "@/lib/server/providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
  try {
    return Response.json(await getDerivs(symbol));
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 500;
    return Response.json({ error: (e as Error).message }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
