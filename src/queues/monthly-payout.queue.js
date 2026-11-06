import { Queue } from 'bullmq';
import { getRedisConnection } from '../config/redis.js';

export const MONTHLY_PAYOUT_QUEUE = 'monthly-payouts';
const connection = getRedisConnection();

export const monthlyPayoutQueue = connection
  ? new Queue(MONTHLY_PAYOUT_QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: 100,
        removeOnFail: false,
      },
    })
  : null;

export async function scheduleMonthlyPayoutPlaceholder() {
  if (!monthlyPayoutQueue)
    throw new Error('Monthly payout queue is unavailable: configure REDIS_URL.');
  return monthlyPayoutQueue.upsertJobScheduler(
    'monthly-approved-payouts',
    { pattern: '0 9 8 * *' },
    {
      name: 'process-approved-monthly-payouts',
      data: { placeholder: true },
    },
  );
}
