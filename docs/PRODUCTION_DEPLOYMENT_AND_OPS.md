# MOXY PLAY — PRODUCTION DEPLOYMENT & OPERATIONS GUIDE

**Document Reference:** `docs/PRODUCTION_DEPLOYMENT_AND_OPS.md`  
**Date:** 3 December 2026  
**Controlling Specification:** `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (v1.4)

---

## 1. Architecture & Single-Node Deployment Model

Moxy Play deploys as a **modular TypeScript monorepo** (Node.js >=24, pnpm >=10):

- **`apps/api`:** Fastify HTTP + Socket.IO WebSocket gateway (single-node deployment in MVP; see `TD-004` for multi-node `@socket.io/redis-adapter` requirements).
- **`apps/worker`:** BullMQ deadline worker (`match-timers` queue) + `PeriodicDeadlineReconciler` + hourly maintenance (`purgeExpiredAndRevokedSessions`, `purgeExpiredDeletionPendingUsers`).
- **`apps/bot`:** Telegram Bot webhook service (`grammy` + Fastify).
- **`apps/web`:** Static React + Vite Mini App bundle (`apps/web/dist`).
- **Backing Stores:** PostgreSQL 16 (durable source of truth) and Redis 7 (single-node coordination, matchmaking Lua scripts, BullMQ queues, presence).

---

## 2. Environment Variables & Secrets (Task 5A)

All variables are defined in `.env.example` and validated at startup by `loadEnv()` (`packages/config/src/env.ts`). In `NODE_ENV=production`:

- `.env` file auto-loading is disabled; variables must be injected by the host/orchestrator.
- `ENABLE_DEV_MOCK_AUTH` **must** be `false` (startup aborts otherwise).
- `CORS_ORIGIN` **must not** be `*`.
- `WEB_APP_URL` **must** start with `https://`.
- `TELEGRAM_WEBHOOK_SECRET` **must** be >= 16 characters.
- `JWT_SECRET` **must** be >= 32 characters (cryptographically random, never the `.env.example` placeholder).
- `MVP_MONETIZATION_ENABLED` is hardcoded to `false` in `packages/shared/src/payment/index.ts` (not a runtime configuration switch).

| Variable                           | Component      | Purpose                           | Production Requirement                                 |
| :--------------------------------- | :------------- | :-------------------------------- | :----------------------------------------------------- |
| `NODE_ENV`                         | All            | Runtime mode                      | `production`                                           |
| `PORT` / `BOT_PORT` / `HOST`       | API / Bot      | HTTP bind ports & interface       | `3000` / `3001` / `0.0.0.0`                            |
| `CORS_ORIGIN`                      | API            | Allowed Mini App origin(s)        | `https://<YOUR_WEB_DOMAIN>` (no `*`)                   |
| `WEB_APP_URL`                      | Bot / API      | Telegram Mini App HTTPS URL       | `https://<YOUR_WEB_DOMAIN>`                            |
| `VITE_API_URL` / `VITE_SOCKET_URL` | Web (build)    | API & WebSocket base URLs         | `https://<YOUR_API_DOMAIN>`                            |
| `DATABASE_URL`                     | API / Worker   | PostgreSQL 16 connection string   | Managed PG16 TLS URI                                   |
| `REDIS_URL`                        | API / Worker   | Redis 7 connection string         | Authenticated Redis 7 URI                              |
| `JWT_SECRET`                       | API            | HS256 JWT signing secret          | >=32 random bytes                                      |
| `SESSION_EXPIRY_SECONDS`           | API            | Access token TTL                  | `900` (15m)                                            |
| `TELEGRAM_BOT_TOKEN`               | API / Bot      | Official `@MOXYPLAYBot` token     | Secret manager (never commit)                          |
| `TELEGRAM_WEBHOOK_SECRET`          | Bot            | `X-Telegram-Bot-Api-Secret-Token` | >=16 random chars                                      |
| `TERMS_URL` / `PRIVACY_URL`        | API / Web      | Legal policy public URLs          | `https://<YOUR_WEB_DOMAIN>/terms` & `/privacy`         |
| `RECONCILE_INTERVAL_MS`            | Worker         | Deadline reconciliation period    | `30000`                                                |
| `TIMER_REQUEUE_BASE_DELAY_MS`      | Worker         | Transient timer backoff base      | `5000`                                                 |
| `ENABLE_DEV_MOCK_AUTH`             | API            | Dev mock login switch             | `false` (mandatory)                                    |
| `MVP_MONETIZATION_ENABLED`         | Shared Payment | Real-money gaming kill switch     | Hardcoded `false` in source (not a runtime env switch) |

---

## 3. PostgreSQL 16 Operations, Migrations & Backups (Task 5B)

1. **Migration Procedure:** Run `pnpm db:migrate` (`packages/shared/src/db/migrate.ts`) as a pre-deploy step before starting `apps/api` or `apps/worker`. Drizzle tracks applied files in `__drizzle_migrations` (`0000`–`0008`). On startup, `apps/api` runs `ensureCanonicalGames()` and fails closed (`DATABASE_INIT_FAILED`) if canonical game rows cannot be verified.
2. **Connection Pooling:** `PostgresAuthSessionRepository` uses `max: 5` and core PG repositories use `postgres(DATABASE_URL)` pooling; configure PostgreSQL `max_connections >= 100` for API + Worker + migration jobs.
3. **Backup Schedule & Restore:**
   - **Automated Daily Logical Backup (+ WAL archiving if managed PG):**
     ```bash
     pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" -f "moxy_play_$(date -u +%Y%m%dT%H%M%SZ).dump"
     ```
   - **Restore Verification (into staging/new DB first):**
     ```bash
     pg_restore --clean --if-exists --no-owner --no-privileges -d "$TARGET_DATABASE_URL" moxy_play_YYYYMMDDTHHMMSSZ.dump
     ```

---

## 4. Redis 7 & BullMQ Worker Operations (Task 5C)

1. **Redis Persistence:** Enable AOF (`--appendonly yes`, already configured in `infra/docker/docker-compose.yml`) and `requirepass`. Do **not** deploy Redis Cluster without refactoring multi-key Lua scripts (`TD-004` / `ADR-040`).
2. **Ready-Check & Match Deadline Recovery:**
   - `apps/api/src/server.ts` initializes `RedisMatchmakingService(env.REDIS_URL, { recoveryIntervalMs: 5000, onRecoveryError })`, runs `recoverExpiredReadyChecks()` on startup (logging failures via `app.log.error` without exposing credentials), and calls `close()` on `onClose`.
   - `apps/worker` runs `PeriodicDeadlineReconciler` (`RECONCILE_INTERVAL_MS=30000`) to recover missing BullMQ `match-timers` jobs from PostgreSQL and mark exhausted/permanent failures `DISPUTED`.
3. **Redis Restart (AOF) vs. Deliberate Flush / Data Loss:**
   - On a clean Redis restart with AOF persistence (`--appendonly yes`), active `mm:*` keys and BullMQ jobs reload from disk, and `recoverExpiredReadyChecks()` reconciles any overdue 5s ready-check deadlines.
   - On a deliberate Redis flush (`FLUSHDB`/`FLUSHALL`) or unpersisted Redis data loss, ephemeral matchmaking queues and 5s ready-check sessions (`mm:*`) do **not** survive and affected players must re-queue; however, active matches in PostgreSQL remain durable and `PeriodicDeadlineReconciler` re-enqueues missing BullMQ match deadline jobs within 30s.

---

## 5. Telegram Production Integration (Task 5D)

- **Do not** register or alter the live `@MOXYPLAYBot` webhook without explicit owner authorization and production credentials.
- Once `<YOUR_BOT_DOMAIN>` is live behind HTTPS TLS 1.2+, register the webhook:
  ```bash
  curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
    -H "Content-Type: application/json" \
    -d '{"url":"https://<YOUR_BOT_DOMAIN>/webhook/telegram","secret_token":"<TELEGRAM_WEBHOOK_SECRET>","allowed_updates":["message","callback_query"]}'
  ```
- Keep development bot tokens strictly isolated from production `@MOXYPLAYBot` credentials.

---

## 6. Web Application & Reverse Proxy (Task 5E)

- Build static bundle with production env vars: `VITE_API_URL=https://<YOUR_API_DOMAIN> VITE_SOCKET_URL=https://<YOUR_API_DOMAIN> pnpm --filter @moxy-play/web build`.
- Serve `apps/web/dist` over HTTPS behind Nginx/Cloudflare/Caddy, and proxy `/api/*` and `/socket.io/*` (with `Upgrade` / `Connection: upgrade` headers for WebSockets) to `apps/api`.

---

## 7. Minimum Viable Monitoring, Logging & Alerting (Task 5F)

- **Health Endpoints:** Poll `GET /api/v1/health/live` (liveness) and `GET /api/v1/health/ready` (readiness) every 15s.
- **Structured Logs:** Fastify emits Pino JSON logs (`LOG_LEVEL=info`); collect stdout/stderr from `apps/api`, `apps/worker`, and `apps/bot`.
- **Critical Alert Triggers:**
  1. `[TimerWorker:Exhausted]` or `[DeadlineReconciler:FailedJobDetected]` (match transitioned to `DISPUTED`).
  2. `[TimerWorker:ReconciliationError]` (PostgreSQL/Redis outage during reconciliation).
  3. Elevated `401`/`429`/`500` rates on `/api/v1/auth/*` or `READY_CHECK_DECLINE_REJECTED` / `STALE_STATE` spikes.
  4. Non-zero exit or restart of `apps/api`, `apps/worker`, or `apps/bot`.
