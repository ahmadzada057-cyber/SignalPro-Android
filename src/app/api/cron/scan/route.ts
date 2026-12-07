import { runScan } from "@/lib/server/scan";
import { TIMEFRAMES } from "@/lib/markets";
import type { TF } from "@/lib/types";
import { hasValidCronAuth, rateLimit } from "@/lib/server/security";
import { db } from "@/db";
import { chartAlerts, notifications, capturedBarAggregates, newsWindows } from "@/db/schema";
import { eq, lt } from "drizzle-orm";
import { getCandles } from "@/lib/server/providers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEFAULT_WATCHLIST = "BTCUSDT:15m,BTCUSDT:1h,ETHUSDT:15m,ETHUSDT:1h,SOLUSDT:15m,XAUUSD:15m,XAUUSD:1h";

/** Background scan (called every ~5 min by the GitHub Actions workflow). Protected by CRON_SECRET. */
export async function GET(req: Request) {
  if (!hasValidCronAuth(req)) return Response.json({ error: "Unauthorized (set CRON_SECRET and pass it as Bearer token)" }, { status: 401 });
  const limited = rateLimit(req, "cron-scan", 3, 60_000);
  if (limited) return limited;
  const valid = new Set<string>(TIMEFRAMES.map((t) => t.id));
  const items = (process.env.WATCHLIST ?? DEFAULT_WATCHLIST)
    .split(",")
    .map((s) => s.trim().toUpperCase().split(":"))
    .filter(([sym, tf]) => /^[A-Z0-9]{3,20}$/.test(sym ?? "") && valid.has((tf ?? "").toLowerCase().replace("1D", "1d")))
    .map(([symbol, tf]) => ({ symbol, tf: tf.toLowerCase() as TF }))
    .slice(0, 12);
  const minScore = Number(process.env.MIN_SCORE ?? 60);
  const r = await runScan({ items, minScore }, { persist: true, alert: true });
  let chartAlertsTriggered = 0;
  try {
    const active = await db.select().from(chartAlerts).where(eq(chartAlerts.active, "true")).limit(30);
    for (const a of active) {
      try {
        const { candles } = await getCandles(a.symbol, a.tf as TF, 3);
        const closed = candles.length > 1 ? candles[candles.length - 2] : null;
        if (!closed) continue;
        const hit = a.direction === "above" ? closed.c >= a.price : a.direction === "below" ? closed.c <= a.price : (closed.l <= a.price && closed.h >= a.price);
        if (!hit) continue;
        await db.insert(notifications).values({ dedupeKey: `chart-alert:${a.id}`, kind: "chart-alert", title: `Price alert · ${a.symbol}`, body: `${a.symbol} ${a.tf} reached ${a.price} (close ${closed.c})`, payload: { alertId: a.id, symbol: a.symbol, tf: a.tf, price: a.price } }).onConflictDoNothing({ target: notifications.dedupeKey });
        await db.update(chartAlerts).set({ active: "false", triggeredAt: new Date() }).where(eq(chartAlerts.id, a.id));
        chartAlertsTriggered++;
      } catch { /* one alert's provider failure must not block the rest */ }
    }
  } catch { /* alert processing is best-effort; scan result remains available */ }
  try {
    await db.delete(capturedBarAggregates).where(lt(capturedBarAggregates.capturedAt, new Date(Date.now() - 30 * 86400_000)));
    await db.delete(notifications).where(lt(notifications.createdAt, new Date(Date.now() - 90 * 86400_000)));
    await db.delete(newsWindows).where(lt(newsWindows.eventAt, new Date(Date.now() - 7 * 86400_000)));
  } catch { /* cleanup is best-effort */ }
  return Response.json({ scanned: items.length, found: r.signals.length, alerted: r.alerted, newsBlocked: r.newsBlocked, chartAlertsTriggered, errors: r.errors, at: r.scannedAt });
}
