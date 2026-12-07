import {
  bigint,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Track record: every signal that the scanner generates is persisted here so
 * that forward-testing (TP1 / TP2 / BE / SL) is based on real, time-stamped data.
 */
export const signals = pgTable(
  "signals",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    symbol: text("symbol").notNull(),
    tf: text("tf").notNull(),
    mode: text("mode").notNull(),
    direction: text("direction").notNull(),
    entry: doublePrecision("entry").notNull(),
    sl: doublePrecision("sl").notNull(),
    currentSl: doublePrecision("current_sl"),
    lastTrackedCandleTime: bigint("last_tracked_candle_time", { mode: "number" }),
    tp1: doublePrecision("tp1").notNull(),
    tp2: doublePrecision("tp2").notNull(),
    rr: doublePrecision("rr").notNull(),
    tier: text("tier").notNull(),
    strategies: jsonb("strategies").$type<string[]>().notNull(),
    candlePatterns: jsonb("candle_patterns").$type<string[]>().notNull(),
    chartPattern: text("chart_pattern"),
    validated: text("validated").notNull().default("unvalidated"),
    score: integer("score").notNull().default(0),
    scoreParts: jsonb("score_parts").$type<{ label: string; pts: number; max: number }[]>().notNull().default([]),
    ofState: text("of_state").notNull().default("n/a"),
    candleTime: bigint("candle_time", { mode: "number" }).notNull(),
    status: text("status").notNull().default("open"),
    resultR: doublePrecision("result_r"),
    maxHoldBars: integer("max_hold_bars").notNull().default(100),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at"),
  },
  (t) => [
    uniqueIndex("signals_key_idx").on(t.key),
    index("signals_status_idx").on(t.status),
  ],
);

/** Saved backtest runs: selection of the 20 candidates + 14 combo tests of the 3 signal sources (± orderflow). */
export const backtestRuns = pgTable(
  "backtest_runs",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    timeframes: jsonb("timeframes").$type<string[]>().notNull(),
    costs: jsonb("costs").notNull(),
    summary: jsonb("summary").notNull(),
    results: jsonb("results").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("backtest_symbol_idx").on(t.symbol)],
);


/** Idempotent in-app events; dedupeKey prevents duplicate cron/resolver events. */
export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(), dedupeKey: text("dedupe_key").notNull(),
  kind: text("kind").notNull(), title: text("title").notNull(), body: text("body").notNull(),
  payload: jsonb("payload").notNull().default({}), readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("notifications_dedupe_idx").on(t.dedupeKey), index("notifications_created_idx").on(t.createdAt)]);

/** Per-bar locally captured aggregates; this is not a historical backfill. */
export const capturedBarAggregates = pgTable("captured_bar_aggregates", {
  id: serial("id").primaryKey(), symbol: text("symbol").notNull(), tf: text("tf").notNull(),
  barTime: bigint("bar_time", { mode: "number" }).notNull(), source: text("source").notNull(),
  footprint: jsonb("footprint").notNull().default({}), oi: doublePrecision("oi"), funding: doublePrecision("funding"),
  spotCvd: doublePrecision("spot_cvd"), perpCvd: doublePrecision("perp_cvd"), liquidations: jsonb("liquidations").notNull().default([]),
  capturedAt: timestamp("captured_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("captured_bar_key_idx").on(t.symbol, t.tf, t.barTime), index("captured_bar_time_idx").on(t.capturedAt)]);

export const chartAlerts = pgTable("chart_alerts", {
  id: serial("id").primaryKey(), symbol: text("symbol").notNull(), tf: text("tf").notNull(),
  price: doublePrecision("price").notNull(), direction: text("direction").notNull().default("cross"),
  active: text("active").notNull().default("true"), triggeredAt: timestamp("triggered_at"),
  dedupeKey: text("dedupe_key").notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("chart_alerts_dedupe_idx").on(t.dedupeKey), index("chart_alerts_active_idx").on(t.active)]);

export const tradeJournal = pgTable("trade_journal", {
  id: serial("id").primaryKey(), signalId: integer("signal_id"), symbol: text("symbol").notNull(),
  direction: text("direction").notNull(), entry: doublePrecision("entry").notNull(), exit: doublePrecision("exit"),
  size: doublePrecision("size").notNull().default(0), resultR: doublePrecision("result_r"), notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(), endpoint: text("endpoint").notNull(), keys: jsonb("keys").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("push_endpoint_idx").on(t.endpoint)]);

export const marketCache = pgTable("market_cache", {
  key: text("key").primaryKey(), value: jsonb("value").notNull(), expiresAt: timestamp("expires_at").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("market_cache_expiry_idx").on(t.expiresAt)]);

export const newsWindows = pgTable("news_windows", {
  id: serial("id").primaryKey(), name: text("name").notNull(), eventAt: timestamp("event_at").notNull(),
  symbols: jsonb("symbols").$type<string[]>().notNull(), beforeMinutes: integer("before_minutes").notNull(),
  afterMinutes: integer("after_minutes").notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const backtestJobs = pgTable("backtest_jobs", {
  id: serial("id").primaryKey(), jobKey: text("job_key").notNull(), symbol: text("symbol").notNull(), tf: text("tf").notNull(),
  status: text("status").notNull().default("queued"), progress: integer("progress").notNull().default(0),
  result: jsonb("result"), error: text("error"), updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("backtest_jobs_key_idx").on(t.jobKey), index("backtest_jobs_status_idx").on(t.status)]);
