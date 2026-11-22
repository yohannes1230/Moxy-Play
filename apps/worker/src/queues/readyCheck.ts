import { Queue, Worker, type Job } from 'bullmq';
import { z } from 'zod';
import { Redis } from 'ioredis';
import { loadEnv } from '@moxy-play/config';

export const readyCheckJobDataSchema = z.object({
  matchId: z.string().min(1, { message: 'matchId must be non-empty' }),
  gameSlug: z.string().min(1, { message: 'gameSlug must be non-empty' }),
  deadlineMs: z.number().int().positive({ message: 'deadlineMs must be positive' }),
});

export type ReadyCheckJobData = z.infer<typeof readyCheckJobDataSchema>;

export const READY_CHECK_QUEUE_NAME = 'ready-check-deadlines';

export function createReadyCheckQueue(redisUrl?: string) {
  const urlStr = redisUrl || loadEnv().REDIS_URL;
  const parsed = new URL(urlStr);

  return new Queue<ReadyCheckJobData>(READY_CHECK_QUEUE_NAME, {
    connection: {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
    },
  });
}

export async function scheduleReadyCheckDeadline(
  queue: Queue<ReadyCheckJobData>,
  matchId: string,
  gameSlug: string,
  deadlineMs: number
) {
  const delay = Math.max(0, deadlineMs - Date.now());
  return await queue.add(
    'ready-check-timeout',
    { matchId, gameSlug, deadlineMs },
    {
      delay,
      jobId: `ready-deadline_${matchId}`,
      removeOnComplete: true,
      removeOnFail: false,
    }
  );
}

export function createReadyCheckWorker(
  redisUrlOrClient: string | Redis,
  onResolved?: (data: ReadyCheckJobData, cancelled: boolean) => Promise<void>
) {
  let redis: Redis;
  let connectionOpts: { host: string; port: number; password?: string };

  if (typeof redisUrlOrClient === 'string') {
    const parsed = new URL(redisUrlOrClient);
    connectionOpts = {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
    };
    redis = new Redis(redisUrlOrClient, { maxRetriesPerRequest: null });
  } else {
    redis = redisUrlOrClient;
    connectionOpts = {
      host: redis.options.host || 'localhost',
      port: redis.options.port || 6379,
      password: redis.options.password,
    };
  }

  const worker = new Worker<ReadyCheckJobData>(
    READY_CHECK_QUEUE_NAME,
    async (job: Job<ReadyCheckJobData>) => {
      const parseResult = readyCheckJobDataSchema.safeParse(job.data);
      if (!parseResult.success) {
        throw new Error(
          `Invalid ready-check job data: ${JSON.stringify(parseResult.error.issues)}`
        );
      }

      const { matchId, gameSlug } = parseResult.data;
      const sessionKey = `mm:session:${matchId}`;

      // Durable expiration resolution in Redis
      const raw = await redis.get(sessionKey);
      if (!raw) {
        if (onResolved) await onResolved(parseResult.data, false);
        return;
      }

      const session = JSON.parse(raw);
      if (session.status !== 'PENDING') {
        // Already resolved (confirmed or declined)
        if (onResolved) await onResolved(parseResult.data, false);
        return;
      }

      // Mark session as CANCELLED due to TIMEOUT
      session.status = 'CANCELLED';
      session.cancelReason = 'TIMEOUT';

      const queueKey = `mm:queue:${gameSlug}`;
      const multi = redis.multi();
      multi.set(sessionKey, JSON.stringify(session), 'EX', 60);

      for (const p of session.players) {
        if (p.confirmed) {
          // Requeue players who confirmed in time
          const playerObj = {
            userId: p.userId,
            displayName: p.displayName,
            gameSlug,
            joinedAt: new Date(),
          };
          multi.lpush(queueKey, JSON.stringify(playerObj));
          multi.set(`mm:player:${p.userId}`, `queue:${gameSlug}`, 'EX', 3600);
        } else {
          // Unconfirmed players are released
          multi.del(`mm:player:${p.userId}`);
        }
      }

      await multi.exec();

      if (onResolved) {
        await onResolved(parseResult.data, true);
      }
    },
    {
      connection: connectionOpts,
    }
  );

  return worker;
}
