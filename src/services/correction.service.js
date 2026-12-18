import { mongoose } from '../config/database.js';
import { FinancialRule } from '../models/financial-rule.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Payment } from '../models/payment.model.js';
import { PaymentCorrection } from '../models/payment-correction.model.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { UserAccount } from '../models/user-account.model.js';
import { buildInvoice, chooseCoveredPeriod } from './arrears.js';
import { insertPayment, reversePayment } from './finance.service.js';
import { loadStructure } from './organisation.service.js';
import { notify } from './notification.service.js';
import {
  canInitiateCorrection,
  CorrectionError,
  describeChanges,
  eventMessage,
  nextStatus,
  OPEN_STATUSES,
  permissionFor,
  recipientsFor,
  validateChanges,
} from './payment-correction.js';
import { buildPaymentRecord, periodOf } from './payment-record.js';
import { hasPermission } from './role-permissions.js';

const fail = (message, code, status) => new CorrectionError(message, code, status);

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const iso = (value) => (value ? new Date(value).toISOString() : null);

const view = (correction) => ({
  id: String(correction._id),
  status: correction.status,
  kind: correction.kind,
  reason: correction.reason,
  paymentId: String(correction.payment),
  parishId: String(correction.parish),
  original: correction.original,
  changes: correction.changes ?? {},
  changeLines:
    correction.kind === 'amend'
      ? describeChanges(correction.original, correction.changes ?? {})
      : [],
  initiatedByName: correction.initiatedByName,
  initiatedBy: String(correction.initiatedBy),
  decision: {
    byName: correction.decision?.byName ?? '',
    at: iso(correction.decision?.at),
    note: correction.decision?.note ?? '',
  },
  execution: { byName: correction.execution?.byName ?? '', at: iso(correction.execution?.at) },
  applyError: correction.applyError,
  createdAt: iso(correction.createdAt),
});

async function nameOf(actor) {
  const account = await UserAccount.findById(actor.id).populate('person');
  return account?.person
    ? `${account.person.firstName} ${account.person.lastName}`
    : (actor.email ?? 'A user');
}

/**
 * Month check used both when asking and when approving: an approved payout for a month has
 * already fixed what people earn, so changing that month needs the Accountant General outside
 * this flow.
 */
async function assertMonthsOpen(periods) {
  const locked = await PayoutBatch.findOne({
    period: { $in: [...new Set(periods)] },
    status: 'approved',
  })
    .select('period')
    .lean();
  if (locked)
    throw fail(
      `The payout for ${locked.period} has already been approved, so payments in that month can no longer be corrected here.`,
      'PERIOD_PAID_OUT',
      409,
    );
}

export async function submitCorrection(input, actor) {
  ensureDatabaseReady();
  const payment = await Payment.findById(input.paymentId);
  if (!payment) throw fail('Payment not found.', 'NOT_FOUND', 404);
  const isReversed = Boolean(await Payment.exists({ reversalOf: payment._id }));
  const allowed = canInitiateCorrection({
    payment: {
      source: payment.source,
      recordedBy: payment.recordedBy,
      payerPersonId: payment.payer,
      reversalOf: payment.reversalOf,
      isReversed,
    },
    actor,
  });
  if (!allowed.ok) throw fail(allowed.reason, 'NOT_YOUR_RECORD', 403);

  const changes = validateChanges(input.kind, input.changes);
  await assertMonthsOpen([
    payment.period,
    payment.coversPeriod,
    changes.paidAt ? periodOf(new Date(changes.paidAt)) : payment.period,
  ]);
  if (await PaymentCorrection.exists({ payment: payment._id, status: { $in: OPEN_STATUSES } })) {
    throw fail(
      'There is already an open correction request for this payment.',
      'ALREADY_OPEN',
      409,
    );
  }
  const parish = await OrganisationUnit.findById(payment.parish).select('name');
  const correction = await PaymentCorrection.create({
    payment: payment._id,
    parish: payment.parish,
    kind: input.kind,
    changes,
    reason: input.reason,
    original: {
      amountKobo: payment.amountKobo,
      paidAt: payment.paidAt.toISOString(),
      coversPeriod: payment.coversPeriod,
      period: payment.period,
      note: payment.note,
      reference: payment.reference,
      parishName: parish?.name ?? '',
    },
    initiatedBy: actor.id,
    initiatedByName: await nameOf(actor),
  });
  await tell('submitted', correction);
  return view(correction);
}

async function tell(event, correction, { email = false, personIds = [] } = {}) {
  const who = recipientsFor(event, correction);
  await notify({
    accountIds: who.accounts,
    permissions: who.permissions,
    personIds,
    message: eventMessage(event, {
      kind: correction.kind,
      parishName: correction.original?.parishName,
      by: correction.initiatedByName,
    }),
    link: '/corrections',
    email,
  });
}

export async function listCorrections(actor, { status, page = 1, limit = 25 } = {}) {
  ensureDatabaseReady();
  const seesAll = ['correction:view', 'correction:approve', 'correction:apply'].some((permission) =>
    hasPermission(actor.permissions, permission),
  );
  const filter = seesAll ? {} : { initiatedBy: actor.id };
  if (status) filter.status = status;
  const [rows, total] = await Promise.all([
    PaymentCorrection.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    PaymentCorrection.countDocuments(filter),
  ]);
  return {
    items: rows.map(view),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

/** Works out the replacement record as it would be AFTER the original is reversed. Throws if it cannot be made. */
async function prepareReplacement(original, changes) {
  const [{ units, appointments }, rules, earlier, parish] = await Promise.all([
    loadStructure(),
    FinancialRule.find({ status: 'approved' }).lean(),
    Payment.find({ parish: original.parish }).select('amountKobo period coversPeriod').lean(),
    OrganisationUnit.findById(original.parish),
  ]);
  const current = periodOf(new Date());
  const afterReversal = [
    ...earlier,
    {
      amountKobo: -original.amountKobo,
      period: original.period,
      coversPeriod: original.coversPeriod,
    },
  ];
  const { unpaid } = buildInvoice({
    parishName: parish.name,
    startPeriod: parish.billingStartPeriod,
    currentPeriod: current,
    payments: afterReversal,
  });
  const coversPeriod = chooseCoveredPeriod({
    requested: changes.coversPeriod ?? original.coversPeriod,
    unpaid,
    currentPeriod: current,
  });
  return buildPaymentRecord({
    coversPeriod,
    parishId: String(original.parish),
    amountKobo: changes.amountKobo ?? original.amountKobo,
    // Keep the original fee only when the amount is unchanged.
    feeKobo: changes.amountKobo === undefined ? (original.feeKobo ?? 0) : 0,
    paidAt: new Date(changes.paidAt ?? original.paidAt),
    units,
    appointments,
    rules: rules.map((rule) => ({ ...rule, id: String(rule._id) })),
  });
}

/**
 * approve / reject / apply / cancel.
 *  - approve and reject: the Accountant General only. Approving changes nothing yet.
 *  - apply: a financial admin (or the Accountant General) makes the approved correction: the
 *    original is reversed and, for an amendment, a replacement is added, so the ledger keeps the
 *    full story. It can never run before the Accountant General has approved.
 */
export async function decideCorrection(id, action, { note = '' } = {}, actor) {
  ensureDatabaseReady();
  const correction = await PaymentCorrection.findById(id);
  if (!correction) throw fail('Correction request not found.', 'NOT_FOUND', 404);
  if (!hasPermission(actor.permissions, permissionFor(correction, action)))
    throw fail('You are not authorised to do that.', 'FORBIDDEN', 403);
  const target = nextStatus(correction, action, actor);
  const byName = await nameOf(actor);
  const step = { by: actor.id, byName, at: new Date(), note: String(note).trim() };

  if (action === 'apply') return apply(correction, step, actor);

  const claimed = await PaymentCorrection.findOneAndUpdate(
    { _id: correction._id, status: correction.status },
    { status: target, ...(action === 'cancel' ? {} : { decision: step }) },
    { new: true },
  );
  if (!claimed) throw fail('This request has already been dealt with.', 'ALREADY_DECIDED', 409);
  if (action === 'approve') await tell('approved', claimed);
  if (action === 'reject') await tell('rejected', claimed);
  return view(claimed);
}

async function apply(correction, step, actor) {
  const original = await Payment.findById(correction.payment);
  if (!original) throw fail('The payment no longer exists.', 'NOT_FOUND', 404);
  if (await Payment.exists({ reversalOf: original._id }))
    throw fail('This payment has already been reversed.', 'ALREADY_REVERSED', 409);
  const changes = correction.changes ?? {};
  // Everything that can be checked is checked BEFORE anything is written.
  await assertMonthsOpen([
    original.period,
    original.coversPeriod,
    changes.paidAt ? periodOf(new Date(changes.paidAt)) : original.period,
  ]);
  let replacement = null;
  if (correction.kind === 'amend') replacement = await prepareReplacement(original, changes);

  const claimed = await PaymentCorrection.findOneAndUpdate(
    { _id: correction._id, status: 'approved' },
    { status: 'applied', execution: step },
    { new: true },
  );
  if (!claimed) throw fail('This request has already been dealt with.', 'ALREADY_DECIDED', 409);

  try {
    const reversal = await reversePayment(
      String(original._id),
      { reason: `Correction approved by the Accountant General: ${correction.reason}` },
      { id: actor.id },
    );
    claimed.reversalId = reversal.id;
    if (replacement) {
      const created = await insertPayment(replacement, {
        source: 'correction',
        note:
          changes.note ??
          `Corrects an earlier record. ${original.reference ? `Receipt ${original.reference}.` : ''}`.trim(),
        // The person who posted the record is the author of the corrected one; approval is in the request.
        recordedBy: correction.initiatedBy,
        correctionOf: original._id,
      });
      claimed.replacementId = created._id;
    }
    await claimed.save();
  } catch (error) {
    claimed.status = 'apply-failed';
    claimed.applyError = String(error.message ?? 'Unknown error').slice(0, 300);
    await claimed.save();
    await tell('apply-failed', claimed, { email: true });
    throw fail(
      `Approved, but the correction could not be completed: ${claimed.applyError} Finance must check this payment.`,
      'APPLY_FAILED',
      500,
    );
  }
  // Everyone whose earnings changed hears about it too.
  const affected = (original.lines ?? []).map((line) => line.beneficiary).filter(Boolean);
  await tell('applied', claimed, { email: true, personIds: affected });
  return view(claimed);
}
