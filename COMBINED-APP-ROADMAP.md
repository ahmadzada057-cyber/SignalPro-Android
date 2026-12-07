# SIGNAL PRO — Combined App

## Included in this package now

This project combines the original uploaded SIGNAL PRO application with the Flow Desk V1.1 upgrades in one Next.js app. Original modules remain available, with Flow Desk added as an independent module.

### Existing application modules
- Signals scanner
- Chart and chart tools
- SIGNAL PRO liquidity heatmap
- Coinversa Pulse analytics
- Backtesting
- Tools and settings
- Shared market selector for crypto, gold and forex symbols (actual feed coverage varies by provider)

### Flow Desk module
- Bid × Ask footprint ladder from available trade prints
- Delta and POC calculations
- Binance public trade WebSocket for supported spot crypto symbols; Hyperliquid `xyz:GOLD` trades + L2 WebSocket where available, with labelled Binance PAXGUSDT fallback
- REST initial snapshot/fallback and WebSocket reconnect
- Historical footprint observations stored locally on the device (up to 2,000 points per symbol)
- Liquidity heatmap order-book snapshot persistence

### Coinversa Pulse setup
- Separate Coinversa tab and API-key input
- Key sent to the Coinversa API proxy as a request header
- Existing Coinversa analytics use provider endpoints and their tier/rate limits
- Clear-key control

## Important feed and security limits

- Nanosecond end-to-end delivery is not realistic over public internet, WebSocket, Android browser and third-party APIs. Flow Desk uses exchange-pushed trade events, but real latency varies.
- Coinversa refresh cadence and endpoint access are controlled by its API tier and rate limits; a key does not bypass restrictions.
- Browser-local API keys can be extracted by someone with access to the device/browser. Use a restricted/read-only key. Never paste a wallet seed, private key or trading password.
- Crypto footprint/order book is venue-specific. Gold live flow prefers Hyperliquid `xyz:GOLD` perpetual; Binance PAXGUSDT is a labelled fallback. Neither is broker XAUUSD or CME GC order flow. Spot FX is OTC and has no consolidated public order book.
- Local history begins accumulating after this version is installed and running. It is not a backfilled archive of historical tick-by-tick trades.
- No automatic order execution.

## Planned next integration phases (not completed functionality)

1. Unified signal engine combining existing scanner signals with Flow Desk delta/imbalance/absorption and Coinversa context, with source visibility.
2. TradingCursor connection after its supported API/connector schema and permissions are verified.
3. Unified Crypto + Gold + Forex signal board with source freshness, confidence breakdown, entry, SL, TP1/TP2 and minimum planned RR 1:2. No signal when required data is stale or unavailable.
4. Historical footprint replay and export; distinguish locally captured history from provider history.
5. Advanced liquidity heatmap: wall persistence, replenishment, sweeps and absorption labels where supported by the feed.
6. Alerts and manual execution workflow. No automatic order execution.

## Android deployment

This is a responsive web app/PWA-style project, not a signed Android APK. Verify before deployment:

```bash
npm install
npm run typecheck
npm run build
npm run start
```

Keep this combined app in a separate branch/repository until tested; do not overwrite existing V2/V3.
