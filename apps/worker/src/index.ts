import { Redis } from 'ioredis';
import { loadEnv } from '@moxy-play/config';
import {
  PostgresMatchRepository,
  InMemoryMatchRepository,
  PostgresAuthSessionRepository,
  PostgresPlayerRepository,
  MATCH_EVENTS_CHANNEL,
  postgres,
} from '@moxy-play/shared';
import {
  createTimerQueue,
  createTimerWorker,
  createMatchTimeoutHandler,
  PeriodicDeadlineReconciler,
  BullMQWorkerTimerScheduler,
} from './queues/timers.js';
import { createReadyCheckWorker } from './queues/readyCheck.js';

async function main() {
  const env = loadEnv();
  console.log(`Starting Moxy Play BullMQ worker on environment: ${env.NODE_ENV}...`);

  if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
    throw new Error('PRODUCTION_DATABASE_REQUIRED: DATABASE_URL must be configured in production');
  }

  const matchRepo = env.DATABASE_URL
    ? new PostgresMatchRepository(env.DATABASE_URL)
    : new InMemoryMatchRepository();

  const redisPub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const timerQueue = createTimerQueue(env.REDIS_URL);
  const timerScheduler = new BullMQWorkerTimerScheduler(timerQueue);

  const handleMatchTimeout = createMatchTimeoutHandler({
    matchRepo,
    timerScheduler,
    onTimeoutApplied: async (event) => {
      await redisPub.publish(MATCH_EVENTS_CHANNEL, JSON.stringify(event));
    },
  });

  const timerWorker = createTimerWorker(handleMatchTimeout, env.REDIS_URL);

  timerWorker.on('completed', (job) => {
    console.log(`[TimerWorker] Job ${job.id} completed`);
  });

  // Startup & periodic deadline reconciliation: recover active matches with missing timer jobs
  const reconcileIntervalMs = Math.max(
    1000,
    Number(process.env.RECONCILE_INTERVAL_MS || 30_000) || 30_000
  );
  const reconcileBatchSize = Math.max(1, Number(process.env.RECONCILE_BATCH_SIZE || 100) || 100);
  const reconcileBudgetMs = Math.max(
    100,
    Number(process.env.RECONCILE_BUDGET_MS || 15_000) || 15_000
  );
  const reconciler = env.DATABASE_URL
    ? new PeriodicDeadlineReconciler({
        matchRepo,
        timerScheduler,
        intervalMs: reconcileIntervalMs,
        batchSize: reconcileBatchSize,
        budgetMs: reconcileBudgetMs,
        runOnStart: true,
        onMatchDisputed: async (event) => {
          await redisPub.publish(MATCH_EVENTS_CHANNEL, JSON.stringify(event)).catch((err) => {
            console.error('[TimerWorker:PubSubError] Failed to publish MATCH_DISPUTED:', err);
          });
        },
      })
    : null;
  reconciler?.start();

  const readyCheckWorker = createReadyCheckWorker(env.REDIS_URL, async (data, cancelled) => {
    console.log(
      `[ReadyCheckWorker] Resolved ready check for match=${data.matchId}, cancelled=${cancelled}`
    );
  });

  readyCheckWorker.on('completed', (job) => {
    console.log(`[ReadyCheckWorker] Job ${job.id} acknowledged`);
  });

  readyCheckWorker.on('failed', (job, err) => {
    console.error(`[ReadyCheckWorker] Job ${job?.id} failed:`, err);
  });

  const sessionPurgeSql = env.DATABASE_URL ? postgres(env.DATABASE_URL, { max: 2 }) : null;
  const authSessionRepo = sessionPurgeSql
    ? new PostgresAuthSessionRepository(sessionPurgeSql)
    : null;
  const playerPurgeRepo = sessionPurgeSql ? new PostgresPlayerRepository(sessionPurgeSql) : null;
  const sessionPurgeTimer = authSessionRepo
    ? setInterval(
        () => {
          void authSessionRepo.purgeExpiredAndRevokedSessions(7).catch((err) => {
            console.error('[SessionPurge] Failed to purge expired auth sessions:', err);
          });
          if (playerPurgeRepo) {
            void playerPurgeRepo.purgeExpiredDeletionPendingUsers().catch((err) => {
              console.error('[DeletionPurge] Failed to scrub expired DELETION_PENDING users:', err);
            });
          }
        },
        60 * 60 * 1000
      )
    : null;
  sessionPurgeTimer?.unref?.();

  const shutdown = async () => {
    console.log('Shutting down BullMQ workers...');
    if (sessionPurgeTimer) {
      clearInterval(sessionPurgeTimer);
    }
    if (reconciler) {
      await reconciler.stop();
    }
    await Promise.all([
      timerWorker.close(),
      readyCheckWorker.close(),
      timerQueue.close(),
      redisPub.quit().catch(() => {}),
      sessionPurgeSql ? sessionPurgeSql.end({ timeout: 2 }).catch(() => {}) : Promise.resolve(),
      matchRepo instanceof PostgresMatchRepository ? matchRepo.close() : Promise.resolve(),
    ]);
    process.exit(0);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((err) => {
    console.error('Fatal error starting worker:', err);
    process.exit(1);
  });
}
