# MOXY PLAY — TEST EXECUTION REPORT

**Date:** 5 December 2026  
**Branch:** `pre-hosting-readiness`

---

## 1. Local Quality Gates (Executed After Final Code Edits)

| Gate              | Command                                | Result                                                |
| :---------------- | :------------------------------------- | :---------------------------------------------------- |
| Formatting        | `pnpm format`                          | **Passed**                                            |
| Lint & Copy Guard | `pnpm lint`                            | **Passed**                                            |
| Typecheck         | `pnpm typecheck`                       | **Passed** (10/10 workspace projects)                 |
| Production Build  | `pnpm build`                           | **Passed** (API, Bot, Worker, Admin, Web Vite bundle) |
| Secret Scan       | `pnpm security:scan`                   | **Passed** (250 files, 38 commits, 0 findings)        |
| Dependency Audit  | `pnpm audit --prod --audit-level=high` | **Passed** (`No known vulnerabilities found`)         |

## 2. Deterministic Simulations (`pnpm simulate:all`)

- **Total Matches Simulated:** `750` (XO: 150, Ludo `standard-et-v1`: 100, Ludo `quick-2p-v1`: 100, Chess: 100, Connect Four: 100, RPS: 100, Quick Trivia: 100)
- **Deterministic Replays Verified:** `750 / 750 (100.0%)`, **0 failures**, `24.52s`.

## 3. Vitest Suite (`pnpm exec vitest run --reporter=default`)

- **Unit & Simulation Suites:** **48 / 48 test files passed**, **342 tests passed**, **0 unit failures**.
- **PostgreSQL + Redis Integration Suites (16 files, 72 tests + 2 skipped):** Failed in this local pass because Docker Desktop was not running on the host (`PostgreSQL 16 + Redis 7 is unavailable`, enforced by `FAIL_ON_SKIPPED_INTEGRATION=1`). These 16 integration suites run automatically against GitHub Actions `postgres:16-alpine` + `redis:7-alpine` service containers on `pre-hosting-readiness`.
