# MOXY PLAY — CI/CD READINESS REPORT

**Workflow File:** `.github/workflows/ci.yml`  
**Node.js:** `24` | **pnpm:** `10.12.1` (`--frozen-lockfile`)

---

## 1. Pipeline Controls Verified

- **Triggers:** `push` and `pull_request` on `main` and `pre-hosting-readiness`.
- **Least-Privilege Permissions:** `permissions: contents: read` (no automatic production deployment).
- **Service Containers:** `postgres:16-alpine` (`pg_isready` health check) and `redis:7-alpine` (`redis-cli ping` health check).
- **Automated Gates:**
  1. `pnpm install --frozen-lockfile`
  2. `pnpm format` (Prettier check)
  3. `pnpm lint` (ESLint + `scripts/lint-user-strings.mjs`)
  4. `pnpm typecheck`
  5. `pnpm exec vitest run` with `RUN_DB_TESTS=1` and `FAIL_ON_SKIPPED_INTEGRATION=1`
  6. `pnpm simulate:all` (750 deterministic matches across all 6 engines)
  7. `pnpm audit --prod --audit-level=high`
  8. `pnpm security:scan` (`scripts/secret-scan.mjs`)
  9. `pnpm build`
