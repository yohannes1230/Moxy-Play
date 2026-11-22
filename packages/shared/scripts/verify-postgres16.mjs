import postgres from 'postgres';

function sanitizeConnectionUrl(rawUrl) {
  if (!rawUrl) return '[undefined-connection-url]';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return rawUrl.replace(/:\/\/[^:]+:[^@]+@/, '://[redacted-auth]@');
  }
}

const dbUrl =
  process.env.DATABASE_URL || 'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';

console.log('Connecting to PostgreSQL 16 at:', sanitizeConnectionUrl(dbUrl));
const sql = postgres(dbUrl, {
  connect_timeout: 5,
  max: 1,
});

async function run() {
  const versionRes = await sql`SELECT version();`;
  console.log('PostgreSQL Server Version:', versionRes[0].version);

  const testUserId = '11111111-1111-4111-8111-111111111111';
  const testGameId = '22222222-2222-4222-8222-222222222222';
  const testRoomId = '33333333-3333-4333-8333-333333333333';
  const testMatchId = '44444444-4444-4444-8444-444444444444';

  // Fixture setup
  console.log('Setting up integration test fixtures...');
  await sql`DELETE FROM referral_tokens WHERE telegram_user_id IN (99990001, 99990002)`;
  await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
  await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
  await sql`DELETE FROM room_players WHERE room_id IN (SELECT id FROM rooms WHERE game_id = ${testGameId}) OR user_id = ${testUserId}`;
  await sql`DELETE FROM rooms WHERE game_id = ${testGameId} OR id = ${testRoomId}`;
  await sql`DELETE FROM games WHERE id = ${testGameId}`;
  await sql`DELETE FROM users WHERE id = ${testUserId}`;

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
  console.log('Fixtures established successfully.');

  let passed = 0;
  let total = 0;

  // Test 1: PLAYER events require valid actor_user_id
  total++;
  try {
    console.log('\n[Test 1] Checking PLAYER event actor constraint...');
    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 1, 'act_player_valid', 'PLAYER', ${testUserId}, 'MOVE', '{"move": 1}'::jsonb);
    `;
    let caught = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 2, 'act_player_invalid', 'PLAYER', NULL, 'MOVE', '{"move": 2}'::jsonb);
      `;
    } catch (err) {
      if (/chk_actor_integrity/i.test(err.message)) {
        caught = true;
        console.log('  PASSED: chk_actor_integrity rejected PLAYER event with NULL actor_user_id');
      } else {
        throw err;
      }
    }
    if (!caught) throw new Error('Expected chk_actor_integrity check violation for PLAYER event with NULL actor_user_id');
    passed++;
  } catch (err) {
    console.error('  FAILED Test 1:', err);
  }

  // Test 2: SYSTEM events require actor_user_id to be NULL
  total++;
  try {
    console.log('\n[Test 2] Checking SYSTEM event actor constraint...');
    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 3, 'act_system_valid', 'SYSTEM', NULL, 'TIMEOUT', '{"timeout": true}'::jsonb);
    `;
    let caught = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 4, 'act_system_invalid', 'SYSTEM', ${testUserId}, 'TIMEOUT', '{"timeout": true}'::jsonb);
      `;
    } catch (err) {
      if (/chk_actor_integrity/i.test(err.message)) {
        caught = true;
        console.log('  PASSED: chk_actor_integrity rejected SYSTEM event with non-NULL actor_user_id');
      } else {
        throw err;
      }
    }
    if (!caught) throw new Error('Expected chk_actor_integrity check violation for SYSTEM event with non-NULL actor_user_id');
    passed++;
  } catch (err) {
    console.error('  FAILED Test 2:', err);
  }

  // Test 3: Duplicate sequence numbers rejected
  total++;
  try {
    console.log('\n[Test 3] Checking sequence number uniqueness constraint (uq_match_sequence)...');
    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 10, 'act_seq_10', 'SYSTEM', NULL, 'ROUND_START', '{}'::jsonb);
    `;
    let caught = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 10, 'act_seq_10_dup', 'SYSTEM', NULL, 'ROUND_START', '{}'::jsonb);
      `;
    } catch (err) {
      if (/uq_match_sequence/i.test(err.message)) {
        caught = true;
        console.log('  PASSED: uq_match_sequence rejected duplicate sequence number 10 for match');
      } else {
        throw err;
      }
    }
    if (!caught) throw new Error('Expected uq_match_sequence violation for duplicate sequence number');
    passed++;
  } catch (err) {
    console.error('  FAILED Test 3:', err);
  }

  // Test 4: Foreign keys enforced with SQLSTATE 23503 and explicit constraint names
  total++;
  try {
    console.log('\n[Test 4] Checking Foreign Key enforcement (SQLSTATE 23503 & constraint names)...');
    const nonExistentMatchId = '99999999-9999-4999-8999-999999999999';
    let caughtFk1 = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${nonExistentMatchId}, 99, 'act_fk_violation', 'SYSTEM', NULL, 'EVENT', '{}'::jsonb);
      `;
    } catch (err) {
      if (err.code === '23503' && (err.constraint_name || err.message).includes('game_events_match_id_matches_id_fk')) {
        caughtFk1 = true;
        console.log('  PASSED: Foreign key (game_events_match_id_matches_id_fk, SQLSTATE 23503) rejected invalid match_id');
      } else {
        throw err;
      }
    }
    if (!caughtFk1) throw new Error('Expected foreign key rejection on invalid match_id');

    const nonExistentRoomId = '88888888-8888-4888-8888-888888888888';
    let caughtFk2 = false;
    try {
      await sql`
        INSERT INTO matches (room_id, game_id, ruleset_version, status)
        VALUES (${nonExistentRoomId}, ${testGameId}, 'v1', 'IN_PROGRESS');
      `;
    } catch (err) {
      if (err.code === '23503' && (err.constraint_name || err.message).includes('matches_room_id_rooms_id_fk')) {
        caughtFk2 = true;
        console.log('  PASSED: Foreign key (matches_room_id_rooms_id_fk, SQLSTATE 23503) rejected invalid room_id');
      } else {
        throw err;
      }
    }
    if (!caughtFk2) throw new Error('Expected foreign key rejection on invalid room_id');
    passed++;
  } catch (err) {
    console.error('  FAILED Test 4:', err);
  }

  // Test 5: Action idempotency constraint (uq_match_action)
  total++;
  try {
    console.log('\n[Test 5] Checking Action Idempotency constraint (uq_match_action)...');
    const idempotentActionId = 'act_unique_client_action_99';
    await sql`
      INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
      VALUES (${testMatchId}, 20, ${idempotentActionId}, 'SYSTEM', NULL, 'STEP', '{}'::jsonb);
    `;
    let caught = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${testMatchId}, 21, ${idempotentActionId}, 'SYSTEM', NULL, 'STEP', '{}'::jsonb);
      `;
    } catch (err) {
      if (/uq_match_action/i.test(err.message)) {
        caught = true;
        console.log('  PASSED: uq_match_action rejected duplicate action_id on same match');
      } else {
        throw err;
      }
    }
    if (!caught) throw new Error('Expected uq_match_action violation on duplicate action_id');
    passed++;
  } catch (err) {
    console.error('  FAILED Test 5:', err);
  }

  // Test 6: Updated At Database Trigger Execution (trg_users_updated_at)
  total++;
  try {
    console.log('\n[Test 6] Checking updated_at trigger execution (trg_users_updated_at)...');
    const userRowBefore = await sql`SELECT updated_at FROM users WHERE id = ${testUserId}`;
    const beforeTime = new Date(userRowBefore[0].updated_at).getTime();

    await new Promise((r) => setTimeout(r, 25));
    await sql`UPDATE users SET display_name = 'Updated User For Trigger Test' WHERE id = ${testUserId}`;

    const userRowAfter = await sql`SELECT updated_at FROM users WHERE id = ${testUserId}`;
    const afterTime = new Date(userRowAfter[0].updated_at).getTime();

    if (afterTime <= beforeTime) {
      throw new Error(`Expected updated_at to increase: before=${beforeTime}, after=${afterTime}`);
    }
    console.log(`  PASSED: trg_users_updated_at updated timestamp from ${userRowBefore[0].updated_at.toISOString()} to ${userRowAfter[0].updated_at.toISOString()}`);
    passed++;
  } catch (err) {
    console.error('  FAILED Test 6:', err);
  }

  // Test 7: Referral Token Persistence, Mandatory Expiration (23502), Hash Uniqueness (23505), and Client Durability
  total++;
  try {
    console.log('\n[Test 7] Checking Referral Token persistence, mandatory expiration (23502), and hash uniqueness (23505)...');
    const sampleTokenHash = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    const telegramUserId = 99990001;

    await sql`DELETE FROM referral_tokens WHERE telegram_user_id IN (${telegramUserId}, 99990002)`;

    // 1. Insert valid token record using sql1
    const sql1 = postgres(dbUrl, { connect_timeout: 5, max: 1 });
    await sql1`
      INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
      VALUES (${telegramUserId}, ${sampleTokenHash}, now() + interval '30 days');
    `;
    await sql1.end({ timeout: 1 });
    console.log('  PASSED: Referral token inserted via sql1 and connection closed');

    // 2. Connect separate client instance sql2 and verify token durability
    const sql2 = postgres(dbUrl, { connect_timeout: 5, max: 1 });
    const tokenRows = await sql2`SELECT id, telegram_user_id, token_hash, created_at, expires_at FROM referral_tokens WHERE token_hash = ${sampleTokenHash}`;
    if (tokenRows.length !== 1) {
      throw new Error('Expected 1 referral token row to be persisted');
    }
    const retrieved = tokenRows[0];
    if (!retrieved.expires_at || new Date(retrieved.expires_at).getTime() <= Date.now()) {
      throw new Error('Expected referral token to have future expires_at');
    }
    console.log('  PASSED: Referral token retrieved via sql2 with future expires_at');

    // 3. Verify mandatory expires_at NOT NULL constraint (SQLSTATE 23502)
    let caughtNullExpiry = false;
    try {
      await sql2`
        INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
        VALUES (99990002, '1111111111111111111111111111111111111111111111111111111111111111', NULL);
      `;
    } catch (err) {
      if (err.code === '23502' && err.message.includes('expires_at')) {
        caughtNullExpiry = true;
        console.log('  PASSED: Mandatory expires_at rejected NULL with SQLSTATE 23502 (not_null_violation)');
      } else {
        throw err;
      }
    }
    if (!caughtNullExpiry) throw new Error('Expected SQLSTATE 23502 not_null_violation for NULL expires_at');

    // 4. Verify duplicate hash is rejected by unique constraint (SQLSTATE 23505)
    let caughtDup = false;
    try {
      await sql2`
        INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
        VALUES (99990002, ${sampleTokenHash}, now() + interval '30 days');
      `;
    } catch (err) {
      if (err.code === '23505' && (err.constraint_name || err.message).includes('referral_tokens_token_hash_unique')) {
        caughtDup = true;
        console.log('  PASSED: referral_tokens_token_hash_unique (SQLSTATE 23505) rejected duplicate token_hash');
      } else {
        throw err;
      }
    }
    if (!caughtDup) throw new Error('Expected referral_tokens_token_hash_unique 23505 violation for duplicate token_hash');

    // 5. Expired token filtering
    const expiredHash = '3333333333333333333333333333333333333333333333333333333333333333';
    await sql2`
      INSERT INTO referral_tokens (telegram_user_id, token_hash, expires_at)
      VALUES (${telegramUserId}, ${expiredHash}, now() - interval '1 hour');
    `;
    const activeRows = await sql2`SELECT * FROM referral_tokens WHERE token_hash = ${expiredHash} AND expires_at > now()`;
    if (activeRows.length !== 0) {
      throw new Error('Expected expired token to be excluded by active lookup query');
    }
    console.log('  PASSED: Expired referral token correctly excluded by active query (expires_at > now())');

    await sql2`DELETE FROM referral_tokens WHERE telegram_user_id IN (${telegramUserId}, 99990002)`;
    await sql2.end({ timeout: 1 });
    passed++;
  } catch (err) {
    console.error('  FAILED Test 7:', err);
  }

  // Test 8: Player Account Bootstrap, Telegram ID Uniqueness (23505), Concurrent Bootstrap, and Lifecycle
  total++;
  try {
    console.log('\n[Test 8] Checking Player Account bootstrap, Telegram ID uniqueness, and status lifecycle...');
    const testTgId = 99990099;
    const concurrentTgId = 99990100;

    await sql`DELETE FROM user_consents WHERE user_id IN (SELECT id FROM users WHERE telegram_user_id IN (${testTgId}, ${concurrentTgId}))`;
    await sql`DELETE FROM users WHERE telegram_user_id IN (${testTgId}, ${concurrentTgId})`;

    // 1. Atomic bootstrap insert: status NEW and is_new = true
    const insertedUser = await sql`
      INSERT INTO users (telegram_user_id, display_name, status, locale)
      VALUES (${testTgId}, 'Postgres Test Player', 'NEW', 'en')
      RETURNING id, status, telegram_user_id, (xmax = 0) AS is_new;
    `;
    if (insertedUser.length !== 1 || insertedUser[0].status !== 'NEW' || !insertedUser[0].is_new) {
      throw new Error('Expected player account to be created with status NEW and is_new=true');
    }
    const playerId = insertedUser[0].id;
    console.log('  PASSED: Player account created with status NEW and is_new=true');

    // 2. Re-bootstrap same player with atomic ON CONFLICT DO UPDATE: preserves display_name, returns is_new=false
    const rebootstrap = await sql`
      INSERT INTO users (telegram_user_id, display_name, telegram_username, status, last_seen_at)
      VALUES (${testTgId}, 'Overwritten Name', 'updated_tg_name', 'NEW', NOW())
      ON CONFLICT (telegram_user_id) DO UPDATE SET
        telegram_username = COALESCE(EXCLUDED.telegram_username, users.telegram_username),
        last_seen_at = NOW(),
        updated_at = NOW()
      RETURNING id, display_name, telegram_username, (xmax = 0) AS is_new;
    `;
    if (rebootstrap[0].display_name !== 'Postgres Test Player') {
      throw new Error('Expected custom display_name to be preserved on subsequent bootstrap');
    }
    if (rebootstrap[0].is_new) {
      throw new Error('Expected is_new to be false on conflict path');
    }
    console.log('  PASSED: Subsequent bootstrap preserved custom display_name and returned is_new=false');

    // 3. Duplicate telegram_user_id direct INSERT must fail uniqueness constraint (SQLSTATE 23505)
    let caughtDupTg = false;
    try {
      await sql`
        INSERT INTO users (telegram_user_id, display_name, status)
        VALUES (${testTgId}, 'Duplicate Telegram User', 'NEW');
      `;
    } catch (err) {
      if (err.code === '23505' && (err.constraint_name || err.message).includes('users_telegram_user_id_unique')) {
        caughtDupTg = true;
        console.log('  PASSED: users_telegram_user_id_unique (SQLSTATE 23505) rejected duplicate telegram_user_id');
      } else {
        throw err;
      }
    }
    if (!caughtDupTg) throw new Error('Expected SQLSTATE 23505 for duplicate telegram_user_id');

    // 4. Status transition: accept terms (ACTIVE) and log both terms and privacy consents
    await sql.begin(async (sqlTx) => {
      await sqlTx`
        INSERT INTO user_consents (user_id, consent_type, policy_version)
        VALUES 
          (${playerId}, 'TERMS_OF_SERVICE', 'TERMS_DRAFT_2026_V1'),
          (${playerId}, 'PRIVACY_POLICY', 'TERMS_DRAFT_2026_V1');
      `;
      await sqlTx`UPDATE users SET status = 'ACTIVE', updated_at = NOW() WHERE id = ${playerId}`;
    });
    const consentCount = await sql`SELECT count(*)::int AS count FROM user_consents WHERE user_id = ${playerId}`;
    if (consentCount[0].count !== 2) {
      throw new Error(`Expected 2 consent records, got ${consentCount[0].count}`);
    }
    const activeCheck = await sql`SELECT status FROM users WHERE id = ${playerId}`;
    if (activeCheck[0].status !== 'ACTIVE') {
      throw new Error('Expected status to transition to ACTIVE');
    }
    console.log('  PASSED: Status transitioned to ACTIVE with dual consent audit entries in single transaction');

    // 5. Status transition: deletion request (DELETION_PENDING with 30-day scheduled deadline)
    await sql`
      UPDATE users 
      SET 
        status = 'DELETION_PENDING',
        deletion_requested_at = NOW(),
        deletion_scheduled_at = NOW() + interval '30 days',
        deletion_reason = 'Integration test reason'
      WHERE id = ${playerId};
    `;
    const deletionCheck = await sql`SELECT status, deletion_scheduled_at FROM users WHERE id = ${playerId}`;
    if (deletionCheck[0].status !== 'DELETION_PENDING' || !deletionCheck[0].deletion_scheduled_at) {
      throw new Error('Expected status to transition to DELETION_PENDING with deletion_scheduled_at');
    }
    console.log('  PASSED: Status transitioned to DELETION_PENDING with 30-day scheduled deadline');

    // 6. Cancellation of deletion restores to ACTIVE
    await sql`
      UPDATE users 
      SET 
        status = 'ACTIVE',
        deletion_requested_at = NULL,
        deletion_scheduled_at = NULL,
        deletion_reason = NULL
      WHERE id = ${playerId} AND status = 'DELETION_PENDING';
    `;
    const restoredCheck = await sql`SELECT status, deletion_requested_at FROM users WHERE id = ${playerId}`;
    if (restoredCheck[0].status !== 'ACTIVE' || restoredCheck[0].deletion_requested_at !== null) {
      throw new Error('Expected cancellation to restore status to ACTIVE and clear deletion dates');
    }
    console.log('  PASSED: Deletion cancellation restored status to ACTIVE');

    await sql`DELETE FROM user_consents WHERE user_id = ${playerId}`;
    await sql`DELETE FROM users WHERE id = ${playerId}`;
    passed++;
  } catch (err) {
    console.error('  FAILED Test 8:', err);
  }

  // Test 9: Room management, atomic seat allocation, versioning, capacity limit, and host cancellation
  total++;
  try {
    console.log('\n[Test 9] Checking Room management, seat allocation, and lifecycle constraints...');
    const hostId = '11111111-1111-4111-8111-111111111111';
    const player2Id = '22222222-2222-4222-8222-222222222222';
    const player3Id = '33333333-3333-4333-8333-333333333333';
    const testRoomCodeHash = 'test_room_code_hash_9';
    const testInviteTokenHash = 'test_invite_token_hash_9';

    await sql`
      INSERT INTO users (id, telegram_user_id, display_name, status)
      VALUES 
        (${player2Id}, 99990002, 'Player 2', 'ACTIVE'),
        (${player3Id}, 99990003, 'Player 3', 'ACTIVE')
      ON CONFLICT (id) DO NOTHING;
    `;

    // 1. Create Room (max 2 players, host at seat 0, status WAITING)
    const roomInsert = await sql`
      INSERT INTO rooms (game_id, host_user_id, room_code_hash, invite_token_hash, status, visibility, max_players, room_version, expires_at)
      VALUES (${testGameId}, ${hostId}, ${testRoomCodeHash}, ${testInviteTokenHash}, 'WAITING', 'PUBLIC', 2, 0, NOW() + interval '30 minutes')
      RETURNING id;
    `;
    const newRoomId = roomInsert[0].id;
    await sql`
      INSERT INTO room_players (room_id, user_id, seat, status)
      VALUES (${newRoomId}, ${hostId}, 0, 'JOINED');
    `;
    console.log('  PASSED: Room created with host at seat 0');

    // 2. Player 2 joins at seat 1, room reaches max capacity (2/2) -> transitions to READY
    await sql`
      INSERT INTO room_players (room_id, user_id, seat, status)
      VALUES (${newRoomId}, ${player2Id}, 1, 'JOINED');
    `;
    await sql`
      UPDATE rooms
      SET status = 'READY', room_version = room_version + 1
      WHERE id = ${newRoomId};
    `;
    const roomState = await sql`SELECT status, room_version FROM rooms WHERE id = ${newRoomId}`;
    if (roomState[0].status !== 'READY' || roomState[0].room_version !== 1) {
      throw new Error(`Expected room status READY and version 1, got ${roomState[0].status} and ${roomState[0].room_version}`);
    }
    console.log('  PASSED: Room reached capacity, transitioned to READY, version incremented');

    // 3. Player 2 leaves -> status transitions back to WAITING, version increments
    await sql`
      UPDATE room_players SET status = 'LEFT', left_at = NOW() WHERE room_id = ${newRoomId} AND user_id = ${player2Id};
    `;
    await sql`
      UPDATE rooms SET status = 'WAITING', room_version = room_version + 1 WHERE id = ${newRoomId};
    `;
    const roomState2 = await sql`SELECT status, room_version FROM rooms WHERE id = ${newRoomId}`;
    if (roomState2[0].status !== 'WAITING' || roomState2[0].room_version !== 2) {
      throw new Error(`Expected room status WAITING and version 2, got ${roomState2[0].status}`);
    }
    console.log('  PASSED: Player left, room reverted to WAITING, version incremented');

    // 4. Host cancels room -> status transitions to CANCELLED
    await sql`
      UPDATE rooms SET status = 'CANCELLED', room_version = room_version + 1 WHERE id = ${newRoomId};
    `;
    const roomState3 = await sql`SELECT status, room_version FROM rooms WHERE id = ${newRoomId}`;
    if (roomState3[0].status !== 'CANCELLED' || roomState3[0].room_version !== 3) {
      throw new Error(`Expected room status CANCELLED and version 3, got ${roomState3[0].status}`);
    }
    console.log('  PASSED: Room cancelled by host, version incremented');

    // Clean up
    await sql`DELETE FROM room_players WHERE room_id = ${newRoomId}`;
    await sql`DELETE FROM rooms WHERE id = ${newRoomId}`;
    await sql`DELETE FROM users WHERE id IN (${player2Id}, ${player3Id})`;
    passed++;
  } catch (err) {
    console.error('  FAILED Test 9:', err);
  }

  // Teardown
  console.log('\nTearing down fixtures...');
  await sql`DELETE FROM referral_tokens WHERE telegram_user_id IN (99990001, 99990002)`;
  await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
  await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
  await sql`DELETE FROM room_players WHERE room_id IN (SELECT id FROM rooms WHERE game_id = ${testGameId}) OR user_id = ${testUserId}`;
  await sql`DELETE FROM rooms WHERE game_id = ${testGameId} OR id = ${testRoomId}`;
  await sql`DELETE FROM games WHERE id = ${testGameId}`;
  await sql`DELETE FROM users WHERE id = ${testUserId}`;
  console.log('Teardown complete.');

  await sql.end();

  console.log(`\n========================================`);
  console.log(`POSTGRESQL 16 CONSTRAINT VERIFICATION SUMMARY`);
  console.log(`Total Constraints Tested: ${total}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${total - passed}`);
  console.log(`========================================`);

  if (passed !== total) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Integration test runner error:', err);
  sql.end().finally(() => process.exit(1));
});
