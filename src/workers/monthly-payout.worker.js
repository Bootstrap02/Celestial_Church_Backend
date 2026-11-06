import { Worker } from 'bullmq';
import { getRedisConnection } from '../config/redis.js';
import { createLogger } from '../config/logger.js';
import {
  MONTHLY_PAYOUT_QUEUE,
  scheduleMonthlyPayoutPlaceholder,
} from '../queues/monthly-payout.queue.js';
import { processMonthlyPayoutPlaceholder } from '../jobs/monthly-payout.job.js';

const logger = createLogger();
let worker;

export async function startMonthlyPayoutWorker() {
  const connection = getRedisConnection();
  if (!connection)
    throw new Error('Cannot start monthly payout worker: REDIS_URL is not configured.');

  await scheduleMonthlyPayoutPlaceholder();
  worker = new Worker(
    MONTHLY_PAYOUT_QUEUE,
    async (job) => {
      logger.info({ jobId: job.id, jobName: job.name }, 'Monthly payout placeholder job received');
      return processMonthlyPayoutPlaceholder();
    },
    { connection },
  );
  worker.on('failed', (job, error) => {
    logger.error({ jobId: job?.id, err: error }, 'Monthly payout placeholder job failed');
  });
  worker.on('error', (error) => logger.error({ err: error }, 'Monthly payout worker error'));
  logger.info('Monthly payout placeholder worker started');
}

export async function stopMonthlyPayoutWorker() {
  await worker?.close();
  worker = undefined;
}
