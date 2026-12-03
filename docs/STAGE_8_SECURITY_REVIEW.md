# MOXY PLAY — STAGE 8 OWASP SECURITY REVIEW & FINDINGS REGISTER

**Document Reference:** `docs/STAGE_8_SECURITY_REVIEW.md`  
**Date:** 3 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`  
**Controlling Specification:** `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (v1.4 §20)

---

## 1. OWASP Security Inspection Coverage

| Category                          | Inspected Components                                                                                                                        | Verification Method                                                                                                                            |         Result         |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------: |
| **Broken Access Control / IDOR**  | `apps/api/src/routes/rooms.ts`, `apps/api/src/socket/index.ts`, `apps/api/src/services/redisMatchmaking.ts`                                 | Manual review + `authAndRoomsSecurity.test.ts`, `privateRoomsAdversarial.test.ts`, `redisMatchmakingAdversarial.test.ts`, `resyncAuth.test.ts` |        **PASS**        |
| **Authentication & Session Mgmt** | `apps/api/src/routes/auth.ts` (`validateTelegramInitData`), `packages/shared/src/db/authSessions.ts`                                        | Manual review + `auth.test.ts`, `sessionAndResyncAdversarial.test.ts`                                                                          |        **PASS**        |
| **Injection (SQL / Lua)**         | `packages/shared/src/db/*.ts` (Drizzle ORM parameterized queries), `redisMatchmaking.ts` (Lua `cjson`/`ARGV`)                               | Manual review + PG16 integration suites (`schema.integration.test.ts`, `consolidatedStage7.integration.test.ts`)                               |        **PASS**        |
| **XSS / Output Encoding**         | `apps/web/src/**/*.tsx`, `packages/game-ui/src/*.tsx`                                                                                       | Manual review + `scripts/lint-user-strings.mjs`                                                                                                |        **PASS**        |
| **Sensitive Data Exposure**       | `ADR-012` (`telegram_user_id` stripped from JWTs/DTOs), RPS `SHA-256` masking, Trivia `ANSWERING` masking, `MVP_MONETIZATION_ENABLED=false` | Manual review + `playerSocketDelivery.test.ts`, `packages/game-engine/src/security.test.ts`                                                    |        **PASS**        |
| **WebSocket & Replay Security**   | `socket/index.ts` (HS256 JWT `iss`/`aud`, `uq_match_action`, `expectedVersion`, `match:resync` rate limit)                                  | Live Socket.IO + PG16 tests (`stage8Stress.integration.test.ts`, `sessionAndResyncAdversarial.test.ts`)                                        |        **PASS**        |
| **Secrets & Dependencies**        | `scripts/secret-scan.mjs`, `pnpm audit --prod --audit-level=high`                                                                           | Static scan (`0` secrets across 220+ files / git history); `pnpm audit` (`4` pre-existing high advisories tracked in `TD-002`)                 | **PASS (TD-002 Open)** |

---

## 2. Stage 8 Security Findings Register

- **Unresolved `P0` Findings:** **0**
- **Tracked `P1` / `P2` Items (in `docs/TECHNICAL_DEBT_REGISTER.md`):**
  - **TD-001 (P1):** Wire `{ recoveryIntervalMs: 5000 }` in `apps/api/src/server.ts` for `RedisMatchmakingService` ready-check recovery on API restart.
  - **TD-002 (P1 — Blocks Public Production):** Patch 4 pre-existing high-severity advisories (`drizzle-orm`, `socket.io > engine.io`, `ws`) before public launch.
  - **TD-003 (P2):** Historical `audit_logs` metadata retention/anonymization policy (>90 days) for Stage 9.
  - **TD-004 (P1 for Multi-Node):** `@socket.io/redis-adapter` + distributed rate limiting for horizontal scaling beyond 1 API node.
  - **TD-005 (P1 — Blocks Trivia in Prod):** Complete editorial review (`reviewed: true`) for `packages/game-engine/src/trivia/questions.ts`.
  - **TD-006 (P1 — Blocks Public Launch):** Owner decisions `DEC-001..DEC-003` and finalized Terms/Privacy URLs.
