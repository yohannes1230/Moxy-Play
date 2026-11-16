import { loadEnv } from '@moxy-play/config';
import { createTimerWorker, type TimerJobData } from './queues/timers.js';

async function main() {
  const env = loadEnv();
  console.log(`Starting Moxy Play BullMQ worker on environment: ${env.NODE_ENV}...`);

  /**
   * Stage 2 Worker Setup:
   * Queue infrastructure and schema validation are active.
   * Authoritative timeout resolution (verifying match version in Redis before committing
   * pure reducer timeout actions) is scheduled for implementation in Stages 4 & 5.
   */
  const timerWorker = createTimerWorker(async (jobData: TimerJobData) => {
    // In Stage 2 scaffolding, authoritative timeout reduction is not yet wired to a live engine.
    // Reject rather than silently acknowledging unhandled timer jobs.
    const message = `[TimerWorker:Scaffolding] Received timer expiration for match=${jobData.matchId}, deadlineId=${jobData.deadlineId}. Authoritative timeout resolution is not yet active in Stage 2 foundation.`;
    console.warn(message);
    throw new Error(message);
  });

  timerWorker.on('completed', (job) => {
    console.log(`[TimerWorker] Job ${job.id} acknowledged`);
  });

  timerWorker.on('failed', (job, err) => {
    console.error(`[TimerWorker] Job ${job?.id} failed:`, err);
  });

  const shutdown = async () => {
    console.log('Shutting down BullMQ worker...');
    await timerWorker.close();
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
