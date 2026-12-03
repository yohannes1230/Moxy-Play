import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { Queue, Worker, UnrecoverableError } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  MATCH_EVENTS_CHANNEL,
  runMigrations,
  ensureCanonicalGames,
  requireIntegration,
  KNOWN_GAMES,
  postgres,
  type IMatchTimerScheduler,
} from '@moxy-play/shared';
import {
  MultiGameMatchCoordinator,
  PermanentTimeoutError,
  createMatchTimeoutHandler,
  reconcileMissingDeadlines,
} from '@moxy-play/game-engine';
import { setupSocketIO } from './index.js';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';
import {
  BullMQMatchTimerScheduler,
  buildTimerJobId,
  type MatchTimerJobPayload,
} from '../services/timerScheduler.js';

const testTimerPayloadSchema = z.object({
  matchId: z.string().uuid(),
  deadlineId: z.string().min(1),
  turnVersion: z.number().int().nonnegative(),
  targetPlayerId: z.string().uuid().optional(),
  policy: z.enum(['AUTO_PASS', 'FORFEIT', 'RESOLVE_DEFAULT', 'END_MATCH']),
});

describe(
  'BullMQ & PostgreSQL 16 Timer Scheduling Reliability, Retry & Reconciliation Integration Tests',
  { timeout: 60000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@127.0.0.1:6379';
    const queueName = 'match-timers-reliability-test';

    let sql: ReturnType<typeof postgres> | null = null;
    let redisPub: Redis | null = null;
    let redisSub: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let queue: Queue<MatchTimerJobPayload>;
    let bullConnection: { host: string; port: number; password?: string };

    const testUserId1 = '0c111111-2222-4111-8111-111111111111';
    const testUserId2 = '0c222222-2222-4222-8222-222222222222';
    const createdMatchIds: string[] = [];
    const createdRoomIds: string[] = [];

    const players = [
      { id: testUserId1, seat: 0, displayName: 'Reliable Player 1' },
      { id: testUserId2, seat: 1, displayName: 'Reliable Player 2' },
    ] as const;

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, { connect_timeout: 5, max: 10, onnotice: () => {} });
        await sql`SELECT 1`;

        redisPub = new Redis(redisUrl, {
          connectTimeout: 3000,
          maxRetriesPerRequest: null,
          retryStrategy: () => null,
        });
        await redisPub.ping();

        redisSub = new Redis(redisUrl, {
          connectTimeout: 3000,
          maxRetriesPerRequest: null,
          retryStrategy: () => null,
        });
        await redisSub.ping();

        isInfraAvailable = true;

        await runMigrations(dbUrl);
        await ensureCanonicalGames(sql);

        matchRepo = new PostgresMatchRepository(sql);
        roomRepo = new PostgresRoomRepository(sql);
        playerRepo = new PostgresPlayerRepository(sql);

        await sql`DELETE FROM game_events WHERE match_id::text LIKE '40404040-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '40404040-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '40404040-%'`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;

        await sql`
          INSERT INTO users (id, telegram_user_id, display_name, status)
          VALUES
            (${testUserId1}, 99944401, 'Reliable Player 1', 'ACTIVE'),
            (${testUserId2}, 99944402, 'Reliable Player 2', 'ACTIVE')
          ON CONFLICT (id) DO NOTHING;
        `;
        await playerRepo.acceptTerms(testUserId1, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserId2, ACTIVE_TERMS_POLICY_VERSION);

        const parsed = new URL(redisUrl);
        bullConnection = {
          host: parsed.hostname,
          port: parseInt(parsed.port || '6379', 10),
          password: parsed.password || undefined,
        };
        queue = new Queue<MatchTimerJobPayload>(queueName, {
          connection: bullConnection,
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 50 },
            removeOnComplete: true,
            removeOnFail: false,
          },
        });
        await queue.obliterate({ force: true }).catch(() => {});
      } catch (err) {
        isInfraAvailable = false;
        console.warn('Skipping BullMQ reliability tests (PG16/Redis7 unavailable):', err);
      }
    });

    beforeEach((ctx) => {
      requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable);
    });

    afterAll(async () => {
      if (!isInfraAvailable) return;
      try {
        await queue?.close();
        await redisSub?.quit();
        await redisPub?.quit();

        if (sql) {
          for (const mId of createdMatchIds) {
            await sql`DELETE FROM game_events WHERE match_id = ${mId}`;
            await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`;
            await sql`DELETE FROM matches WHERE id = ${mId}`;
          }
          await sql`DELETE FROM game_events WHERE match_id::text LIKE '40404040-%'`;
          await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '40404040-%'`;
          await sql`DELETE FROM matches WHERE id::text LIKE '40404040-%'`;
          for (const rId of createdRoomIds) {
            await sql`DELETE FROM room_players WHERE room_id = ${rId}`;
            await sql`DELETE FROM rooms WHERE id = ${rId}`;
          }
          await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2})`;
          await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;
          await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
          await sql.end();
        }
      } catch {
        // Ignore cleanup errors
      }
    });

    it('Scheduling Reliability: fails initial activation when Redis scheduler is unavailable, preserves committed actions on post-move schedule failure, and reconciles cleanly without duplicates', async () => {
      const failingScheduler: IMatchTimerScheduler = {
        scheduleTimer: async () => {
          throw new Error('REDIS_UNAVAILABLE');
        },
        cancelTimer: async () => {},
        hasTimer: async () => false,
      };

      // 1. Initial ready_confirm activation must NOT emit matchmaking:match_ready when initial timer scheduling fails
      const server = createServer();
      const matchmakingService = new InMemoryMatchmakingService();
      const readyCoordinator = new MultiGameMatchCoordinator(matchRepo, failingScheduler);
      setupSocketIO(server, 'http://localhost:5173', {
        playerRepo,
        roomRepo,
        matchRepo,
        matchmakingService,
        multiGameCoordinator: readyCoordinator,
        timerScheduler: failingScheduler,
      });

      let port = 0;
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (typeof addr === 'object' && addr !== null) port = addr.port;
          resolve();
        });
      });

      const jwtSecret =
        process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
      const token1 = jwt.sign({ sub: testUserId1, displayName: 'Reliable Player 1' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
      const token2 = jwt.sign({ sub: testUserId2, displayName: 'Reliable Player 2' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });

      const socket1: ClientSocket = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token1 },
        transports: ['websocket'],
      });
      const socket2: ClientSocket = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token2 },
        transports: ['websocket'],
      });

      let failedInitMatchId = '';
      try {
        await Promise.all([
          new Promise<void>((r) => socket1.on('connect', () => r())),
          new Promise<void>((r) => socket2.on('connect', () => r())),
        ]);

        await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: testUserId1,
          displayName: 'Reliable Player 1',
        });
        const join2 = await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: testUserId2,
          displayName: 'Reliable Player 2',
        });
        failedInitMatchId = join2.match!.matchId;
        createdMatchIds.push(failedInitMatchId);

        let matchReadyEmitted = false;
        socket1.on('matchmaking:match_ready', () => {
          matchReadyEmitted = true;
        });
        socket2.on('matchmaking:match_ready', () => {
          matchReadyEmitted = true;
        });

        const cancelledPromise = new Promise<{ matchId: string; reason: string }>((resolve) => {
          socket1.once('matchmaking:ready_check_cancelled', (p) => resolve(p));
        });

        socket1.emit('matchmaking:ready_confirm', { matchId: failedInitMatchId });
        await new Promise((r) => setTimeout(r, 50));
        socket2.emit('matchmaking:ready_confirm', { matchId: failedInitMatchId });

        const cancelled = await cancelledPromise;
        expect(cancelled.reason).toBe('INITIALIZATION_FAILED');
        expect(matchReadyEmitted).toBe(false);
        expect(readyCoordinator.getMatch(failedInitMatchId)).toBeUndefined();

        // Persisted match in PostgreSQL 16 must be marked FAILED_ACTIVATION and ignored by reconciliation
        const failedDbMatch = await matchRepo.getMatch(failedInitMatchId);
        expect(failedDbMatch?.status).toBe('FAILED_ACTIVATION');
        expect(failedDbMatch?.roomId).toBeTruthy();
        const failedDbRoom = failedDbMatch?.roomId
          ? await roomRepo.getRoomById(failedDbMatch.roomId)
          : null;
        expect(failedDbRoom?.status).toBe('CANCELLED');
        if (failedDbMatch?.roomId) createdRoomIds.push(failedDbMatch.roomId);

        await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: new BullMQMatchTimerScheduler(queue),
        });
        expect(
          await new BullMQMatchTimerScheduler(queue).hasTimer(failedInitMatchId, 'deadline-0', 0)
        ).toBe(false);
      } finally {
        socket1.disconnect();
        socket2.disconnect();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // 2. Normal player action commits durably even if subsequent timer scheduling fails,
      //    tracks deadlineScheduled=false, and recovers via reconcileMissingDeadlines()
      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      let failNextSchedule = false;
      let matchScheduleCount = 0;
      const realScheduler = new BullMQMatchTimerScheduler(queue, {
        attempts: 3,
        backoffDelayMs: 50,
      });
      const flakyScheduler: IMatchTimerScheduler = {
        scheduleTimer: async (input) => {
          if (failNextSchedule) {
            throw new Error('REDIS_TRANSIENT_OUTAGE');
          }
          if (input.matchId === matchId) {
            matchScheduleCount++;
          }
          await realScheduler.scheduleTimer(input);
        },
        cancelTimer: async (mId, dId, tv) => realScheduler.cancelTimer(mId, dId, tv),
        hasTimer: async (mId, dId, tv) => realScheduler.hasTimer(mId, dId, tv),
      };

      const matchId = '40404040-0000-4000-8000-000000000001';
      createdMatchIds.push(matchId);

      const coordinator = new MultiGameMatchCoordinator(matchRepo, flakyScheduler);
      await coordinator.startMatch({
        matchId,
        gameSlug: 'xo',
        roomId: roomRes.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });
      expect(coordinator.getMatch(matchId)?.deadlineScheduled).toBe(true);

      // Simulate Redis outage right after player 1 commits move
      failNextSchedule = true;
      const moveRes = await coordinator.handleAction({
        matchId,
        actorUserId: testUserId1,
        actionId: 'reliable-move-1',
        expectedVersion: 0,
        action: { type: 'PLACE_MARK', cellIndex: 4 },
      });

      // Action MUST remain durably committed, while deadlineScheduled reports false!
      expect(moveRes.success).toBe(true);
      expect(moveRes.state.stateVersion).toBe(1);
      expect(moveRes.deadlineScheduled).toBe(false);
      expect(moveRes.timerScheduleError).toContain('REDIS_TRANSIENT_OUTAGE');
      expect(coordinator.getMatch(matchId)?.deadlineScheduled).toBe(false);
      expect((await matchRepo.getMatch(matchId))?.stateVersion).toBe(1);

      // Restore Redis & run reconciliation -> schedules missing job without duplicating
      failNextSchedule = false;
      const countBeforeRecon = matchScheduleCount;
      const recon1 = await reconcileMissingDeadlines({
        matchRepo,
        timerScheduler: flakyScheduler,
      });
      expect(recon1.scheduled).toBeGreaterThanOrEqual(1);
      expect(matchScheduleCount).toBe(countBeforeRecon + 1);
      expect(await realScheduler.hasTimer(matchId, 'deadline-1', 1)).toBe(true);

      // Second reconciliation pass must NOT create duplicate jobs for this match
      const recon2 = await reconcileMissingDeadlines({
        matchRepo,
        timerScheduler: flakyScheduler,
      });
      expect(matchScheduleCount).toBe(countBeforeRecon + 1);
      expect(recon2.alreadyScheduled).toBeGreaterThanOrEqual(1);

      // Clean up jobs for this test
      await queue.obliterate({ force: true }).catch(() => {});
    });

    it('Worker Retry, Policy Validation & End-to-End Recovery: retries transient PG error, blocks permanent invalid/policy jobs, and completes via Socket.IO', async () => {
      const matchId = '40404040-0000-4000-8000-000000000002';
      createdMatchIds.push(matchId);

      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      const scheduler = new BullMQMatchTimerScheduler(queue, { attempts: 3, backoffDelayMs: 50 });

      // Start API coordinator WITHOUT scheduling (simulating missing job) -> reconcileMissingDeadlines recovers it!
      const apiCoordinator = new MultiGameMatchCoordinator(matchRepo);
      await apiCoordinator.startMatch({
        matchId,
        gameSlug: 'xo',
        roomId: roomRes.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 1,
      });

      const server = createServer();
      setupSocketIO(server, 'http://localhost:5173', {
        playerRepo,
        roomRepo,
        matchRepo,
        multiGameCoordinator: apiCoordinator,
        timerScheduler: scheduler,
        matchEventSubscriber: redisSub!,
      });

      let port = 0;
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (typeof addr === 'object' && addr !== null) port = addr.port;
          resolve();
        });
      });

      const jwtSecret =
        process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
      const token1 = jwt.sign({ sub: testUserId1, displayName: 'Reliable Player 1' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
      const token2 = jwt.sign({ sub: testUserId2, displayName: 'Reliable Player 2' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });

      const socket1: ClientSocket = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token1 },
        transports: ['websocket'],
      });
      const socket2: ClientSocket = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token2 },
        transports: ['websocket'],
      });

      // Inject 1 transient PostgreSQL error on worker's first recordTerminalEvent attempt
      const originalRecordTerminal = matchRepo.recordTerminalEvent.bind(matchRepo);
      let injectedTransientFailures = 0;
      matchRepo.recordTerminalEvent = async (evt, comp) => {
        if (evt.matchId === matchId && injectedTransientFailures === 0) {
          injectedTransientFailures++;
          throw new Error('TRANSIENT_PG_CONNECTION_RESET');
        }
        return await originalRecordTerminal(evt, comp);
      };

      const workerCoordinator = new MultiGameMatchCoordinator(matchRepo, scheduler);
      const timeoutHandler = createMatchTimeoutHandler({
        matchRepo,
        timerScheduler: scheduler,
        coordinator: workerCoordinator,
        onTimeoutApplied: async (event) => {
          await redisPub!.publish(MATCH_EVENTS_CHANNEL, JSON.stringify(event));
        },
      });

      let invalidAttempts = 0;
      let policyMismatchAttempts = 0;
      let validAttempts = 0;

      const worker = new Worker<MatchTimerJobPayload>(
        queueName,
        async (job) => {
          const parsed = testTimerPayloadSchema.safeParse(job.data);
          if (!parsed.success) {
            invalidAttempts++;
            throw new UnrecoverableError('Invalid timer payload');
          }
          if (job.data.matchId === matchId && job.data.policy === 'AUTO_PASS') {
            policyMismatchAttempts++;
          } else if (job.data.matchId === matchId) {
            validAttempts++;
          }
          try {
            await timeoutHandler(parsed.data);
          } catch (err) {
            if (err instanceof PermanentTimeoutError) {
              throw new UnrecoverableError(`${err.errorCode}: ${err.message}`);
            }
            throw err;
          }
        },
        { connection: bullConnection, concurrency: 5 }
      );
      await worker.waitUntilReady();

      try {
        const waitForConnect = (s: ClientSocket) =>
          s.connected ? Promise.resolve() : new Promise<void>((r) => s.once('connect', () => r()));
        await Promise.all([waitForConnect(socket1), waitForConnect(socket2)]);

        // A. Enqueue permanently invalid payload -> must fail immediately on 1 attempt (not 3!)
        const badPayloadJob = await queue.add(
          'invalid-payload',
          {
            matchId: 'not-a-uuid',
            deadlineId: 'bad',
            turnVersion: 0,
            policy: 'FORFEIT',
          } as MatchTimerJobPayload,
          { jobId: 'bad_payload_job' }
        );

        // B. Enqueue contradicting policy (XO is FORFEIT, send AUTO_PASS) -> must fail permanently on 1 attempt!
        const badPolicyJob = await queue.add(
          'bad-policy',
          {
            matchId,
            deadlineId: 'deadline-0',
            turnVersion: 0,
            targetPlayerId: testUserId1,
            policy: 'AUTO_PASS',
          },
          { jobId: 'bad_policy_job' }
        );

        // Wait briefly for bad jobs to move to failed set
        await new Promise((r) => setTimeout(r, 400));
        expect(invalidAttempts).toBe(1);
        expect(policyMismatchAttempts).toBe(1);
        expect(await badPayloadJob.getState()).toBe('failed');
        expect(await badPolicyJob.getState()).toBe('failed');

        // C. Now reconcile the unscheduled valid match -> schedules deadline-0 ->
        //    Attempt 1 hits TRANSIENT_PG_CONNECTION_RESET, Attempt 2 retries & commits ->
        //    Socket.IO receives game:completed!
        const completedPromise = new Promise<{
          matchId: string;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          finalState: any;
        }>((resolve) => {
          socket1.once('game:completed', (p) => resolve(p));
        });

        const recon = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        expect(recon.scheduled).toBeGreaterThanOrEqual(1);

        const completed = await completedPromise;
        expect(completed.matchId).toBe(matchId);
        expect(completed.finalState.status).toBe('COMPLETED');
        expect(completed.finalState.stateVersion).toBe(1);
        expect(injectedTransientFailures).toBe(1);
        expect(validAttempts).toBe(2); // Attempt 1 failed transiently, Attempt 2 succeeded!

        // Verify PostgreSQL 16 has exactly 1 timeout event and COMPLETED status
        const dbMatch = await matchRepo.getMatch(matchId);
        const dbEvents = await matchRepo.getEvents(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(1);
        expect(dbEvents).toHaveLength(1);
        expect(dbEvents[0]!.eventType).toBe('TIMEOUT_EXPIRED');

        // D. Reconciling a completed match must NOT schedule any new jobs
        const reconAfterComplete = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        const jobAfterComplete = await queue.getJob(buildTimerJobId(matchId, 'deadline-1', 1));
        expect(jobAfterComplete).toBeUndefined();
        void reconAfterComplete;
      } finally {
        matchRepo.recordTerminalEvent = originalRecordTerminal;
        await worker.close();
        socket1.disconnect();
        socket2.disconnect();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('Failed Activation Lifecycle & Permanent Reducer Classification: cleans up failed activations across PG outages, blocks timeouts on FAILED_ACTIVATION, and classifies REDUCER_ERROR as permanent UnrecoverableError', async () => {
      const players = [
        { id: testUserId1, seat: 0, displayName: 'Reliable Player 1' },
        { id: testUserId2, seat: 1, displayName: 'Reliable Player 2' },
      ];

      // 1. Create an unrelated normal active match that must remain untouched by failed-activation cleanup
      const activeRoomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(activeRoomRes.room.id);
      const activeMatchId = '40404040-0000-4000-8000-000000000003';
      createdMatchIds.push(activeMatchId);

      const realScheduler = new BullMQMatchTimerScheduler(queue, {
        attempts: 5,
        backoffDelayMs: 50,
      });
      const activeCoordinator = new MultiGameMatchCoordinator(matchRepo, realScheduler);
      await activeCoordinator.startMatch({
        matchId: activeMatchId,
        gameSlug: 'xo',
        roomId: activeRoomRes.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });

      // 2. Simulate failed initial scheduling + temporary PostgreSQL outage during markActivationFailed
      const failedRoomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(failedRoomRes.room.id);
      const failedMatchId = '40404040-0000-4000-8000-000000000004';
      createdMatchIds.push(failedMatchId);

      const downScheduler: IMatchTimerScheduler = {
        scheduleTimer: async () => {
          throw new Error('REDIS_DOWN_ON_INIT');
        },
        cancelTimer: async () => {},
        hasTimer: async () => false,
      };

      const originalMarkFailed = matchRepo.markActivationFailed.bind(matchRepo);
      let failMarkCalls = 0;
      matchRepo.markActivationFailed = async () => {
        failMarkCalls++;
        throw new Error('PG_TEMP_OUTAGE_DURING_CLEANUP');
      };

      const failingCoordinator = new MultiGameMatchCoordinator(matchRepo, downScheduler);
      try {
        await expect(
          failingCoordinator.startMatch({
            matchId: failedMatchId,
            gameSlug: 'xo',
            roomId: failedRoomRes.room.id,
            gameId: KNOWN_GAMES.xo.id,
            players,
            turnTimeoutSeconds: 10,
          })
        ).rejects.toThrow('TIMER_SCHEDULING_FAILED');
      } finally {
        matchRepo.markActivationFailed = originalMarkFailed;
      }

      expect(failMarkCalls).toBe(1);
      // Before PG recovery, match is temporarily still IN_PROGRESS in DB
      expect((await matchRepo.getMatch(failedMatchId))?.status).toBe('IN_PROGRESS');

      // 3. Reconcile once PG recovers: retryPendingActivationCleanups() cleans up failedMatchId,
      //    marks it FAILED_ACTIVATION, cancels its room, and never schedules a timer for it.
      const recon = await reconcileMissingDeadlines({
        matchRepo,
        timerScheduler: realScheduler,
        coordinator: failingCoordinator,
      });
      expect(recon.failedActivationCleaned).toBeGreaterThanOrEqual(1);
      expect((await matchRepo.getMatch(failedMatchId))?.status).toBe('FAILED_ACTIVATION');
      expect((await roomRepo.getRoomById(failedRoomRes.room.id))?.status).toBe('CANCELLED');
      expect(await realScheduler.hasTimer(failedMatchId, 'deadline-0', 0)).toBe(false);

      // Unrelated active match and its room remain completely unaffected
      expect((await matchRepo.getMatch(activeMatchId))?.status).toBe('IN_PROGRESS');
      expect((await roomRepo.getRoomById(activeRoomRes.room.id))?.status).toBe('WAITING');

      // 4. Attempting to applyTimeout() on a FAILED_ACTIVATION match is safely rejected without mutating DB
      const failedTimeoutRes = await failingCoordinator.applyTimeout({
        matchId: failedMatchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
        expectedPolicy: 'FORFEIT',
      });
      expect(failedTimeoutRes.success).toBe(false);
      expect(failedTimeoutRes.permanent).toBe(true);
      expect(failedTimeoutRes.errorCode).toBe('MATCH_FAILED_ACTIVATION');
      expect((await matchRepo.getMatch(failedMatchId))?.status).toBe('FAILED_ACTIVATION');

      // 5. Deterministic REDUCER_ERROR in applyTimeout() must classify as permanent UnrecoverableError (1 attempt)
      const reducerErrRoomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(reducerErrRoomRes.room.id);
      const reducerErrMatchId = '40404040-0000-4000-8000-000000000005';
      createdMatchIds.push(reducerErrMatchId);

      // Persist an IN_PROGRESS XO match with an empty players array so XOEngine.reduce throws deterministically
      await matchRepo.createMatchWithInitialSnapshot(
        {
          id: reducerErrMatchId,
          roomId: reducerErrRoomRes.room.id,
          gameId: KNOWN_GAMES.xo.id,
          rulesetVersion: 'v1',
          stateVersion: 0,
        },
        {
          matchId: reducerErrMatchId,
          board: Array(9).fill(null),
          players: [],
          currentTurnPlayerId: testUserId1,
          currentMark: 'X',
          stateVersion: 0,
          status: 'IN_PROGRESS',
          winningLine: null,
          winnerPlayerId: null,
          outcome: null,
          turnTimeoutSeconds: 10,
          deadlineAtMs: Date.now() - 1000,
        }
      );

      const timeoutHandler = createMatchTimeoutHandler({
        matchRepo,
        timerScheduler: realScheduler,
      });
      let reducerErrorAttempts = 0;

      const worker = new Worker<MatchTimerJobPayload>(
        queueName,
        async (job) => {
          const parsed = testTimerPayloadSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('INVALID_PAYLOAD');
          }
          if (job.data.matchId === reducerErrMatchId) {
            reducerErrorAttempts++;
          }
          try {
            await timeoutHandler(parsed.data);
          } catch (err) {
            if (err instanceof PermanentTimeoutError) {
              throw new UnrecoverableError(`${err.errorCode}: ${err.message}`);
            }
            throw err;
          }
        },
        {
          connection: { url: redisUrl, maxRetriesPerRequest: null },
        }
      );

      try {
        const reducerErrJob = await queue.add(
          'reducer-error-job',
          {
            matchId: reducerErrMatchId,
            deadlineId: 'deadline-0',
            turnVersion: 0,
            policy: 'FORFEIT',
          },
          {
            jobId: 'reducer_error_job',
            attempts: 5,
            backoff: { type: 'exponential', delay: 50 },
            removeOnFail: false,
          }
        );

        await new Promise((r) => setTimeout(r, 400));
        expect(reducerErrorAttempts).toBe(1);
        expect(await reducerErrJob.getState()).toBe('failed');
        const refreshedJob = await queue.getJob('reducer_error_job');
        expect(refreshedJob?.failedReason).toContain('REDUCER_ERROR');
      } finally {
        await worker.close();
        await queue.obliterate({ force: true }).catch(() => {});
      }
    });
  }
);
