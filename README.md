# NIFTY Options Live OI Monitor

Backend (FastAPI + WebSocket) polls Angel One SmartAPI for live LTP + Open
Interest on the ATM strike and 2 strikes below it (CE + PE), computes
instant / 1-min / 5-min OI change signals from an in-memory rolling buffer,
and streams updates to the frontend over a WebSocket.

## Why not poll every 1 second with candle/OI history endpoints

Angel's historical `getCandleData` / `getOIData` endpoints are not designed
for high-frequency polling and doing so (3 strikes × CE/PE × 2 intervals ×
2 endpoints = 24 calls/cycle) would blow through rate limits almost
immediately. Instead, this app uses `getMarketData(mode="FULL", ...)`,
which:
- returns live LTP + Open Interest
- supports batching up to 50 tokens in a single request
- is rate-limited to 1 request/second

So the backend does **one call per second** for all 6 tracked tokens, and
derives 1-min/5-min-style OI change by diffing against its own snapshot
history — no separate historical API calls needed for live signals.

**Verify before going live:** I could not confirm Angel's exact JSON key
name for open interest in `FULL` mode from currently accessible docs — the
code tries `opnInterest`, `openInterest`, and `oi` in that order and logs a
warning if none are present. Run once with `LOG_LEVEL=DEBUG` and inspect a
raw response to confirm the correct key before relying on this in a live
session, and correct `_OI_KEYS` in `app/market_feed.py` if needed.

## Backend setup

```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # fill in your credentials
uvicorn app.main:app --reload --port 8000
```

## Frontend setup

```bash
cd frontend
npm install
cp .env.example .env   # adjust VITE_WS_URL if backend isn't on localhost:8000
npm run dev
```

Open http://localhost:5173 — the table updates live as the backend
broadcasts snapshots over `ws://localhost:8000/ws/oi`.

## Production notes / what's still needed before deploying unattended

- **Market hours guard**: the poll loop currently runs continuously. Add a
  check against NSE trading hours (and a holiday calendar) so it doesn't
  poll — and doesn't error on empty data — outside 09:15–15:30 IST.
- **Rate limit safety margin**: `POLL_INTERVAL_SECONDS` defaults to 1.2s,
  slightly above the 1s limit, as a buffer. Angel also layers per-minute
  and per-hour caps on top of the per-second limit (exact current numbers
  weren't available from the docs I could access) — check your dashboard
  for your account's actual caps before tightening this.
- **Process supervision**: run the backend under something that restarts it
  on crash (systemd, supervisor, or a container orchestrator), since a
  long-lived polling loop will eventually hit an unexpected error.
- **Persistence**: history is in-memory only and resets on restart. Add a
  database or file log if you need to retain data across restarts or
  analyze it after the session ends.
- **Secrets**: `.env` holds your MPIN and TOTP secret in plaintext — treat
  the deployment environment accordingly (no committing `.env`, restrict
  file permissions, consider a secrets manager for real production use).
- **HTTPS/WSS**: for any deployment beyond localhost, put this behind
  TLS (e.g. nginx/Caddy terminating HTTPS, `wss://` for the WebSocket).
