import postgres from 'postgres';

const dbUrl =
  process.env.DATABASE_URL || 'postgresql://moxy:moxy_test_password@localhost:5433/moxy_play_test';

console.log('Connecting to PostgreSQL 16 at:', dbUrl);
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
  await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
  await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
  await sql`DELETE FROM rooms WHERE id = ${testRoomId}`;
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

  // Test 4: Foreign keys enforced
  total++;
  try {
    console.log('\n[Test 4] Checking Foreign Key enforcement...');
    const nonExistentMatchId = '99999999-9999-4999-8999-999999999999';
    let caughtFk1 = false;
    try {
      await sql`
        INSERT INTO game_events (match_id, sequence_number, action_id, actor_type, actor_user_id, event_type, payload_json)
        VALUES (${nonExistentMatchId}, 99, 'act_fk_violation', 'SYSTEM', NULL, 'EVENT', '{}'::jsonb);
      `;
    } catch (err) {
      caughtFk1 = true;
      console.log('  PASSED: Foreign key rejected game_event pointing to non-existent match');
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
      caughtFk2 = true;
      console.log('  PASSED: Foreign key rejected match pointing to non-existent room');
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

  // Teardown
  console.log('\nTearing down fixtures...');
  await sql`DELETE FROM game_events WHERE match_id = ${testMatchId}`;
  await sql`DELETE FROM matches WHERE id = ${testMatchId}`;
  await sql`DELETE FROM rooms WHERE id = ${testRoomId}`;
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
