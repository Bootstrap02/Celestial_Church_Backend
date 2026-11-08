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

async function view(batch) {
  const ids = [
    ...batch.lines.map((line) => line.person),
    ...batch.warnings.map((warning) => warning.person),
  ];
  const people = await Person.find({ _id: { $in: ids } })
    .select('firstName lastName fullName')
    .lean();
  const nameOf = new Map(
    people.map((p) => [String(p._id), p.fullName || `${p.firstName} ${p.lastName}`]),
  );
  return {
    id: String(batch._id),
    period: batch.period,
    status: batch.status,
    lines: batch.lines.map((line) => ({
      personId: String(line.person),
      name: nameOf.get(String(line.person)) ?? 'Unknown',
      earnedKobo: line.earnedKobo,
      payments: line.payments,
    })),
    totalKobo: batch.totalKobo,
    receivedKobo: batch.receivedKobo,
    centralKobo: batch.centralKobo,
    warnings: batch.warnings.map((warning) => ({
      personId: String(warning.person),
      name: nameOf.get(String(warning.person)) ?? 'Unknown',
      earnedKobo: warning.earnedKobo,
    })),
    preparedBy: String(batch.preparedBy),
    decidedBy: batch.decidedBy ? String(batch.decidedBy) : null,
    decidedAt: batch.decidedAt ? new Date(batch.decidedAt).toISOString() : null,
    decisionNote: batch.decisionNote,
    createdAt: batch.createdAt ? new Date(batch.createdAt).toISOString() : null,
  };
}

export async function listPayouts() {
  ensureDatabaseReady();
  const batches = await PayoutBatch.find({}).sort({ period: -1, createdAt: -1 }).limit(100);
  return Promise.all(batches.map(view));
}

/** Builds the list for a finished month. It waits for the Accountant General; nothing is sent. */
export async function preparePayout({ period }, actor) {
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
      preparedBy: actor.id,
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
