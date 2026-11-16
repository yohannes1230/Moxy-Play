import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { runMigrations } from './migrate.js';

/**
 * DATABASE INTEGRATION TESTS (POSTGRESQL ENGINE CONSTRAINTS)
 *
 * Requirements:
 * 1. PLAYER events require a valid actor_user_id.
 * 2. SYSTEM events require actor_user_id to be NULL.
 * 3. Duplicate sequence numbers for the same match are rejected.
 * 4. Foreign-key relationships are enforced.
 * 5. Relevant action idempotency constraints are enforced.
 *
 * Failure Semantics:
 * - When RUN_DB_TESTS=1, an unreachable PostgreSQL instance causes an immediate hard test failure.
 * - When RUN_DB_TESTS is not 1, tests are explicitly skipped (ctx.skip()) and reported as SKIPPED,
 *   never falsely reported as PASSED.
 */
describe('PostgreSQL Constraint Enforcement (Integration Tests)', () => {
  const dbUrl =
    process.env.DATABASE_URL || 'postgresql://moxy:moxy_dev_password@localhost:5432/moxy_play_dev';
  let sql: ReturnType<typeof postgres> | null = null;
  let isConnected = false;

  const testUserId = '11111111-1111-4111-8111-111111111111';
  const testGameId = '22222222-2222-4222-8222-222222222222';
  const testRoomId = '33333333-3333-4333-8333-333333333333';
  const testMatchId = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    try {
      sql = postgres(dbUrl, {
        connect_timeout: 2,
        max: 1,
        onnotice: () => {},
      });
      // Test basic connectivity
      await sql`SELECT 1`;
      isConnected = true;

      // Apply migrations so all 15 tables and constraints exist
      await runMigrations(dbUrl);

      // Clean up any leftovers from previous test runs
      await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
      await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
      await sql`DELETE FROM rooms WHERE id = ${testRoomId}`;
      await sql`DELETE FROM games WHERE id = ${testGameId}`;
      await sql`DELETE FROM users WHERE id = ${testUserId}`;

      // Insert base fixtures for constraint tests
      await sql`
        INSERT INTO users (id, telegram_user_id, display_name, status)
        VALUES (${testUserId}, 99990001, 'Integration Test User', 'ACTIVE')
        ON CONFLICT (id) DO NOTHING;
      `;

      await sql`
        INSERT INTO games (id, slug, name, description, min_players, max_players, category)
        VALUES (${testGameId}, 'integration-test-game', 'Test Game', 'Description', 2, 2, 'QUICK')
        ON CONFLICT (id) DO NOTHING;
      `;

      await sql`
        INSERT INTO rooms (id, game_id, host_user_id, room_code_hash, invite_token_hash, status, visibility, max_players, expires_at)
        VALUES (${testRoomId}, ${testGameId}, ${testUserId}, 'test_code_hash_1', 'test_token_hash_1', 'IN_PROGRESS', 'PUBLIC', 2, now() + interval '1 hour')
        ON CONFLICT (id) DO NOTHING;
      `;

      await sql`
        INSERT INTO matches (id, room_id, game_id, ruleset_version, status)
        VALUES (${testMatchId}, ${testRoomId}, ${testGameId}, 'v1', 'IN_PROGRESS')
        ON CONFLICT (id) DO NOTHING;
      `;
    } catch (err) {
      if (sql) {
        await sql.end({ timeout: 1 });
        sql = null;
      }
      isConnected = false;

      if (process.env.RUN_DB_TESTS === '1') {
        throw new Error(
          `[DATABASE INTEGRATION TEST HARD FAILURE] RUN_DB_TESTS=1 is configured, but PostgreSQL is unreachable at ${dbUrl}. Error: ${err instanceof Error ? err.message : String(err)}`
        );
      } else {
        console.warn(
          `[INTEGRATION TEST NOTICE] PostgreSQL is not reachable at ${dbUrl}. Tests will be marked as SKIPPED. To enforce database test execution in CI/local, set RUN_DB_TESTS=1.`
        );
      }
    }
  });

  afterAll(async () => {
    if (sql && isConnected) {
      try {
        await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
        await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
        await sql`DELETE FROM rooms WHERE id = ${testRoomId}`;
        await sql`DELETE FROM games WHERE id = ${testGameId}`;
        await sql`DELETE FROM users WHERE id = ${testUserId}`;
      } catch (err) {
        console.warn('Error during integration test fixture teardown:', err);
      }
      await sql.end({ timeout: 1 });
    }
  });

  it('Constraint 1: PLAYER events require a valid actor_user_id (chk_actor_integrity)', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    // Valid PLAYER with non-null actor_user_id succeeds
    const inserted = await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 1, 'act_player_valid', 'PLAYER', ${testUserId}, 'MOVE', '{"move": 1}'::jsonb)
      RETURNING id;
    `;
    expect(inserted.length).toBe(1);

    // Invalid PLAYER with NULL actor_user_id must violate chk_actor_integrity
    await expect(
      sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 2, 'act_player_invalid', 'PLAYER', NULL, 'MOVE', '{"move": 2}'::jsonb);
      `
    ).rejects.toThrow(/chk_actor_integrity/i);
  });

  it('Constraint 2: SYSTEM events require actor_user_id to be NULL (chk_actor_integrity)', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    // Valid SYSTEM with NULL actor_user_id succeeds
    const inserted = await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 3, 'act_system_valid', 'SYSTEM', NULL, 'TIMEOUT', '{"timeout": true}'::jsonb)
      RETURNING id;
    `;
    expect(inserted.length).toBe(1);

    // Invalid SYSTEM with non-null actor_user_id must violate chk_actor_integrity
    await expect(
      sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 4, 'act_system_invalid', 'SYSTEM', ${testUserId}, 'TIMEOUT', '{"timeout": true}'::jsonb);
      `
    ).rejects.toThrow(/chk_actor_integrity/i);
  });

  it('Constraint 3: Duplicate sequence numbers for the same match are rejected (uq_match_sequence)', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 10, 'act_seq_10', 'SYSTEM', NULL, 'ROUND_START', '{}'::jsonb);
    `;

    // Duplicate sequence 10 for the same match must fail
    await expect(
      sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 10, 'act_seq_10_dup', 'SYSTEM', NULL, 'ROUND_START', '{}'::jsonb);
      `
    ).rejects.toThrow(/uq_match_sequence/i);
  });

  it('Constraint 4: Foreign-key relationships are enforced', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const nonExistentMatchId = '99999999-9999-4999-8999-999999999999';

    // Inserting a game_event referencing a non-existent match must fail FK check
    await expect(
      sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${nonExistentMatchId}, 99, 'act_fk_violation', 'SYSTEM', NULL, 'EVENT', '{}'::jsonb);
      `
    ).rejects.toThrow();

    // Inserting a match referencing a non-existent room must fail FK check
    const nonExistentRoomId = '88888888-8888-4888-8888-888888888888';
    await expect(
      sql`
        INSERT INTO matches (room_id, game_id, ruleset_version, status)
        VALUES (${nonExistentRoomId}, ${testGameId}, 'v1', 'IN_PROGRESS');
      `
    ).rejects.toThrow();
  });

  it('Constraint 5: Action idempotency constraints are enforced (uq_match_action)', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const idempotentActionId = 'act_unique_client_action_99';

    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 20, ${idempotentActionId}, 'SYSTEM', NULL, 'STEP', '{}'::jsonb);
    `;

    // Same action_id on the same match with a different sequence number must fail
    await expect(
      sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 21, ${idempotentActionId}, 'SYSTEM', NULL, 'STEP', '{}'::jsonb);
      `
    ).rejects.toThrow(/uq_match_action/i);
  });
});
