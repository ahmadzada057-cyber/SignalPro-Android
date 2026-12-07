import { getPool } from "@/db";
import { hasValidCronAuth, rateLimit } from "@/lib/server/security";

export const dynamic = "force-dynamic";

const SQL = `
CREATE TABLE IF NOT EXISTS signals (
  id serial PRIMARY KEY,
  key text NOT NULL,
  symbol text NOT NULL,
  tf text NOT NULL,
  mode text NOT NULL,
  direction text NOT NULL,
  entry double precision NOT NULL,
  sl double precision NOT NULL,
  current_sl double precision,
  last_tracked_candle_time bigint,
  tp1 double precision NOT NULL,
  tp2 double precision NOT NULL,
  rr double precision NOT NULL,
  tier text NOT NULL,
  strategies jsonb NOT NULL,
  candle_patterns jsonb NOT NULL,
  chart_pattern text,
  validated text NOT NULL DEFAULT 'unvalidated',
  score integer NOT NULL DEFAULT 0,
  score_parts jsonb NOT NULL DEFAULT '[]'::jsonb,
  of_state text NOT NULL DEFAULT 'n/a',
  candle_time bigint NOT NULL,
  status text NOT NULL DEFAULT 'open',
  result_r double precision,
  max_hold_bars integer NOT NULL DEFAULT 100,
  created_at timestamp NOT NULL DEFAULT now(),
  resolved_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS signals_key_idx ON signals (key);
ALTER TABLE signals ADD COLUMN IF NOT EXISTS current_sl double precision;
ALTER TABLE signals ADD COLUMN IF NOT EXISTS last_tracked_candle_time bigint;
CREATE INDEX IF NOT EXISTS signals_status_idx ON signals (status);
CREATE TABLE IF NOT EXISTS backtest_runs (
  id serial PRIMARY KEY,
  symbol text NOT NULL,
  timeframes jsonb NOT NULL,
  costs jsonb NOT NULL,
  summary jsonb NOT NULL,
  results jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS backtest_symbol_idx ON backtest_runs (symbol);
CREATE TABLE IF NOT EXISTS notifications (
 id serial PRIMARY KEY, dedupe_key text NOT NULL UNIQUE, kind text NOT NULL, title text NOT NULL, body text NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb, read_at timestamp, created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications(created_at);
CREATE TABLE IF NOT EXISTS captured_bar_aggregates (
 id serial PRIMARY KEY, symbol text NOT NULL, tf text NOT NULL, bar_time bigint NOT NULL, source text NOT NULL,
 footprint jsonb NOT NULL DEFAULT '{}'::jsonb, oi double precision, funding double precision, spot_cvd double precision,
 perp_cvd double precision, liquidations jsonb NOT NULL DEFAULT '[]'::jsonb, captured_at timestamp NOT NULL DEFAULT now(),
 UNIQUE(symbol, tf, bar_time)
);
CREATE INDEX IF NOT EXISTS captured_bar_time_idx ON captured_bar_aggregates(captured_at);
CREATE TABLE IF NOT EXISTS chart_alerts (
 id serial PRIMARY KEY, symbol text NOT NULL, tf text NOT NULL, price double precision NOT NULL,
 direction text NOT NULL DEFAULT 'cross', active text NOT NULL DEFAULT 'true', triggered_at timestamp,
 dedupe_key text NOT NULL UNIQUE, created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chart_alerts_active_idx ON chart_alerts(active);
CREATE TABLE IF NOT EXISTS trade_journal (
 id serial PRIMARY KEY, signal_id integer, symbol text NOT NULL, direction text NOT NULL, entry double precision NOT NULL,
 exit double precision, size double precision NOT NULL DEFAULT 0, result_r double precision, notes text NOT NULL DEFAULT '', created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
 id serial PRIMARY KEY, endpoint text NOT NULL UNIQUE, keys jsonb NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS market_cache (
 key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamp NOT NULL, updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_cache_expiry_idx ON market_cache(expires_at);
CREATE TABLE IF NOT EXISTS news_windows (
 id serial PRIMARY KEY, name text NOT NULL, event_at timestamp NOT NULL, symbols jsonb NOT NULL,
 before_minutes integer NOT NULL, after_minutes integer NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS backtest_jobs (
 id serial PRIMARY KEY, job_key text NOT NULL UNIQUE, symbol text NOT NULL, tf text NOT NULL,
 status text NOT NULL DEFAULT 'queued', progress integer NOT NULL DEFAULT 0, result jsonb, error text,
 updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS backtest_jobs_status_idx ON backtest_jobs(status);
`;

/** One-time table creation (no PC needed): open  https://YOUR-APP.vercel.app/api/setup?key=CRON_SECRET  once. Safe to repeat. */
export async function GET(req: Request) {
  if (!hasValidCronAuth(req)) {
    return Response.json({ error: "Unauthorized — set CRON_SECRET in Vercel and open /api/setup?key=<that value>" }, { status: 401 });
  }
  const limited = rateLimit(req, "setup", 2, 60_000);
  if (limited) return limited;
  try {
    await getPool().query(SQL);
    return Response.json({ ok: true, message: "Tables are ready." });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
