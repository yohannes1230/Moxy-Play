import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Redis } from 'ioredis';
import { requireIntegration } from '@moxy-play/shared';
import {
  createReadyCheckQueue,
  createReadyCheckWorker,
  scheduleReadyCheckDeadline,
  type ReadyCheckJobData,
} from './readyCheck.js';

describe('BullMQ Ready-Check Queue & Worker Integration', () => {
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
      if (pong === 'PONG') {
        isRedisAvailable = true;
      }
    } catch {
      isRedisAvailable = false;
      console.warn('Skipping BullMQ ready-check test: Redis is not reachable');
    }
  });

  afterAll(async () => {
    if (!isRedisAvailable) return;
    await redisClient?.quit();
  });

  it('duly resolves an expired ready check in Redis via BullMQ worker', async (ctx) => {
    if (!requireIntegration(ctx, 'Redis', isRedisAvailable)) {
      return;
    }
    const queue = createReadyCheckQueue(redisUrl);
    const matchId = `bullmq-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const gameSlug = 'xo';

    // Seed pending session in Redis
    const sessionKey = `mm:session:${matchId}`;
    const initialSession = {
      matchId,
      gameSlug,
      players: [
        { userId: 'u-1', displayName: 'P1', confirmed: true },
        { userId: 'u-2', displayName: 'P2', confirmed: false },
      ],
      createdAtMs: Date.now(),
      deadlineMs: Date.now() + 100, // Short deadline for testing
      status: 'PENDING',
    };
    await redisClient.set(sessionKey, JSON.stringify(initialSession), 'EX', 60);

    let resolvedData: ReadyCheckJobData | null = null;
    let resolvedCancelled = false;

    const worker = createReadyCheckWorker(redisUrl, async (data, cancelled) => {
      if (data.matchId === matchId) {
        resolvedData = data;
        resolvedCancelled = cancelled;
      }
    });

    try {
      // Schedule deadline with 100ms delay
      await scheduleReadyCheckDeadline(queue, matchId, gameSlug, Date.now() + 100);

      // Wait for BullMQ worker to process the delayed job (up to 3s)
      const start = Date.now();
      while (!resolvedData && Date.now() - start < 3000) {
        await new Promise((r) => setTimeout(r, 100));
      }

      expect(resolvedData).not.toBeNull();
      expect((resolvedData as ReadyCheckJobData | null)?.matchId).toBe(matchId);
      expect(resolvedCancelled).toBe(true);

      // Verify Redis session status is now CANCELLED due to TIMEOUT
      const updatedRaw = await redisClient.get(sessionKey);
      expect(updatedRaw).not.toBeNull();
      const updated = JSON.parse(updatedRaw!);
      expect(updated.status).toBe('CANCELLED');
      expect(updated.cancelReason).toBe('TIMEOUT');
    } finally {
      await worker.close();
      await queue.close();
      await redisClient.del(sessionKey, `mm:player:u-1`, `mm:player:u-2`, `mm:queue:${gameSlug}`);
    }
  }, 10000);
});
