# GitHub upload layout (important)

Upload the **contents of this folder** to the repository root. Do not upload the enclosing folder `signal-pro-combined` as one nested folder.

The repository root must contain `package.json`, `src/`, `tsconfig.json`, and `next.config.ts` directly. This prevents `npm install` from failing with `ENOENT: package.json`.

## Verify the web app

```bash
npm install
npm run typecheck
npm run build
```

This project is a Next.js app with server API routes. It is not a static website and is not yet a standalone Android APK project. The live order-flow endpoints require a running Next.js server; a static-only GitHub Pages deployment will not run those API routes.

## Live feed notes

- BTC: Binance public trades WebSocket + public order-book REST snapshots; no API key or trading permission.
- Gold Flow Desk: first tries Hyperliquid `xyz:GOLD` public perpetual trades and L2; if unavailable, it falls back to Binance PAXGUSDT and labels the proxy.
- Gold candle chart remains Yahoo Finance COMEX GC=F candles. The perpetual/PAXG tape is not broker XAUUSD or COMEX GC Level 2.
- Public feeds are subject to exchange availability, rate limits, regional connectivity, and mobile network latency.
