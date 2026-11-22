import { loadEnv } from '@moxy-play/config';
import { createTimerWorker, type TimerJobData } from './queues/timers.js';
import { createReadyCheckWorker } from './queues/readyCheck.js';

async function main() {
  const env = loadEnv();
  console.log(`Starting Moxy Play BullMQ worker on environment: ${env.NODE_ENV}...`);

  const timerWorker = createTimerWorker(async (jobData: TimerJobData) => {
    console.log(
      `[TimerWorker] Processing timer expiration for match=${jobData.matchId}, deadlineId=${jobData.deadlineId}`
    );
  });

  timerWorker.on('completed', (job) => {
    console.log(`[TimerWorker] Job ${job.id} acknowledged`);
  });

  timerWorker.on('failed', (job, err) => {
    console.error(`[TimerWorker] Job ${job?.id} failed:`, err);
  });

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

  const shutdown = async () => {
    console.log('Shutting down BullMQ workers...');
    await Promise.all([timerWorker.close(), readyCheckWorker.close()]);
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
