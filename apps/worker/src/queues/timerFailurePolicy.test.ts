import { describe, it, expect, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  InMemoryMatchRepository,
  PostgresMatchRepository,
  PostgresPlayerRepository,
  KNOWN_GAMES,
  ensureCanonicalGames,
  postgres,
  requireIntegration,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '@moxy-play/game-engine';
import {
  BullMQWorkerTimerScheduler,
  createTimerQueue,
  createTimerWorker,
  reconcileMissingDeadlines,
} from './timers.js';
import { loadEnv } from '@moxy-play/config';

describe('T5 Timer Failure Policy & DISPUTED Lifecycle', () => {
  process.env.TIMER_REQUEUE_BASE_DELAY_MS = '20';
  const env = loadEnv();
  const queue = createTimerQueue(env.REDIS_URL, { attempts: 1, backoffDelayMs: 10 });
  const scheduler = new BullMQWorkerTimerScheduler(queue, { attempts: 1, backoffDelayMs: 10 });

  afterAll(async () => {
    await queue.close();
  });

  it('requeues transient failed timer jobs up to 5 generations instead of immediately disputing, and disputes on PERMANENT or >5 generations', async () => {
    const matchRepo = new InMemoryMatchRepository();
    const matchId = randomUUID();
    const roomId = randomUUID();
    const gameId = KNOWN_GAMES.xo.id;

    await matchRepo.createMatchWithInitialSnapshot(
      {
        id: matchId,
        roomId,
        gameId,
        rulesetVersion: 'standard-v1',
        stateVersion: 0,
        activeDeadlineAt: new Date(Date.now() + 60_000),
      },
      {
        gameId: 'xo',
        matchId,
        stateVersion: 0,
        status: 'IN_PROGRESS',
        players: [
          { id: '00000000-0000-4000-8000-000000000011', seat: 0, displayName: 'P1' },
          { id: '00000000-0000-4000-8000-000000000012', seat: 1, displayName: 'P2' },
        ],
        currentTurnSeat: 0,
        board: Array(9).fill(null),
        turnDeadlineAtMs: Date.now() + 60_000,
        outcome: null,
      }
    );

    const deadlineId = 'deadline-0';

    // 1. Simulate transient DB outage failure (NOT prefixed with PERMANENT:)
    let failMode: 'transient' | 'permanent' | 'ok' = 'transient';
    const worker = createTimerWorker(async () => {
      if (failMode === 'transient') {
        throw new Error('ECONNREFUSED 127.0.0.1:5433');
      }
      if (failMode === 'permanent') {
        const { PermanentTimeoutError } = await import('@moxy-play/game-engine');
        throw new PermanentTimeoutError('UNSUPPORTED_GAME', 'Unknown game');
      }
    }, env.REDIS_URL);

    try {
      await scheduler.scheduleTimer({
        matchId,
        deadlineId,
        turnVersion: 0,
        deadlineAtMs: Date.now(),
        policy: 'FORFEIT',
      });

      // Wait for job to fail transiently
      await new Promise((r) => setTimeout(r, 400));
      expect(await scheduler.getTimerJobState(matchId, deadlineId, 0)).toBe('failed');

      // Reconcile 5 generations -> MUST requeue, MUST NOT dispute!
      for (let gen = 1; gen <= 5; gen++) {
        const res = await reconcileMissingDeadlines({
          matchRepo,
          timerScheduler: scheduler,
        });
        expect(res.disputed).toBe(0);
        expect(res.scheduled).toBe(1);
        const match = await matchRepo.getMatch(matchId);
        expect(match?.status).toBe('IN_PROGRESS');

        // Wait for the requeued job to fail transiently again
        await new Promise((r) => setTimeout(r, 400));
      }

      // 6th generation exhausted -> NOW it must mark DISPUTED
      let disputedEvents = 0;
      const exhaustedRes = await reconcileMissingDeadlines({
        matchRepo,
        timerScheduler: scheduler,
        onMatchDisputed: () => {
          disputedEvents++;
        },
      });
      expect(exhaustedRes.disputed).toBe(1);
      expect(disputedEvents).toBe(1);
      expect((await matchRepo.getMatch(matchId))?.status).toBe('DISPUTED');

      // 2. Permanent failure -> immediately marks DISPUTED without 5 retries
      const permMatchId = randomUUID();
      await matchRepo.createMatchWithInitialSnapshot(
        {
          id: permMatchId,
          roomId: randomUUID(),
          gameId,
          rulesetVersion: 'standard-v1',
          stateVersion: 0,
          activeDeadlineAt: new Date(Date.now() + 60_000),
        },
        {
          gameId: 'xo',
          matchId: permMatchId,
          stateVersion: 0,
          status: 'IN_PROGRESS',
          players: [
            { id: '00000000-0000-4000-8000-000000000011', seat: 0, displayName: 'P1' },
            { id: '00000000-0000-4000-8000-000000000012', seat: 1, displayName: 'P2' },
          ],
          currentTurnSeat: 0,
          board: Array(9).fill(null),
          turnDeadlineAtMs: Date.now() + 60_000,
          outcome: null,
        }
      );
      failMode = 'permanent';
      await scheduler.scheduleTimer({
        matchId: permMatchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
        deadlineAtMs: Date.now(),
        policy: 'FORFEIT',
      });
      await new Promise((r) => setTimeout(r, 400));

      const permRes = await reconcileMissingDeadlines({
        matchRepo,
        timerScheduler: scheduler,
      });
      expect(permRes.disputed).toBe(1);
      expect((await matchRepo.getMatch(permMatchId))?.status).toBe('DISPUTED');
    } finally {
      await worker.close();
    }
  }, 20_000);

  it('preserves DISPUTED matches without auto-abandoning, blocks gameplay/timeouts, and scrubs expired DELETION_PENDING users while keeping match audit records', async (ctx) => {
    let sql: ReturnType<typeof postgres> | null = null;
    let dbAvailable = false;
    try {
      sql = postgres(env.DATABASE_URL!, { max: 2, connect_timeout: 3 });
      await sql`SELECT 1`;
      dbAvailable = true;
    } catch {
      dbAvailable = false;
    }
    if (!requireIntegration(ctx, 'PostgreSQL 16', dbAvailable) || !sql) {
      await sql?.end().catch(() => {});
      return;
    }

    const pgMatchRepo = new PostgresMatchRepository(env.DATABASE_URL!);
    const pgPlayerRepo = new PostgresPlayerRepository(env.DATABASE_URL!);

    const hostId = '55555555-0000-4000-8000-000000000021';
    const guestId = '55555555-0000-4000-8000-000000000024';
    const roomId = '55555555-0000-4000-8000-000000000022';
    const matchId = '55555555-0000-4000-8000-000000000023';
    const gameId = KNOWN_GAMES.xo.id;

    try {
      await ensureCanonicalGames(env.DATABASE_URL!);
      await sql`
        INSERT INTO users (id, telegram_user_id, telegram_username, display_name, status, deletion_scheduled_at)
        VALUES (
          ${hostId},
          5555500021,
          't5_host_pii',
          'T5 Host PII',
          'DELETION_PENDING',
          NOW() - INTERVAL '1 day'
        )
        ON CONFLICT (id) DO UPDATE SET
          status = 'DELETION_PENDING',
          display_name = 'T5 Host PII',
          telegram_username = 't5_host_pii',
          deletion_scheduled_at = NOW() - INTERVAL '1 day'
      `;
      await sql`
        INSERT INTO users (id, telegram_user_id, display_name)
        VALUES (${guestId}, 5555500024, 'T5 Guest')
        ON CONFLICT DO NOTHING
      `;
      await sql`
        INSERT INTO rooms (id, game_id, host_user_id, status, visibility, max_players, room_code_hash, invite_token_hash, expires_at)
        VALUES (${roomId}, ${gameId}, ${hostId}, 'IN_PROGRESS', 'PUBLIC', 2, 't5-room-hash-1', 't5-invite-hash-1', NOW() + INTERVAL '1 hour')
        ON CONFLICT DO NOTHING
      `;

      await pgMatchRepo.createMatchWithInitialSnapshot(
        { id: matchId, roomId, gameId, rulesetVersion: 'standard-v1' },
        {
          gameId: 'xo',
          matchId,
          stateVersion: 0,
          status: 'IN_PROGRESS',
          players: [
            { id: hostId, seat: 0, displayName: 'T5 Host PII' },
            { id: guestId, seat: 1, displayName: 'T5 Guest' },
          ],
          currentTurnSeat: 0,
          board: Array(9).fill(null),
          turnDeadlineAtMs: Date.now() + 60_000,
          outcome: null,
        }
      );
      await pgMatchRepo.markMatchDisputed(matchId, {
        reason: 'TEST_DISPUTE',
        errorCode: 'TEST',
      });

      // Backdate endedAt by 20 minutes -> must REMAIN DISPUTED (no unapproved auto-abandonment)
      await sql`
        UPDATE matches
        SET ended_at = NOW() - INTERVAL '20 minutes'
        WHERE id = ${matchId}
      `;

      const recRes = await reconcileMissingDeadlines({
        matchRepo: pgMatchRepo,
        timerScheduler: scheduler,
      });
      expect(recRes.disputed).toBe(0);

      const persisted = await pgMatchRepo.getMatch(matchId);
      expect(persisted?.status).toBe('DISPUTED');

      // Ordinary gameplay and timeout transitions are rejected on DISPUTED matches
      const coord = new MultiGameMatchCoordinator(pgMatchRepo, scheduler);
      const actRes = await coord.handleAction({
        matchId,
        actorUserId: hostId,
        actionId: 'disputed-act-1',
        expectedVersion: 0,
        action: { type: 'MOVE', cell: 0 },
      });
      expect(actRes.success).toBe(false);

      const timeoutRes = await coord.applyTimeout({
        matchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
      });
      expect(timeoutRes.success).toBe(false);

      // 30-day DELETION_PENDING scrub anonymizes PII while preserving match audit record
      const scrubbed = await pgPlayerRepo.purgeExpiredDeletionPendingUsers();
      expect(scrubbed).toBeGreaterThanOrEqual(1);

      const [scrubbedUser] = await sql`
        SELECT status, display_name, telegram_username FROM users WHERE id = ${hostId}
      `;
      expect(scrubbedUser?.status).toBe('DELETED');
      expect(scrubbedUser?.display_name).toBe('Deleted User');
      expect(scrubbedUser?.telegram_username).toBeNull();

      const auditMatch = await pgMatchRepo.getMatch(matchId);
      expect(auditMatch?.status).toBe('DISPUTED');
    } finally {
      await sql`DELETE FROM match_snapshots WHERE match_id = ${matchId}`.catch(() => {});
      await sql`DELETE FROM matches WHERE id = ${matchId}`.catch(() => {});
      await sql`DELETE FROM rooms WHERE id = ${roomId}`.catch(() => {});
      await sql`DELETE FROM users WHERE id IN (${hostId}, ${guestId})`.catch(() => {});
      await pgMatchRepo.close().catch(() => {});
      await pgPlayerRepo.close().catch(() => {});
      await sql.end();
    }
  });
});
