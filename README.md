# ⚡ SIGNAL PRO VIP

Institutional-grade, mobile-first trading intelligence (Next.js 16 · TypeScript · Tailwind · PostgreSQL/Drizzle).
**Signals only — no automatic trading. No fake market data.**

## What is inside

| Area | Implementation |
| --- | --- |
| Markets | All Binance-listed USDT crypto pairs (live list), Gold (XAUUSD), 28 Forex pairs. TF: 1m 5m 15m 30m 1h 4h 1D |
| Chart | TradingView-style (`lightweight-charts` = TradingView's own engine: TV colours, crosshair, left drawing toolbar) + an optional official **TradingView widget** (TV button; custom layers cannot be drawn inside the widget) + custom overlay engine: EMA 9/20/50/200, VWAP, RSI, MACD, ATR, Bollinger, Volume Profile (POC/VAH/VAL), S/R, Fibonacci, drawing tools (trend, ray, h-line, zone, fib), SMC overlays, chart patterns, whale walls, Entry/SL/TP1/TP2 markers, zoom/pan/pinch, crosshair + OHLC, fullscreen, infinite history |
| Candlestick engine | **Engulfing only** (bullish / bearish, close-confirmed). It never signals alone — it is always combined with a pattern / level / orderflow |
| Chart-pattern engine | H&S / Inverse, Double / Triple Top & Bottom, Ascending / Descending / Symmetrical Triangle, Bull/Bear Flag, Pennants, Rising/Falling Wedge, Cup & Handle / Inverse — auto-drawn with breakout, retest, entry, SL, TP1/TP2 |
| Live Flow Desk (new) | Bid × Ask footprint by traded price bucket, per-price delta, POC, aggressive buy/sell totals, recent-trade capture window, and public order-book snapshot where available. Separate tab; does not replace the existing V2/V3 scanner. |\n| Institutional intelligence | Liquidity Heatmap (live order-book history), Whale Orders tracker (walls, changes, absorption, large prints), Liquidation Heatmap (model + real OKX liquidations), Chart Intelligence (sweeps, OB, FVG, BOS, CHoCH) |
| Coinversa Pulse | Separate section: dashboard, own liquidity heatmap, liquidations, long/short, order book, whales, freshness + API-coverage probe. Independent of SIGNAL PRO feeds |
| Strategy engine | **3 signal sources**: #1 Engulfing + Pattern, #2 and #3 = the two strategies (out of the 20 candidates) that stay above **50 % win rate** in the Backtest tab (the other 18 are removed from signals). Tests: 3 sources alone / pairs / all three, each with and without orderflow = 14 tests. 60/25/15 in-sample / out-of-sample / forward-holdout split, fees + spread + slippage |
| Orderflow | Real candle delta / CVD / absorption from Binance taker-buy volume (backtested) + live aggressive tape and big resting orders from the public order book (live only). Chart: Delta + CVD panes, ABS markers, big-order bubbles, whale walls |
| Signals | Score **0–100** (sources 35 · engulfing/pattern 15 · orderflow 25 · trend 15 · backtest quality 10). A setup shows only at/above your minimum score (default 50) and — once a backtest exists — only for combinations that passed it. Entry/SL/TP1/TP2, min R:R 1:2, fresh closed-candle setups only |
| Dashboard | Signals tab: TP hit / Running / SL hit / Expired, win rate, net R, win rate per score band and per strategy — auto-resolved against real candles every 60 s |
| Track record | Every signal (with its score breakdown) is stored in PostgreSQL and resolved on real later candles (TP1 → BE, TP2, SL) |
| API & health | In-app Coinversa key settings, provider health monitor, WebSocket test, per-request error/tier-gate handling |

## Run locally

```bash
npm install
# PostgreSQL connection string in .env  (DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/app_db)
npx drizzle-kit push --config drizzle.config.json   # creates / updates tables (new: score, score_parts, of_state columns)
npm run build && npm run start                       # or: npm run dev
```

Open `http://localhost:3000` on desktop or from an Android phone on the same network.
On Android (Chrome): ⋮ → **Add to Home screen** for a full-screen app.

## Data sources & limitations (shown in the app under Tools)

* **Crypto**: Binance market-data mirror (`data-api.binance.vision`) → OKX fallback; WebSocket live candles with automatic REST polling fallback.
* **Gold / Forex**: Yahoo Finance (keyless) candles. Gold candles = COMEX GC=F futures. For live Gold flow, SIGNAL PRO first attempts the public Hyperliquid `xyz:GOLD` perpetual order book and recent trades (REST + WebSocket); if that market/feed is unavailable, it falls back to Binance PAXGUSDT and labels it as a proxy. Neither source is the user's broker XAUUSD tape or a consolidated COMEX GC Level-2 feed. FX volume is 0 and FX has no public order book (OTC) — order-flow modules are disabled for FX.
* **Liquidation heatmap**: modelled from public candles/volume (clearly labelled estimate) plus real OKX liquidation events.
* **Coinversa**: Hyperliquid analytics. A key is required for every endpoint; Free = long/short, order book, coverage. Liquidation heatmap, risk and L4 whale endpoints need Pro — the UI shows the tier limitation.
* 1m history is limited (~1,500 bars) so scalping backtests have small samples; this is flagged by the sample-size gates.

## First run (important)

1. Open **Backtest → Run selection + tests** once per symbol. It tests the 20 candidates, keeps those above 50 %, picks the best two per mode (scalping / intraday), then tests the 3 sources ± orderflow.
2. Until a backtest exists, signals use provisional picks (`DEFAULT_PICKS` in `strategies.ts`) and are marked *unvalidated*.
3. Open **Signals → Scan market now**. Results appear in the Dashboard as the signals resolve.

## Customising

Edit `POOL` (the 20 candidates) or `ENGULF_PATTERN` in `src/lib/engine/strategies.ts`. The win-rate threshold is `MIN_WIN_RATE`; score weights are in `src/lib/engine/signals.ts`; the exit model (SL 1.5×ATR, TP1 1R with break-even, TP2 2R) is in `src/lib/engine/backtest.ts` and is shared by backtest, scanner and track record.

## Honest disclaimer

Backtests are simulations with modelled costs. They do not guarantee future results; no profit is promised. A test is enabled only after out-of-sample and forward-holdout gates; a win counts any trade that closes above 0R (TP1 + break-even included), so ~50 % is close to a coin flip — the profit-factor and out-of-sample gates stay on for that reason. With 20 candidates and 14 combos some will pass by chance — confirm with the forward Dashboard results. Live tape / big-order data cannot be backtested (exchanges publish no history).


## Live Flow Desk (separate module)

The new **Flow** tab is independent of the existing Signals / Chart / Heatmap / Coinversa / Backtest tabs. It aggregates the provider's latest public executions into price buckets and displays bid-side aggressive sells, ask-side aggressive buys, delta, POC and the current public book snapshot. It refreshes approximately every 2.5 seconds while the tab is open.

**Data integrity notes**
- Crypto footprint: Binance public recent trades (OKX fallback), not a broker-specific feed. Binance documents public real-time trade and depth streams; the current module polls the provider's recent-trade endpoint rather than maintaining a full exchange WebSocket depth reconstruction.
- Gold: current free source is PAXGUSDT as a clearly labelled proxy in the existing provider layer; it is not the user's broker XAUUSD tape or COMEX GC futures order flow.
- Forex: spot FX is OTC. This module does not fabricate bid/ask footprint or exchange order-book data where a consolidated public feed does not exist.
- The footprint is a recent-trades snapshot (the API returns up to the provider's recent-trade window), not a complete historical session footprint. Full CME-style futures footprint / Level 2 requires an appropriately licensed real-time exchange feed and contract mapping.

This module is analysis-only. It does not place orders.


## Flow Desk V1.1 upgrade

- **Live tape:** Flow Desk opens a Binance public trade WebSocket for supported spot crypto symbols and a Hyperliquid public WebSocket for `xyz:GOLD` trades + L2 where available. If Gold REST resolves to the PAXG proxy, the browser switches to the Binance PAXG trade stream. REST remains the initial snapshot and fallback. This is event-driven delivery, not nanosecond latency: exchange processing, public internet, device/browser scheduling and mobile connectivity all add delay.
- **Historical footprint log:** the app records observed footprint snapshots locally on the device (up to 2,000 points per symbol). This history starts when the upgraded app is first run; it is not a retroactive archive of historical individual trades.
- **Persistent liquidity heatmap:** recent order-book snapshots (up to the existing 300-snapshot limit) are retained in browser local storage so the heatmap can survive tab changes and reloads on the same device.
- **Coinversa Pulse setup:** the separate Coinversa tab includes its own API-key entry and clear-key control. Existing Coinversa endpoints refresh at configured 30–60 second intervals, subject to API tier and rate limits.
- **Key security:** browser-stored API keys can be extracted by someone with access to the device/browser. Use a restricted/read-only key; never use a wallet seed, private key or trading-enabled credential. Server-side secret storage would be safer but is not required for this direct-key setup.
- **Nano-second request:** true nanosecond end-to-end delivery is not possible over public internet/WebSocket/mobile browser APIs. Flow Desk uses exchange WebSocket push for individual trade events; Coinversa REST data remains governed by its own rate limits.
- **Data scope:** exchange footprint and order book are venue-specific. PAXGUSDT remains a labelled gold proxy, not broker XAUUSD or CME GC order flow. Spot FX remains OTC and does not have a consolidated public footprint/order book. Historical footprint is locally captured, not fabricated.


## Changes in this version (v2 upgrade)

- **Honest backtest gates:** extra `wrStrict` (TP1+break-even counts as half a win), minimum 30 trades, expectancy ≥ 0.05R after costs, strict win rate ≥ 40%, on top of the existing >50% and out-of-sample/forward gates.
- **24 candidate strategies** (new: RSI Divergence, CVD Divergence, Delta Absorption Reversal, Volume-confirmed Donchian Breakout).
- **Signal filters:** higher-timeframe trend filter (counter-trend setups are blocked), entry-freshness (price must be within 0.6 ATR of entry), live tape/walls only used for setups from the last bar, structure-based stop (beyond the last 6 bars' swing, 0.8–2.2 ATR), BTC regime penalty for alts, long/short crowding (OKX) contrarian points, session penalty for gold/forex scalping, forex minimum score 65, max 3 same-direction alt setups per mode.
- **CVD divergence** added to the orderflow score.
- Score is now `points earned / points available`, so extra parts rescale fairly.
- **In-app notifications + background scan** (`/api/notifications`, `/api/cron/scan`, `.github/workflows/scan.yml`), **one-click table setup** (`/api/setup`), lazy DB connection (build works without `DATABASE_URL`). See `DEPLOY-VERCEL.md`.

Note: live signal stops now use structure when available, while the backtest model still uses the fixed 1.5×ATR stop, so live levels can differ slightly from the backtested model. No news-calendar filter is included (no free reliable feed).

## Latest reliability update
See [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) for implemented fixes, verification results, and features that still need a separate development pass.
