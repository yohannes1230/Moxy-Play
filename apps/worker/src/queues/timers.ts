import { Queue, Worker, UnrecoverableError, type Job } from 'bullmq';
import { z } from 'zod';
import { loadEnv } from '@moxy-play/config';
import {
  type FailedTimerJobInfo,
  type IMatchRepository,
  type IMatchTimerScheduler,
  type MatchTimeoutPubSubEvent,
  type MatchTimerScheduleInput,
  type TimerJobStatus,
} from '@moxy-play/shared';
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
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const existingState = await existing.getState();
      if (existingState === 'failed') {
        throw new Error(
          `FAILED_TIMER_JOB_EXISTS: Cannot silently reschedule ${jobId} while a failed job remains (${existing.failedReason || 'unknown'})`
        );
      }
    }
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
    return (await this.getTimerJobState(matchId, deadlineId, turnVersion)) === 'active_or_pending';
  }

  public async getTimerJobState(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<TimerJobStatus> {
    const jobId = buildTimerJobId(matchId, deadlineId, turnVersion);
    const job = await this.queue.getJob(jobId);
    if (!job) return 'missing';
    const state = await job.getState();
    if (state === 'failed') return 'failed';
    if (
      state === 'delayed' ||
      state === 'waiting' ||
      state === 'active' ||
      state === 'prioritized' ||
      state === 'waiting-children'
    ) {
      return 'active_or_pending';
    }
    return 'missing';
  }

  public async getFailedTimerInfo(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<FailedTimerJobInfo | null> {
    const jobId = buildTimerJobId(matchId, deadlineId, turnVersion);
    const job = await this.queue.getJob(jobId);
    if (!job) return null;
    const state = await job.getState();
    if (state !== 'failed') return null;
    const reason = job.failedReason || 'UNKNOWN_FAILURE';
    return {
      reason,
      attemptsMade: job.attemptsMade,
      isUnrecoverable: reason.startsWith('PERMANENT:'),
    };
  }

  public async requeueFailedTimer(
    matchId: string,
    deadlineId: string,
    turnVersion: number,
    options: { delayMs?: number; maxGenerations?: number } = {}
  ): Promise<{ requeued: boolean; generation: number }> {
    const maxGenerations = options.maxGenerations ?? 5;
    const jobId = buildTimerJobId(matchId, deadlineId, turnVersion);
    const job = await this.queue.getJob(jobId);
    if (!job) {
      return { requeued: false, generation: 0 };
    }

    const client = (await this.queue.client) as unknown as {
      incr(key: string): Promise<number>;
      expire(key: string, seconds: number): Promise<number>;
    };
    const genKey = `timer_requeue_gen:${jobId}`;
    const generation = await client.incr(genKey);
    await client.expire(genKey, 3600).catch(() => {});

    if (generation > maxGenerations) {
      return { requeued: false, generation };
    }

    const payload = job.data;
    await job.remove().catch(() => {});
    const baseDelayMs = Math.max(0, Number(process.env.TIMER_REQUEUE_BASE_DELAY_MS ?? 5000));
    const delay = options.delayMs ?? Math.min(30_000, baseDelayMs * generation);
    await this.queue.add('match-timeout', payload, {
      delay,
      jobId,
      attempts: this.attempts,
      backoff: { type: 'exponential', delay: this.backoffDelayMs },
      removeOnComplete: true,
      removeOnFail: false,
    });
    return { requeued: true, generation };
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
        const errorMsg = `PERMANENT:INVALID_JOB_DATA: Invalid timer job data in job ${job.id}: ${JSON.stringify(parseResult.error.issues)}`;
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
          throw new UnrecoverableError(`PERMANENT:${err.errorCode}: ${err.message}`);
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

export interface PeriodicReconcilerOptions {
  matchRepo: IMatchRepository;
  timerScheduler: IMatchTimerScheduler;
  intervalMs?: number;
  batchSize?: number;
  budgetMs?: number;
  runOnStart?: boolean;
  onMatchDisputed?: (event: MatchTimeoutPubSubEvent) => Promise<void> | void;
  onReconciled?: (result: DeadlineReconciliationResult) => void;
  onError?: (err: unknown) => void;
}

export class PeriodicDeadlineReconciler {
  private readonly matchRepo: IMatchRepository;
  private readonly timerScheduler: IMatchTimerScheduler;
  private readonly intervalMs: number;
  private readonly batchSize?: number;
  private readonly budgetMs?: number;
  private readonly runOnStart: boolean;
  private readonly onMatchDisputed?: (event: MatchTimeoutPubSubEvent) => Promise<void> | void;
  private readonly onReconciled?: (result: DeadlineReconciliationResult) => void;
  private readonly onError?: (err: unknown) => void;

  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<DeadlineReconciliationResult | null> | null = null;
  private stopped = false;

  constructor(options: PeriodicReconcilerOptions) {
    this.matchRepo = options.matchRepo;
    this.timerScheduler = options.timerScheduler;
    this.intervalMs = options.intervalMs ?? 30_000;
    this.batchSize = options.batchSize;
    this.budgetMs = options.budgetMs;
    this.runOnStart = options.runOnStart ?? true;
    this.onMatchDisputed = options.onMatchDisputed;
    this.onReconciled = options.onReconciled;
    this.onError = options.onError;
  }

  public start(): void {
    this.stopped = false;
    if (this.runOnStart) {
      void this.runOnce();
    }
    if (!this.timer) {
      this.timer = setInterval(() => {
        void this.runOnce();
      }, this.intervalMs);
    }
  }

  public async runOnce(): Promise<DeadlineReconciliationResult | null> {
    if (this.stopped || this.inFlight) {
      return null;
    }

    const task = (async () => {
      try {
        const result = await reconcileMissingDeadlines({
          matchRepo: this.matchRepo,
          timerScheduler: this.timerScheduler,
          batchSize: this.batchSize,
          budgetMs: this.budgetMs,
          onMatchDisputed: this.onMatchDisputed,
        });
        await this.matchRepo.autoCloseStaleDisputedMatches?.(15 * 60 * 1000).catch((err) => {
          console.error('[TimerWorker:DisputeAutoCloseError]', err);
        });
        console.log(
          `[TimerWorker:Reconciliation] scanned=${result.scanned} alreadyScheduled=${result.alreadyScheduled} scheduled=${result.scheduled} completedSkipped=${result.completedSkipped} failedActivationCleaned=${result.failedActivationCleaned} disputed=${result.disputed} rejected=${result.rejected} budgetExceeded=${result.budgetExceeded}`
        );
        this.onReconciled?.(result);
        return result;
      } catch (err) {
        console.error(
          '[TimerWorker:ReconciliationError] Infrastructure error during deadline reconciliation (worker remains active):',
          err instanceof Error ? err.message : String(err)
        );
        this.onError?.(err);
        return null;
      } finally {
        this.inFlight = null;
      }
    })();

    this.inFlight = task;
    return await task;
  }

  public isRunning(): boolean {
    return this.timer !== null && !this.stopped;
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
  }
}
