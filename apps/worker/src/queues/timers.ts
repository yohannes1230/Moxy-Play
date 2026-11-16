import { Queue, Worker, type Job } from 'bullmq';
import { z } from 'zod';
import { loadEnv } from '@moxy-play/config';

export const timerJobDataSchema = z.object({
  matchId: z.string().uuid({ message: 'matchId must be a valid UUIDv4' }),
  deadlineId: z.string().min(1, { message: 'deadlineId must be non-empty' }),
  turnVersion: z
    .number()
    .int()
    .nonnegative({ message: 'turnVersion must be a non-negative integer' }),
  targetPlayerId: z.string().uuid().optional(),
  policy: z.enum(['AUTO_PASS', 'FORFEIT', 'RESOLVE_DEFAULT', 'END_MATCH']),
});

export type TimerJobData = z.infer<typeof timerJobDataSchema>;

export const TIMER_QUEUE_NAME = 'match-timers';

export function createTimerQueue() {
  const env = loadEnv();
  const redisUrl = new URL(env.REDIS_URL);

  return new Queue<TimerJobData>(TIMER_QUEUE_NAME, {
    connection: {
      host: redisUrl.hostname,
      port: parseInt(redisUrl.port || '6379', 10),
      password: redisUrl.password || undefined,
    },
  });
}

/**
 * Creates the BullMQ worker for match deadline timers.
 * Validates payload schema strictly before invoking the handler.
 *
 * NOTE FOR STAGE 2:
 * This worker encapsulates the queue infrastructure and data validation.
 * Authoritative timeout resolution (verifying current stateVersion === job.turnVersion
 * in Redis hot state and executing pure reducer transition) will be wired in Stages 4 & 5.
 */
export function createTimerWorker(onTimeoutExpired: (data: TimerJobData) => Promise<void>) {
  const env = loadEnv();
  const redisUrl = new URL(env.REDIS_URL);

  return new Worker<TimerJobData>(
    TIMER_QUEUE_NAME,
    async (job: Job<TimerJobData>) => {
      // 1. Strict validation of timer job data
      const parseResult = timerJobDataSchema.safeParse(job.data);
      if (!parseResult.success) {
        const errorMsg = `Invalid timer job data in job ${job.id}: ${JSON.stringify(parseResult.error.issues)}`;
        console.error(`[Worker:ValidationError] ${errorMsg}`);
        throw new Error(errorMsg);
      }

      const validData = parseResult.data;
      console.log(
        `[Worker] Processing timer expiration for match=${validData.matchId}, deadline=${validData.deadlineId}, turnVersion=${validData.turnVersion}`
      );

      // 2. Delegate to timeout resolution handler
      await onTimeoutExpired(validData);
    },
    {
      connection: {
        host: redisUrl.hostname,
        port: parseInt(redisUrl.port || '6379', 10),
        password: redisUrl.password || undefined,
      },
      concurrency: 10,
    }
  );
}
