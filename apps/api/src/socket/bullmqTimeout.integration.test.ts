import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { Redis } from 'ioredis';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  MATCH_EVENTS_CHANNEL,
  runMigrations,
  ensureCanonicalGames,
  KNOWN_GAMES,
  postgres,
  requireIntegration,
} from '@moxy-play/shared';
import { Queue, Worker } from 'bullmq';
import { createMatchTimeoutHandler } from '@moxy-play/game-engine';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import {
  BullMQMatchTimerScheduler,
  MATCH_TIMER_QUEUE_NAME,
  type MatchTimerJobPayload,
} from '../services/timerScheduler.js';

describe(
  'BullMQ → Worker → Coordinator → PostgreSQL 16 → Socket.IO End-to-End Timeout Integration Tests',
  { timeout: 60000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@127.0.0.1:6379';

    let sql: ReturnType<typeof postgres> | null = null;
    let redisPub: Redis | null = null;
    let redisSub: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let timerScheduler: BullMQMatchTimerScheduler;
    let workerQueue: Queue<MatchTimerJobPayload>;
    let timerWorker: Worker<MatchTimerJobPayload>;

    const testUserId1 = '0b111111-2222-4111-8111-111111111111';
    const testUserId2 = '0b222222-2222-4222-8222-222222222222';
    const createdMatchIds: string[] = [];
    const createdRoomIds: string[] = [];

    const players = [
      { id: testUserId1, seat: 0, displayName: 'Timer Player 1' },
      { id: testUserId2, seat: 1, displayName: 'Timer Player 2' },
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

        // Clean prior test artifacts
        await sql`DELETE FROM game_events WHERE match_id::text LIKE '30303030-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '30303030-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '30303030-%'`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;

        await sql`
          INSERT INTO users (id, telegram_user_id, display_name, status)
          VALUES
            (${testUserId1}, 99933301, 'Timer Player 1', 'ACTIVE'),
            (${testUserId2}, 99933302, 'Timer Player 2', 'ACTIVE')
          ON CONFLICT (id) DO NOTHING;
        `;
        await playerRepo.acceptTerms(testUserId1, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserId2, ACTIVE_TERMS_POLICY_VERSION);

        timerScheduler = new BullMQMatchTimerScheduler(redisUrl);
        const parsedRedis = new URL(redisUrl);
        const bullConnection = {
          host: parsedRedis.hostname,
          port: parseInt(parsedRedis.port || '6379', 10),
          password: parsedRedis.password || undefined,
        };
        workerQueue = new Queue<MatchTimerJobPayload>(MATCH_TIMER_QUEUE_NAME, {
          connection: bullConnection,
        });
        await workerQueue.obliterate({ force: true }).catch(() => {});

        const workerScheduler = new BullMQMatchTimerScheduler(workerQueue);
        // Separate coordinator inside the worker to prove PostgreSQL 16 restoreMatch() on timeout!
        const workerCoordinator = new MultiGameMatchCoordinator(matchRepo, workerScheduler);
        const timeoutHandler = createMatchTimeoutHandler({
          matchRepo,
          timerScheduler: workerScheduler,
          coordinator: workerCoordinator,
          onTimeoutApplied: async (event) => {
            await redisPub!.publish(MATCH_EVENTS_CHANNEL, JSON.stringify(event));
          },
        });

        timerWorker = new Worker<MatchTimerJobPayload>(
          MATCH_TIMER_QUEUE_NAME,
          async (job) => {
            await timeoutHandler(job.data);
          },
          { connection: bullConnection, concurrency: 10 }
        );
        await timerWorker.waitUntilReady();
      } catch (err) {
        isInfraAvailable = false;
        console.warn('Skipping BullMQ end-to-end timeout tests (PG16/Redis7 unavailable):', err);
      }
    });

    beforeEach((ctx) => {
      requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable);
    });

    afterAll(async () => {
      if (!isInfraAvailable) return;
      try {
        await timerWorker?.close();
        await workerQueue?.close();
        await timerScheduler?.close();
        await redisSub?.quit();
        await redisPub?.quit();

        if (sql) {
          for (const mId of createdMatchIds) {
            await sql`DELETE FROM game_events WHERE match_id = ${mId}`;
            await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`;
            await sql`DELETE FROM matches WHERE id = ${mId}`;
          }
          for (const rId of createdRoomIds) {
            await sql`DELETE FROM room_players WHERE room_id = ${rId}`;
            await sql`DELETE FROM rooms WHERE id = ${rId}`;
          }
          await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;
          await sql.end();
        }
      } catch {
        // Ignore cleanup errors
      }
    });

    it('executes real BullMQ timer job end-to-end: schedules -> worker restores from PG16 -> commits terminal timeout -> broadcasts masked update to Socket.IO participants', async () => {
      const matchId = '30303030-0000-4000-8000-000000000001';
      createdMatchIds.push(matchId);

      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.rps.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      const apiCoordinator = new MultiGameMatchCoordinator(matchRepo, timerScheduler);
      const server = createServer();
      setupSocketIO(server, 'http://localhost:5173', {
        playerRepo,
        roomRepo,
        matchRepo,
        multiGameCoordinator: apiCoordinator,
        timerScheduler,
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
      const token1 = jwt.sign({ sub: testUserId1, displayName: 'Timer Player 1' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
      const token2 = jwt.sign({ sub: testUserId2, displayName: 'Timer Player 2' }, jwtSecret, {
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

      try {
        await Promise.all([
          new Promise<void>((r) => socket1.on('connect', () => r())),
          new Promise<void>((r) => socket2.on('connect', () => r())),
        ]);

        // Start RPS match with a 1-second authoritative turn timeout -> schedules real BullMQ job
        await apiCoordinator.startMatch({
          matchId,
          gameSlug: 'rps',
          rulesetVersion: 'standard-commit-reveal-v1',
          roomId: roomRes.room.id,
          gameId: KNOWN_GAMES.rps.id,
          players,
          turnTimeoutSeconds: 1,
        });

        // Player 1 commits a secret choice before timeout so we can verify masking on timeout broadcast
        const commitRes = await apiCoordinator.handleAction({
          matchId,
          actorUserId: testUserId1,
          actionId: 'rps-pre-timeout-commit',
          expectedVersion: 0,
          action: {
            type: 'COMMIT_CHOICE',
            commitmentHash: 'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3',
          },
        });
        expect(commitRes.success).toBe(true);

        // Wait for BullMQ worker to execute the scheduled 1s timeout & API to broadcast game:completed
        const p1CompletedPromise = new Promise<{
          matchId: string;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          finalState: any;
        }>((resolve) => {
          socket1.once('game:completed', (payload) => resolve(payload));
        });
        const p2CompletedPromise = new Promise<{
          matchId: string;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          finalState: any;
        }>((resolve) => {
          socket2.once('game:completed', (payload) => resolve(payload));
        });

        const [p1Completed, p2Completed] = await Promise.all([
          p1CompletedPromise,
          p2CompletedPromise,
        ]);

        expect(p1Completed.matchId).toBe(matchId);
        expect(p2Completed.matchId).toBe(matchId);
        expect(p1Completed.finalState.status).toBe('COMPLETED');
        expect(p1Completed.finalState.stateVersion).toBe(2);
        // Verify private choices remain masked/undefined in public state
        expect(p2Completed.finalState.players[0].revealedChoice).toBeNull();

        // Verify PostgreSQL 16 durable state & atomic terminal snapshot
        const dbMatch = await matchRepo.getMatch(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(2);

        const dbEvents = await matchRepo.getEvents(matchId);
        expect(dbEvents).toHaveLength(2);
        expect(dbEvents[1]!.actorType).toBe('SYSTEM');
        expect(dbEvents[1]!.actorUserId).toBeNull();
        expect(dbEvents[1]!.eventType).toBe('TIMEOUT_EXPIRED');

        const finalSnap = await matchRepo.getLatestSnapshot(matchId);
        expect(finalSnap?.stateVersion).toBe(2);
      } finally {
        socket1.disconnect();
        socket2.disconnect();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('rejects stale and duplicate BullMQ timer jobs without producing duplicate transitions', async () => {
      const matchId = '30303030-0000-4000-8000-000000000002';
      createdMatchIds.push(matchId);

      const roomRes = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(roomRes.room.id);

      const coordinator = new MultiGameMatchCoordinator(matchRepo, timerScheduler);
      await coordinator.startMatch({
        matchId,
        gameSlug: 'xo',
        roomId: roomRes.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });

      // Player 1 makes a move -> advances version from 0 to 1 (superseding turnVersion 0 timer)
      const moveRes = await coordinator.handleAction({
        matchId,
        actorUserId: testUserId1,
        actionId: 'xo-move-supersede',
        expectedVersion: 0,
        action: { type: 'PLACE_MARK', cellIndex: 4 },
      });
      expect(moveRes.success).toBe(true);
      expect(moveRes.state.stateVersion).toBe(1);

      // Enqueue a stale v0 timer job AND two duplicate v1 timer jobs directly into BullMQ
      await workerQueue.add(
        'stale-timeout',
        {
          matchId,
          deadlineId: `xo-${matchId}-v0`,
          turnVersion: 0,
          targetPlayerId: testUserId1,
          policy: 'FORFEIT',
        },
        { delay: 0, removeOnComplete: true }
      );
      await workerQueue.add(
        'dup-timeout-1',
        {
          matchId,
          deadlineId: `xo-${matchId}-v1-a`,
          turnVersion: 1,
          targetPlayerId: testUserId2,
          policy: 'FORFEIT',
        },
        { delay: 50, removeOnComplete: true }
      );
      await workerQueue.add(
        'dup-timeout-2',
        {
          matchId,
          deadlineId: `xo-${matchId}-v1-b`,
          turnVersion: 1,
          targetPlayerId: testUserId2,
          policy: 'FORFEIT',
        },
        { delay: 80, removeOnComplete: true }
      );

      // Wait for BullMQ worker to process all queued jobs
      await new Promise((r) => setTimeout(r, 800));

      const dbMatch = await matchRepo.getMatch(matchId);
      const dbEvents = await matchRepo.getEvents(matchId);
      expect(dbMatch?.status).toBe('COMPLETED');
      expect(dbMatch?.stateVersion).toBe(2);
      // Exactly 2 events: 1 player move + 1 timeout (stale v0 and duplicate v1 rejected!)
      expect(dbEvents).toHaveLength(2);
      expect(dbEvents[0]!.actionId).toBe('xo-move-supersede');
      expect(dbEvents[1]!.eventType).toBe('TIMEOUT_EXPIRED');
    });
  }
);
