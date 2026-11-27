import { Queue } from 'bullmq';
import type {
  FailedTimerJobInfo,
  IMatchTimerScheduler,
  MatchTimerScheduleInput,
  TimerJobStatus,
} from '@moxy-play/shared';
import { loadEnv } from '@moxy-play/config';

export const MATCH_TIMER_QUEUE_NAME = 'match-timers';

export const DEFAULT_TIMER_JOB_ATTEMPTS = 5;
export const DEFAULT_TIMER_BACKOFF_DELAY_MS = 1000;

export interface MatchTimerJobPayload {
  matchId: string;
  deadlineId: string;
  turnVersion: number;
  targetPlayerId?: string;
  policy: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
}

export interface TimerSchedulerOptions {
  attempts?: number;
  backoffDelayMs?: number;
}

export function buildTimerJobId(matchId: string, deadlineId: string, turnVersion: number): string {
  return `timer_${matchId}_${deadlineId}_${turnVersion}`;
}

export class BullMQMatchTimerScheduler implements IMatchTimerScheduler {
  private readonly queue: Queue<MatchTimerJobPayload>;
  private readonly attempts: number;
  private readonly backoffDelayMs: number;

  constructor(
    redisUrlOrQueue?: string | Queue<MatchTimerJobPayload>,
    options: TimerSchedulerOptions = {}
  ) {
    this.attempts = options.attempts ?? DEFAULT_TIMER_JOB_ATTEMPTS;
    this.backoffDelayMs = options.backoffDelayMs ?? DEFAULT_TIMER_BACKOFF_DELAY_MS;

    if (redisUrlOrQueue && typeof redisUrlOrQueue !== 'string') {
      this.queue = redisUrlOrQueue;
    } else {
      const urlStr = redisUrlOrQueue || loadEnv().REDIS_URL;
      const parsed = new URL(urlStr);
      this.queue = new Queue<MatchTimerJobPayload>(MATCH_TIMER_QUEUE_NAME, {
        connection: {
          host: parsed.hostname,
          port: parseInt(parsed.port || '6379', 10),
          password: parsed.password || undefined,
        },
        defaultJobOptions: {
          attempts: this.attempts,
          backoff: { type: 'exponential', delay: this.backoffDelayMs },
          removeOnComplete: true,
          removeOnFail: false,
        },
      });
    }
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
      await job.remove().catch(() => {
        // Ignore if already active/completed
      });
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
    return {
      reason: job.failedReason || 'UNKNOWN_FAILURE',
      attemptsMade: job.attemptsMade,
    };
  }

  public async close(): Promise<void> {
    await this.queue.close();
  }
}
