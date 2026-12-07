# SIGNAL PRO — Vercel (free) par chalane ke steps

Sab kuch mobile se ho sakta hai. Repository ke root me `package.json`, `src/`, `.github/` direct hon.

## 1) Free database (Neon)
1. neon.tech par account banayein → New Project.
2. **Connection string** copy karein (`postgresql://...?sslmode=require`).

## 2) GitHub
1. Naya repository banayein, is zip ka **andar ka content** upload karein (folder ke andar folder nahi).

## 3) Vercel
1. vercel.com → Add New → Project → apna GitHub repo import karein (Framework: Next.js, auto).
2. Deploy se pehle **Environment Variables** me ye daalein:
   - `DATABASE_URL` = Neon ki connection string
   - `CRON_SECRET` = koi lamba random text (yaad rakhein)
   - (optional) `WATCHLIST`, `MIN_SCORE` — `.env.example` dekhein
3. Deploy dabayein.

## 4) Tables ek baar banayein
Browser me kholein (apna URL + secret):
`https://APNA-APP.vercel.app/api/setup?key=CRON_SECRET`
`{"ok":true}` aaye to database tayyar hai. (Dobara kholne me koi nuqsan nahi.)

## 5) Phone me install
Chrome me app kholein → ⋮ → **Add to Home screen**.

## 6) Backtest chalayein (zaroori)
App ke **Backtest** tab me har us symbol par ek baar run karein jo aap trade karte hain (BTCUSDT, XAUUSD…).
Iske baghair signals "unvalidated" dikhte hain; backtest ke baad sirf wahi combinations aate hain jo gates pass karein.

## 7) Background scan + in-app alerts (free)
Repo → Settings → Secrets and variables → Actions → New secret:
- `APP_URL` = `https://APNA-APP.vercel.app`
- `CRON_SECRET` = wahi jo Vercel me daala

`.github/workflows/scan.yml` har ~5 minute scan chalata hai, naye signals ko database mein record karta hai, in-app alerts banata hai, chart price alerts evaluate karta hai aur purane signals ka TP/SL result update karta hai. Tracking endpoint ko `CRON_SECRET` bearer token chahiye.

## 8) APK (optional)
Actions tab → **Build Android APK** → Run workflow. Ye ek Android shell banata hai jo aapka Vercel URL kholta hai
(`APP_URL` secret chahiye). Artifacts se `app-debug.apk` download karke install karein.
Ye workflow bina test chalai gayi hai; fail ho to error log bhej dein.

## Free plan ki hadein
- Vercel Hobby par function time limit hoti hai; Backtest tab zyada deir le sakta hai. Project me "Fluid Compute" on rakhein (new projects me default hai).
- GitHub Actions ka schedule kabhi kabhi kuch minute late hota hai.
- Binance kuch regions/IPs ko block karta hai; code OKX par fallback karta hai. Agar crypto data na aaye to Vercel → Settings → Functions → Region badal kar dekhein.


## 8) Security, in-app alerts & optional tools
- Browser mutation routes validate same-origin requests and apply best-effort per-instance rate limits. Vercel serverless instances do not share this in-memory limiter; use an external shared limiter if stronger distributed protection becomes necessary.
- `/api/notifications` lists and marks in-app alerts read. `/api/chart-alerts` creates/list/deactivates price alerts; the background scan evaluates them. `/api/journal` stores manual trade notes.
- `/api/track` POST accepts same-origin dashboard requests or `Authorization: Bearer $CRON_SECRET` for scheduled tracking.
- Backtest data per timeframe is capped at 600 candles and fetched sequentially to reduce provider bursts and memory use. The run remains synchronous; if a Vercel invocation approaches its execution limit, use a queued worker architecture before increasing the watchlist/history.
- Captured bar aggregates are recorded only from provider-observed closed candles from the moment capture is enabled; this is not a historical footprint backfill.
- Push delivery/VAPID, exchange-native historical footprint, economic-news blackout, Monte Carlo and full candle replay are not enabled by this change. Do not treat proxy orderflow as exchange-native data.
