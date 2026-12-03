import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { chessEngine } from '@moxy-play/game-engine';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  runMigrations,
  ensureCanonicalGames,
  KNOWN_GAMES,
  postgres,
  requireIntegration,
} from '@moxy-play/shared';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';

describe(
  'PostgreSQL 16 Atomic Match Initialization & Event Transaction Integration Tests',
  { timeout: 60000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    let sql: ReturnType<typeof postgres> | null = null;
    let isDbAvailable = false;
    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;

    const testUserId1 = '0a111111-2222-4111-8111-111111111111';
    const testUserId2 = '0a222222-2222-4222-8222-222222222222';
    let testRoomId = '';
    const createdMatchIds: string[] = [];

    const players = [
      { id: testUserId1, seat: 0, displayName: 'Atomic Player 1' },
      { id: testUserId2, seat: 1, displayName: 'Atomic Player 2' },
    ] as const;

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, {
          connect_timeout: 5,
          max: 10,
          onnotice: () => {},
        });
        await sql`SELECT 1`;
        isDbAvailable = true;

        await runMigrations(dbUrl);
        await ensureCanonicalGames(sql);

        matchRepo = new PostgresMatchRepository(sql);
        roomRepo = new PostgresRoomRepository(sql);
        playerRepo = new PostgresPlayerRepository(sql);

        // Clean up any leftover artifacts from prior runs
        await sql`DROP TRIGGER IF EXISTS trg_fail_snapshot_test ON match_snapshots`;
        await sql`DROP FUNCTION IF EXISTS fn_fail_snapshot_test()`;
        await sql`DROP TRIGGER IF EXISTS trg_fail_match_version_test ON matches`;
        await sql`DROP FUNCTION IF EXISTS fn_fail_match_version_test()`;

        await sql`DELETE FROM game_events WHERE match_id::text LIKE '20202020-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '20202020-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '20202020-%'`;
        await sql`DELETE FROM game_events WHERE match_id IN (SELECT id FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})))`;
        await sql`DELETE FROM match_snapshots WHERE match_id IN (SELECT id FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})))`;
        await sql`DELETE FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}))`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2}) OR room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}))`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;

        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
        await sql`
          INSERT INTO users (id, telegram_user_id, display_name, status)
          VALUES
            (${testUserId1}, 99922201, 'Atomic Player 1', 'ACTIVE'),
            (${testUserId2}, 99922202, 'Atomic Player 2', 'ACTIVE')
          ON CONFLICT (id) DO NOTHING;
        `;
        await playerRepo.acceptTerms(testUserId1, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserId2, ACTIVE_TERMS_POLICY_VERSION);

        const roomRes = await roomRepo.createRoom({
          gameId: KNOWN_GAMES.xo.id,
          hostUserId: testUserId1,
          visibility: 'PUBLIC',
          maxPlayers: 2,
        });
        testRoomId = roomRes.room.id;
      } catch (err) {
        isDbAvailable = false;
        console.warn('Skipping PG16 atomic persistence integration tests:', err);
      }
    });

    beforeEach((ctx) => {
      requireIntegration(ctx, 'PostgreSQL 16', isDbAvailable);
    });

    afterAll(async () => {
      if (!isDbAvailable || !sql) return;
      try {
        await sql`DROP TRIGGER IF EXISTS trg_fail_snapshot_test ON match_snapshots`;
        await sql`DROP FUNCTION IF EXISTS fn_fail_snapshot_test()`;
        await sql`DROP TRIGGER IF EXISTS trg_fail_match_version_test ON matches`;
        await sql`DROP FUNCTION IF EXISTS fn_fail_match_version_test()`;

        for (const mId of createdMatchIds) {
          await sql`DELETE FROM game_events WHERE match_id = ${mId}`;
          await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`;
          await sql`DELETE FROM matches WHERE id = ${mId}`;
        }
        await sql`DELETE FROM game_events WHERE match_id::text LIKE '20202020-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '20202020-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '20202020-%'`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2}) OR room_id IN (SELECT id FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}))`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
        await sql.end();
      } catch {
        // Ignore cleanup errors
      }
    });

    describe('1. Atomic Initial Match Creation (createMatchWithInitialSnapshot)', () => {
      it('persists exactly one match and one initial snapshot on success', async () => {
        const matchId = '20202020-0000-4000-8000-000000000001';
        createdMatchIds.push(matchId);

        const coordinator = new MultiGameMatchCoordinator(matchRepo);
        await coordinator.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        const matchesRows = await sql!`SELECT * FROM matches WHERE id = ${matchId}`;
        const snapRows = await sql!`SELECT * FROM match_snapshots WHERE match_id = ${matchId}`;

        expect(matchesRows).toHaveLength(1);
        expect(matchesRows[0]!.state_version).toBe(0);
        expect(snapRows).toHaveLength(1);
        expect(snapRows[0]!.state_version).toBe(0);
        expect(coordinator.getMatch(matchId)).toBeDefined();
      });

      it('rolls back match insertion when snapshot insertion fails in PG16, leaves no in-memory match, and allows safe retry', async () => {
        const matchId = '20202020-0000-4000-8000-000000000002';
        createdMatchIds.push(matchId);

        // Install controlled PG16 trigger that aborts snapshot insertion for this specific matchId
        await sql!`
          CREATE OR REPLACE FUNCTION fn_fail_snapshot_test() RETURNS TRIGGER AS $$
          BEGIN
            IF NEW.match_id = '20202020-0000-4000-8000-000000000002'::uuid THEN
              RAISE EXCEPTION 'FORCED_SNAPSHOT_INSERT_FAILURE';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `;
        await sql!`
          CREATE TRIGGER trg_fail_snapshot_test
          BEFORE INSERT ON match_snapshots
          FOR EACH ROW EXECUTE FUNCTION fn_fail_snapshot_test();
        `;

        const coordinator = new MultiGameMatchCoordinator(matchRepo);

        try {
          await expect(
            coordinator.startMatch({
              matchId,
              gameSlug: 'xo',
              roomId: testRoomId,
              gameId: KNOWN_GAMES.xo.id,
              players,
            })
          ).rejects.toThrow(/FORCED_SNAPSHOT_INSERT_FAILURE/);

          // Prove the match insert from step 1 of the transaction was rolled back completely!
          const matchesAfterFailure = await sql!`SELECT * FROM matches WHERE id = ${matchId}`;
          const snapsAfterFailure =
            await sql!`SELECT * FROM match_snapshots WHERE match_id = ${matchId}`;
          expect(matchesAfterFailure).toHaveLength(0);
          expect(snapsAfterFailure).toHaveLength(0);

          // Prove in-memory match was NOT registered
          expect(coordinator.getMatch(matchId)).toBeUndefined();
        } finally {
          await sql!`DROP TRIGGER IF EXISTS trg_fail_snapshot_test ON match_snapshots`;
          await sql!`DROP FUNCTION IF EXISTS fn_fail_snapshot_test()`;
        }

        // Prove safe retry is possible after the rolled-back initialization failure
        await coordinator.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        const matchesAfterRetry = await sql!`SELECT * FROM matches WHERE id = ${matchId}`;
        const snapsAfterRetry =
          await sql!`SELECT * FROM match_snapshots WHERE match_id = ${matchId}`;
        expect(matchesAfterRetry).toHaveLength(1);
        expect(snapsAfterRetry).toHaveLength(1);
        expect(coordinator.getMatch(matchId)).toBeDefined();
      });

      it('leaves no snapshot when match insertion fails', async () => {
        const matchId = '20202020-0000-4000-8000-000000000003';
        const nonExistentRoomId = '99999999-9999-4999-8999-999999999999';

        const coordinator = new MultiGameMatchCoordinator(matchRepo);
        await expect(
          coordinator.startMatch({
            matchId,
            gameSlug: 'xo',
            roomId: nonExistentRoomId,
            gameId: KNOWN_GAMES.xo.id,
            players,
          })
        ).rejects.toThrow();

        const matchesRows = await sql!`SELECT * FROM matches WHERE id = ${matchId}`;
        const snapRows = await sql!`SELECT * FROM match_snapshots WHERE match_id = ${matchId}`;
        expect(matchesRows).toHaveLength(0);
        expect(snapRows).toHaveLength(0);
        expect(coordinator.getMatch(matchId)).toBeUndefined();
      });

      it('never emits matchmaking:match_ready when atomic match initialization fails on PG16', async () => {
        const server = createServer();
        const matchmakingService = new InMemoryMatchmakingService();
        const coordinator = new MultiGameMatchCoordinator(matchRepo);
        let port = 0;
        let socket1: ClientSocket | null = null;
        let socket2: ClientSocket | null = null;
        let triggerName = '';
        let fnName = '';

        try {
          setupSocketIO(server, 'http://localhost:5173', {
            playerRepo,
            roomRepo,
            matchRepo,
            matchmakingService,
            multiGameCoordinator: coordinator,
          });

          await new Promise<void>((resolve) => {
            server.listen(0, '127.0.0.1', () => {
              const addr = server.address();
              if (typeof addr === 'object' && addr !== null) port = addr.port;
              resolve();
            });
          });

          const jwtSecret =
            process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
          const token1 = jwt.sign({ sub: testUserId1, displayName: 'Atomic Player 1' }, jwtSecret, {
            algorithm: 'HS256',
            issuer: 'moxy-play-api',
            audience: 'moxy-play-client',
            expiresIn: '1h',
          });
          const token2 = jwt.sign({ sub: testUserId2, displayName: 'Atomic Player 2' }, jwtSecret, {
            algorithm: 'HS256',
            issuer: 'moxy-play-api',
            audience: 'moxy-play-client',
            expiresIn: '1h',
          });

          socket1 = Client(`http://127.0.0.1:${port}`, {
            auth: { token: token1 },
            transports: ['websocket'],
          });
          socket2 = Client(`http://127.0.0.1:${port}`, {
            auth: { token: token2 },
            transports: ['websocket'],
          });

          await Promise.all([
            new Promise<void>((r) => socket1!.on('connect', () => r())),
            new Promise<void>((r) => socket2!.on('connect', () => r())),
          ]);

          await matchmakingService.joinQueue({
            gameSlug: 'xo',
            userId: testUserId1,
            displayName: 'Atomic Player 1',
          });
          const join2 = await matchmakingService.joinQueue({
            gameSlug: 'xo',
            userId: testUserId2,
            displayName: 'Atomic Player 2',
          });
          expect(join2.match).toBeDefined();
          const matchId = join2.match!.matchId;

          // Scope fault trigger strictly to this specific matchId so parallel test suites are never affected
          const suffix = matchId.replace(/-/g, '').slice(0, 12);
          fnName = `fn_fail_snap_${suffix}`;
          triggerName = `trg_fail_snap_${suffix}`;
          await sql!.unsafe(`
            CREATE OR REPLACE FUNCTION ${fnName}() RETURNS TRIGGER AS $$
            BEGIN
              IF NEW.match_id = '${matchId}'::uuid THEN
                RAISE EXCEPTION 'FORCED_READY_CHECK_SNAPSHOT_FAILURE';
              END IF;
              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;
          `);
          await sql!.unsafe(`
            CREATE TRIGGER ${triggerName}
            BEFORE INSERT ON match_snapshots
            FOR EACH ROW EXECUTE FUNCTION ${fnName}();
          `);

          let matchReadyEmitted = false;
          socket1.on('matchmaking:match_ready', () => {
            matchReadyEmitted = true;
          });
          socket2.on('matchmaking:match_ready', () => {
            matchReadyEmitted = true;
          });

          const cancelledPromise = new Promise<{ matchId: string; reason: string }>((resolve) => {
            socket1!.once('matchmaking:ready_check_cancelled', (p) => resolve(p));
          });

          socket1.emit('matchmaking:ready_confirm', { matchId });
          await new Promise((r) => setTimeout(r, 50));
          socket2.emit('matchmaking:ready_confirm', { matchId });

          const cancelled = await cancelledPromise;
          expect(cancelled.matchId).toBe(matchId);
          expect(cancelled.reason).toBe('INITIALIZATION_FAILED');
          expect(matchReadyEmitted).toBe(false);
          expect(coordinator.getMatch(matchId)).toBeUndefined();

          const matchesRows = await sql!`SELECT * FROM matches WHERE id = ${matchId}`;
          expect(matchesRows).toHaveLength(0);
        } finally {
          socket1?.disconnect();
          socket2?.disconnect();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          if (triggerName) {
            await sql!.unsafe(`DROP TRIGGER IF EXISTS ${triggerName} ON match_snapshots`);
          }
          if (fnName) {
            await sql!.unsafe(`DROP FUNCTION IF EXISTS ${fnName}()`);
          }
        }
      });
    });

    describe('2. Atomic Event Persistence, Rollback & Concurrency (recordEvent)', () => {
      it('rolls back inserted event if match version update fails (forced trigger failure & stale expectedVersion)', async () => {
        const matchId = '20202020-0000-4000-8000-000000000010';
        createdMatchIds.push(matchId);

        const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
        await coordinator1.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        // A. Forced version-update failure via PG trigger on matches UPDATE
        await sql!`
          CREATE OR REPLACE FUNCTION fn_fail_match_version_test() RETURNS TRIGGER AS $$
          BEGIN
            IF NEW.id = '20202020-0000-4000-8000-000000000010'::uuid THEN
              RAISE EXCEPTION 'FORCED_VERSION_UPDATE_FAILURE';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `;
        await sql!`
          CREATE TRIGGER trg_fail_match_version_test
          BEFORE UPDATE ON matches
          FOR EACH ROW EXECUTE FUNCTION fn_fail_match_version_test();
        `;

        try {
          await expect(
            matchRepo.recordEvent({
              matchId,
              sequenceNumber: 1,
              expectedVersion: 0,
              actionId: 'act-forced-fail-1',
              actorType: 'PLAYER',
              actorUserId: testUserId1,
              eventType: 'PLACE_MARK',
              payloadJson: { action: { type: 'PLACE_MARK', cellIndex: 4 } },
            })
          ).rejects.toThrow(/FORCED_VERSION_UPDATE_FAILURE/);

          // Prove the game_events insert was rolled back completely!
          const eventsAfterFail = await matchRepo.getEvents(matchId);
          expect(eventsAfterFail).toHaveLength(0);
          const matchAfterFail = await matchRepo.getMatch(matchId);
          expect(matchAfterFail?.stateVersion).toBe(0);
        } finally {
          await sql!`DROP TRIGGER IF EXISTS trg_fail_match_version_test ON matches`;
          await sql!`DROP FUNCTION IF EXISTS fn_fail_match_version_test()`;
        }

        // B. Stale expectedVersion check inside transaction (e.g., sequence 1 with expectedVersion 5)
        await expect(
          matchRepo.recordEvent({
            matchId,
            sequenceNumber: 1,
            expectedVersion: 5,
            actionId: 'act-stale-expected-1',
            actorType: 'PLAYER',
            actorUserId: testUserId1,
            eventType: 'PLACE_MARK',
            payloadJson: { action: { type: 'PLACE_MARK', cellIndex: 4 } },
          })
        ).rejects.toThrow(/STALE_VERSION/);

        expect(await matchRepo.getEvents(matchId)).toHaveLength(0);
        expect((await matchRepo.getMatch(matchId))?.stateVersion).toBe(0);

        // C. Normal event persistence succeeds cleanly
        const okRes = await coordinator1.handleAction({
          matchId,
          actorUserId: testUserId1,
          actionId: 'act-normal-1',
          expectedVersion: 0,
          action: { type: 'PLACE_MARK', cellIndex: 4 },
        });
        expect(okRes.success).toBe(true);
        expect(okRes.state.stateVersion).toBe(1);

        // Verify duplicate actionId and duplicate sequence rejection
        await expect(
          matchRepo.recordEvent({
            matchId,
            sequenceNumber: 2,
            expectedVersion: 1,
            actionId: 'act-normal-1', // duplicate actionId
            actorType: 'PLAYER',
            actorUserId: testUserId2,
            eventType: 'PLACE_MARK',
            payloadJson: { action: { type: 'PLACE_MARK', cellIndex: 0 } },
          })
        ).rejects.toThrow();

        await expect(
          matchRepo.recordEvent({
            matchId,
            sequenceNumber: 1, // duplicate sequence
            expectedVersion: 1,
            actionId: 'act-dup-seq-1',
            actorType: 'PLAYER',
            actorUserId: testUserId2,
            eventType: 'PLACE_MARK',
            payloadJson: { action: { type: 'PLACE_MARK', cellIndex: 0 } },
          })
        ).rejects.toThrow();

        // Recovery replays ONLY the committed event (not the rolled-back ones)
        const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
        const restored = await coordinator2.restoreMatch(matchId);
        expect(restored?.state.stateVersion).toBe(1);
        expect(restored?.state.board[4]).toBe('X');
        expect((await matchRepo.getEvents(matchId)).map((e) => e.actionId)).toEqual([
          'act-normal-1',
        ]);
      });

      it('allows exactly one of two concurrent actions at the same expectedVersion to commit in PG16', async () => {
        const matchId = '20202020-0000-4000-8000-000000000011';
        createdMatchIds.push(matchId);

        const coordinatorA = new MultiGameMatchCoordinator(matchRepo);
        await coordinatorA.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        // Simulate two independent coordinators/requests racing concurrently at expectedVersion = 0
        const coordinatorB = new MultiGameMatchCoordinator(matchRepo);
        await coordinatorB.restoreMatch(matchId);

        const [resA, resB] = await Promise.all([
          coordinatorA.handleAction({
            matchId,
            actorUserId: testUserId1,
            actionId: 'act-concurrent-A',
            expectedVersion: 0,
            action: { type: 'PLACE_MARK', cellIndex: 4 },
          }),
          coordinatorB.handleAction({
            matchId,
            actorUserId: testUserId1,
            actionId: 'act-concurrent-B',
            expectedVersion: 0,
            action: { type: 'PLACE_MARK', cellIndex: 0 },
          }),
        ]);

        const successes = [resA, resB].filter((r) => r.success);
        const failures = [resA, resB].filter((r) => !r.success);

        expect(successes).toHaveLength(1);
        expect(failures).toHaveLength(1);
        expect(failures[0]!.errorCode).toBe('STALE_STATE');

        // Verify database state_version is strictly 1 and exactly 1 event exists
        const dbMatch = await matchRepo.getMatch(matchId);
        const dbEvents = await matchRepo.getEvents(matchId);
        expect(dbMatch?.stateVersion).toBe(1);
        expect(dbEvents).toHaveLength(1);
        expect(['act-concurrent-A', 'act-concurrent-B']).toContain(dbEvents[0]!.actionId);

        // Verify fresh recovery matches the single committed action
        const coordinatorC = new MultiGameMatchCoordinator(matchRepo);
        const restored = await coordinatorC.restoreMatch(matchId);
        expect(restored?.state.stateVersion).toBe(1);
        if (dbEvents[0]!.actionId === 'act-concurrent-A') {
          expect(restored?.state.board[4]).toBe('X');
          expect(restored?.state.board[0]).toBeNull();
        } else {
          expect(restored?.state.board[0]).toBe('X');
          expect(restored?.state.board[4]).toBeNull();
        }
      });
    });

    describe('3. P0 Timeout Event Persistence & Recovery (applyTimeout + restoreMatch)', () => {
      it('persists complete SYSTEM timeout envelope, restores exact post-timeout state & serverTimestampMs, and rejects stale timeouts', async () => {
        const matchId = '20202020-0000-4000-8000-000000000020';
        createdMatchIds.push(matchId);

        const coordinator1 = new MultiGameMatchCoordinator(matchRepo);
        await coordinator1.startMatch({
          matchId,
          gameSlug: 'chess',
          rulesetVersion: 'standard-fide-v1',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.chess.id,
          players,
          startingPlayerSeat: 0,
        });

        const timeoutRes = await coordinator1.applyTimeout({
          matchId,
          deadlineId: 'dl-timeout-1',
          turnVersion: 0,
          timedOutUserId: testUserId1,
        });

        expect(timeoutRes.success).toBe(true);
        expect(timeoutRes.state.status).toBe('COMPLETED');
        expect(timeoutRes.state.stateVersion).toBe(1);

        // Verify complete SYSTEM envelope stored in PG16 with actorUserId = null
        const events = await matchRepo.getEvents(matchId);
        expect(events).toHaveLength(1);
        const evt = events[0]!;
        expect(evt.actorType).toBe('SYSTEM');
        expect(evt.actorUserId).toBeNull();
        expect(evt.eventType).toBe('TIMEOUT_EXPIRED');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const payload = evt.payloadJson as any;
        expect(payload.expectedVersion).toBe(0);
        expect(typeof payload.serverTimestampMs).toBe('number');
        expect(Array.isArray(payload.entropy)).toBe(true);
        expect(payload.action).toMatchObject({
          type: 'TIMEOUT_EXPIRED',
          userId: testUserId1,
          deadlineId: 'dl-timeout-1',
        });

        // Delete the v1 snapshot temporarily to force restoreMatch() to replay the timeout event from v0 + game_events!
        await sql!`DELETE FROM match_snapshots WHERE match_id = ${matchId} AND state_version = 1`;

        const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
        const restored = await coordinator2.restoreMatch(matchId);
        expect(restored).not.toBeNull();
        expect(restored!.state).toEqual(timeoutRes.state);

        // Direct check: shift evt.createdAt in DB and spy on chessEngine.reduce during restoreMatch
        // to prove the exact payload.serverTimestampMs is passed (not evt.createdAt)
        const shiftedCreatedAt = new Date(payload.serverTimestampMs - 60000);
        await sql!`UPDATE game_events SET created_at = ${shiftedCreatedAt.toISOString()} WHERE id = ${evt.id}`;
        const reduceSpy = vi.spyOn(chessEngine, 'reduce');
        try {
          const coordinator3 = new MultiGameMatchCoordinator(matchRepo);
          const restoredAfterShift = await coordinator3.restoreMatch(matchId);
          expect(restoredAfterShift!.state).toEqual(timeoutRes.state);
          expect(reduceSpy).toHaveBeenCalled();
          const replayEnvelope = reduceSpy.mock.calls[0]![1];
          expect(replayEnvelope.serverTimestampMs).toBe(payload.serverTimestampMs);
          expect(replayEnvelope.actorType).toBe('SYSTEM');
          expect(replayEnvelope.actorUserId).toBeNull();
        } finally {
          reduceSpy.mockRestore();
        }

        // Stale timeout at turnVersion 0 must be rejected without altering state
        const staleTimeout = await coordinator2.applyTimeout({
          matchId,
          deadlineId: 'dl-timeout-stale',
          turnVersion: 0,
          timedOutUserId: testUserId1,
        });
        expect(staleTimeout.success).toBe(false);
        expect(staleTimeout.errorCode).toBe('TIMEOUT_SUPERSEDED');
        expect((await matchRepo.getMatch(matchId))?.stateVersion).toBe(1);
        expect(await matchRepo.getEvents(matchId)).toHaveLength(1);
      });

      it('leaves zero timeout events and does not advance state_version if reducer throws in applyTimeout', async () => {
        const matchId = '20202020-0000-4000-8000-000000000021';
        createdMatchIds.push(matchId);

        const coordinator = new MultiGameMatchCoordinator(matchRepo);
        await coordinator.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        const entry = coordinator.getMatch(matchId)!;
        const originalReduce = entry.engine.reduce;
        entry.engine.reduce = () => {
          throw new Error('SIMULATED_TIMEOUT_REDUCER_FAILURE');
        };

        try {
          const res = await coordinator.applyTimeout({
            matchId,
            deadlineId: 'dl-reducer-fail',
            turnVersion: 0,
            timedOutUserId: testUserId1,
          });
          expect(res.success).toBe(false);
          expect(res.errorCode).toBe('REDUCER_ERROR');
          expect(await matchRepo.getEvents(matchId)).toHaveLength(0);
          expect((await matchRepo.getMatch(matchId))?.stateVersion).toBe(0);
          expect(coordinator.getMatch(matchId)?.state.stateVersion).toBe(0);
        } finally {
          entry.engine.reduce = originalReduce;
        }
      });

      it('prevents two concurrent applyTimeout calls from both committing in PG16', async () => {
        const matchId = '20202020-0000-4000-8000-000000000022';
        createdMatchIds.push(matchId);

        const coordinatorA = new MultiGameMatchCoordinator(matchRepo);
        await coordinatorA.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        const coordinatorB = new MultiGameMatchCoordinator(matchRepo);
        await coordinatorB.restoreMatch(matchId);

        const [tA, tB] = await Promise.all([
          coordinatorA.applyTimeout({
            matchId,
            deadlineId: 'dl-race-A',
            turnVersion: 0,
            timedOutUserId: testUserId1,
          }),
          coordinatorB.applyTimeout({
            matchId,
            deadlineId: 'dl-race-B',
            turnVersion: 0,
            timedOutUserId: testUserId1,
          }),
        ]);

        const successes = [tA, tB].filter((r) => r.success);
        const failures = [tA, tB].filter((r) => !r.success);
        expect(successes).toHaveLength(1);
        expect(failures).toHaveLength(1);
        expect(failures[0]!.errorCode).toBe('TIMEOUT_SUPERSEDED');

        const dbMatch = await matchRepo.getMatch(matchId);
        const dbEvents = await matchRepo.getEvents(matchId);
        expect(dbMatch?.stateVersion).toBe(1);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbEvents).toHaveLength(1);
      });
    });

    describe('4. P1 Atomic Terminal Match Persistence (recordTerminalEvent)', () => {
      it('rolls back final event, status, and version if terminal status update or final snapshot insert fails in PG16', async () => {
        const matchId = '20202020-0000-4000-8000-000000000030';
        createdMatchIds.push(matchId);

        const coordinator = new MultiGameMatchCoordinator(matchRepo);
        await coordinator.startMatch({
          matchId,
          gameSlug: 'xo',
          roomId: testRoomId,
          gameId: KNOWN_GAMES.xo.id,
          players,
        });

        // Play 4 moves so X (testUserId1) is 1 move from winning (0, 1 -> next 2)
        await coordinator.handleAction({
          matchId,
          actorUserId: testUserId1,
          actionId: 'term-1',
          expectedVersion: 0,
          action: { type: 'PLACE_MARK', cellIndex: 0 },
        });
        await coordinator.handleAction({
          matchId,
          actorUserId: testUserId2,
          actionId: 'term-2',
          expectedVersion: 1,
          action: { type: 'PLACE_MARK', cellIndex: 3 },
        });
        await coordinator.handleAction({
          matchId,
          actorUserId: testUserId1,
          actionId: 'term-3',
          expectedVersion: 2,
          action: { type: 'PLACE_MARK', cellIndex: 1 },
        });
        await coordinator.handleAction({
          matchId,
          actorUserId: testUserId2,
          actionId: 'term-4',
          expectedVersion: 3,
          action: { type: 'PLACE_MARK', cellIndex: 4 },
        });

        // A. Force terminal snapshot insert failure on state_version = 5
        await sql!`
          CREATE OR REPLACE FUNCTION fn_fail_term_snap() RETURNS TRIGGER AS $$
          BEGIN
            IF NEW.match_id = '20202020-0000-4000-8000-000000000030'::uuid AND NEW.state_version = 5 THEN
              RAISE EXCEPTION 'FORCED_TERMINAL_SNAPSHOT_FAILURE';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `;
        await sql!`
          CREATE TRIGGER trg_fail_term_snap
          BEFORE INSERT ON match_snapshots
          FOR EACH ROW EXECUTE FUNCTION fn_fail_term_snap();
        `;

        try {
          await expect(
            coordinator.handleAction({
              matchId,
              actorUserId: testUserId1,
              actionId: 'term-5-win',
              expectedVersion: 4,
              action: { type: 'PLACE_MARK', cellIndex: 2 },
            })
          ).rejects.toThrow(/FORCED_TERMINAL_SNAPSHOT_FAILURE/);

          // Prove complete rollback: 4 events only, state_version=4, status=IN_PROGRESS, in-memory state still at v4
          expect(await matchRepo.getEvents(matchId)).toHaveLength(4);
          const dbMatchAfterSnapFail = await matchRepo.getMatch(matchId);
          expect(dbMatchAfterSnapFail?.stateVersion).toBe(4);
          expect(dbMatchAfterSnapFail?.status).toBe('IN_PROGRESS');
          expect(coordinator.getMatch(matchId)?.state.stateVersion).toBe(4);
        } finally {
          await sql!`DROP TRIGGER IF EXISTS trg_fail_term_snap ON match_snapshots`;
          await sql!`DROP FUNCTION IF EXISTS fn_fail_term_snap()`;
        }

        // B. Force terminal status update failure when status becomes COMPLETED
        await sql!`
          CREATE OR REPLACE FUNCTION fn_fail_term_status() RETURNS TRIGGER AS $$
          BEGIN
            IF NEW.id = '20202020-0000-4000-8000-000000000030'::uuid AND NEW.status = 'COMPLETED' THEN
              RAISE EXCEPTION 'FORCED_TERMINAL_STATUS_FAILURE';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `;
        await sql!`
          CREATE TRIGGER trg_fail_term_status
          BEFORE UPDATE ON matches
          FOR EACH ROW EXECUTE FUNCTION fn_fail_term_status();
        `;

        try {
          await expect(
            coordinator.handleAction({
              matchId,
              actorUserId: testUserId1,
              actionId: 'term-5-win-retry1',
              expectedVersion: 4,
              action: { type: 'PLACE_MARK', cellIndex: 2 },
            })
          ).rejects.toThrow(/FORCED_TERMINAL_STATUS_FAILURE/);

          expect(await matchRepo.getEvents(matchId)).toHaveLength(4);
          const dbMatchAfterStatusFail = await matchRepo.getMatch(matchId);
          expect(dbMatchAfterStatusFail?.stateVersion).toBe(4);
          expect(dbMatchAfterStatusFail?.status).toBe('IN_PROGRESS');
        } finally {
          await sql!`DROP TRIGGER IF EXISTS trg_fail_term_status ON matches`;
          await sql!`DROP FUNCTION IF EXISTS fn_fail_term_status()`;
        }

        // C. Now allow winning move to commit atomically
        const winRes = await coordinator.handleAction({
          matchId,
          actorUserId: testUserId1,
          actionId: 'term-5-win-final',
          expectedVersion: 4,
          action: { type: 'PLACE_MARK', cellIndex: 2 },
        });
        expect(winRes.success).toBe(true);
        expect(winRes.state.status).toBe('COMPLETED');
        expect(await matchRepo.getEvents(matchId)).toHaveLength(5);
        const finalDbMatch = await matchRepo.getMatch(matchId);
        expect(finalDbMatch?.stateVersion).toBe(5);
        expect(finalDbMatch?.status).toBe('COMPLETED');
        const latestSnap = await matchRepo.getLatestSnapshot(matchId);
        expect(latestSnap?.stateVersion).toBe(5);
      });
    });
  }
);
