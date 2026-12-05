# MOXY PLAY — OWNER ACTIONS REQUIRED

**Current Status:** Ready for controlled hosted staging once the owner supplies external hosting & domain prerequisites. Public production launch remains **UNAUTHORIZED**.

---

## 1. Hosting & Infrastructure

1. **Select hosting provider** and provision managed **PostgreSQL 16** + **Redis 7**.
2. **Provision HTTPS domains** for Web Mini App (`WEB_APP_URL`), API (`VITE_API_URL` / `VITE_SOCKET_URL`), and Bot Webhook (`https://<bot-domain>/webhook`).
3. **Configure hosting secrets** in the provider's secret manager (never commit to Git):
   - `TELEGRAM_BOT_TOKEN` (staging `@moxyplay2_bot` — rotate via BotFather if any earlier manual ZIP was shared with external parties)
   - `TELEGRAM_WEBHOOK_SECRET`, `JWT_SECRET`, `METRICS_TOKEN`, `DATABASE_URL`, `REDIS_URL`
   - `APP_ENV=staging`, `NODE_ENV=production`, `TRUST_PROXY=1` (or provider proxy CIDRs)

## 2. Telegram Staging Activation (Authorized Only After HTTPS Domain Is Live)

4. Register the **staging** webhook on `@moxyplay2_bot` only (`setWebhook` -> `https://<staging-bot-domain>/webhook` with `secret_token`), and set the staging Mini App URL in BotFather (`/setmenubutton` / `/newapp`).
5. **Do NOT modify** production `@MOXYPLAYBot` webhook, token, or Mini App URL.

## 3. Product & Legal Decisions Blocking Public Launch

6. **`DEC-001`..`DEC-004`:** Legal entity details, approved `TERMS_URL` & `PRIVACY_URL`, Dispute Resolution Policy (`DISPUTED` match closure rules), and Editorial Review & Approval of the 152 Quick Trivia questions (Trivia remains disabled in production).
7. **Live Acceptance:** Test `@moxyplay2_bot` inside real Telegram iOS/Android/Desktop clients at `375x812` and slow mobile networks, then run `scripts/socketio-load-test.mjs` against the hosted staging URL.
