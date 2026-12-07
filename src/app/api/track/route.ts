import { db } from "@/db";
import { signals } from "@/db/schema";
import { desc, eq, inArray } from "drizzle-orm";
import { getCandles } from "@/lib/server/providers";
import { classify, defaultCosts, tfMs } from "@/lib/markets";
import { costPct, MAX_HOLD } from "@/lib/engine/backtest";
import { hasValidCronAuth, rateLimit, sameOrigin } from "@/lib/server/security";
import type { TF } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const rows = await db.select().from(signals).orderBy(desc(signals.createdAt)).limit(500);
    return Response.json({ rows });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Resolve open / TP1-running signals against real candles that printed after the signal. */
export async function POST(req: Request) {
  if (!hasValidCronAuth(req) && !sameOrigin(req)) return Response.json({ error: "Unauthorized: use same-origin app request or CRON_SECRET bearer token" }, { status: 401 });
  const limited = rateLimit(req, "track", 6, 60_000);
  if (limited) return limited;
  try {
    const open = await db.select().from(signals).where(inArray(signals.status, ["open", "tp1"])).limit(12);
    let resolved = 0;
    const errors: string[] = [];
    for (const s of open) {
      try {
        const ms = tfMs(s.tf as TF);
        const { candles } = await getCandles(s.symbol, s.tf as TF, Math.min(300, MAX_HOLD + 5));
        const allAfter = candles.filter((c) => c.t >= s.candleTime + ms && c.t + ms <= Date.now());
        const after = allAfter.filter((c) => c.t > (s.lastTrackedCandleTime ?? 0));
        const dir = s.direction === "BUY" ? 1 : -1;
        const risk = Math.abs(s.entry - s.sl);
        if (!(risk > 0) || !Number.isFinite(risk)) throw new Error("Signal has invalid entry/stop risk; skipping resolver update");
        const costR = ((costPct(defaultCosts(classify(s.symbol))) / 100) * s.entry) / risk;
        let state = s.status === "tp1" ? 1 : 0;
        let sl = s.currentSl ?? (state === 1 ? s.entry : s.sl);
        let status = s.status;
        let r: number | null = null;
        const remainingHoldBars = Math.max(0, MAX_HOLD - Math.max(0, allAfter.length - after.length));
        for (let k = 0; k < Math.min(after.length, remainingHoldBars); k++) {
          const c = after[k];
          const hitSL = dir === 1 ? c.l <= sl : c.h >= sl;
          const hitTP1 = dir === 1 ? c.h >= s.tp1 : c.l <= s.tp1;
          const hitTP2 = dir === 1 ? c.h >= s.tp2 : c.l <= s.tp2;
          const r1 = Math.abs(s.tp1 - s.entry) / risk;
          const r2 = Math.abs(s.tp2 - s.entry) / risk;
          if (state === 0) {
            if (hitSL) { status = "sl"; r = -1 - costR; break; }
            if (hitTP2) { status = "tp2"; r = 0.5 * r1 + 0.5 * r2 - costR; break; }
            if (hitTP1) { state = 1; sl = s.entry; status = "tp1"; }
          } else if (hitSL) { status = sl === s.entry ? "tp1be" : "tp1trail"; r = 0.5 * r1 + 0.5 * (((sl - s.entry) * dir) / risk) - costR; break; }
          else if (hitTP2) { status = "tp2"; r = 0.5 * r1 + 0.5 * r2 - costR; break; }
          // Closed-bar structure trail; the newly calculated stop applies to the next candle only.
          if (state === 1 && k + 1 < after.length) {
            const barIndex = allAfter.findIndex((x) => x.t === c.t);
            const from = Math.max(0, barIndex - 4);
            const window = allAfter.slice(from, barIndex + 1);
            const extreme = dir === 1 ? Math.min(...window.map((x) => x.l)) : Math.max(...window.map((x) => x.h));
            const trs = window.slice(1).map((x, j) => Math.max(x.h - x.l, Math.abs(x.h - window[j].c), Math.abs(x.l - window[j].c)));
            const atr = trs.length ? trs.reduce((a, b) => a + b, 0) / trs.length : risk / 1.5;
            const trail = extreme - dir * 0.15 * atr;
            sl = dir === 1 ? Math.max(sl, s.entry, trail) : Math.min(sl, s.entry, trail);
          }
        }
        if (r === null && allAfter.length >= MAX_HOLD) {
          const last = allAfter[Math.min(MAX_HOLD - 1, allAfter.length - 1)];
          const mkt = ((last.c - s.entry) * dir) / risk;
          const r1 = Math.abs(s.tp1 - s.entry) / risk;
          status = "expired";
          r = (state === 0 ? mkt : 0.5 * r1 + 0.5 * mkt) - costR;
        }
        if (status !== s.status || r !== null || sl !== (s.currentSl ?? s.sl) || after.length > 0) {
          await db.update(signals).set({ status, currentSl: sl, lastTrackedCandleTime: after.length ? after[after.length - 1].t : s.lastTrackedCandleTime, resultR: r, resolvedAt: r !== null ? new Date() : null }).where(eq(signals.id, s.id));
          if (r !== null) resolved++;
        }
      } catch (e) {
        errors.push(`${s.symbol} ${s.tf}: ${(e as Error).message}`);
      }
    }
    return Response.json({ checked: open.length, resolved, errors });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
