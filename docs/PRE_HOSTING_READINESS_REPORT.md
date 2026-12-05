# MOXY PLAY — PRE-HOSTING READINESS REPORT

**Date:** 5 December 2026  
**Branch:** `pre-hosting-readiness`  
**Controlling Specification:** `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (v1.4)  
**Verdict:** **READY FOR CONTROLLED HOSTED STAGING** (Public production launch remains **UNAUTHORIZED** pending owner decisions and live client acceptance).

---

## 1. Executive Summary

Pre-hosting engineering hardening, credential protection, Docker packaging, CI/CD alignment, and GitHub synchronization preparation have been completed on branch `pre-hosting-readiness` (branched cleanly from `origin/main` fast-forward history without modifying `main`).

Key engineering deliverables completed in this milestone:

1. **Credential & Archive Protection (Phase 0):** Fail-closed packaging (`scripts/safe-package.ps1`) and archive verification (`scripts/verify-archive.ps1`) plus updated `scripts/secret-scan.mjs` (0 secrets detected across 250 working-tree files and 38 commits).
2. **Single Source of Truth for Game Availability (Phase 2):** Unified `getAuthoritativeGameCatalogue` / `getGameAvailability` in `packages/shared/src/games/availability.ts`, consumed by `/api/v1/games`, `/api/v1/lobby`, `/api/v1/rooms*`, Socket.IO handlers, Telegram bot `/start` & `/games`, and Web Mini App `GameCard` & `CreateRoomModal`. Quick Trivia remains disabled (`TEMPORARILY_DISABLED`, HTTP `503 GAME_TEMPORARILY_DISABLED`) in `NODE_ENV=production` pending editorial review of the 152 questions.
3. **Proxy Trust, Security Headers & Rate Limiting (Phase 3):** Added explicit `TRUST_PROXY` parsing (`parseTrustProxy` — prohibits `trustProxy: true`), Telegram-compatible API & Nginx security headers, `Retry-After` responses on `429`, Redis-backed `rateLimitRedis` wiring in `apps/api/src/server.ts`, and rate limiters on `POST /api/v1/auth/telegram`, `POST /api/v1/rooms`, and `GET /api/v1/rooms/invite/:token`.
4. **Session Refresh & Network Resilience (Phase 4):** Classified transient network/5xx/429 errors separately from permanent 401/403/reuse auth failures in `apps/web/src/api/client.ts` and `apps/web/src/session/sessionManager.ts` with bounded exponential backoff + jitter (`1s, 2s, 4s`) and single-flight refresh preservation.
5. **Observability & Readiness (Phase 5):** Upgraded `/api/v1/health/ready` to execute bounded (`1500ms`) PostgreSQL `SELECT 1` and Redis `PING` checks returning `503` on dependency outage, added token-protected `/api/v1/health/metrics`, and added Pino log redaction for tokens, `initData`, and auth headers.
6. **Environment & Cross-Bot Isolation (Phase 7):** Added `APP_ENV` / `ENV_FILE` `.env.staging` loading in `packages/config/src/env.ts` and cross-environment bot guards preventing `@MOXYPLAYBot` in staging or `@moxyplay2_bot` in production.
7. **Docker & Hosting Preparation (Phase 9):** Added `.dockerignore`, multi-stage non-root Dockerfiles (`Dockerfile.api`, `Dockerfile.bot`, `Dockerfile.worker`, `Dockerfile.web`), and `infra/docker/nginx.web.conf`.
8. **CI/CD Hardening (Phase 10):** Updated `.github/workflows/ci.yml` with `permissions: contents: read` and `pre-hosting-readiness` triggers.
