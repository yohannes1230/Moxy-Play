# MOXY PLAY — STAGING BACKUP & RESTORE VALIDATION REPORT

**Document Reference:** `docs/STAGING_BACKUP_RESTORE_REPORT.md`  
**Date:** 5 December 2026  
**Database Version:** PostgreSQL `16.15` (`moxy_play_postgres_staging`, port `5434`)  
**Redis Version:** Redis `7-alpine` (`moxy_play_redis_staging`, port `6380`, `--appendonly yes`)

---

## 1. Full PostgreSQL 16 Backup & Restore Procedure Executed

1. **Full Backup (Schema + Data):**
   ```bash
   docker exec moxy_play_postgres_staging pg_dump --format=custom --no-owner --no-privileges -U moxy_staging -d moxy_play_staging -f /tmp/moxy_staging_verify.dump
   ```
2. **Restore into Separate Verification Database:**
   ```bash
   docker exec moxy_play_postgres_staging psql -U moxy_staging -d postgres -c "DROP DATABASE IF EXISTS moxy_play_staging_restore_verify;" -c "CREATE DATABASE moxy_play_staging_restore_verify;"
   docker exec moxy_play_postgres_staging pg_restore --no-owner --no-privileges -U moxy_staging -d moxy_play_staging_restore_verify /tmp/moxy_staging_verify.dump
   ```
3. **Cleanup of Temporary Verification Artifacts:** Dropped `moxy_play_staging_restore_verify` and removed `/tmp/moxy_staging_verify.dump`; active `moxy_play_staging` remained untouched.

---

## 2. Actual Verified Counts & Integrity Results

| Table / Check                                                 | Source (`moxy_play_staging`) | Restored (`moxy_play_staging_restore_verify`) | Match?  |
| :------------------------------------------------------------ | :--------------------------: | :-------------------------------------------: | :-----: |
| `users`                                                       |             `4`              |                      `4`                      | **Yes** |
| `games` (canonical)                                           |             `6`              |                      `6`                      | **Yes** |
| `rooms`                                                       |             `27`             |                     `27`                      | **Yes** |
| `matches`                                                     |             `27`             |                     `27`                      | **Yes** |
| `game_events`                                                 |            `482`             |                     `482`                     | **Yes** |
| `match_snapshots`                                             |             `51`             |                     `51`                      | **Yes** |
| Foreign Key Constraints (`pg_constraint WHERE contype = 'f'`) |             `24`             |                     `24`                      | **Yes** |

- **Historical Match + Event Read Check on Restored DB:**
  - `120df3b0-d9d0-4c0e-8c17-e1a1bf0f8ba9 | COMPLETED | state_version=8 | events=8`
  - `1dbb5374-8975-4eca-adb8-8da00e3ebe95 | COMPLETED | state_version=2 | events=2`
  - `21484c2f-bdd6-4588-bc37-9ae178f38ffd | COMPLETED | state_version=2 | events=2`

---

## 3. Redis 7 Persistence & Recovery Boundaries

- **Normal Restart with AOF (`--appendonly yes`):** Active `mm:*` keys and BullMQ `match-timers` delayed jobs reload from AOF; `RedisMatchmakingService.recoverExpiredReadyChecks()` reconciles overdue 5s ready checks on API startup.
- **Deliberate Flush / Unpersisted Data Loss (`FLUSHDB`/`FLUSHALL`):** Ephemeral matchmaking queues and 5s ready-check keys (`mm:*`) do **not** survive and affected players re-queue; durable PostgreSQL matches remain intact and `PeriodicDeadlineReconciler` re-enqueues missing BullMQ match deadline jobs within `30s`.
