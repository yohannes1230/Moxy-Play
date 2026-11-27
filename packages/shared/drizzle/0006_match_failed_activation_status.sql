-- 0006_match_failed_activation_status.sql: Add FAILED_ACTIVATION lifecycle status to matches
ALTER TABLE "matches" DROP CONSTRAINT IF EXISTS "chk_matches_status";
ALTER TABLE "matches" ADD CONSTRAINT "chk_matches_status" CHECK ("status" IN ('IN_PROGRESS', 'COMPLETED', 'ABANDONED', 'DISPUTED', 'FAILED_ACTIVATION'));
