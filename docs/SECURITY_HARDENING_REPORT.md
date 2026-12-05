# MOXY PLAY — SECURITY HARDENING REPORT

**Date:** 5 December 2026  
**Branch:** `pre-hosting-readiness`

---

## 1. Credential & Archive Audit (Phase 0)

| File Path                                        | Secret Category                                                                     | Tracked by Git?       | Included in `safe-package.ps1` Archive?                       | Remediation / Rotation Status                                                                 |
| :----------------------------------------------- | :---------------------------------------------------------------------------------- | :-------------------- | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------------- |
| `e:\projects\MOXYPLAYBot\.env` (parent folder)   | Production `@MOXYPLAYBot` token                                                     | Outside repo          | No                                                            | Keep private on owner host; never copy into repo.                                             |
| `Moxy-Play/.env`                                 | Local staging `@moxyplay2_bot` token, local JWT/webhook secrets, local Docker creds | **No** (`.gitignore`) | **No** (blocked by `safe-package.ps1` + `verify-archive.ps1`) | Local-only; excluded from Git & archives.                                                     |
| `Moxy-Play/.env.staging`                         | Staging `@moxyplay2_bot` token, generated JWT/webhook secrets, local Docker creds   | **No** (`.gitignore`) | **No** (blocked by `safe-package.ps1` + `verify-archive.ps1`) | **ROTATE BEFORE PUBLIC STAGING** if any earlier manual ZIP exposed prior staging credentials. |
| `Moxy-Play/.env.example`, `.env.staging.example` | Placeholders only                                                                   | Yes                   | Yes (verified placeholder-only)                               | None required.                                                                                |

- `node scripts/secret-scan.mjs`: Scanned **250** working-tree files and **38** commits across all branches -> **0 secrets detected**.
- `scripts/verify-archive.ps1` tested against a temporary fixture containing `.env.staging` and `server.key` -> **failed closed (exit code 1)**.

## 2. Reverse Proxy, Headers & Rate Limiting (Phase 3)

- **Proxy Trust:** `apps/api/src/server.ts` configures `trustProxy: parseTrustProxy(env.TRUST_PROXY)` (`false` by default; rejects `true`). Verified via test that rotating spoofed `X-Forwarded-For` headers does **not** bypass IP rate limits when `TRUST_PROXY=false`.
- **Security Headers:** API sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Permitted-Cross-Domain-Policies: none`, `Cross-Origin-Resource-Policy: cross-origin`, `Content-Security-Policy` with Telegram `frame-ancestors`, and `Strict-Transport-Security` when `NODE_ENV=production` & HTTPS. Web Nginx sets `frame-ancestors https://web.telegram.org https://*.telegram.org 'self'`.
- **Rate Limits:** Wired `rateLimitRedis` on Fastify `app`, added `Retry-After` headers on `429`, and added rate limiters on `POST /api/v1/auth/telegram`, `POST /api/v1/rooms`, and `GET /api/v1/rooms/invite/:token` (in addition to `/auth/refresh`, `/auth/logout`, and `POST /rooms/join`).

## 3. Session Resilience & Observability (Phases 4 & 5)

- `SessionManager` distinguishes transient network/5xx/429 errors (bounded exponential backoff + jitter: `1s, 2s, 4s`) from permanent 401/403/reuse errors (immediate expiry/reauth).
- Pino logger redacts `req.headers.authorization`, `req.headers["x-telegram-bot-api-secret-token"]`, `*.token`, `*.refreshToken`, and `*.initData`.
- `/api/v1/health/metrics` requires `METRICS_TOKEN` in production (`503` if unset, `401` if invalid).
