# MOXY PLAY — STAGING END-TO-END TEST REPORT

**Document Reference:** `docs/STAGING_E2E_TEST_REPORT.md`  
**Date:** 5 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`

---

## 1. Genuine Defect Found & Fixed During Staging Validation

- **P0 — `PostgresAuthSessionRepository` `Date` Serialization Crash (`packages/shared/src/db/authSessions.ts`):**
  - **Discovery:** Executing real `POST /api/v1/auth/telegram` against live staging PostgreSQL 16 (`postgres@3.4.9`) threw `TypeError: The "string" argument must be of type string or an instance of Buffer or ArrayBuffer. Received an instance of Date` at `authSessions.ts:86`.
  - **Fix:** Converted `expiresAt`, `newExpiresAt`, and `cutoff` `Date` parameters to ISO strings (`.toISOString()`) in `createSession`, `rotateSession`, and `purgeExpiredAndRevokedSessions`, rebuilt `@moxy-play/shared`, and verified end-to-end Telegram auth + session persistence against live PostgreSQL `16.15`.

---

## 2. Verification Matrix (Explicitly Categorized)

### A. Actual Service Startup & Real Multiplayer Tests (Live Staging PG16 + Redis 7 + Fastify + Socket.IO + BullMQ)

Executed via `apps/api/src/socket/stagingMultiplayerE2E.integration.test.ts` (**3 / 3 passed**):

1. **Auth, Onboarding, Health & XO Full Lifecycle:**
   - Signed HMAC-SHA256 `initData` for 2 independent Telegram users -> `POST /api/v1/auth/telegram` (`200`) -> `POST /api/v1/players/me/accept-terms` (`200`) -> `/health/live` & `/health/ready` (`200`).
   - Socket.IO `matchmaking:queue_join` -> `matchmaking:match_found` -> `matchmaking:ready_confirm` -> `matchmaking:match_ready` -> valid `PLACE_MARK` moves -> stale `expectedVersion` & occupied-cell rejections -> disconnect/reconnect `match:resync` (`stateVersion=2`) -> win completion (`game:completed`) -> PG16 `COMPLETED` (`stateVersion=5`).
2. **Real Multiplayer Across Remaining Playable Games:**
   - **Ludo (`standard-et-v1`):** Live matchmaking -> ready check -> `ROLL_DICE` -> `RESIGN` -> PG16 `COMPLETED`. (Both `standard-et-v1` and `quick-2p-v1` engine rulesets also verified in `stage8Simulations.test.ts`.)
   - **Connect Four (`standard-7x6-v1`):** Live matchmaking -> ready check -> `DROP_DISC` -> invalid column `9` rejected -> `RESIGN` -> PG16 `COMPLETED`.
   - **Rock Paper Scissors (`standard-commit-reveal-v1`):** Live matchmaking -> ready check -> simultaneous `COMMIT_CHOICE` -> `REVEAL_CHOICE` -> `RESIGN` -> PG16 `COMPLETED`.
   - **Chess (`standard-fide-v1`):** Live matchmaking -> ready check -> legal `MOVE` (`e2`->`e4`) -> illegal move (`e7`->`e9`) rejected -> `RESIGN` -> PG16 `COMPLETED`. (Fischer clocks & flag-fall timeout verified in `stage8Simulations.test.ts` & `chess.test.ts`.)
3. **Controlled Restarts:**
   - Controlled API restart mid-match (`api1.close()` -> `api2` `match:resync` at `stateVersion=1`).
   - Controlled BullMQ Worker restart (`w1.close()` -> `w2` executes pending `TIMEOUT_EXPIRED` job against PG16).

### B. Automated Unit, Bot, UI & Production Guard Tests

- **`apps/api/src/routes/stage9ProductionGuards.test.ts` (4 / 4 passed):** Trivia disabled in `NODE_ENV=production` across `POST /rooms` (503), `POST /rooms/join` by `roomId` & `roomCode` (503), `GET /rooms/public` (filtered / empty), Socket.IO `matchmaking:queue_join` & `room:join` (`GAME_TEMPORARILY_DISABLED`), XO unaffected, and `onRecoveryError` periodic recovery error visibility.
- **`apps/bot/src/bot.test.ts` (12 / 12 passed) & `apps/bot/src/startup.test.ts` (2 / 2 passed):** Webhook dispatch, `/start`, `/games`, `/help`, Mini App launch button, production `OFFLINE_DEV_MODE` fail-closed exit.
- **`packages/game-ui/src/gameUi.test.ts` (10 / 10), `interactiveUi.test.ts` (11 / 11), `apps/web/src/session/sessionManager.test.ts` (2 / 2):** All 6 game UIs, 15x15 Ludo board, Chessboard, Web Crypto RPS, mobile quick-select controls, and session refresh/reconnect state.

### C. Blocked by Missing External Credentials / Public Staging Domain

- Live Telegram Bot API `setWebhook` registration and live `@MOXYPLAYBot` Mini App launch inside the Telegram mobile/desktop client (requires owner-supplied staging bot token and public HTTPS staging domain).
- Live browser mobile viewport (`375x812`) + slow-network throttling run against a publicly hosted HTTPS Mini App URL.

### D. Remaining Technical Debt

- `TD-003` (documented pending legal review), `TD-004` (single-node API model), `TD-005` (Trivia safely disabled until editorial review), `TD-006` (`DEC-001`–`DEC-004` owner/legal approvals).
