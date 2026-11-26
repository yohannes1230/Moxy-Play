import { Queue, Worker, type Job } from 'bullmq';
import { z } from 'zod';
import { loadEnv } from '@moxy-play/config';
import { type IMatchTimerScheduler, type MatchTimerScheduleInput } from '@moxy-play/shared';
import {
  createMatchTimeoutHandler,
  type MatchTimeoutHandlerOptions,
  type MatchTimeoutJobPayload,
} from '@moxy-play/game-engine';

export { createMatchTimeoutHandler, type MatchTimeoutHandlerOptions, type MatchTimeoutJobPayload };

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

export function buildTimerJobId(matchId: string, deadlineId: string, turnVersion: number): string {
  return `timer_${matchId}_${deadlineId}_${turnVersion}`;
}

export function createTimerQueue(redisUrlStr?: string) {
  const env = loadEnv();
  const redisUrl = new URL(redisUrlStr || env.REDIS_URL);

  return new Queue<TimerJobData>(TIMER_QUEUE_NAME, {
    connection: {
      host: redisUrl.hostname,
      port: parseInt(redisUrl.port || '6379', 10),
      password: redisUrl.password || undefined,
    },
  });
}

export class BullMQWorkerTimerScheduler implements IMatchTimerScheduler {
  constructor(private readonly queue: Queue<TimerJobData>) {}

  public async scheduleTimer(input: MatchTimerScheduleInput): Promise<void> {
    const delay = Math.max(0, input.deadlineAtMs - Date.now());
    const jobId = buildTimerJobId(input.matchId, input.deadlineId, input.turnVersion);
    await this.queue.add(
      'match-timeout',
      {
        matchId: input.matchId,
        deadlineId: input.deadlineId,
        turnVersion: input.turnVersion,
        ...(input.targetPlayerId ? { targetPlayerId: input.targetPlayerId } : {}),
        policy: input.policy,
      },
      {
        delay,
        jobId,
        removeOnComplete: true,
        removeOnFail: false,
      }
    );
  }

  public async cancelTimer(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<void> {
    const jobId = buildTimerJobId(matchId, deadlineId, turnVersion);
    const job = await this.queue.getJob(jobId);
    if (job) {
      await job.remove().catch(() => {});
    }
  }
}

/**
 * Creates the BullMQ worker for match deadline timers.
 * Validates payload schema strictly before invoking the handler.
 */
export function createTimerWorker(
  onTimeoutExpired: (data: TimerJobData) => Promise<void>,
  redisUrlStr?: string
) {
  const env = loadEnv();
  const redisUrl = new URL(redisUrlStr || env.REDIS_URL);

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

      // 2. Delegate to authoritative timeout resolution handler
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
