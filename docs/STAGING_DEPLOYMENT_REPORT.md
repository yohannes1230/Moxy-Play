# MOXY PLAY — CONTROLLED STAGING DEPLOYMENT REPORT

**Document Reference:** `docs/STAGING_DEPLOYMENT_REPORT.md`  
**Date:** 5 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`  
**Controlling Specification:** `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (v1.4)

---

## 1. Staging Infrastructure Prepared

1. **Isolated Compose Stack (`infra/docker/docker-compose.staging.yml`):**
   - `moxy_play_postgres_staging`: PostgreSQL `16-alpine` (`16.15` verified) on `127.0.0.1:5434`, database `moxy_play_staging`, persistent volume `postgres_staging_data`, `pg_isready` healthcheck.
   - `moxy_play_redis_staging`: Redis `7-alpine` on `127.0.0.1:6380`, AOF enabled (`--appendonly yes`), password-protected (`--requirepass`), persistent volume `redis_staging_data`, `redis-cli ping` healthcheck.
2. **Staging Environment Template (`.env.staging.example`):**
   - Separates staging credentials, ports (`5434`/`6380`), `NODE_ENV=production`, `ENABLE_DEV_MOCK_AUTH=false`, `RECONCILE_INTERVAL_MS=30000`, `TIMER_REQUEUE_BASE_DELAY_MS=5000`, and HTTPS domain placeholders (`<YOUR_STAGING_WEB_DOMAIN>`, `<YOUR_STAGING_API_DOMAIN>`).
   - Real secrets remain excluded from Git (`.env.staging` / `.env` gitignored).

---

## 2. Startup & Shutdown Procedures

### Startup

1. Copy `.env.staging.example` to `.env.staging` and populate real staging secrets.
2. Start backing stores:
   ```bash
   docker compose -f infra/docker/docker-compose.staging.yml up -d
   ```
3. Run database migrations:
   ```bash
   DATABASE_URL=<STAGING_DATABASE_URL> pnpm db:migrate
   ```
4. Build all workspaces (`pnpm build`, with `VITE_API_URL` / `VITE_SOCKET_URL` set for `apps/web`).
5. Start `apps/api`, `apps/worker`, `apps/bot`, and serve `apps/web/dist` behind HTTPS reverse proxy.

### Shutdown

- Send `SIGTERM` to `apps/api`, `apps/worker`, and `apps/bot` (invoking Fastify `onClose`, `RedisMatchmakingService.close()`, `BullMQ.Worker.close()`, and `PeriodicDeadlineReconciler.stop()`).
- Stop containers cleanly:
  ```bash
  docker compose -f infra/docker/docker-compose.staging.yml down
  ```

---

## 3. Operational & Backup Verification Results

- **Migrations & Canonical Seeding:** All 9 Drizzle migrations (`0000`–`0008`) and `ensureCanonicalGames()` executed cleanly on fresh `moxy_play_staging` PostgreSQL `16.15`.
- **Health Checks:** `GET /api/v1/health/live` (`200`) and `GET /api/v1/health/ready` (`200`) verified on running staging Fastify server; `apps/bot` `GET /health` (`200`) verified in `bot.test.ts`.
- **Backup Readiness:** `docker exec moxy_play_postgres_staging pg_dump -U moxy_staging -d moxy_play_staging --schema-only` verified on PostgreSQL `16.15`.
- **Controlled Restarts (`stagingMultiplayerE2E.integration.test.ts`):**
  - **API Restart:** Active XO match at `stateVersion=1` survived controlled `api1.close()` and recovered cleanly via `match:resync` on `api2`.
  - **Worker Restart:** Pending delayed BullMQ timeout job survived `w1.close()` and was executed against PostgreSQL 16 by `w2`.

---

## 4. Owner Actions Required Before Production Deployment

1. Confirm `DEC-001` (Mini App short name), `DEC-002` (production domain & hosting provider), and `DEC-003` (community channel URL).
2. Approve and host `TERMS_URL` and `PRIVACY_URL` (`DEC-004` / `TD-006`) and sign off on data-retention windows (`TD-003`).
3. Provision production secrets (`JWT_SECRET`, `DATABASE_URL`, `REDIS_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`) outside Git.
4. Explicitly authorize and execute `@MOXYPLAYBot` HTTPS `setWebhook` registration.
5. Complete editorial review (`reviewed: true`) for Trivia (`TD-005`) if Trivia is to be enabled in production (`MVP_MONETIZATION_ENABLED = false` remains hardcoded).
