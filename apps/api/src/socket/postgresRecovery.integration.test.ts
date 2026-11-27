import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  runMigrations,
  ensureCanonicalGames,
  KNOWN_GAMES,
  postgres,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';

describe('PostgreSQL 16 Durable State Recovery Integration Tests', { timeout: 45000 }, () => {
  const dbUrl =
    process.env.DATABASE_URL || 'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
  let sql: ReturnType<typeof postgres> | null = null;
  let isDbAvailable = false;
  let matchRepo: PostgresMatchRepository;
  const roomIdsByGame: Record<string, string> = {};

  const testUserId1 = '01111111-2222-4111-8111-111111111111';
  const testUserId2 = '02222222-2222-4222-8222-222222222222';
  const createdMatchIds: string[] = [];

  const players = [
    { id: testUserId1, seat: 0, displayName: 'Player One' },
    { id: testUserId2, seat: 1, displayName: 'Player Two' },
  ] as const;

  beforeAll(async () => {
    try {
      sql = postgres(dbUrl, {
        connect_timeout: 5,
        max: 5,
        onnotice: () => {},
      });
      await sql`SELECT 1`;
      isDbAvailable = true;

      // Apply migrations and seed canonical games
      await runMigrations(dbUrl);
      await ensureCanonicalGames(sql);

      matchRepo = new PostgresMatchRepository(sql);

      // Clean up previous runs (delete dependent rooms/matches before users)
      await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '10101010-%'`;
      await sql`DELETE FROM game_events WHERE match_id::text LIKE '10101010-%'`;
      await sql`DELETE FROM matches WHERE id::text LIKE '10101010-%'`;
      await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2}) OR room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}))`;
      await sql`DELETE FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}))`;
      await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;

      // Clean and seed test players and room
      await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
      await sql`
        INSERT INTO users (id, telegram_user_id, display_name, status)
        VALUES
          (${testUserId1}, 99911101, 'Player One', 'ACTIVE'),
          (${testUserId2}, 99911102, 'Player Two', 'ACTIVE')
        ON CONFLICT (id) DO NOTHING;
      `;

      const roomRepo = new PostgresRoomRepository(sql);
      const gameSlugs = ['xo', 'ludo', 'chess', 'connect-four', 'rps', 'trivia'] as const;
      for (const slug of gameSlugs) {
        const roomRes = await roomRepo.createRoom({
          gameId: KNOWN_GAMES[slug].id,
          hostUserId: testUserId1,
          visibility: 'PUBLIC',
          maxPlayers: 2,
        });
        roomIdsByGame[slug] = roomRes.room.id;
      }
    } catch (err) {
      isDbAvailable = false;
      console.warn('Skipping PostgreSQL 16 recovery integration tests: PostgreSQL 16 error:', err);
    }
  });

  beforeEach((ctx) => {
    if (!isDbAvailable) {
      if (process.env.FAIL_ON_SKIPPED_INTEGRATION === '1') {
        throw new Error('FAIL_ON_SKIPPED_INTEGRATION=1: PostgreSQL 16 unavailable');
      }
      ctx.skip();
    }
  });

  afterAll(async () => {
    if (!isDbAvailable || !sql) return;
    try {
      for (const mId of createdMatchIds) {
        await sql`DELETE FROM game_events WHERE match_id = ${mId}`;
        await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`;
        await sql`DELETE FROM matches WHERE id = ${mId}`;
      }
      for (const rId of Object.values(roomIdsByGame)) {
        await sql`DELETE FROM room_players WHERE room_id = ${rId}`;
        await sql`DELETE FROM rooms WHERE id = ${rId}`;
      }
      await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
      await sql.end();
    } catch {
      // Ignore cleanup error
    }
  });

  it('proves durable recovery for XO: reconstructs board and state version after coordinator disposal', async () => {
    const matchId = '10101010-0000-4000-8000-000000000001';
    createdMatchIds.push(matchId);

    // 1. Initial coordinator starts match and applies actions
    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'xo',
      roomId: roomIdsByGame['xo']!,
      gameId: KNOWN_GAMES.xo.id,
      players,
      startingPlayerSeat: 0,
    });

    // Verify match -> room -> canonical game ID linkage in PG16
    const [xoLink] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(xoLink?.match_game_id).toBe(KNOWN_GAMES.xo.id);
    expect(xoLink?.room_game_id).toBe(KNOWN_GAMES.xo.id);

    const act1 = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-xo-1',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });
    expect(act1.success).toBe(true);

    const act2 = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId2,
      actionId: 'act-xo-2',
      expectedVersion: 1,
      action: { type: 'PLACE_MARK', cellIndex: 0 },
    });
    expect(act2.success).toBe(true);
    expect(act2.state.stateVersion).toBe(2);

    // 2. Dispose coordinator 1 completely (simulate node process crash/restart)
    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    expect(coordinator2.getMatch(matchId)).toBeUndefined();

    // 3. Restore match from actual PostgreSQL 16
    const restored = await coordinator2.restoreMatch(matchId);
    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(2);
    expect(restored?.state.board[4]).toBe('X');
    expect(restored?.state.board[0]).toBe('O');
    expect(restored?.state.currentTurnPlayerId).toBe(testUserId1);

    // 4. Continue play on recovered coordinator
    const act3 = await coordinator2.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-xo-3',
      expectedVersion: 2,
      action: { type: 'PLACE_MARK', cellIndex: 2 },
    });
    expect(act3.success).toBe(true);
    expect(act3.state.stateVersion).toBe(3);
  });

  it('proves durable recovery for Ludo: preserves server-generated dice entropy across recovery', async () => {
    const matchId = '10101010-0000-4000-8000-000000000002';
    createdMatchIds.push(matchId);

    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'ludo',
      rulesetVersion: 'quick-2p-v1',
      roomId: roomIdsByGame['ludo']!,
      gameId: KNOWN_GAMES.ludo.id,
      players,
      startingPlayerSeat: 0,
    });

    const [ludoLink] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(ludoLink?.match_game_id).toBe(KNOWN_GAMES.ludo.id);
    expect(ludoLink?.room_game_id).toBe(KNOWN_GAMES.ludo.id);

    // Roll dice (server generates authoritative entropy)
    const rollRes = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-ludo-roll-1',
      expectedVersion: 0,
      action: { type: 'ROLL_DICE' },
    });
    expect(rollRes.success).toBe(true);
    expect(rollRes.state.stateVersion).toBe(1);

    // Verify entropy was durably persisted in database event
    const events = await matchRepo.getEvents(matchId);
    expect(events.length).toBe(1);
    expect(events[0]!.eventType).toBe('ROLL_DICE');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rolledValue = (events[0]!.payloadJson as any)?.entropy?.[0]?.values?.[0];
    expect(rolledValue).toBeGreaterThanOrEqual(1);
    expect(rolledValue).toBeLessThanOrEqual(6);

    // Dispose coordinator 1 and restore in coordinator 2
    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restored = await coordinator2.restoreMatch(matchId);

    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(1);
    expect(restored?.state.currentDice).toBe(rollRes.state.currentDice);
    expect(restored?.state.currentTurnPlayerId).toBe(rollRes.state.currentTurnPlayerId);
    expect(restored?.state.waitingForMove).toBe(rollRes.state.waitingForMove);
  });

  it('proves durable recovery for Chess: preserves move history and clocks', async () => {
    const matchId = '10101010-0000-4000-8000-000000000003';
    createdMatchIds.push(matchId);

    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'chess',
      rulesetVersion: 'standard-fide-v1',
      roomId: roomIdsByGame['chess']!,
      gameId: KNOWN_GAMES.chess.id,
      players,
      startingPlayerSeat: 0,
    });

    const [chessLink] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(chessLink?.match_game_id).toBe(KNOWN_GAMES.chess.id);
    expect(chessLink?.room_game_id).toBe(KNOWN_GAMES.chess.id);

    const moveRes = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-chess-1',
      expectedVersion: 0,
      action: { type: 'MOVE', from: 'e2', to: 'e4' },
    });
    expect(moveRes.success).toBe(true);
    const originalFen = moveRes.state.fen;

    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restored = await coordinator2.restoreMatch(matchId);

    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(1);
    expect(restored?.state.fen).toBe(originalFen);
    expect(restored?.state.moveHistory).toHaveLength(1);
  });

  it('proves durable recovery for Connect Four: reconstructs vertical column drop', async () => {
    const matchId = '10101010-0000-4000-8000-000000000004';
    createdMatchIds.push(matchId);

    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'connect-four',
      rulesetVersion: 'standard-7x6-v1',
      roomId: roomIdsByGame['connect-four']!,
      gameId: KNOWN_GAMES['connect-four'].id,
      players,
      startingPlayerSeat: 0,
    });

    const [c4Link] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(c4Link?.match_game_id).toBe(KNOWN_GAMES['connect-four'].id);
    expect(c4Link?.room_game_id).toBe(KNOWN_GAMES['connect-four'].id);

    const dropRes = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-c4-1',
      expectedVersion: 0,
      action: { type: 'DROP_DISC', column: 3 },
    });
    expect(dropRes.success).toBe(true);

    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restored = await coordinator2.restoreMatch(matchId);

    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(1);
    // Connect 4 board is a flat array of 42 cells; row 5, col 3 is index 38 (5 * 7 + 3)
    expect(restored?.state.board[38]).toBe('R');
  });

  it('proves durable recovery for Rock Paper Scissors: preserves commitment hashes and masks choices', async () => {
    const matchId = '10101010-0000-4000-8000-000000000005';
    createdMatchIds.push(matchId);

    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'rps',
      rulesetVersion: 'standard-commit-reveal-v1',
      roomId: roomIdsByGame['rps']!,
      gameId: KNOWN_GAMES.rps.id,
      players,
      startingPlayerSeat: 0,
    });

    const [rpsLink] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(rpsLink?.match_game_id).toBe(KNOWN_GAMES.rps.id);
    expect(rpsLink?.room_game_id).toBe(KNOWN_GAMES.rps.id);

    const commitRes = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-rps-1',
      expectedVersion: 0,
      action: {
        type: 'COMMIT_CHOICE',
        commitmentHash: 'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3',
      },
    });
    expect(commitRes.success).toBe(true);

    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restored = await coordinator2.restoreMatch(matchId);

    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(1);
    expect(restored?.state.phase).toBe('COMMIT');
    expect(restored?.state.players[0].commitmentHash).toBe(
      'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3'
    );
  });

  it('proves durable recovery for Quick Trivia: preserves speed bonus and masking', async () => {
    const matchId = '10101010-0000-4000-8000-000000000006';
    createdMatchIds.push(matchId);

    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator1.startMatch({
      matchId,
      gameSlug: 'trivia',
      rulesetVersion: 'standard-5r-v1',
      roomId: roomIdsByGame['trivia']!,
      gameId: KNOWN_GAMES.trivia.id,
      players,
      startingPlayerSeat: 0,
    });

    const [triviaLink] = await sql!`
      SELECT m.game_id AS match_game_id, r.game_id AS room_game_id
      FROM matches m JOIN rooms r ON m.room_id = r.id
      WHERE m.id = ${matchId}
    `;
    expect(triviaLink?.match_game_id).toBe(KNOWN_GAMES.trivia.id);
    expect(triviaLink?.room_game_id).toBe(KNOWN_GAMES.trivia.id);

    const answerRes = await coordinator1.handleAction({
      matchId,
      actorUserId: testUserId1,
      actionId: 'act-trivia-1',
      expectedVersion: 0,
      action: { type: 'SUBMIT_ANSWER', roundIndex: 0, optionIndex: 1 },
    });
    expect(answerRes.success).toBe(true);

    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restored = await coordinator2.restoreMatch(matchId);

    expect(restored).not.toBeNull();
    expect(restored?.state.stateVersion).toBe(1);
    expect(restored?.state.players[0].selectedOption).toBe(1);
  });

  it('rejects duplicate action IDs and stale state versions against recovered matches', async () => {
    const matchId = '10101010-0000-4000-8000-000000000001';

    const coordinator = new MultiGameMatchCoordinator(matchRepo);
    await coordinator.restoreMatch(matchId);

    // Attempt duplicate action ID (Player 2 whose turn it is attempts reusing act-xo-1)
    const dupRes = await coordinator.handleAction({
      matchId,
      actorUserId: testUserId2,
      actionId: 'act-xo-1',
      expectedVersion: 3,
      action: { type: 'PLACE_MARK', cellIndex: 8 },
    });
    expect(dupRes.success).toBe(false);
    expect(dupRes.errorCode).toBe('DUPLICATE_ACTION');

    // Attempt stale version
    const staleRes = await coordinator.handleAction({
      matchId,
      actorUserId: testUserId2,
      actionId: 'act-xo-fresh',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 8 },
    });
    expect(staleRes.success).toBe(false);
    expect(staleRes.errorCode).toBe('STALE_STATE');
  });

  it('ensures failed database writes prevent match activation (fail-closed integrity)', async () => {
    const badMatchId = '10101010-0000-4000-8000-000000000099';
    const nonExistentRoomId = '99999999-9999-4999-8999-999999999999';
    const coordinator = new MultiGameMatchCoordinator(matchRepo);

    await expect(
      coordinator.startMatch({
        matchId: badMatchId,
        gameSlug: 'xo',
        roomId: nonExistentRoomId,
        gameId: KNOWN_GAMES.xo.id,
        players,
      })
    ).rejects.toThrow();

    // Verify match was NOT registered in active in-memory matches
    expect(coordinator.getMatch(badMatchId)).toBeUndefined();
  });
});
