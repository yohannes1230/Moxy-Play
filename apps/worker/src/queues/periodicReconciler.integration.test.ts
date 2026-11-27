import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Queue } from 'bullmq';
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
  type IMatchTimerScheduler,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '@moxy-play/game-engine';
import {
  BullMQWorkerTimerScheduler,
  PeriodicDeadlineReconciler,
  type TimerJobData,
} from './timers.js';

describe(
  'PeriodicDeadlineReconciler Live PostgreSQL 16 & Redis 7 Integration Tests',
  { timeout: 60000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@127.0.0.1:6379';
    const queueName = 'match-timers-periodic-reconciler-test';

    let sql: ReturnType<typeof postgres> | null = null;
    let redis: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let queue: Queue<TimerJobData>;

    const testUserId1 = '50505050-0000-4000-8000-000000000011';
    const testUserId2 = '50505050-0000-4000-8000-000000000012';
    const createdMatchIds: string[] = [];
    const createdRoomIds: string[] = [];

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, { max: 5, connect_timeout: 3 });
        await sql`SELECT 1`;
        await runMigrations(dbUrl);
        await ensureCanonicalGames(sql);

        redis = new Redis(redisUrl, { maxRetriesPerRequest: null, connectTimeout: 3000 });
        await redis.ping();

        matchRepo = new PostgresMatchRepository(sql);
        roomRepo = new PostgresRoomRepository(sql);
        playerRepo = new PostgresPlayerRepository(sql);

        queue = new Queue<TimerJobData>(queueName, {
          connection: { url: redisUrl, maxRetriesPerRequest: null },
        });
        await queue.obliterate({ force: true }).catch(() => {});

        await sql`DELETE FROM game_events WHERE match_id::text LIKE '50505050-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '50505050-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '50505050-%'`;
        await sql`DELETE FROM room_players WHERE user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (${testUserId1}, ${testUserId2})`;
        await sql`DELETE FROM users WHERE id IN (${testUserId1}, ${testUserId2})`;

        await sql`
          INSERT INTO users (id, telegram_user_id, display_name, status)
          VALUES
            (${testUserId1}, 99911011, 'Reconciler Player 1', 'ACTIVE'),
            (${testUserId2}, 99911012, 'Reconciler Player 2', 'ACTIVE')
          ON CONFLICT (id) DO NOTHING;
        `;
        await playerRepo.acceptTerms(testUserId1, ACTIVE_TERMS_POLICY_VERSION);
        await playerRepo.acceptTerms(testUserId2, ACTIVE_TERMS_POLICY_VERSION);
        isInfraAvailable = true;
      } catch {
        isInfraAvailable = false;
      }
    });

    beforeEach(async ({ skip }) => {
      if (!isInfraAvailable) {
        skip();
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
        await sql.end({ timeout: 5 }).catch(() => {});
      }
      if (queue) {
        await queue.obliterate({ force: true }).catch(() => {});
        await queue.close().catch(() => {});
      }
      if (redis) {
        await redis.quit().catch(() => {});
      }
    });

    it('recovers missing deadlines after Redis startup outage, avoids duplicate jobs across passes, ignores COMPLETED and FAILED_ACTIVATION matches, and stops cleanly', async () => {
      const players = [
        { id: testUserId1, seat: 0, displayName: 'Reconciler Player 1' },
        { id: testUserId2, seat: 1, displayName: 'Reconciler Player 2' },
      ];

      // 1. Create an active match whose post-move timer scheduling failed (unscheduled in Redis)
      const activeRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(activeRoom.room.id);
      const activeMatchId = '50505050-0000-4000-8000-000000000001';
      createdMatchIds.push(activeMatchId);

      const realScheduler = new BullMQWorkerTimerScheduler(queue);
      let failRedis = false;
      let scheduleCalls = 0;

      const flakyScheduler: IMatchTimerScheduler = {
        scheduleTimer: async (input) => {
          if (failRedis) {
            throw new Error('REDIS_TEMPORARY_UNAVAILABLE');
          }
          if (input.matchId === activeMatchId) {
            scheduleCalls++;
          }
          await realScheduler.scheduleTimer(input);
        },
        cancelTimer: async (mId, dId, tv) => realScheduler.cancelTimer(mId, dId, tv),
        hasTimer: async (mId, dId, tv) => {
          if (failRedis) {
            throw new Error('REDIS_TEMPORARY_UNAVAILABLE');
          }
          return realScheduler.hasTimer(mId, dId, tv);
        },
      };

      const coordinator = new MultiGameMatchCoordinator(matchRepo, flakyScheduler);
      await coordinator.startMatch({
        matchId: activeMatchId,
        gameSlug: 'xo',
        roomId: activeRoom.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });

      // Commit move 1 while Redis fails post-move scheduling -> match is IN_PROGRESS v1 with no timer
      failRedis = true;
      const moveRes = await coordinator.handleAction({
        matchId: activeMatchId,
        actorUserId: testUserId1,
        actionId: 'periodic-move-1',
        expectedVersion: 0,
        action: { type: 'PLACE_MARK', cellIndex: 4 },
      });
      expect(moveRes.success).toBe(true);
      expect(moveRes.deadlineScheduled).toBe(false);

      // 2. Create a COMPLETED match and a FAILED_ACTIVATION match that must be ignored
      failRedis = false;
      const completedRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(completedRoom.room.id);
      const completedMatchId = '50505050-0000-4000-8000-000000000002';
      createdMatchIds.push(completedMatchId);

      await coordinator.startMatch({
        matchId: completedMatchId,
        gameSlug: 'xo',
        roomId: completedRoom.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players,
        turnTimeoutSeconds: 10,
      });
      await coordinator.handleAction({
        matchId: completedMatchId,
        actorUserId: testUserId1,
        actionId: 'periodic-resign-1',
        expectedVersion: 0,
        action: { type: 'RESIGN' },
      });

      const failedRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: testUserId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      createdRoomIds.push(failedRoom.room.id);
      const failedMatchId = '50505050-0000-4000-8000-000000000003';
      createdMatchIds.push(failedMatchId);
      failRedis = true;
      await expect(
        coordinator.startMatch({
          matchId: failedMatchId,
          gameSlug: 'xo',
          roomId: failedRoom.room.id,
          gameId: KNOWN_GAMES.xo.id,
          players,
          turnTimeoutSeconds: 10,
        })
      ).rejects.toThrow('TIMER_SCHEDULING_FAILED');
      expect((await matchRepo.getMatch(failedMatchId))?.status).toBe('FAILED_ACTIVATION');

      // Reset scheduleCalls counter before starting periodic reconciler
      scheduleCalls = 0;
      let rejectedPasses = 0;
      const passes: number[] = [];

      // 3. Start PeriodicDeadlineReconciler while Redis is still unavailable
      const reconciler = new PeriodicDeadlineReconciler({
        matchRepo,
        timerScheduler: flakyScheduler,
        intervalMs: 100,
        runOnStart: true,
        onReconciled: (result) => {
          passes.push(result.scheduled);
          if (result.rejected > 0) {
            rejectedPasses++;
          }
        },
      });

      try {
        reconciler.start();
        expect(reconciler.isRunning()).toBe(true);

        // Wait for at least one pass that records rejected scheduling while Redis is down
        const waitStart1 = Date.now();
        while (rejectedPasses < 1 && Date.now() - waitStart1 < 5000) {
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(rejectedPasses).toBeGreaterThanOrEqual(1);
        expect(reconciler.isRunning()).toBe(true);

        // 4. Recover Redis without restarting reconciler -> next periodic pass schedules activeMatchId
        failRedis = false;
        const waitStart2 = Date.now();
        while (
          (!(await realScheduler.hasTimer(activeMatchId, 'deadline-1', 1)) || passes.length < 2) &&
          Date.now() - waitStart2 < 5000
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }

        expect(await realScheduler.hasTimer(activeMatchId, 'deadline-1', 1)).toBe(true);
        expect(await realScheduler.hasTimer(completedMatchId, 'deadline-0', 0)).toBe(false);
        expect(await realScheduler.hasTimer(failedMatchId, 'deadline-0', 0)).toBe(false);

        // Multiple passes ran, yet activeMatchId was scheduled only once (no duplicate jobs)
        expect(passes.length).toBeGreaterThanOrEqual(2);
        expect(scheduleCalls).toBe(1);
      } finally {
        await reconciler.stop();
        expect(reconciler.isRunning()).toBe(false);
      }
    });

    it('survives temporary PostgreSQL outage without permanently disabling subsequent passes', async () => {
      const originalListActive = matchRepo.listActiveMatches.bind(matchRepo);
      let remainingPgFailures = 2;
      let recoveredPasses = 0;
      const errors: string[] = [];

      matchRepo.listActiveMatches = async () => {
        if (remainingPgFailures > 0) {
          remainingPgFailures--;
          throw new Error('PG_TEMPORARY_CONNECTION_ERROR');
        }
        return originalListActive();
      };

      const reconciler = new PeriodicDeadlineReconciler({
        matchRepo,
        timerScheduler: new BullMQWorkerTimerScheduler(queue),
        intervalMs: 80,
        runOnStart: true,
        onReconciled: () => {
          recoveredPasses++;
        },
        onError: (err) => {
          errors.push(err instanceof Error ? err.message : String(err));
        },
      });

      try {
        reconciler.start();
        const waitStart = Date.now();
        while ((errors.length < 2 || recoveredPasses < 1) && Date.now() - waitStart < 5000) {
          await new Promise((r) => setTimeout(r, 50));
        }

        expect(errors.length).toBeGreaterThanOrEqual(2);
        expect(recoveredPasses).toBeGreaterThanOrEqual(1);
        expect(reconciler.isRunning()).toBe(true);
      } finally {
        matchRepo.listActiveMatches = originalListActive;
        await reconciler.stop();
        expect(reconciler.isRunning()).toBe(false);
      }
    });
  }
);
