# MOXY PLAY — STAGE 8 CONCURRENCY & STRESS TEST REPORT

**Document Reference:** `docs/STAGE_8_STRESS_TEST_REPORT.md`  
**Date:** 3 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`  
**Suite:** `apps/api/src/socket/stage8Stress.integration.test.ts`

---

## 1. Test Environment

- **Execution Mode:** Local integration & stress test suite (`RUN_DB_TESTS=1`, `FAIL_ON_SKIPPED_INTEGRATION=1`).
- **Live Infrastructure:** PostgreSQL 16 (`127.0.0.1:5433`), Redis 7 (`127.0.0.1:6379`), Fastify + Socket.IO (`127.0.0.1` ephemeral port), BullMQ multi-worker process pool.
- **Note:** These are local single-host stress tests against live PostgreSQL 16 and Redis 7 containers, not distributed multi-region production load tests.

---

## 2. Measured Concurrency & Stress Results

### Test 1: Matchmaking Storm (`RedisMatchmakingService` + Lua)

- **Workload:** 40 concurrent `joinQueue` requests across 4 games + 10 concurrent duplicate `joinQueue` attempts + 20 concurrent `confirmReady`/`declineReady` races.
- **Measured Results:**
  - `matchesFormed`: **20** (0 lost matches, 10 duplicate joins rejected with `ALREADY_IN_QUEUE`)
  - `confirmed`: **10**, `cancelled`: **10**
  - `totalOps`: **90** in **21.98 ms** (**4,095.0 ops/sec**)
  - `stateInconsistencies`: **0**

### Test 2: Socket.IO & PostgreSQL 16 Active Match Concurrency

- **Workload:** 10 concurrent authenticated Socket.IO WebSocket clients across 5 active XO matches, submitting valid moves, duplicate `actionId` replays, stale `expectedVersion` conflicts, and `match:resync` recovery.
- **Measured Results:**
  - `concurrentConnections`: **10**, `activeMatches`: **5**
  - `acceptedOps`: **5**, `rejectedDuplicateOrStaleOps`: **10**
  - `avgLatencyMs`: **30.51 ms**, `p95LatencyMs`: **104.42 ms**, `batchElapsedMs`: **115.95 ms**
  - `stateInconsistencies`: **0**, `dbErrors`: **0**

### Test 3: Multi-Worker BullMQ Delayed Timeout Pressure

- **Workload:** 2 concurrent BullMQ `Worker` instances (`concurrency: 4` each) processing 8 delayed `TIMEOUT_EXPIRED` jobs against PostgreSQL 16.
- **Measured Results:**
  - `workers`: **2**, `jobsProcessed`: **8**, `duplicateExecutions`: **0**
  - `avgWorkerMs`: **41.28 ms**
  - `rssMemoryMb`: **167.0 MB**, `cpuUserMs`: **1937.0 ms**, `cpuSystemMs`: **1000.0 ms**
  - `dbErrors`: **0**
