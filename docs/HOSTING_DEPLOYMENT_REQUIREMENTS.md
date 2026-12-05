# MOXY PLAY — HOSTING DEPLOYMENT REQUIREMENTS

**Target Environment:** Controlled Hosted Staging (Provider-Neutral)

---

## 1. Deployable Services & Process Topology

| Service                     | Dockerfile                       | Port              | Health Check                                          | Scaling / Topology Notes                                                                                            |
| :-------------------------- | :------------------------------- | :---------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| **Web Mini App**            | `infra/docker/Dockerfile.web`    | `80` (behind TLS) | `GET /`                                               | Static Vite SPA served by Nginx with Telegram `frame-ancestors` CSP. Build with `VITE_API_URL` & `VITE_SOCKET_URL`. |
| **Fastify + Socket.IO API** | `infra/docker/Dockerfile.api`    | `3000`            | `GET /api/v1/health/live`, `GET /api/v1/health/ready` | Run independent of Worker. Uses Redis pub/sub & Redis rate limits. Set `TRUST_PROXY` to proxy hop count or CIDRs.   |
| **Telegram Bot Webhook**    | `infra/docker/Dockerfile.bot`    | `3001`            | `GET /health`                                         | Webhook mode (`POST /webhook` validated with `x-telegram-bot-api-secret-token`).                                    |
| **BullMQ Worker**           | `infra/docker/Dockerfile.worker` | N/A               | Process liveness + Redis/PG                           | Run as a separate process (`node apps/worker/dist/index.js`); do not merge into API web dyno.                       |
| **PostgreSQL 16**           | Managed PG16                     | `5432`            | `pg_isready`                                          | Durable source of truth. Persistent volume required.                                                                |
| **Redis 7**                 | Managed Redis 7                  | `6379`            | `PING`                                                | Ephemeral + AOF persistence recommended for BullMQ deadline jobs & matchmaking queues.                              |

## 2. Database Migration Procedure

Run migrations explicitly before or during release (never auto-migrate inside horizontally scaled API replicas):

```bash
pnpm --filter @moxy-play/shared exec drizzle-kit migrate
```

## 3. Networking & TLS Requirements

- Public HTTPS is mandatory for `WEB_APP_URL`, `VITE_API_URL`, `VITE_SOCKET_URL`, and Telegram `setWebhook`.
- Configure `TRUST_PROXY=1` (or exact load-balancer CIDR list) when running behind a reverse proxy so `request.ip` and IP rate limits reflect real client IPs.
