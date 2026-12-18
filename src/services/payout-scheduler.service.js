import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { PayoutTransfer } from '../models/payout-transfer.model.js';
import { notify } from './notification.service.js';
import { preparePayout, refreshPendingBatch } from './payout.service.js';
import { reconcilePending, sendChunk } from './payout-send.service.js';
import {
  decideSend,
  DEFAULT_SCHEDULE,
  periodToPrepare,
  validateSchedule,
} from './payout-schedule.js';

const blockedNoticeAt = new Map();

export const scheduleFromEnv = () =>
  validateSchedule({
    prepareDay: env.PAYOUT_PREPARE_DAY,
    auditFromDay: env.PAYOUT_AUDIT_FROM_DAY,
    auditToDay: env.PAYOUT_AUDIT_TO_DAY,
    payoutDay: env.PAYOUT_DAY,
    payoutHour: env.PAYOUT_HOUR,
    batchSize: env.PAYOUT_BATCH_SIZE,
    intervalSeconds: env.PAYOUT_BATCH_INTERVAL_SECONDS,
  });

const LEASE_SECONDS = 90;
let lastPrepareTry = 0;

/** Only one runner may work on a batch at a time (two servers, or a cron ping during a tick). */
async function takeLease(batchId, now) {
  const claimed = await PayoutBatch.findOneAndUpdate(
    {
      _id: batchId,
      status: 'approved',
      $or: [{ 'sending.leaseUntil': null }, { 'sending.leaseUntil': { $lt: now } }],
    },
    { $set: { 'sending.leaseUntil': new Date(now.getTime() + LEASE_SECONDS * 1000) } },
    { new: true },
  );
  return claimed;
}

/** Step 1: on/after the 1st, make sure last month's list exists. Never approves anything. */
async function autoPrepare(now, config, log) {
  const period = periodToPrepare(now, config);
  if (!period) return null;
  if (now.getTime() - lastPrepareTry < 60 * 60 * 1000) return null; // at most hourly
  if (await PayoutBatch.exists({ period, status: { $in: ['pending', 'approved'] } })) return null;
  lastPrepareTry = now.getTime();
  try {
    const batch = await preparePayout({ period }, null);
    await notify({
      permissions: ['payout:approve'],
      message: `The payout list for ${period} is ready. Please audit it between the ${config.auditFromDay}th and ${config.auditToDay}th and approve it. Nothing is sent without your approval.`,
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
 * Returns a small description of what it did, for logs and tests.
 */
export async function tick(now = new Date(), config = scheduleFromEnv()) {
  const log = createLogger();
  if (mongoose.connection.readyState !== 1) return { skipped: 'DATABASE_UNAVAILABLE' };
  const done = { prepared: null, refreshed: [], sent: [], reconciled: 0 };

  done.prepared = await autoPrepare(now, config, log);

  for (const pending of await PayoutBatch.find({ status: 'pending' }).select('_id period')) {
    if (await refreshPendingBatch(pending._id)) done.refreshed.push(pending.period);
  }

  const candidates = await PayoutBatch.find({
    status: 'approved',
    'sending.completedAt': null,
  }).select('_id period status sending');
  const all = candidates;

  for (const candidate of all) {
    // The approval rule is checked here AND again inside sendChunk, from a fresh read of the database.
    const decision = decideSend({ batch: candidate, now, config });
    if (decision.action !== 'send') continue;
    const batch = await takeLease(candidate._id, now);
    if (!batch) continue;
    try {
      const result = await sendChunk(batch._id, { size: decision.size, actor: null });
      const update = { 'sending.lastChunkAt': new Date(), 'sending.leaseUntil': null };
      if (!batch.sending?.startedAt) update['sending.startedAt'] = new Date();
      if (result.attempted === 0 && result.remaining === 0) {
        update['sending.completedAt'] = new Date();
        update['sending.requestedAt'] = null;
      }
      await PayoutBatch.updateOne({ _id: batch._id, status: 'approved' }, { $set: update });
      done.sent.push({ period: batch.period, ...result });
      if (result.blocked) {
        // Tell the Accountant General, at most once an hour per payout, that the balance is short.
        const last = blockedNoticeAt.get(String(batch._id)) ?? 0;
        if (now.getTime() - last > 60 * 60 * 1000) {
          blockedNoticeAt.set(String(batch._id), now.getTime());
          await notify({
            permissions: ['payout:approve'],
            message: `Payout for ${batch.period} is waiting. ${result.blocked}`,
            link: '/payouts',
          });
        }
      }
      if (update['sending.completedAt']) {
        const stats = await PayoutTransfer.aggregate([
          { $match: { batch: batch._id } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]);
        const by = Object.fromEntries(stats.map((row) => [row._id, row.n]));
        const problems = (by.failed ?? 0) + (by.reversed ?? 0) + result.skippedNoBank;
        await notify({
          permissions: ['payout:approve'],
          message: `Payout for ${batch.period}: all groups have been sent. ${by.success ?? 0} paid, ${by.pending ?? 0} waiting for the bank${problems ? `, ${problems} need attention (see Failed transfers)` : ''}.`,
          link: problems ? '/payouts/problems' : '/payouts',
        });
      }
    } catch (error) {
      await PayoutBatch.updateOne({ _id: batch._id }, { $set: { 'sending.leaseUntil': null } });
      log.error(
        { err: { message: error.message, code: error.code } },
        'Scheduled payout send stopped',
      );
    }
  }

  try {
    done.reconciled = (await reconcilePending()).checked;
  } catch (error) {
    log.error({ err: { message: error.message } }, 'Checking pending transfers failed');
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
