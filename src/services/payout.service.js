import { mongoose } from '../config/database.js';
import { Payment } from '../models/payment.model.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { Person } from '../models/person.model.js';
import {
  assertCanDecide,
  assertPeriodClosed,
  computePayout,
  diffLines,
  fingerprint,
  PayoutError,
} from './payout.js';
import { periodOf } from './payment-record.js';
import { DEFAULT_SCHEDULE, stageOf, timetableFor } from './payout-schedule.js';
import { PayoutTransfer } from '../models/payout-transfer.model.js';

function fail(message, code, status) {
  return new PayoutError(message, code, status);
}

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

/** The month's payments in the plain shape payout.js expects. */
async function loadPaymentsFor(period) {
  const rows = await Payment.find({ period }).lean();
  return rows.map((row) => ({
    period: row.period,
    amountKobo: row.amountKobo,
    centralKobo: row.centralKobo,
    lines: row.lines.map((line) => ({
      key: line.key,
      beneficiaryId: line.beneficiary ? String(line.beneficiary) : null,
      shareKobo: line.shareKobo,
    })),
  }));
}

export async function view(batch, { config = DEFAULT_SCHEDULE, now = new Date() } = {}) {
  const ids = [
    ...batch.lines.map((line) => line.person),
    ...batch.warnings.map((warning) => warning.person),
  ];
  const people = await Person.find({ _id: { $in: ids } })
    .select(
      'firstName lastName fullName bankAccount.last4 bankAccount.bankName bankAccount.confirmedAt',
    )
    .lean();
  const byId = new Map(people.map((p) => [String(p._id), p]));
  const nameOf = (id) =>
    byId.get(String(id))?.fullName ||
    (byId.get(String(id))
      ? `${byId.get(String(id)).firstName} ${byId.get(String(id)).lastName}`
      : 'Unknown');
  const bankOf = (id) => {
    const bank = byId.get(String(id))?.bankAccount;
    if (!bank?.last4) return 'missing';
    return bank.confirmedAt ? 'confirmed' : 'unconfirmed';
  };
  const table = timetableFor(batch.period, config);
  return {
    id: String(batch._id),
    period: batch.period,
    status: batch.status,
    lines: batch.lines.map((line) => ({
      personId: String(line.person),
      name: nameOf(line.person),
      earnedKobo: line.earnedKobo,
      payments: line.payments,
      bank: bankOf(line.person),
    })),
    totalKobo: batch.totalKobo,
    receivedKobo: batch.receivedKobo,
    centralKobo: batch.centralKobo,
    warnings: batch.warnings.map((warning) => ({
      personId: String(warning.person),
      name: nameOf(warning.person),
      earnedKobo: warning.earnedKobo,
    })),
    preparedBy: batch.preparedBy ? String(batch.preparedBy) : null,
    automatic: Boolean(batch.automatic),
    refreshedAt: batch.refreshedAt ? new Date(batch.refreshedAt).toISOString() : null,
    decidedBy: batch.decidedBy ? String(batch.decidedBy) : null,
    decidedAt: batch.decidedAt ? new Date(batch.decidedAt).toISOString() : null,
    decisionNote: batch.decisionNote,
    createdAt: batch.createdAt ? new Date(batch.createdAt).toISOString() : null,
    dueAt: table.dueAt.toISOString(),
    stage: stageOf({ period: batch.period, batch, now, config }),
    sending: {
      requestedAt: batch.sending?.requestedAt
        ? new Date(batch.sending.requestedAt).toISOString()
        : null,
      startedAt: batch.sending?.startedAt ? new Date(batch.sending.startedAt).toISOString() : null,
      completedAt: batch.sending?.completedAt
        ? new Date(batch.sending.completedAt).toISOString()
        : null,
    },
  };
}

export async function listPayouts() {
  ensureDatabaseReady();
  const batches = await PayoutBatch.find({}).sort({ period: -1, createdAt: -1 }).limit(100);
  return Promise.all(batches.map(view));
}

/** Builds the list for a finished month. It waits for the Accountant General; nothing is sent. */
export async function preparePayout({ period }, actor = null) {
  ensureDatabaseReady();
  assertPeriodClosed(period, periodOf(new Date()));
  const computed = computePayout(await loadPaymentsFor(period), period);
  if (computed.lines.length === 0)
    throw fail(
      'Nobody earned anything in that month, so there is nothing to pay.',
      'NOTHING_TO_PAY',
      409,
    );
  try {
    const batch = await PayoutBatch.create({
      period,
      lines: computed.lines.map((line) => ({
        person: line.personId,
        earnedKobo: line.earnedKobo,
        payments: line.payments,
      })),
      totalKobo: computed.totalKobo,
      receivedKobo: computed.receivedKobo,
      centralKobo: computed.centralKobo,
      warnings: computed.warnings.map((warning) => ({
        person: warning.personId,
        earnedKobo: warning.earnedKobo,
      })),
      fingerprint: fingerprint(computed.lines),
      preparedBy: actor?.id ?? null,
      automatic: !actor,
    });
    return view(batch);
  } catch (error) {
    if (error.code === 11000)
      throw fail('A payout for that month already exists.', 'PAYOUT_EXISTS', 409);
    throw error;
  }
}

/**
 * Approve or reject. Approval re-checks the payments: if anything changed since the list was
 * prepared (a late payment, a reversal), it is refused and the list must be prepared again, so the
 * Accountant General only ever approves figures that are still true.
 */
export async function decidePayout(batchId, { decision, note = '' }, actor) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  assertCanDecide(batch);

  if (decision === 'approve') {
    const current = computePayout(await loadPaymentsFor(batch.period), batch.period);
    if (fingerprint(current.lines) !== batch.fingerprint) {
      const error = fail(
        'Payments for this month have changed since the list was prepared. Reject it and prepare it again.',
        'PAYOUT_STALE',
        409,
      );
      error.details = diffLines(
        batch.lines.map((line) => ({ personId: String(line.person), earnedKobo: line.earnedKobo })),
        current.lines,
      );
      throw error;
    }
  }
  const claimed = await PayoutBatch.findOneAndUpdate(
    { _id: batch._id, status: 'pending' },
    {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionNote: String(note).trim(),
    },
    { new: true },
  );
  if (!claimed) throw fail('This payout has already been decided.', 'ALREADY_DECIDED', 409);
  return view(claimed);
}

/**
 * While a list is still waiting for the Accountant General, keep it current: late history entries
 * and corrections change the figures, and he should audit the real ones. Never touches a list that
 * has been decided, so what he approved is exactly what is later sent.
 * @returns {boolean} whether the list changed
 */
export async function refreshPendingBatch(batchId) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch || batch.status !== 'pending') return false;
  const computed = computePayout(await loadPaymentsFor(batch.period), batch.period);
  if (fingerprint(computed.lines) === batch.fingerprint) return false;
  const updated = await PayoutBatch.findOneAndUpdate(
    { _id: batch._id, status: 'pending' }, // lost the race to an approval: leave it alone
    {
      lines: computed.lines.map((line) => ({
        person: line.personId,
        earnedKobo: line.earnedKobo,
        payments: line.payments,
      })),
      totalKobo: computed.totalKobo,
      receivedKobo: computed.receivedKobo,
      centralKobo: computed.centralKobo,
      warnings: computed.warnings.map((warning) => ({
        person: warning.personId,
        earnedKobo: warning.earnedKobo,
      })),
      fingerprint: fingerprint(computed.lines),
      refreshedAt: new Date(),
    },
    { new: true },
  );
  return Boolean(updated);
}

/** The screen's timetable: this month's payout and where it stands. */
export async function getSchedule({
  config = DEFAULT_SCHEDULE,
  now = new Date(),
  sendingEnabled,
  mode,
} = {}) {
  ensureDatabaseReady();
  const batches = await PayoutBatch.find({ status: { $in: ['pending', 'approved'] } })
    .sort({ period: -1 })
    .limit(3);
  const items = [];
  for (const batch of batches) {
    const counts = await PayoutTransfer.aggregate([
      { $match: { batch: batch._id } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]);
    const by = Object.fromEntries(counts.map((row) => [row._id, row.n]));
    items.push({
      ...(await view(batch, { config, now })),
      progress: {
        total: batch.lines.length,
        success: by.success ?? 0,
        pending: by.pending ?? 0,
        failed: (by.failed ?? 0) + (by.reversed ?? 0),
      },
    });
  }
  return { config, now: now.toISOString(), mode, sendingEnabled, items };
}
