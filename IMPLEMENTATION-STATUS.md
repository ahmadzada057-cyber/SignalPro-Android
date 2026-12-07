# SIGNAL PRO V2 — implementation status

This update preserves the signal-only design. No broker execution, external messaging integration, paid API, or paid infrastructure was added.

## Implemented in this update

- Same-origin checks on browser mutation routes, bearer-secret protection for scheduled tracking/setup/cron, and best-effort per-instance rate limits.
- Bounded backtest provider load: sequential candle fetches, 600-bar cap, and 60-second function configuration instead of the previous 120-second configuration.
- Provider candle normalization: malformed OHLCV bars are dropped, timestamps deduplicated/sorted, and stale latest feeds are rejected with an explicit provider error.
- Prior completed daily high/low and confirmed higher-timeframe swing levels are passed to the orderflow key-level gate.
- Closed-bar structure trailing after TP1 is applied to both the historical simulator and live forward tracker. The tracker persists its current stop and last processed candle time to avoid replaying old bars with a newer stop.
- In-app notification persistence and notification bell/read controls. `alerted` now counts newly inserted in-app notifications, not external push delivery.
- Chart price-alert API and chart UI; scheduled scan evaluates active alerts and creates in-app notifications.
- Manual trade journal API and a basic journal form in Tools.
- Manual news blackout windows API and Tools form. The scanner skips matching symbols only inside the user-entered event window; this is not an external economic calendar.
- Closed-bar aggregate capture from real provider candles only. Capture begins after deployment; it is not historical footprint backfill. Captured aggregates and old notifications/news windows are pruned by the scheduled scan.
- Added security and structure-trailing synthetic tests; removed legacy external-messaging references from project documentation.

## Still incomplete / requires further work

- Backtest still runs synchronously. It is bounded, but a true queued/chunked worker using `backtest_jobs` is not yet wired end-to-end; large multi-timeframe runs may still approach Hobby execution limits.
- The in-memory rate limiter is per serverless instance, not distributed. A shared DB-backed or edge rate limiter would be stronger, but adds latency and contention.
- Push notifications/VAPID delivery are not implemented. Alerts are in-app only.
- Historical exchange-native footprint, diagonal bid/ask imbalance, and confirmed auction/absorption detection are not available from current public feeds. Live tape markers remain explicitly heuristic candidates.
- No external economic calendar is connected; blackout events are manually entered by the user.
- Full chart replay, multi-layout presets, settings export/import, Monte Carlo, strategy comparison UI, correlation analytics UI, and full virtual-account simulation are not implemented in this pass.
- Market cache table is not yet used as a shared provider cache; provider cache remains per serverless instance.
- API-level authentication is same-origin for browser mutations and CRON_SECRET for scheduled tracking; the app still has no user accounts or per-user data isolation. Do not expose this deployment as a multi-tenant service without adding identity/access controls.

## Verification

- TypeScript/TSX transpile syntax diagnostics: 0 across 52 source/test files.
- Synthetic runtime tests: 11 passed using the globally available `ts-node` in transpile-only mode. Core engine + security modules and their tests also passed a strict targeted TypeScript check.
- Full `npm run typecheck`, `npm test` under the project package script, and `npm run build` were not run because dependency installation repeatedly timed out in this environment. Run the GitHub Actions CI workflow after pushing; do not treat syntax transpilation as a full typecheck/build.
- Live provider, Neon database migrations, Vercel Hobby execution time, browser push, and Android device behavior have not been verified from this environment.
