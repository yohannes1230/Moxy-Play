import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { io as Client } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { Queue, Worker, UnrecoverableError } from 'bullmq';
import { Redis } from 'ioredis';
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
import { MultiGameMatchCoordinator, reconcileMissingDeadlines } from '@moxy-play/game-engine';
import { setupSocketIO } from './index.js';
import {
  BullMQMatchTimerScheduler,
  buildTimerJobId,
  type MatchTimerJobPayload,
} from '../services/timerScheduler.js';
import { RedisMatchmakingService } from '../services/redisMatchmaking.js';

describe(
  'Consolidated Stage 7 Remediation: Multi-Process Timeouts, 70k Cleanup, Failed Jobs, Incremental Reconcile, Resync & Redis Concurrency',
  { timeout: 120000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@127.0.0.1:6379';
    const queueName = 'match-timers-consolidated-s7-test';

    let sql: ReturnType<typeof postgres> | null = null;
    let redis: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let queue: Queue<MatchTimerJobPayload>;

    const testUserId1 = '70707070-0000-4000-8000-000000000011';
    const testUserId2 = '70707070-0000-4000-8000-000000000012';
    const testUserIdOutsider = '70707070-0000-4000-8000-000000000013';
    const createdMatchIds: string[] = [];
    const createdRoomIds: string[] = [];

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, { connect_timeout: 5, max: 10, onnotice: () => {} });
        await sql`SELECT 1`;

        redis = new Redis(redisUrl, {
          connectTimeout: 3000,
          maxRetriesPerRequest: null,
          retryStrategy: () => null,
        });
        await redis.ping();

        await runMigrations(dbUrl);
        await ensureCanonicalGames(sql);

        matchRepo = new PostgresMatchRepository(sql);
        roomRepo = new PostgresRoomRepository(sql);
        playerRepo = new PostgresPlayerRepository(sql);

        await sql`DELETE FROM game_events WHERE match_id::text LIKE '70707070-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '70707070-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '70707070-%'`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2}, ${testUserIdOutsider})`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2}, ${testUserIdOutsider})`;
        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2}, ${testUserIdOutsider})`;

        await sql`
          INSERT INTO users (id, telegram_user_id, display_name, status)
          VALUES
            (${testUserId1}, 99970701, 'S7 Player 1', 'ACTIVE'),
            (${testUserId2}, 99970702, 'S7 Player 2', 'ACTIVE'),
            (${testUserIdOutsider}, 99970703, 'S7 Outsider', 'ACTIVE')
          ON CONFLICT (id) DO NOTHING;
        `;
        await playerRepo.acceptTerms(testUserId1, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserId2, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserIdOutsider, ACTIVE_TERMS_POLICY_VERSION);

        const parsed = new URL(redisUrl);
        queue = new Queue<MatchTimerJobPayload>(queueName, {
          connection: {
            host: parsed.hostname,
            port: parseInt(parsed.port || '6379', 10),
            password: parsed.password || undefined,
          },
        });
        await queue.obliterate({ force: true }).catch(() => {});

        isInfraAvailable = true;
      } catch {
        isInfraAvailable = false;
      }
    });

    beforeEach(async (ctx) => {
      if (!requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable)) {
        return;
      }
      await queue.obliterate({ force: true }).catch(() => {});
    });

    afterAll(async () => {
      if (sql) {
        for (const mId of createdMatchIds) {
          await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`.catch(() => {});
          await sql`DELETE FROM game_events WHERE match_id = ${mId}`.catch(() => {});
          await sql`DELETE FROM matches WHERE id = ${mId}`.catch(() => {});
        }
        for (const rId of createdRoomIds) {
          await sql`DELETE FROM room_players WHERE room_id = ${rId}`.catch(() => {});
          await sql`DELETE FROM rooms WHERE id = ${rId}`.catch(() => {});
        }
        await sql`DELETE FROM rooms WHERE room_code_hash LIKE 'bulk70k-%'`.catch(() => {});
        await sql.end({ timeout: 5 }).catch(() => {});
      }
      if (queue) {
        await queue.obliterate({ force: true }).catch(() => {});
        await queue.close().catch(() => {});
      }
      if (redis) {
        await redis.quit().catch(() => {});
      }
    }, 60000);

    it('F-01 & F-04: multi-process API & Worker coordinators refresh stale cache, preserve events/replay, skip replay for active timers, and avoid duplicate reconciliation', async () => {
      const players = [
        { id: testUserId1, seat: 0, displayName: 'S7 Player 1' },
        { id: testUserId2, seat: 1, displayName: 'S7 Player 2' },
      ];
      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.trivia.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      const matchId = '70707070-0000-4000-8000-000000000101';
      createdMatchIds.push(matchId);

      const scheduler = new BullMQMatchTimerScheduler(queue);
      const apiCoordinator = new MultiGameMatchCoordinator(matchRepo, scheduler);
      const workerCoordinator = new MultiGameMatchCoordinator(matchRepo, scheduler);

      // 1. API starts Trivia match (v0, round 0 ANSWERING)
      await apiCoordinator.startMatch({
        matchId,
        gameSlug: 'trivia',
        rulesetVersion: 'standard-5r-v1',
        roomId: roomRes.room.id,
        gameId: KNOWN_GAMES.trivia.id,
        players,
        turnTimeoutSeconds: 15,
      });

      // 2. Worker applies timeout 1 (v0 -> v1: round 0 ROUND_REVEAL)
      const t1 = await workerCoordinator.applyTimeout({
        matchId,
        deadlineId: `deadline_${matchId}_0`,
        turnVersion: 0,
        expectedPolicy: 'AUTO_PASS',
      });
      expect(t1.success).toBe(true);
      expect(t1.state.stateVersion).toBe(1);
      expect(t1.state.phase).toBe('ROUND_REVEAL');

      // 3. API advances match with two valid player actions (v1 -> v2 -> v3)
      //    Note: API reloads from PG if its local cache is behind (v0 vs v1), or we reload on stale
      await apiCoordinator.reloadMatchFromRepository(matchId);
      const a1 = await apiCoordinator.handleAction({
        matchId,
        actorUserId: testUserId1,
        actionId: 'mp-proceed-1',
        expectedVersion: 1,
        action: { type: 'PROCEED_ROUND' },
      });
      expect(a1.success).toBe(true);
      expect(a1.state.stateVersion).toBe(2);
      expect(a1.state.currentRoundIndex).toBe(1);
      expect(a1.state.phase).toBe('ANSWERING');

      const a2 = await apiCoordinator.handleAction({
        matchId,
        actorUserId: testUserId1,
        actionId: 'mp-answer-2',
        expectedVersion: 2,
        action: { type: 'SUBMIT_ANSWER', roundIndex: 1, optionIndex: 0 },
      });
      expect(a2.success).toBe(true);
      expect(a2.state.stateVersion).toBe(3);

      // At this moment, workerCoordinator STILL has v1 in its in-memory cache!
      expect(workerCoordinator.getMatch(matchId)?.state.stateVersion).toBe(1);

      // 4. Worker processes timeout 2 at v3 -> MUST refresh from PG and apply against v3 -> v4!
      const t2 = await workerCoordinator.applyTimeout({
        matchId,
        deadlineId: `deadline_${matchId}_3`,
        turnVersion: 3,
        expectedPolicy: 'AUTO_PASS',
      });
      expect(t2.success).toBe(true);
      expect(t2.state.stateVersion).toBe(4);
      expect(t2.state.currentRoundIndex).toBe(1);
      expect(t2.state.phase).toBe('ROUND_REVEAL');

      // 5. Verify stale/duplicate timeout jobs are harmless
      const stale = await workerCoordinator.applyTimeout({
        matchId,
        deadlineId: `deadline_${matchId}_0`,
        turnVersion: 0,
        expectedPolicy: 'AUTO_PASS',
      });
      expect(stale.success).toBe(false);
      expect(stale.errorCode).toBe('TIMEOUT_SUPERSEDED');

      // 6. Verify PG16 event history, incremental getEvents(afterSequence), and fresh replay
      const dbMatch = await matchRepo.getMatch(matchId);
      expect(dbMatch?.stateVersion).toBe(4);
      const allEvents = await matchRepo.getEvents(matchId);
      expect(allEvents).toHaveLength(4);
      const deltaEvents = await matchRepo.getEvents(matchId, 2);
      expect(deltaEvents.map((e) => e.sequenceNumber)).toEqual([3, 4]);

      const freshCoordinator = new MultiGameMatchCoordinator(matchRepo);
      const restored = await freshCoordinator.restoreMatch(matchId);
      expect(restored?.state.stateVersion).toBe(4);
      expect(restored?.state.phase).toBe('ROUND_REVEAL');
      expect(restored?.state.currentRoundIndex).toBe(1);

      // 7. Verify repeated reconciliation does not schedule duplicate deadlines AND skips event replay
      //    when BullMQ already has an active/delayed job for v4
      const origGetEvents = matchRepo.getEvents.bind(matchRepo);
      let getEventsCalls = 0;
      matchRepo.getEvents = async (mId, afterSeq) => {
        if (mId === matchId) getEventsCalls++;
        return origGetEvents(mId, afterSeq);
      };
      try {
        const recon1 = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        expect(recon1.alreadyScheduled).toBeGreaterThanOrEqual(1);
        expect(getEventsCalls).toBe(0);

        // Obliterate queue so v4 job is missing -> recon2 schedules it once, recon3 does not duplicate
        await queue.obliterate({ force: true });
        await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        expect(await scheduler.hasTimer(matchId, `deadline_${matchId}_4`, 4)).toBe(true);

        const recon3 = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        expect(recon3.alreadyScheduled).toBeGreaterThanOrEqual(1);
      } finally {
        matchRepo.getEvents = origGetEvents;
      }
    });

    it('F-02: cleanupOrphanedFailedActivations scales past 70,000 cancelled/expired rooms via EXISTS without bind-parameter failures and preserves active matches', async () => {
      if (!sql) throw new Error('SQL unavailable');

      // Bulk insert 70,000 CANCELLED/EXPIRED rooms in PostgreSQL
      await sql`
        INSERT INTO rooms (
          id, game_id, host_user_id, room_code_hash, invite_token_hash,
          status, visibility, max_players, room_version, expires_at
        )
        SELECT
          gen_random_uuid(),
          ${KNOWN_GAMES.xo.id}::uuid,
          ${testUserId1}::uuid,
          'bulk70k-code-' || gs::text,
          'bulk70k-inv-' || gs::text,
          CASE WHEN gs % 2 = 0 THEN 'CANCELLED' ELSE 'EXPIRED' END,
          'PUBLIC',
          2,
          0,
          NOW() - interval '1 hour'
        FROM generate_series(1, 70000) AS gs;
      `;

      // Create 1 cancelled room with an orphaned v0 IN_PROGRESS match
      const orphanRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(orphanRoom.room.id);
      const orphanMatchId = '70707070-0000-4000-8000-000000000201';
      createdMatchIds.push(orphanMatchId);
      await matchRepo.createMatchWithInitialSnapshot(
        {
          id: orphanMatchId,
          roomId: orphanRoom.room.id,
          gameId: KNOWN_GAMES.xo.id,
          rulesetVersion: 'v1',
          stateVersion: 0,
        },
        { matchId: orphanMatchId, status: 'IN_PROGRESS', stateVersion: 0 }
      );
      await roomRepo.cancelRoom({ roomId: orphanRoom.room.id, hostUserId: testUserId1 });

      // Create 1 valid active match in a WAITING room that MUST NOT be touched
      const validRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(validRoom.room.id);
      const validMatchId = '70707070-0000-4000-8000-000000000202';
      createdMatchIds.push(validMatchId);
      await matchRepo.createMatchWithInitialSnapshot(
        {
          id: validMatchId,
          roomId: validRoom.room.id,
          gameId: KNOWN_GAMES.xo.id,
          rulesetVersion: 'v1',
          stateVersion: 0,
        },
        { matchId: validMatchId, status: 'IN_PROGRESS', stateVersion: 0 }
      );

      // Run set-based EXISTS cleanup across 70,000+ cancelled/expired rooms
      const cleaned = await matchRepo.cleanupOrphanedFailedActivations();
      expect(cleaned).toBeGreaterThanOrEqual(1);
      expect((await matchRepo.getMatch(orphanMatchId))?.status).toBe('FAILED_ACTIVATION');
      expect((await matchRepo.getMatch(validMatchId))?.status).toBe('IN_PROGRESS');
    });

    it('F-03 & F-07: detects failed BullMQ jobs under deterministic jobId, blocks silent rescheduling, transitions match to DISPUTED, and reloads authoritative state on match:resync', async () => {
      const players = [
        { id: testUserId1, seat: 0, displayName: 'S7 Player 1' },
        { id: testUserId2, seat: 1, displayName: 'S7 Player 2' },
      ];
      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      const matchId = '70707070-0000-4000-8000-000000000301';
      createdMatchIds.push(matchId);

      const scheduler = new BullMQMatchTimerScheduler(queue);
      const apiCoordinator = new MultiGameMatchCoordinator(matchRepo, scheduler);

      await apiCoordinator.startMatch({
        matchId,
        gameSlug: 'xo',
        roomId: roomRes.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });

      // Remove delayed job and insert a permanently FAILED job under the deterministic jobId
      await scheduler.cancelTimer(matchId, 'deadline-0', 0);
      const parsedRedis = new URL(redisUrl);
      const failWorker = new Worker<MatchTimerJobPayload>(
        queueName,
        async () => {
          throw new UnrecoverableError('PERMANENT_TEST_FAILURE');
        },
        {
          connection: {
            host: parsedRedis.hostname,
            port: parseInt(parsedRedis.port || '6379', 10),
            password: parsedRedis.password || undefined,
          },
        }
      );

      try {
        await queue.add(
          'match-timeout',
          {
            matchId,
            deadlineId: 'deadline-0',
            turnVersion: 0,
            policy: 'FORFEIT',
          },
          {
            jobId: buildTimerJobId(matchId, 'deadline-0', 0),
            attempts: 1,
            removeOnFail: false,
          }
        );

        await new Promise((r) => setTimeout(r, 400));
        expect(await scheduler.getTimerJobState(matchId, 'deadline-0', 0)).toBe('failed');
        expect(await scheduler.hasTimer(matchId, 'deadline-0', 0)).toBe(false);

        // Attempting to silently reschedule under the same deterministic jobId MUST reject
        await expect(
          scheduler.scheduleTimer({
            matchId,
            deadlineId: 'deadline-0',
            turnVersion: 0,
            deadlineAtMs: Date.now() + 5000,
            policy: 'FORFEIT',
          })
        ).rejects.toThrow('FAILED_TIMER_JOB_EXISTS');

        // Reconciler detects the failed job, marks match DISPUTED, and triggers onMatchDisputed
        const disputedEvents: string[] = [];
        const recon = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
          onMatchDisputed: (evt) => {
            disputedEvents.push(evt.matchId);
          },
        });
        expect(recon.disputed).toBeGreaterThanOrEqual(1);
        expect(disputedEvents).toContain(matchId);
        expect((await matchRepo.getMatch(matchId))?.status).toBe('DISPUTED');
      } finally {
        await failWorker.close();
      }

      // F-07: match:resync reloads authoritative state when API cache is behind PG16
      const resyncRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(resyncRoom.room.id);
      const resyncMatchId = '70707070-0000-4000-8000-000000000302';
      createdMatchIds.push(resyncMatchId);

      const staleApiCoordinator = new MultiGameMatchCoordinator(matchRepo);
      const workerAdvCoordinator = new MultiGameMatchCoordinator(matchRepo);
      await staleApiCoordinator.startMatch({
        matchId: resyncMatchId,
        gameSlug: 'xo',
        roomId: resyncRoom.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
      });

      // Worker advances match in PG16 to v1 while staleApiCoordinator still holds v0
      await workerAdvCoordinator.applyTimeout({
        matchId: resyncMatchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
        expectedPolicy: 'FORFEIT',
      });
      expect(staleApiCoordinator.getMatch(resyncMatchId)?.state.stateVersion).toBe(0);

      const httpServer = createServer();
      setupSocketIO(httpServer, 'http://localhost:5173', {
        playerRepo,
        roomRepo,
        matchRepo,
        multiGameCoordinator: staleApiCoordinator,
      });
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
      const port = (httpServer.address() as { port: number }).port;

      const jwtSecret =
        process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
      const token1 = jwt.sign({ sub: testUserId1, displayName: 'S7 Player 1' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
      const socket1 = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token1 },
        transports: ['websocket'],
      });

      try {
        await new Promise<void>((resolve) => socket1.on('connect', resolve));
        const resyncPromise = new Promise<{ matchId: string; stateVersion: number }>((resolve) => {
          socket1.once('match:resync_state', resolve);
        });
        socket1.emit('match:resync', { matchId: resyncMatchId, lastKnownVersion: 0 });
        const resync = await resyncPromise;
        expect(resync.matchId).toBe(resyncMatchId);
        expect(resync.stateVersion).toBe(1);
      } finally {
        socket1.disconnect();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });

    it('F-08: RedisMatchmakingService Lua scripts serialize concurrent confirmReady, declineReady, and resolveExpiredCheck without lost updates', async () => {
      const mm = new RedisMatchmakingService(redisUrl);
      const u1 = '70707070-0000-4000-8000-000000000401';
      const u2 = '70707070-0000-4000-8000-000000000402';
      const u3 = '70707070-0000-4000-8000-000000000403';
      const u4 = '70707070-0000-4000-8000-000000000404';
      const u5 = '70707070-0000-4000-8000-000000000405';
      const u6 = '70707070-0000-4000-8000-000000000406';

      const rClient = mm.getRedisClient();
      await rClient.del(
        'mm:queue:xo',
        'mm:queue:ludo',
        'mm:queue:chess',
        `mm:player:${u1}`,
        `mm:player:${u2}`,
        `mm:player:${u3}`,
        `mm:player:${u4}`,
        `mm:player:${u5}`,
        `mm:player:${u6}`
      );

      try {
        // 1. Concurrent confirmReady + confirmReady
        await mm.joinQueue({ userId: u1, displayName: 'P1', gameSlug: 'xo' });
        const j2 = await mm.joinQueue({ userId: u2, displayName: 'P2', gameSlug: 'xo' });
        const m1 = j2.match!.matchId;

        const [c1, c2] = await Promise.all([
          mm.confirmReady({ matchId: m1, userId: u1 }),
          mm.confirmReady({ matchId: m1, userId: u2 }),
        ]);
        const allReadyCount = [c1.allReady, c2.allReady].filter(Boolean).length;
        expect(allReadyCount).toBe(1);
        expect((await mm.getReadyCheck(m1))?.status).toBe('CONFIRMED');

        // 2. Concurrent confirmReady + declineReady
        await mm.joinQueue({ userId: u3, displayName: 'P3', gameSlug: 'ludo' });
        const j4 = await mm.joinQueue({ userId: u4, displayName: 'P4', gameSlug: 'ludo' });
        const m2 = j4.match!.matchId;

        await Promise.all([
          mm.confirmReady({ matchId: m2, userId: u3 }),
          mm.declineReady({ matchId: m2, userId: u4 }),
        ]);
        const s2 = await mm.getReadyCheck(m2);
        expect(s2?.status).toBe('CANCELLED');
        expect(s2?.cancelReason).toBe('DECLINED');

        // 3. Concurrent confirmReady + resolveExpiredCheck after deadline elapses
        let expNow = 1_700_000_000_000;
        const mmExp = new RedisMatchmakingService(redisUrl, { nowMs: () => expNow });
        try {
          await mmExp.joinQueue({ userId: u5, displayName: 'P5', gameSlug: 'chess' });
          const j6 = await mmExp.joinQueue({ userId: u6, displayName: 'P6', gameSlug: 'chess' });
          const m3 = j6.match!.matchId;

          expNow += 5001;
          await Promise.all([
            mmExp.confirmReady({ matchId: m3, userId: u5 }),
            mmExp.resolveExpiredCheck(m3),
          ]);
          const s3 = await mmExp.getReadyCheck(m3);
          expect(s3?.status).toBe('CANCELLED');
          expect(s3?.cancelReason).toBe('TIMEOUT');
        } finally {
          await mmExp.close();
        }
      } finally {
        await mm.close();
      }
    });
  }
);
