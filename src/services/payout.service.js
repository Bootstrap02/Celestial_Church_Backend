import { mongoose } from '../config/database.js';
import { Payment } from '../models/payment.model.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { Person } from '../models/person.model.js';
import { env } from '../config/env.js';
import { getCloudinaryStatus, uploadReceipt } from '../integrations/cloudinary/index.js';
import {
  assertPeriodClosed,
  computePayout,
  diffLines,
  fingerprint,
  PayoutError,
} from './payout.js';
import {
  APPROVAL_STEPS,
  approvalProgress,
  assertBankListReleased,
  assertCanConfirmBank,
  assertCanDecideStep,
  assertCanMarkSent,
  buildBankList,
  statusAfterApproval,
  validateBankConfirmation,
  waitingFor,
} from './disbursement.js';
import { buildBankLetterPdf, buildBankListXlsx } from './bank-letter.js';
import { parseReceiptImage } from './levy.js';
import { periodOf } from './payment-record.js';
import { DEFAULT_SCHEDULE, stageOf, timetableFor } from './payout-schedule.js';
import { notify } from './notification.service.js';
import { centralAccount } from './remittance.service.js';

function fail(message, code, status) {
  return new PayoutError(message, code, status);
}

const iso = (date) => (date ? new Date(date).toISOString() : null);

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
    waitingFor: waitingFor(batch.status),
    approvals: approvalProgress(batch),
    bankLetterReady: ['approved', 'sent-to-bank', 'paid'].includes(batch.status),
    bank: {
      sentAt: iso(batch.bank?.sentAt),
      sentByName: batch.bank?.sentByName ?? '',
      sentNote: batch.bank?.sentNote ?? '',
      confirmedAt: iso(batch.bank?.confirmedAt),
      confirmedByName: batch.bank?.confirmedByName ?? '',
      paidOn: batch.bank?.paidOn ?? '',
      reference: batch.bank?.reference ?? '',
      receiptUrl: batch.bank?.receiptUrl ?? '',
      note: batch.bank?.note ?? '',
      listedCount: batch.bank?.listedCount ?? 0,
      listedKobo: batch.bank?.listedKobo ?? 0,
    },
  };
}

export async function listPayouts() {
  ensureDatabaseReady();
  const batches = await PayoutBatch.find({}).sort({ period: -1, createdAt: -1 }).limit(100);
  return Promise.all(batches.map(view));
}

/** Builds the list for a finished month. It waits for the Accountant General's approval first. */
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

const nameOfAccount = async (actor) => {
  const person = actor.personId
    ? await Person.findById(actor.personId).select('firstName lastName').lean()
    : null;
  return person ? `${person.firstName} ${person.lastName}` : (actor.email ?? 'Approver');
};

/**
 * Approve or reject, one step of the chain at a time (Accountant General, Director of Admin, Pastor).
 * Every approval re-checks the payments: if anything changed since the list was prepared (a late
 * payment, a reversal) it is refused and the list must be prepared again, so each approver only ever
 * approves figures that are still true. Approving never moves money.
 */
export async function decidePayout(batchId, { decision, note = '' }, actor) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  const step = assertCanDecideStep({ batch, actor });
  const text = String(note).trim();
  if (decision === 'reject' && !text)
    throw fail('Say why you are rejecting this list.', 'NOTE_REQUIRED', 400);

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
  const byName = await nameOfAccount(actor);
  const update =
    decision === 'approve'
      ? {
          $set: { status: statusAfterApproval(step) },
          $push: { approvals: { step: step.key, by: actor.id, byName, at: new Date(), note: text } },
        }
      : {
          $set: {
            status: 'rejected',
            decidedBy: actor.id,
            decidedAt: new Date(),
            decisionNote: `${step.label}: ${text}`,
          },
        };
  const claimed = await PayoutBatch.findOneAndUpdate(
    { _id: batch._id, status: batch.status },
    update,
    { new: true },
  );
  if (!claimed) throw fail('This payout has already been decided.', 'ALREADY_DECIDED', 409);
  await tellNextPeople(claimed, step, byName, decision, text);
  return view(claimed);
}

/** Tells whoever must act next (or, after a rejection or the last approval, the Accountant General). */
async function tellNextPeople(batch, step, byName, decision, note) {
  if (decision === 'reject') {
    await notify({
      permissions: ['payout:approve'],
      message: `The payout list for ${batch.period} was rejected by ${byName} (${step.label}): ${note}`,
      link: '/payouts',
      email: true,
      subject: `Payout list for ${batch.period} rejected`,
    });
    return;
  }
  const next = APPROVAL_STEPS.find((item) => item.status === batch.status);
  if (next)
    await notify({
      permissions: [next.permission],
      message: `The payout list for ${batch.period} is waiting for your approval (${byName} has approved it as ${step.label}).`,
      link: '/payouts',
      email: true,
      subject: `Payout list for ${batch.period} needs your approval`,
    });
  else
    await notify({
      permissions: ['payout:send'],
      message: `The payout list for ${batch.period} has all three approvals. You can now download the bank letter and list.`,
      link: '/payouts',
      email: true,
      subject: `Payout for ${batch.period} approved: bank letter ready`,
    });
}

/**
 * Everything the bank letter and list need, read fresh: the people with checked bank details go in,
 * the others are reported separately. Only released after the third approval.
 */
export async function loadBankList(batchId) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  assertBankListReleased(batch);
  const people = await Person.find({ _id: { $in: batch.lines.map((line) => line.person) } })
    .select('+bankAccount.accountNumber firstName lastName middleName')
    .lean();
  const byId = new Map(people.map((person) => [String(person._id), person]));
  const lines = batch.lines.map((line) => {
    const person = byId.get(String(line.person));
    const bank = person?.bankAccount;
    return {
      personId: String(line.person),
      name: person ? [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ') : 'Unknown',
      earnedKobo: line.earnedKobo,
      bank: bank?.accountNumber
        ? {
            bankName: bank.bankName,
            accountName: bank.accountName,
            accountNumber: bank.accountNumber,
            confirmed: Boolean(bank.confirmedAt),
          }
        : null,
    };
  });
  return { batch, list: buildBankList(lines) };
}

const letterData = ({ batch, list }) => ({
  period: batch.period,
  list,
  account: centralAccount(),
  addressee: env.BANK_LETTER_ADDRESSEE,
  preparedAt: new Date().toISOString(),
  approvals: approvalProgress(batch).filter((entry) => entry.state === 'done'),
});

/** The bank letter (PDF) for an approved list. */
export async function bankLetterPdf(batchId) {
  const data = await loadBankList(batchId);
  if (data.list.rows.length === 0)
    throw fail('Nobody on this list has checked bank details yet, so there is nothing to send to the bank.', 'NO_BANK_DETAILS', 409);
  return { period: data.batch.period, bytes: buildBankLetterPdf(letterData(data)) };
}

/** The same list as Excel, for banks that take an uploaded file. */
export async function bankListXlsx(batchId) {
  const data = await loadBankList(batchId);
  if (data.list.rows.length === 0)
    throw fail('Nobody on this list has checked bank details yet, so there is nothing to send to the bank.', 'NO_BANK_DETAILS', 409);
  return { period: data.batch.period, bytes: buildBankListXlsx(letterData(data)) };
}

/** Who is on the letter and who is not (the screen shows this before anyone downloads it). */
export async function bankListSummary(batchId) {
  const { list } = await loadBankList(batchId);
  return {
    count: list.rows.length,
    totalKobo: list.totalKobo,
    excluded: list.excluded,
    excludedKobo: list.excludedKobo,
  };
}

/** The letter and list were taken to the bank. */
export async function markSentToBank(batchId, { note = '' } = {}, actor) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  assertCanMarkSent(batch);
  const { list } = await loadBankList(batchId);
  if (list.rows.length === 0)
    throw fail('There is nobody with checked bank details on this list.', 'NO_BANK_DETAILS', 409);
  const claimed = await PayoutBatch.findOneAndUpdate(
    { _id: batch._id, status: 'approved' },
    {
      $set: {
        status: 'sent-to-bank',
        'bank.sentAt': new Date(),
        'bank.sentBy': actor.id,
        'bank.sentByName': await nameOfAccount(actor),
        'bank.sentNote': String(note).trim().slice(0, 500),
        'bank.listedCount': list.rows.length,
        'bank.listedKobo': list.totalKobo,
      },
    },
    { new: true },
  );
  if (!claimed) throw fail('This list has already been marked as sent.', 'ALREADY_SENT', 409);
  return view(claimed);
}

/** The bank has paid and replied: record its reference or receipt. Closes the month. */
export async function confirmBankPayment(batchId, input, actor) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  assertCanConfirmBank(batch);
  const clean = validateBankConfirmation(input, { hasReceiptImage: Boolean(input?.receiptImage) });
  let receiptUrl = '';
  if (input?.receiptImage) {
    parseReceiptImage(input.receiptImage);
    if (getCloudinaryStatus() !== 'enabled')
      throw fail('Picture upload is not set up on the server yet. Type the bank reference instead.', 'UPLOAD_UNAVAILABLE', 503);
    try {
      receiptUrl = (await uploadReceipt(input.receiptImage, { folder: 'bank-confirmations' })).secure_url;
    } catch {
      throw fail('The picture could not be uploaded. Try again, or type the bank reference.', 'UPLOAD_FAILED', 502);
    }
  }
  const claimed = await PayoutBatch.findOneAndUpdate(
    { _id: batch._id, status: 'sent-to-bank' },
    {
      $set: {
        status: 'paid',
        'bank.confirmedAt': new Date(),
        'bank.confirmedBy': actor.id,
        'bank.confirmedByName': await nameOfAccount(actor),
        'bank.paidOn': clean.paidOn,
        'bank.reference': clean.bankReference,
        'bank.receiptUrl': receiptUrl,
        'bank.note': clean.note,
      },
    },
    { new: true },
  );
  if (!claimed) throw fail('The bank payment has already been recorded.', 'ALREADY_PAID', 409);
  await notify({
    permissions: ['payout:approve-director', 'payout:approve-pastor'],
    message: `The bank has paid the ${claimed.period} list (${claimed.bank.listedCount} people). Reference: ${clean.bankReference || 'see the receipt'}.`,
    link: '/payouts',
  });
  return view(claimed);
}

/** The Accountant General checks a person's bank details before the first payout to them. */
export async function confirmBankAccount(personId, actor) {
  ensureDatabaseReady();
  if (!mongoose.isValidObjectId(personId)) throw fail('Person not found.', 'NOT_FOUND', 404);
  const person = await Person.findOneAndUpdate(
    { _id: personId, 'bankAccount.last4': { $exists: true, $ne: null } },
    { $set: { 'bankAccount.confirmedAt': new Date(), 'bankAccount.confirmedBy': actor.id } },
    { new: true },
  );
  if (!person) throw fail('That person has no bank details to confirm.', 'NO_BANK_ACCOUNT', 409);
  return { personId: String(person._id), confirmed: true };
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
export async function getSchedule({ config = DEFAULT_SCHEDULE, now = new Date() } = {}) {
  ensureDatabaseReady();
  const batches = await PayoutBatch.find({ status: { $ne: 'rejected' } })
    .sort({ period: -1 })
    .limit(3);
  const items = [];
  for (const batch of batches) items.push(await view(batch, { config, now }));
  return { config, now: now.toISOString(), account: centralAccount(), items };
}
