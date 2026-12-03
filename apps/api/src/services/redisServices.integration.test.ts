import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Redis } from 'ioredis';
import { requireIntegration } from '@moxy-play/shared';
import { RedisMatchmakingService } from './redisMatchmaking.js';
import { RedisPresenceService } from './redisPresence.js';

describe('Redis 7 Infrastructure & Services Integration Tests', () => {
  const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@localhost:6379';
  let redisClient: Redis;
  let matchmaking: RedisMatchmakingService;
  let presence: RedisPresenceService;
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
      if (pong === 'PONG') {
        isRedisAvailable = true;
        matchmaking = new RedisMatchmakingService(redisClient);
        presence = new RedisPresenceService(redisClient);
      }
    } catch {
      isRedisAvailable = false;
      console.warn('Skipping Redis integration tests: Redis is not reachable');
    }
  });

  beforeEach(async (ctx) => {
    if (!requireIntegration(ctx, 'Redis', isRedisAvailable)) {
      return;
    }
    // Flush test keys before each test
    const keys = await redisClient.keys('mm:*');
    const presenceKeys = await redisClient.keys('presence:*');
    const all = [...keys, ...presenceKeys];
    if (all.length > 0) {
      await redisClient.del(...all);
    }
    matchmaking.clear();
    presence.clear();
  });

  afterAll(async () => {
    if (!isRedisAvailable) return;
    matchmaking?.clear();
    presence?.clear();
    await redisClient?.quit();
  });

  describe('Redis Matchmaking Service (IRedisMatchmakingService)', () => {
    it('enforces game-specific FIFO queues and atomic player matching', async () => {
      const p1 = { userId: 'user-1', displayName: 'Player One', gameSlug: 'xo' };
      const p2 = { userId: 'user-2', displayName: 'Player Two', gameSlug: 'xo' };

      // 1. Player 1 joins queue
      const join1 = await matchmaking.joinQueue(p1);
      expect(join1.queued).toBe(true);
      expect(join1.match).toBeUndefined();

      const status1 = await matchmaking.getQueueStatus('xo');
      expect(status1.playersInQueue).toBe(1);

      // 2. Player 2 joins queue -> triggers atomic match reservation via Lua
      const join2 = await matchmaking.joinQueue(p2);
      expect(join2.queued).toBe(true);
      expect(join2.match).toBeDefined();

      const session = join2.match!;
      expect(session.gameSlug).toBe('xo');
      expect(session.status).toBe('PENDING');
      expect(session.players.length).toBe(2);
      expect(session.players.map((p) => p.userId).sort()).toEqual(['user-1', 'user-2']);

      // 3. Queue should now be empty after atomic reservation
      const status2 = await matchmaking.getQueueStatus('xo');
      expect(status2.playersInQueue).toBe(0);
    });

    it('prevents duplicate queueing for the same player across or within queues', async () => {
      const p1 = { userId: 'user-dup', displayName: 'Player Dup', gameSlug: 'xo' };

      const firstJoin = await matchmaking.joinQueue(p1);
      expect(firstJoin.queued).toBe(true);

      // Attempting to join again while already in queue is rejected
      const secondJoin = await matchmaking.joinQueue(p1);
      expect(secondJoin.queued).toBe(false);
      expect(secondJoin.error).toContain('ALREADY_IN_QUEUE');

      // Attempting to join a different game queue is also rejected
      const diffGameJoin = await matchmaking.joinQueue({
        ...p1,
        gameSlug: 'chess',
      });
      expect(diffGameJoin.queued).toBe(false);
      expect(diffGameJoin.error).toContain('ALREADY_IN_QUEUE');
    });

    it('safely removes a player from queue and releases duplicate lock on leaveQueue', async () => {
      const p1 = { userId: 'user-leave', displayName: 'Player Leave', gameSlug: 'xo' };
      await matchmaking.joinQueue(p1);

      const statusBefore = await matchmaking.getQueueStatus('xo');
      expect(statusBefore.playersInQueue).toBe(1);

      const leaveResult = await matchmaking.leaveQueue({ userId: 'user-leave' });
      expect(leaveResult.success).toBe(true);
      expect(leaveResult.gameSlug).toBe('xo');

      const statusAfter = await matchmaking.getQueueStatus('xo');
      expect(statusAfter.playersInQueue).toBe(0);

      // Player can now rejoin cleanly
      const rejoinResult = await matchmaking.joinQueue(p1);
      expect(rejoinResult.queued).toBe(true);
    });

    it('handles ready confirmations idempotently and transitions to CONFIRMED when all ready', async () => {
      const p1 = { userId: 'user-a', displayName: 'Player A', gameSlug: 'xo' };
      const p2 = { userId: 'user-b', displayName: 'Player B', gameSlug: 'xo' };

      await matchmaking.joinQueue(p1);
      const { match } = await matchmaking.joinQueue(p2);
      const matchId = match!.matchId;

      // Player A confirms ready
      const confirmA = await matchmaking.confirmReady({ matchId, userId: 'user-a' });
      expect(confirmA.allReady).toBe(false);
      expect(confirmA.session?.status).toBe('PENDING');

      // Duplicate confirmation by Player A is idempotent
      const confirmADup = await matchmaking.confirmReady({ matchId, userId: 'user-a' });
      expect(confirmADup.allReady).toBe(false);

      // Player B confirms ready -> allReady becomes true, status becomes CONFIRMED
      const confirmB = await matchmaking.confirmReady({ matchId, userId: 'user-b' });
      expect(confirmB.allReady).toBe(true);
      expect(confirmB.session?.status).toBe('CONFIRMED');

      // Session retrieved from Redis reflects CONFIRMED status
      const savedSession = await matchmaking.getReadyCheck(matchId);
      expect(savedSession?.status).toBe('CONFIRMED');
    });

    it('handles decline by cancelling session and requeueing other confirmed players', async () => {
      const p1 = { userId: 'user-accept', displayName: 'Player Accept', gameSlug: 'xo' };
      const p2 = { userId: 'user-decline', displayName: 'Player Decline', gameSlug: 'xo' };

      await matchmaking.joinQueue(p1);
      const { match } = await matchmaking.joinQueue(p2);
      const matchId = match!.matchId;

      // Player 1 confirms
      await matchmaking.confirmReady({ matchId, userId: 'user-accept' });

      // Player 2 declines
      const declineRes = await matchmaking.declineReady({ matchId, userId: 'user-decline' });
      expect(declineRes.cancelled).toBe(true);
      expect(declineRes.session?.status).toBe('CANCELLED');
      expect(declineRes.session?.cancelReason).toBe('DECLINED');
      expect(declineRes.requeuedPlayers).toContain('user-accept');

      // Player 1 should be re-queued at front
      const status = await matchmaking.getQueueStatus('xo');
      expect(status.playersInQueue).toBe(1);

      // Player 2 should be completely released and able to join again
      const rejoinP2 = await matchmaking.joinQueue(p2);
      expect(rejoinP2.queued).toBe(true);
    });

    it('resolves expired ready-check sessions by requeueing confirmed players', async () => {
      let now = 1_700_000_000_000;
      const timedMatchmaking = new RedisMatchmakingService(redisClient, { nowMs: () => now });
      try {
        const p1 = { userId: 'user-exp-1', displayName: 'Player 1', gameSlug: 'xo' };
        const p2 = { userId: 'user-exp-2', displayName: 'Player 2', gameSlug: 'xo' };

        await timedMatchmaking.joinQueue(p1);
        const { match } = await timedMatchmaking.joinQueue(p2);
        const matchId = match!.matchId;

        // Player 1 confirmed, Player 2 timed out without confirming
        await timedMatchmaking.confirmReady({ matchId, userId: 'user-exp-1' });

        // Advance past the 5000ms deadline and resolve expiration
        now += 5001;
        const expiredSession = await timedMatchmaking.resolveExpiredCheck(matchId);
        expect(expiredSession?.status).toBe('CANCELLED');
        expect(expiredSession?.cancelReason).toBe('TIMEOUT');

        // Player 1 was confirmed, so requeued
        const status = await timedMatchmaking.getQueueStatus('xo');
        expect(status.playersInQueue).toBe(1);

        // Player 2 did not confirm, so released
        const p2Status = await redisClient.get('mm:player:user-exp-2');
        expect(p2Status).toBeNull();
      } finally {
        await timedMatchmaking.close();
      }
    });
  });

  describe('Redis Presence Service (IRedisPresenceService)', () => {
    it('registers player connection as ONLINE and retrieves presence accurately', async () => {
      await presence.registerConnection('user-pres-1', 'socket-101');

      const isOnline = await presence.isPlayerOnline('user-pres-1');
      expect(isOnline).toBe(true);

      const record = await presence.getPlayerPresence('user-pres-1');
      expect(record).not.toBeNull();
      expect(record?.userId).toBe('user-pres-1');
      expect(record?.socketId).toBe('socket-101');
      expect(record?.status).toBe('ONLINE');
      expect(record?.connectedAt).toBeInstanceOf(Date);
      expect(record?.disconnectedAt).toBeUndefined();
    });

    it('supports multiple concurrent socket connections for the same player', async () => {
      // User connects from mobile tab (socket-1)
      await presence.registerConnection('multi-socket-user', 'socket-1');
      // User connects from desktop tab (socket-2)
      await presence.registerConnection('multi-socket-user', 'socket-2');

      const sockets = await redisClient.smembers('presence:user_sockets:multi-socket-user');
      expect(sockets.length).toBe(2);
      expect(sockets).toContain('socket-1');
      expect(sockets).toContain('socket-2');

      // User disconnects mobile tab (socket-1)
      await presence.registerDisconnection('multi-socket-user', 'socket-1');

      // Player remains ONLINE because socket-2 is still active!
      const isOnline = await presence.isPlayerOnline('multi-socket-user');
      expect(isOnline).toBe(true);

      const presenceRecord = await presence.getPlayerPresence('multi-socket-user');
      expect(presenceRecord?.status).toBe('ONLINE');
    });

    it('transitions to DISCONNECTED with 60s grace period when all sockets disconnect', async () => {
      await presence.registerConnection('grace-user', 'socket-solo');
      await presence.registerDisconnection('grace-user', 'socket-solo');

      const isOnline = await presence.isPlayerOnline('grace-user');
      expect(isOnline).toBe(false);

      const record = await presence.getPlayerPresence('grace-user');
      expect(record?.status).toBe('DISCONNECTED');
      expect(record?.disconnectedAt).toBeInstanceOf(Date);
      expect(record?.graceExpiresAt).toBeInstanceOf(Date);

      // Grace period deadline should be roughly 60 seconds into the future
      const diffMs = record!.graceExpiresAt!.getTime() - record!.disconnectedAt!.getTime();
      expect(diffMs).toBe(60000);
    });

    it('restores state to ONLINE and cancels grace period when user reconnects', async () => {
      await presence.registerConnection('reconnect-user', 'socket-old');
      await presence.registerDisconnection('reconnect-user', 'socket-old');

      const pre = await presence.getPlayerPresence('reconnect-user');
      expect(pre?.status).toBe('DISCONNECTED');

      // User reconnects with new socket within grace period
      await presence.registerConnection('reconnect-user', 'socket-new');

      const post = await presence.getPlayerPresence('reconnect-user');
      expect(post?.status).toBe('ONLINE');
      expect(post?.socketId).toBe('socket-new');
      expect(post?.disconnectedAt).toBeUndefined();
      expect(post?.graceExpiresAt).toBeUndefined();
    });
  });
});
