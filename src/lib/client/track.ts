export interface TrackRow {
  id: number; symbol: string; tf: string; mode: string; direction: string; entry: number; sl: number; tp1: number; tp2: number; rr: number; tier: string;
  strategies: string[]; candlePatterns: string[]; chartPattern: string | null; status: string; resultR: number | null; createdAt: string; validated: string;
  score: number; scoreParts: { label: string; pts: number; max: number }[]; ofState: string; candleTime: number;
}

export type Period = "today" | "7d" | "all";

export function inPeriod(r: TrackRow, p: Period): boolean {
  if (p === "all") return true;
  const t = new Date(r.createdAt).getTime();
  return p === "today" ? t >= new Date().setHours(0, 0, 0, 0) : t >= Date.now() - 7 * 86400_000;
}

export interface Summary {
  total: number;
  tp2: number; // full target hit
  tp1be: number; // TP1 hit, stopped at break-even
  tp1trail: number; // TP1 hit, stopped at structure trail
  tp1run: number; // TP1 hit, still running (stop at BE)
  open: number; // entered, nothing hit yet
  sl: number;
  expired: number;
  tpHit: number; // TP2 + TP1 break-even + structure-trail exits
  running: number; // open + tp1run
  closed: number;
  wins: number;
  winRate: number | null;
  netR: number;
}

export function summarize(rows: TrackRow[]): Summary {
  const c = (s: string) => rows.filter((r) => r.status === s).length;
  const closed = rows.filter((r) => r.resultR !== null);
  const wins = closed.filter((r) => (r.resultR ?? 0) > 0).length;
  const tp2 = c("tp2"), tp1be = c("tp1be"), tp1trail = c("tp1trail"), tp1run = c("tp1"), open = c("open"), sl = c("sl"), expired = c("expired");
  return {
    total: rows.length, tp2, tp1be, tp1trail, tp1run, open, sl, expired,
    tpHit: tp2 + tp1be + tp1trail, running: open + tp1run, closed: closed.length, wins,
    winRate: closed.length ? (wins / closed.length) * 100 : null,
    netR: closed.reduce((a, r) => a + (r.resultR ?? 0), 0),
  };
}

export const SCORE_BANDS: { id: string; label: string; min: number; max: number }[] = [
  { id: "50", label: "50–59", min: 50, max: 59 },
  { id: "60", label: "60–69", min: 60, max: 69 },
  { id: "70", label: "70–79", min: 70, max: 79 },
  { id: "80", label: "80–100", min: 80, max: 100 },
];

export const STATUS_LABEL: Record<string, string> = { open: "RUNNING", tp1: "TP1 ✓ running", tp2: "TP2 HIT", tp1be: "TP1 HIT · BE", tp1trail: "TP1 HIT · TRAIL", sl: "SL HIT", expired: "EXPIRED" };
