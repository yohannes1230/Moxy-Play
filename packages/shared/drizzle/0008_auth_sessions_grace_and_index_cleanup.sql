-- Remove redundant index on auth_sessions.refresh_token_hash (column already has a UNIQUE constraint)
DROP INDEX IF EXISTS idx_auth_sessions_refresh_hash;
