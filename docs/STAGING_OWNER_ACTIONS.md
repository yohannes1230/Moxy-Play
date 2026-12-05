# MOXY PLAY — OWNER HANDOFF & ACTION REGISTER

**Document Reference:** `docs/STAGING_OWNER_ACTIONS.md`  
**Date:** 5 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`

> **Security Policy:** Never paste secrets, bot tokens, database passwords, or signing keys into chat or commit them to Git. Configure all credentials directly in the host/orchestrator environment or gitignored `.env.staging` / `.env` files.

---

## 1. Owner Actions Required for Hosted Staging & Telegram Activation

| Item                            | Required Input / Action                                                                                                                      |  Blocks Staging Activation?   | Blocks Public Launch? |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------: | :-------------------: |
| **Hosting Provider**            | Select hosting target (VPS / PaaS supporting Node 24, PG16, Redis 7, HTTPS/WSS)                                                              |            **Yes**            |        **Yes**        |
| **Staging Domain**              | Supply HTTPS domains (`<YOUR_STAGING_WEB_DOMAIN>`, `<YOUR_STAGING_API_DOMAIN>`)                                                              |            **Yes**            |        **No**         |
| **Dedicated Staging Bot Token** | Create/provide a staging bot token via `@BotFather` (never reuse prod `@MOXYPLAYBot` token in staging)                                       | **Yes** (for live TG staging) |        **No**         |
| **Staging Webhook Secret**      | Generate random >=16-char `TELEGRAM_WEBHOOK_SECRET` and register staging webhook via HTTPS `setWebhook`                                      | **Yes** (for live TG staging) |        **No**         |
| **Staging Strong Secrets**      | Generate `JWT_SECRET` (>=32 random bytes), `STAGING_PG_PASSWORD`, `STAGING_REDIS_PASSWORD` (reject local fallback passwords on remote hosts) |            **Yes**            |        **No**         |

---

## 2. Owner & Legal Actions Required Before Public Launch (`TD-006`)

| ID               | Required Decision / Approval                                                                                                                                       | Owner             |                Blocks Public Launch?                 |
| :--------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------- | :--------------------------------------------------: |
| **DEC-001**      | Confirm Mini App Short Name (`/newapp`, recommended: `arena` -> `https://t.me/MOXYPLAYBot/arena`)                                                                  | Owner             |                       **Yes**                        |
| **DEC-002**      | Confirm Production Domain & Hosting Provider (`WEB_APP_URL`, `CORS_ORIGIN`, `VITE_API_URL`, `VITE_SOCKET_URL`)                                                     | Owner             |                       **Yes**                        |
| **DEC-003**      | Confirm Official Telegram Community Channel URL                                                                                                                    | Owner             |                  **Yes** (or omit)                   |
| **DEC-004**      | Approve & host `TERMS_URL` and `PRIVACY_URL` (`TERMS_DRAFT_2026_V1`) + sign off on `audit_logs`/`match_snapshots` retention (`docs/DATA_RETENTION_AND_PRIVACY.md`) | Owner + Legal     |                       **Yes**                        |
| **PROD-CREDS**   | Provision production `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `@MOXYPLAYBot` `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`                                     | Owner Ops         |                       **Yes**                        |
| **PROD-WEBHOOK** | Explicit owner authorization to execute `setWebhook` for `@MOXYPLAYBot`                                                                                            | Owner             |                       **Yes**                        |
| **TD-005**       | Editorial & Amharic review (`reviewed: true`) for Trivia (`docs/TRIVIA_REVIEW_CHECKLIST.md`)                                                                       | Editorial / Owner | **No** (for other 5 games; **Yes** to enable Trivia) |

---

## 3. Secure Local Staging Configuration Procedure

1. Copy `.env.staging.example` to `.env.staging` (gitignored).
2. Replace all `<...>` placeholders with strong random staging secrets and owner-supplied HTTPS domains.
3. Run `DATABASE_URL=<STAGING_DATABASE_URL> pnpm db:migrate`.
4. Build frontend with `VITE_API_URL=https://<YOUR_STAGING_API_DOMAIN> VITE_SOCKET_URL=https://<YOUR_STAGING_API_DOMAIN> pnpm --filter @moxy-play/web build`.
5. Register staging bot webhook only after HTTPS TLS is live:
   ```bash
   curl -X POST "https://api.telegram.org/bot<STAGING_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://<YOUR_STAGING_API_DOMAIN>/webhook/telegram","secret_token":"<STAGING_WEBHOOK_SECRET>","allowed_updates":["message","callback_query"]}'
   ```
6. Confirm `MVP_MONETIZATION_ENABLED = false` remains hardcoded in `packages/shared/src/payment/index.ts`.
