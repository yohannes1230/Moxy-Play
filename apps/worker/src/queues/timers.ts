import { Queue, Worker, UnrecoverableError, type Job } from 'bullmq';
import { z } from 'zod';
import { loadEnv } from '@moxy-play/config';
import { type IMatchTimerScheduler, type MatchTimerScheduleInput } from '@moxy-play/shared';
import {
  createMatchTimeoutHandler,
  reconcileMissingDeadlines,
  PermanentTimeoutError,
  type MatchTimeoutHandlerOptions,
  type MatchTimeoutJobPayload,
  type DeadlineReconciliationResult,
} from '@moxy-play/game-engine';

export {
  createMatchTimeoutHandler,
  reconcileMissingDeadlines,
  PermanentTimeoutError,
  type MatchTimeoutHandlerOptions,
  type MatchTimeoutJobPayload,
  type DeadlineReconciliationResult,
};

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
export const DEFAULT_TIMER_JOB_ATTEMPTS = 5;
export const DEFAULT_TIMER_BACKOFF_DELAY_MS = 1000;

export function buildTimerJobId(matchId: string, deadlineId: string, turnVersion: number): string {
  return `timer_${matchId}_${deadlineId}_${turnVersion}`;
}

export function createTimerQueue(
  redisUrlStr?: string,
  options: { attempts?: number; backoffDelayMs?: number } = {}
) {
  const env = loadEnv();
  const redisUrl = new URL(redisUrlStr || env.REDIS_URL);
  const attempts = options.attempts ?? DEFAULT_TIMER_JOB_ATTEMPTS;
  const backoffDelayMs = options.backoffDelayMs ?? DEFAULT_TIMER_BACKOFF_DELAY_MS;

  return new Queue<TimerJobData>(TIMER_QUEUE_NAME, {
    connection: {
      host: redisUrl.hostname,
      port: parseInt(redisUrl.port || '6379', 10),
      password: redisUrl.password || undefined,
    },
    defaultJobOptions: {
      attempts,
      backoff: { type: 'exponential', delay: backoffDelayMs },
      removeOnComplete: true,
      removeOnFail: false,
    },
  });
}

export class BullMQWorkerTimerScheduler implements IMatchTimerScheduler {
  private readonly attempts: number;
  private readonly backoffDelayMs: number;

  constructor(
    private readonly queue: Queue<TimerJobData>,
    options: { attempts?: number; backoffDelayMs?: number } = {}
  ) {
    this.attempts = options.attempts ?? DEFAULT_TIMER_JOB_ATTEMPTS;
    this.backoffDelayMs = options.backoffDelayMs ?? DEFAULT_TIMER_BACKOFF_DELAY_MS;
  }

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
        attempts: this.attempts,
        backoff: { type: 'exponential', delay: this.backoffDelayMs },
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

  public async hasTimer(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<boolean> {
    const jobId = buildTimerJobId(matchId, deadlineId, turnVersion);
    const job = await this.queue.getJob(jobId);
    if (!job) return false;
    const state = await job.getState();
    return (
      state === 'delayed' ||
      state === 'waiting' ||
      state === 'active' ||
      state === 'prioritized' ||
      state === 'waiting-children'
    );
  }
}

/**
 * Creates the BullMQ worker for match deadline timers.
 * - Permanently invalid payloads or unsupported games throw UnrecoverableError (no retry).
 * - Transient infrastructure failures (PostgreSQL / Redis) are rethrown for bounded exponential retry.
 * - Stale/superseded timeouts acknowledge cleanly without retrying.
 */
export function createTimerWorker(
  onTimeoutExpired: (data: TimerJobData) => Promise<void>,
  redisUrlStr?: string
) {
  const env = loadEnv();
  const redisUrl = new URL(redisUrlStr || env.REDIS_URL);

  const worker = new Worker<TimerJobData>(
    TIMER_QUEUE_NAME,
    async (job: Job<TimerJobData>) => {
      // 1. Strict validation of timer job data (permanent failure -> UnrecoverableError)
      const parseResult = timerJobDataSchema.safeParse(job.data);
      if (!parseResult.success) {
        const errorMsg = `Invalid timer job data in job ${job.id}: ${JSON.stringify(parseResult.error.issues)}`;
        console.error(`[Worker:ValidationError] ${errorMsg}`);
        throw new UnrecoverableError(errorMsg);
      }

      const validData = parseResult.data;
      console.log(
        `[Worker] Processing timer expiration for match=${validData.matchId}, deadline=${validData.deadlineId}, turnVersion=${validData.turnVersion}, attempt=${job.attemptsMade + 1}/${job.opts.attempts ?? 1}`
      );

      // 2. Delegate to authoritative timeout resolution handler
      try {
        await onTimeoutExpired(validData);
      } catch (err) {
        if (err instanceof PermanentTimeoutError) {
          console.error(
            `[Worker:Unrecoverable] Permanent failure (${err.errorCode}) for match=${validData.matchId}: ${err.message}`
          );
          throw new UnrecoverableError(`${err.errorCode}: ${err.message}`);
        }
        throw err;
      }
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

  worker.on('failed', (job, err) => {
    const maxAttempts = job?.opts.attempts ?? 1;
    const attemptsMade = job?.attemptsMade ?? 0;
    const isUnrecoverable = err instanceof UnrecoverableError || err?.name === 'UnrecoverableError';
    if (isUnrecoverable || attemptsMade >= maxAttempts) {
      console.error(
        `[TimerWorker:Exhausted] Job ${job?.id} exhausted after ${attemptsMade}/${maxAttempts} attempts (match=${job?.data?.matchId}):`,
        err.message
      );
    } else {
      console.warn(
        `[TimerWorker:Retry] Job ${job?.id} failed attempt ${attemptsMade}/${maxAttempts}, retrying with backoff:`,
        err.message
      );
    }
  });

  return worker;
}
