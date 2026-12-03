import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Redis } from 'ioredis';
import { requireIntegration } from '@moxy-play/shared';
import { RedisMatchmakingService, READY_CHECK_DURATION_MS } from './redisMatchmaking.js';

describe('P0/P1 Redis Matchmaking Authorization, Deadlines, Atomicity & Recovery', () => {
  const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@localhost:6379';
  let redisClient: Redis;
  let isRedisAvailable = false;

  beforeAll(async () => {
    try {
      redisClient = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 1000,
        retryStrategy: () => null,
      });
      redisClient.on('error', () => {});
      const pong = await redisClient.ping();
      isRedisAvailable = pong === 'PONG';
    } catch {
      isRedisAvailable = false;
    }
  });

  beforeEach(async (ctx) => {
    if (!requireIntegration(ctx, 'Redis', isRedisAvailable)) {
      return;
    }
    const keys = await redisClient.keys('mm:*');
    if (keys.length > 0) {
      await redisClient.del(...keys);
    }
  });

  afterAll(async () => {
    await redisClient?.quit().catch(() => {});
  });

  it('P0 declineReady: allows valid participant, rejects outsider/unknown without mutating Redis, and handles duplicate/concurrent declines', async () => {
    const svc = new RedisMatchmakingService(redisClient);
    try {
      await svc.joinQueue({ userId: 'u1', displayName: 'Alice', gameSlug: 'xo' });
      const mRes = await svc.joinQueue({ userId: 'u2', displayName: 'Bob', gameSlug: 'xo' });
      const matchId = mRes.match!.matchId;

      // 1. Authenticated outsider & unknown user MUST be rejected with NOT_PARTICIPANT & 0 mutations
      const outsiderRes = await svc.declineReady({ matchId, userId: 'outsider-999' });
      expect(outsiderRes.cancelled).toBe(false);
      expect(outsiderRes.errorCode).toBe('NOT_PARTICIPANT');
      expect(outsiderRes.requeuedPlayers).toEqual([]);

      const unknownRes = await svc.declineReady({ matchId, userId: 'unknown-000' });
      expect(unknownRes.cancelled).toBe(false);
      expect(unknownRes.errorCode).toBe('NOT_PARTICIPANT');

      // Session and player keys must remain untouched
      const untouched = await svc.getReadyCheck(matchId);
      expect(untouched?.status).toBe('PENDING');
      expect(await redisClient.get('mm:player:u1')).toBe(`ready:${matchId}`);
      expect(await redisClient.get('mm:player:u2')).toBe(`ready:${matchId}`);

      // 2. Concurrent participant declines -> exactly ONE cancels, the other gets ALREADY_RESOLVED
      const [d1, d2] = await Promise.all([
        svc.declineReady({ matchId, userId: 'u1' }),
        svc.declineReady({ matchId, userId: 'u2' }),
      ]);
      const cancelledCount = [d1, d2].filter((r) => r.cancelled).length;
      const alreadyCount = [d1, d2].filter((r) => r.errorCode === 'ALREADY_RESOLVED').length;
      expect(cancelledCount).toBe(1);
      expect(alreadyCount).toBe(1);

      // 3. Duplicate decline after cancellation -> ALREADY_RESOLVED, no duplicate requeue
      const dup = await svc.declineReady({ matchId, userId: 'u1' });
      expect(dup.cancelled).toBe(false);
      expect(dup.errorCode).toBe('ALREADY_RESOLVED');
      expect(dup.requeuedPlayers).toEqual([]);
    } finally {
      await svc.close();
    }
  });

  it('P0 declineReady: races cleanly against confirmReady and expiration', async () => {
    let now = 1_700_000_000_000;
    const svc = new RedisMatchmakingService(redisClient, { nowMs: () => now });
    try {
      await svc.joinQueue({ userId: 'r1', displayName: 'R1', gameSlug: 'chess' });
      const mRes = await svc.joinQueue({ userId: 'r2', displayName: 'R2', gameSlug: 'chess' });
      const matchId = mRes.match!.matchId;

      await svc.confirmReady({ matchId, userId: 'r1' });

      // Race confirm (r2) vs decline (r1)
      const [conf, dec] = await Promise.all([
        svc.confirmReady({ matchId, userId: 'r2' }),
        svc.declineReady({ matchId, userId: 'r1' }),
      ]);

      // Exactly one won
      expect(conf.allReady !== dec.cancelled).toBe(true);
      const finalSession = await svc.getReadyCheck(matchId);
      expect(finalSession?.status).toBe(conf.allReady ? 'CONFIRMED' : 'CANCELLED');

      // Race decline vs expiration at deadline
      await redisClient.del(...(await redisClient.keys('mm:*')));
      await svc.joinQueue({ userId: 'e1', displayName: 'E1', gameSlug: 'chess' });
      const eRes = await svc.joinQueue({ userId: 'e2', displayName: 'E2', gameSlug: 'chess' });
      const eMatchId = eRes.match!.matchId;
      now += READY_CHECK_DURATION_MS + 10;

      const [expRes, decAfterExp] = await Promise.all([
        svc.resolveExpiredCheck(eMatchId),
        svc.declineReady({ matchId: eMatchId, userId: 'e1' }),
      ]);
      expect(expRes?.status).toBe('CANCELLED');
      expect(expRes?.cancelReason).toBe('TIMEOUT');
      expect(decAfterExp.cancelled).toBe(false);
    } finally {
      await svc.close();
    }
  });

  it('P0 authoritative deadlines: blocks post-deadline confirm, ignores pre-deadline expire, handles duplicate expiry, and recovers after restart without extending deadline', async () => {
    let now = 1_700_000_100_000;
    const svc1 = new RedisMatchmakingService(redisClient, { nowMs: () => now });
    let timeoutCalls = 0;
    svc1.setReadyCheckTimeoutHandler(() => {
      timeoutCalls++;
    });

    try {
      await svc1.joinQueue({ userId: 'd1', displayName: 'D1', gameSlug: 'ludo' });
      const mRes = await svc1.joinQueue({ userId: 'd2', displayName: 'D2', gameSlug: 'ludo' });
      const matchId = mRes.match!.matchId;
      const originalDeadline = mRes.match!.deadlineMs;
      expect(originalDeadline).toBe(now + READY_CHECK_DURATION_MS);

      // 1. Confirmation before deadline succeeds
      const c1 = await svc1.confirmReady({ matchId, userId: 'd1' });
      expect(c1.errorCode).toBeUndefined();
      expect(c1.allReady).toBe(false);

      // 2. Expiration before deadline MUST NOT cancel valid session
      now += READY_CHECK_DURATION_MS - 500;
      const earlyExp = await svc1.resolveExpiredCheck(matchId);
      expect(earlyExp?.status).toBe('PENDING');

      // 3. Confirmation AFTER deadline MUST be rejected
      now = originalDeadline + 5;
      const lateConfirm = await svc1.confirmReady({ matchId, userId: 'd2' });
      expect(lateConfirm.allReady).toBe(false);
      expect(lateConfirm.errorCode).toBe('READY_CHECK_EXPIRED');

      // 4. Simulate restart: close svc1, start svc2, recover without extending deadlineMs
      await svc1.close();
      const svc2 = new RedisMatchmakingService(redisClient, { nowMs: () => now });
      let svc2TimeoutCalls = 0;
      svc2.setReadyCheckTimeoutHandler(() => {
        svc2TimeoutCalls++;
      });

      const rec = await svc2.recoverExpiredReadyChecks();
      expect(rec.expired).toBe(1);
      expect(svc2TimeoutCalls).toBe(1);

      // Duplicate expiration call is harmless and does not fire timeoutHandler again
      const dupExp = await svc2.resolveExpiredCheck(matchId);
      expect(dupExp?.status).toBe('CANCELLED');
      expect(svc2TimeoutCalls).toBe(1);
      expect(timeoutCalls).toBe(0);

      // Confirmed d1 was requeued, unconfirmed d2 was removed
      expect(await redisClient.get('mm:player:d1')).toBe('queue:ludo');
      expect(await redisClient.get('mm:player:d2')).toBeNull();
      await svc2.close();
    } finally {
      await svc1.close().catch(() => {});
    }
  });

  it('P1 joinQueue atomicity: prevents duplicate queueing under concurrency and preserves FIFO order on requeue', async () => {
    const now = 1_700_000_200_000;
    const svc = new RedisMatchmakingService(redisClient, { nowMs: () => now });
    try {
      // Concurrent duplicate join for same user -> exactly 1 succeeds
      const [j1, j2] = await Promise.all([
        svc.joinQueue({ userId: 'dup-u', displayName: 'Dup', gameSlug: 'rps' }),
        svc.joinQueue({ userId: 'dup-u', displayName: 'Dup', gameSlug: 'rps' }),
      ]);
      expect([j1.queued, j2.queued].filter(Boolean).length).toBe(1);
      expect([j1.error, j2.error].filter((e) => e?.includes('ALREADY_IN_QUEUE')).length).toBe(1);
      expect(await redisClient.llen('mm:queue:rps')).toBe(1);

      // Pair with p2 -> atomic match creation clears queue and sets mm:session + mm:deadlines + mm:player
      const m = await svc.joinQueue({ userId: 'p2', displayName: 'P2', gameSlug: 'rps' });
      expect(m.match?.players.map((p) => p.userId)).toEqual(['dup-u', 'p2']);
      expect(await redisClient.llen('mm:queue:rps')).toBe(0);
      expect(await redisClient.get('mm:player:dup-u')).toBe(`ready:${m.match!.matchId}`);
      expect(await redisClient.get('mm:player:p2')).toBe(`ready:${m.match!.matchId}`);
    } finally {
      await svc.close();
    }
  });

  it('TD-001 recoveryIntervalMs: automatically recovers expired sessions after restart and stops cleanly on close', async () => {
    let now = 1_700_000_300_000;
    const svc1 = new RedisMatchmakingService(redisClient, { nowMs: () => now });
    let matchId = '';
    try {
      await svc1.joinQueue({ userId: 'rec-1', displayName: 'Rec1', gameSlug: 'xo' });
      const res = await svc1.joinQueue({ userId: 'rec-2', displayName: 'Rec2', gameSlug: 'xo' });
      matchId = res.match!.matchId;
      await svc1.confirmReady({ matchId, userId: 'rec-1' });
    } finally {
      // Simulate API restart before deadline expires
      await svc1.close();
    }

    now += READY_CHECK_DURATION_MS + 10;
    let handlerCalls = 0;
    const svc2 = new RedisMatchmakingService(redisClient, {
      nowMs: () => now,
      recoveryIntervalMs: 30,
    });
    svc2.setReadyCheckTimeoutHandler(() => {
      handlerCalls++;
    });

    try {
      const waitUntil = Date.now() + 1000;
      while (Date.now() < waitUntil && handlerCalls === 0) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(handlerCalls).toBe(1);
      const recovered = await svc2.getReadyCheck(matchId);
      expect(recovered?.status).toBe('CANCELLED');
      expect(recovered?.cancelReason).toBe('TIMEOUT');
      expect(await redisClient.get('mm:player:rec-1')).toBe('queue:xo');
      expect(await redisClient.get('mm:player:rec-2')).toBeNull();
    } finally {
      await svc2.close();
    }
  });
});
