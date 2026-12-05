# MOXY PLAY — GITHUB REPOSITORY READINESS

**Repository:** `https://github.com/yohannes1230/Moxy-Play.git`  
**Protected Base Branch:** `main` (`0b4f5eda07ac45bd0d78645c0197d735c2e6d100` — `.gitattributes` + `.gitignore` preserved untouched)  
**Synchronization Branch:** `pre-hosting-readiness`

---

## 1. Repository Structure Verified

- **Root configuration:** `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.gitattributes`, `.dockerignore`, `.prettierrc`, `.prettierignore`, `eslint.config.js`, `vitest.config.ts`, `.env.example`, `.env.staging.example`.
- **Applications:** `apps/web`, `apps/bot`, `apps/api`, `apps/admin`, `apps/worker`.
- **Shared Packages:** `packages/shared`, `packages/game-engine`, `packages/game-ui`, `packages/config`, `packages/validation`.
- **Database Migrations:** `packages/shared/drizzle/*.sql` and `packages/shared/drizzle/meta/*`.
- **Infrastructure & Scripts:** `infra/docker/Dockerfile.{api,bot,worker,web}`, `infra/docker/nginx.web.conf`, `infra/docker/docker-compose*.yml`, `scripts/secret-scan.mjs`, `scripts/lint-user-strings.mjs`, `scripts/safe-package.ps1`, `scripts/verify-archive.ps1`, `scripts/socketio-load-test.mjs`.
- **CI/CD:** `.github/workflows/ci.yml` (`push`/`pull_request` on `main` and `pre-hosting-readiness`, `permissions: contents: read`).
- **Gitignore Verification:** `.env` and `.env.staging` are excluded by `.gitignore` and never committed.
