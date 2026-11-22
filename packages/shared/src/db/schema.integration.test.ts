import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { runMigrations } from './migrate.js';
import { sanitizeConnectionUrl } from './utils.js';
import { PostgresReferralTokenRepository } from '../referrals/tokens.js';

/**
 * DATABASE INTEGRATION TESTS (POSTGRESQL ENGINE CONSTRAINTS)
 *
 * Requirements:
 * 1. PLAYER events require a valid actor_user_id.
 * 2. SYSTEM events require actor_user_id to be NULL.
 * 3. Duplicate sequence numbers for the same match are rejected.
 * 4. Foreign-key relationships are enforced with SQLSTATE 23503 and named constraints.
 * 5. Action idempotency constraints are enforced (uq_match_action).
 * 6. Database triggers (trg_users_updated_at) automatically update updated_at on row mutation.
 * 7. Referral tokens are persisted, hashes enforced unique (23505), and lookable via PostgresReferralTokenRepository.
 *
 * Failure Semantics:
 * - When RUN_DB_TESTS=1, an unreachable PostgreSQL instance causes an immediate hard test failure.
 * - When RUN_DB_TESTS is not 1, tests are explicitly skipped (ctx.skip()) and reported as SKIPPED,
 *   never falsely reported as PASSED.
 */
describe('PostgreSQL Constraint Enforcement (Integration Tests)', { timeout: 20000 }, () => {
  const dbUrl =
    process.env.DATABASE_URL || 'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
  let sql: ReturnType<typeof postgres> | null = null;
  let isConnected = false;

  const testUserId = '11111111-1111-4111-8111-111111111111';
  const testGameId = '22222222-2222-4222-8222-222222222222';
  const testRoomId = '33333333-3333-4333-8333-333333333333';
  const testMatchId = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    try {
      sql = postgres(dbUrl, {
        connect_timeout: 5,
        max: 5,
        onnotice: () => {},
      });
      // Test basic connectivity
      await sql`SELECT 1`;
      isConnected = true;

      // Apply migrations so all 16 tables, triggers, and constraints exist
      await runMigrations(dbUrl);

      // Clean up any leftovers from previous test runs
      await sql`DELETE FROM referral_tokens WHERE telegram_user_id IN (99990001, 99990002)`;
      await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
      await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
      await sql`DELETE FROM room_players WHERE room_id IN (SELECT id FROM rooms WHERE game_id = ${testGameId}) OR user_id = ${testUserId}`;
      await sql`DELETE FROM rooms WHERE game_id = ${testGameId} OR id = ${testRoomId}`;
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
          `[DATABASE INTEGRATION TEST HARD FAILURE] RUN_DB_TESTS=1 is configured, but PostgreSQL is unreachable at ${sanitizeConnectionUrl(dbUrl)}. Error: ${err instanceof Error ? err.message : String(err)}`
        );
      } else {
        console.warn(
          `[INTEGRATION TEST NOTICE] PostgreSQL is not reachable at ${sanitizeConnectionUrl(dbUrl)}. Tests will be marked as SKIPPED. To enforce database test execution in CI/local, set RUN_DB_TESTS=1.`
        );
      }
    }
  });

  afterAll(async () => {
    if (sql && isConnected) {
      try {
        await sql`DELETE FROM referral_tokens WHERE telegram_user_id IN (99990001, 99990002)`;
        await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
        await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
        await sql`DELETE FROM room_players WHERE room_id IN (SELECT id FROM rooms WHERE game_id = ${testGameId}) OR user_id = ${testUserId}`;
        await sql`DELETE FROM rooms WHERE game_id = ${testGameId} OR id = ${testRoomId}`;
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

  it('Constraint 4: Foreign-key relationships are enforced with SQLSTATE 23503 and named constraints', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const nonExistentMatchId = '99999999-9999-4999-8999-999999999999';

    // Inserting a game_event referencing a non-existent match must fail FK check
    let fk1Error: { code?: string; constraint_name?: string; message: string } | undefined;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${nonExistentMatchId}, 99, 'act_fk_violation', 'SYSTEM', NULL, 'EVENT', '{}'::jsonb);
      `;
    } catch (err) {
      fk1Error = err as { code?: string; constraint_name?: string; message: string };
    }
    expect(fk1Error).toBeDefined();
    expect(fk1Error?.code).toBe('23503');
    expect(fk1Error?.constraint_name || fk1Error?.message).toContain(
      'game_events_match_id_matches_id_fk'
    );

    // Inserting a match referencing a non-existent room must fail FK check
    const nonExistentRoomId = '88888888-8888-4888-8888-888888888888';
    let fk2Error: { code?: string; constraint_name?: string; message: string } | undefined;
    try {
      await sql`
        INSERT INTO matches (room_id, game_id, ruleset_version, status)
        VALUES (${nonExistentRoomId}, ${testGameId}, 'v1', 'IN_PROGRESS');
      `;
    } catch (err) {
      fk2Error = err as { code?: string; constraint_name?: string; message: string };
    }
    expect(fk2Error).toBeDefined();
    expect(fk2Error?.code).toBe('23503');
    expect(fk2Error?.constraint_name || fk2Error?.message).toContain('matches_room_id_rooms_id_fk');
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

  it('Constraint 6: Database trigger trg_users_updated_at updates updated_at on row mutation', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const beforeRows = await sql`SELECT updated_at FROM users WHERE id = ${testUserId}`;
    expect(beforeRows.length).toBe(1);
    const beforeRow = beforeRows[0];
    if (!beforeRow) throw new Error('Expected beforeRow to exist');
    const beforeTimestamp = new Date(beforeRow.updated_at).getTime();

    // Small delay to ensure timestamp increment
    await new Promise((r) => setTimeout(r, 25));

    await sql`UPDATE users SET display_name = 'Trigger Test Name' WHERE id = ${testUserId}`;

    const afterRows = await sql`SELECT updated_at FROM users WHERE id = ${testUserId}`;
    expect(afterRows.length).toBe(1);
    const afterRow = afterRows[0];
    if (!afterRow) throw new Error('Expected afterRow to exist');
    const afterTimestamp = new Date(afterRow.updated_at).getTime();

    expect(afterTimestamp).toBeGreaterThan(beforeTimestamp);
  });

  it('Constraint 7: Referral tokens persistence, mandatory expiration (23502), hash uniqueness (23505), and cross-client durability', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const telegramUserId = 99990001;

    // 1. Create token using client instance sql1
    const sql1 = postgres(dbUrl, { connect_timeout: 2, max: 1 });
    const repo1 = new PostgresReferralTokenRepository(sql1);
    const { token, tokenHash, expiresAt } = await repo1.createToken(telegramUserId, 3600);
    expect(token).toBeDefined();
    expect(tokenHash).toHaveLength(64);
    expect(expiresAt).toBeInstanceOf(Date);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());

    // 2. Close sql1 completely to verify persistence across independent client instances
    await sql1.end({ timeout: 1 });

    // 3. Connect separate client instance sql2 and verify token durability
    const sql2 = postgres(dbUrl, { connect_timeout: 2, max: 1 });
    const repo2 = new PostgresReferralTokenRepository(sql2);

    // Verify plaintext token is NOT stored anywhere in the database
    const directDbRows = await sql2`SELECT * FROM referral_tokens WHERE token_hash = ${tokenHash}`;
    expect(directDbRows.length).toBe(1);
    const row = directDbRows[0];
    if (!row) throw new Error('Expected referral token row');
    expect(row.token_hash).toBe(tokenHash);
    expect(new Date(row.expires_at).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(row)).not.toContain(token);

    // Verify lookup via repo2 succeeds with matching fields and future expiresAt
    const lookedUp = await repo2.lookupToken(token);
    expect(lookedUp).not.toBeNull();
    expect(lookedUp?.telegramUserId).toBe(telegramUserId);
    expect(lookedUp?.tokenHash).toBe(tokenHash);
    expect(lookedUp?.expiresAt).toBeInstanceOf(Date);
    expect(lookedUp?.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // 4. Test that expired tokens cannot be retrieved via lookupToken()
    const expiredTokenHash = '1111111111111111111111111111111111111111111111111111111111111111';
    await sql2`
      INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
      VALUES (${telegramUserId}, ${expiredTokenHash}, now() - interval '1 hour');
    `;
    const { token: expiredTokenPlaintext, tokenHash: computedExpiredHash } =
      await repo2.createToken(telegramUserId, -60);
    const expiredLookup = await repo2.lookupToken(expiredTokenPlaintext);
    expect(expiredLookup).toBeNull();

    // 5. Verify mandatory expires_at column: inserting NULL throws SQLSTATE 23502 (not_null_violation)
    let nullExpiryError: { code?: string; column_name?: string; message: string } | undefined;
    try {
      await sql2`
        INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
        VALUES (99990002, '2222222222222222222222222222222222222222222222222222222222222222', NULL);
      `;
    } catch (err) {
      nullExpiryError = err as { code?: string; column_name?: string; message: string };
    }
    expect(nullExpiryError).toBeDefined();
    expect(nullExpiryError?.code).toBe('23502'); // SQLSTATE 23502: not_null_violation
    expect(nullExpiryError?.message).toContain('expires_at');

    // 6. Verify duplicate token_hash rejection (SQLSTATE 23505: unique_violation)
    let dupError: { code?: string; constraint_name?: string; message: string } | undefined;
    try {
      await sql2`
        INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
        VALUES (99990002, ${tokenHash}, now() + interval '30 days');
      `;
    } catch (err) {
      dupError = err as { code?: string; constraint_name?: string; message: string };
    }
    expect(dupError).toBeDefined();
    expect(dupError?.code).toBe('23505');
    expect(dupError?.constraint_name || dupError?.message).toContain(
      'referral_tokens_token_hash_unique'
    );

    // Clean up test tokens and close sql2
    await sql2`DELETE FROM referral_tokens WHERE token_hash IN (${tokenHash}, ${expiredTokenHash}, ${computedExpiredHash})`;
    await sql2.end({ timeout: 1 });
  });

  it('Constraint 8: Player account bootstrap, Telegram ID uniqueness (23505), concurrent logins, and onboarding lifecycle', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const { PostgresPlayerRepository } = await import('../db/players.js');
    const { ACTIVE_TERMS_POLICY_VERSION } = await import('../types/index.js');
    const playerRepo = new PostgresPlayerRepository(sql);
    const testTgId = 99990099;
    const concurrentTgId = 99990100;

    // Clean up test players if leftover
    await sql`DELETE FROM user_consents WHERE user_id IN (SELECT id FROM users WHERE telegram_user_id IN (${testTgId}, ${concurrentTgId}))`;
    await sql`DELETE FROM users WHERE telegram_user_id IN (${testTgId}, ${concurrentTgId})`;

    // 1. Bootstrap new player: creates user with status 'NEW'
    const { player: created, isNew } = await playerRepo.bootstrapPlayer({
      id: testTgId,
      first_name: 'Integration',
      last_name: 'Player',
      username: 'integ_player',
    });

    expect(isNew).toBe(true);
    expect(created.status).toBe('NEW');
    expect(created.telegramUserId).toBe(testTgId);
    expect(created.displayName).toBe('Integration Player');

    // 2. Player chooses custom display name in profile
    await playerRepo.updateProfile(created.id, { displayName: 'Custom Hero Name' });

    // 3. Re-bootstrap same player: retrieves existing, preserves custom display name, updates username
    const { player: second, isNew: secondIsNew } = await playerRepo.bootstrapPlayer({
      id: testTgId,
      first_name: 'Integration',
      last_name: 'Player',
      username: 'integ_player_updated',
    });

    expect(secondIsNew).toBe(false);
    expect(second.id).toBe(created.id);
    expect(second.displayName).toBe('Custom Hero Name'); // Preserved!
    expect(second.telegramUsername).toBe('integ_player_updated');

    // 4. Concurrent login test: simultaneous first-login attempts return exactly one player record without duplicate key error
    const [resA, resB] = await Promise.all([
      playerRepo.bootstrapPlayer({ id: concurrentTgId, first_name: 'Concurrent A' }),
      playerRepo.bootstrapPlayer({ id: concurrentTgId, first_name: 'Concurrent B' }),
    ]);
    expect(resA.player.id).toBe(resB.player.id);
    const userCount =
      await sql`SELECT count(*)::int AS count FROM users WHERE telegram_user_id = ${concurrentTgId}`;
    expect(userCount[0]?.count).toBe(1);

    // 5. Direct insert duplicate telegram_user_id must violate unique constraint (SQLSTATE 23505)
    let dupTgError: { code?: string; constraint_name?: string; message: string } | undefined;
    try {
      await sql`
        INSERT INTO users (telegram_user_id, display_name, status)
        VALUES (${testTgId}, 'Duplicate Telegram User', 'NEW');
      `;
    } catch (err) {
      dupTgError = err as { code?: string; constraint_name?: string; message: string };
    }
    expect(dupTgError).toBeDefined();
    expect(dupTgError?.code).toBe('23505'); // unique_violation
    expect(dupTgError?.constraint_name || dupTgError?.message).toContain(
      'users_telegram_user_id_unique'
    );

    // 6. Accept terms: atomic transaction transitions to ACTIVE and logs both terms and privacy consents
    const acceptResult = await playerRepo.acceptTerms(created.id, ACTIVE_TERMS_POLICY_VERSION);
    expect(acceptResult.success).toBe(true);
    expect(acceptResult.player?.status).toBe('ACTIVE');

    const consentRows =
      await sql`SELECT * FROM user_consents WHERE user_id = ${created.id} ORDER BY consent_type`;
    expect(consentRows.length).toBe(2);
    expect(consentRows[0]?.consent_type).toBe('PRIVACY_POLICY');
    expect(consentRows[1]?.consent_type).toBe('TERMS_OF_SERVICE');

    // 7. Request deletion: transitions to DELETION_PENDING with 30-day scheduled deadline
    const pendingDeletion = await playerRepo.requestDeletion(
      created.id,
      'Integration test deletion'
    );
    expect(pendingDeletion?.status).toBe('DELETION_PENDING');
    expect(pendingDeletion?.deletionScheduledAt).toBeDefined();

    // 8. Cancel deletion: restores to ACTIVE
    const restored = await playerRepo.cancelDeletion(created.id);
    expect(restored?.status).toBe('ACTIVE');
    expect(restored?.deletionRequestedAt).toBeNull();

    // Clean up
    await sql`DELETE FROM user_consents WHERE user_id IN (${created.id}, ${resA.player.id})`;
    await sql`DELETE FROM users WHERE id IN (${created.id}, ${resA.player.id})`;
  });

  it('Constraint 9: Room management, atomic seat allocation, versioning, capacity limit, and host cancellation', async (ctx) => {
    if (!isConnected || !sql) {
      ctx.skip();
      return;
    }

    const { PostgresRoomRepository } = await import('../db/rooms.js');
    const roomRepo = new PostgresRoomRepository(sql);

    const hostUserId = '11111111-1111-4111-8111-111111111111';
    const player2UserId = '22222222-2222-4222-8222-222222222222';
    const player3UserId = '33333333-3333-4333-8333-333333333333';

    // Ensure test users exist
    await sql`
      INSERT INTO users (id, telegram_user_id, display_name, status)
      VALUES 
        (${player2UserId}, 99990002, 'Player 2', 'ACTIVE'),
        (${player3UserId}, 99990003, 'Player 3', 'ACTIVE')
      ON CONFLICT (id) DO NOTHING;
    `;

    // 1. Create Room
    const createResult = await roomRepo.createRoom({
      gameId: testGameId,
      hostUserId: hostUserId,
      visibility: 'PUBLIC',
      maxPlayers: 2,
    });

    expect(createResult.room).toBeDefined();
    expect(createResult.room.status).toBe('WAITING');
    expect(createResult.room.roomVersion).toBe(0);
    expect(createResult.roomCode).toHaveLength(6);
    expect(createResult.inviteToken).toHaveLength(64);
    expect(createResult.room.players).toHaveLength(1);
    expect(createResult.room.players[0]?.seat).toBe(0);

    const testCreatedRoomId = createResult.room.id;

    // 2. Player 2 joins room -> seat 1 allocated, room reaches capacity (2/2) -> transitions to READY
    const join2 = await roomRepo.joinRoom({
      roomId: testCreatedRoomId,
      userId: player2UserId,
    });

    expect(join2.success).toBe(true);
    expect(join2.seat).toBe(1);
    expect(join2.room?.status).toBe('READY');
    expect(join2.room?.roomVersion).toBe(1);
    expect(join2.room?.players).toHaveLength(2);

    // 3. Player 3 attempts to join full room -> rejected with ROOM_NOT_JOINABLE
    const join3 = await roomRepo.joinRoom({
      roomId: testCreatedRoomId,
      userId: player3UserId,
    });
    expect(join3.success).toBe(false);
    expect(join3.error?.code).toBe('ROOM_NOT_JOINABLE');

    // 4. Player 2 leaves room -> status drops back to WAITING, version increments
    const leave2 = await roomRepo.leaveRoom({
      roomId: testCreatedRoomId,
      userId: player2UserId,
    });
    expect(leave2.success).toBe(true);
    expect(leave2.room?.status).toBe('WAITING');
    expect(leave2.room?.roomVersion).toBe(2);

    // 5. Host cancels room -> status transitions to CANCELLED, version increments
    const cancelResult = await roomRepo.cancelRoom({
      roomId: testCreatedRoomId,
      hostUserId: hostUserId,
    });
    expect(cancelResult.success).toBe(true);
    expect(cancelResult.room?.status).toBe('CANCELLED');
    expect(cancelResult.room?.roomVersion).toBe(3);

    // Clean up
    await sql`DELETE FROM room_players WHERE room_id = ${testCreatedRoomId}`;
    await sql`DELETE FROM rooms WHERE id = ${testCreatedRoomId}`;
    await sql`DELETE FROM users WHERE id IN (${player2UserId}, ${player3UserId})`;
  });
});
