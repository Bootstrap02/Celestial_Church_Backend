import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { LIVE_STATUSES } from './disbursement.js';
import { notify } from './notification.service.js';
import { preparePayout, refreshPendingBatch } from './payout.service.js';
import {
  DEFAULT_SCHEDULE,
  periodToPrepare,
  validateSchedule,
} from './payout-schedule.js';

export const scheduleFromEnv = () =>
  validateSchedule({
    prepareDay: env.PAYOUT_PREPARE_DAY,
    auditFromDay: env.PAYOUT_AUDIT_FROM_DAY,
    auditToDay: env.PAYOUT_AUDIT_TO_DAY,
    payoutDay: env.PAYOUT_DAY,
    payoutHour: env.PAYOUT_HOUR,
  });

let lastPrepareTry = 0;

/** Step 1: on/after the 1st, make sure last month's list exists. Never approves anything. */
async function autoPrepare(now, config, log) {
  const period = periodToPrepare(now, config);
  if (!period) return null;
  if (now.getTime() - lastPrepareTry < 60 * 60 * 1000) return null; // at most hourly
  if (await PayoutBatch.exists({ period, status: { $in: LIVE_STATUSES } })) return null;
  lastPrepareTry = now.getTime();
  try {
    const batch = await preparePayout({ period }, null);
    await notify({
      permissions: ['payout:approve'],
      message: `The payout list for ${period} is ready. Please audit it between the ${config.auditFromDay}th and ${config.auditToDay}th and approve it. It then goes to the Director of Admin and the Pastor. Money moves only after all three approve.`,
      link: '/payouts',
    });
    log.info({ period }, 'Payout list prepared automatically');
    return batch.id;
  } catch (error) {
    if (error.code === 'NOTHING_TO_PAY') return null;
    log.error(
      { err: { message: error.message, code: error.code } },
      'Automatic payout preparation failed',
    );
    return null;
  }
}

/**
 * One pass of the scheduler. Safe to call as often as you like (every minute, or from a cron ping).
 * It only prepares and refreshes lists and sends reminders. It never moves money.
 * Returns a small description of what it did, for logs and tests.
 */
export async function tick(now = new Date(), config = scheduleFromEnv()) {
  const log = createLogger();
  if (mongoose.connection.readyState !== 1) return { skipped: 'DATABASE_UNAVAILABLE' };
  const done = { prepared: null, refreshed: [] };

  done.prepared = await autoPrepare(now, config, log);

  // A list still waiting for the first approval is kept current (late history entries, corrections).
  for (const pending of await PayoutBatch.find({ status: 'pending' }).select('_id period')) {
    if (await refreshPendingBatch(pending._id)) done.refreshed.push(pending.period);
  }
  return done;
}

let timer = null;
let running = false;

/** Starts the once-a-minute check inside the API server. */
export function startScheduler() {
  if (timer) return;
  const log = createLogger();
  const config = scheduleFromEnv();
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick(new Date(), config);
    } catch (error) {
      log.error({ err: { message: error.message } }, 'Scheduler tick failed');
    } finally {
      running = false;
    }
  }, 60 * 1000);
  timer.unref();
  log.info({ config }, 'Payout scheduler started');
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

export { DEFAULT_SCHEDULE };
