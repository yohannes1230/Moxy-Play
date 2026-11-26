import { Queue } from 'bullmq';
import type { IMatchTimerScheduler, MatchTimerScheduleInput } from '@moxy-play/shared';
import { loadEnv } from '@moxy-play/config';

export const MATCH_TIMER_QUEUE_NAME = 'match-timers';

export interface MatchTimerJobPayload {
  matchId: string;
  deadlineId: string;
  turnVersion: number;
  targetPlayerId?: string;
  policy: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
}

export function buildTimerJobId(matchId: string, deadlineId: string, turnVersion: number): string {
  return `timer_${matchId}_${deadlineId}_${turnVersion}`;
}

export class BullMQMatchTimerScheduler implements IMatchTimerScheduler {
  private readonly queue: Queue<MatchTimerJobPayload>;

  constructor(redisUrlOrQueue?: string | Queue<MatchTimerJobPayload>) {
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
      });
    }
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

  public async close(): Promise<void> {
    await this.queue.close();
  }
}
