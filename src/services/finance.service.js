import { mongoose } from '../config/database.js';
import { FinancialRule } from '../models/financial-rule.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Payment } from '../models/payment.model.js';
import { hasPermission } from './role-permissions.js';
import { loadStructure } from './organisation.service.js';
import { visibleParishIds } from './hierarchy.js';
import { validateRuleInput, RuleError } from './financial-rules.js';
import {
  buildPaymentRecord,
  buildReversal,
  periodOf,
  summariseEarnings,
} from './payment-record.js';
import { buildInvoice, chooseCoveredPeriod } from './arrears.js';
import { canInitiateCorrection } from './payment-correction.js';

function fail(message, code, status) {
  const error = new RuleError(message, code);
  error.status = status;
  return error;
}

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const ruleView = (rule) => ({
  id: String(rule._id),
  effectiveFrom: new Date(rule.effectiveFrom).toISOString(),
  submissionRateBp: rule.submissionRateBp,
  rounding: rule.rounding,
  levels: rule.levels.map(({ key, rateBp }) => ({ key, rateBp })),
  status: rule.status,
  note: rule.note,
  proposedBy: String(rule.proposedBy),
  decidedBy: rule.decidedBy ? String(rule.decidedBy) : null,
  decidedAt: rule.decidedAt ? new Date(rule.decidedAt).toISOString() : null,
  decisionNote: rule.decisionNote,
  createdAt: rule.createdAt ? new Date(rule.createdAt).toISOString() : null,
});

const paymentView = (payment) => ({
  id: String(payment._id),
  parishId: String(payment.parish),
  payerPersonId: payment.payer ? String(payment.payer) : null,
  amountKobo: payment.amountKobo,
  feeKobo: payment.feeKobo ?? 0,
  estimatedIncomeKobo: payment.estimatedIncomeKobo,
  paidAt: new Date(payment.paidAt).toISOString(),
  period: payment.period,
  coversPeriod: payment.coversPeriod ?? payment.period,
  source: payment.source,
  reference: payment.reference,
  ruleId: String(payment.rule),
  lines: payment.lines.map((line) => ({
    key: line.key,
    beneficiaryId: line.beneficiary ? String(line.beneficiary) : null,
    rateBp: line.rateBp,
    baseKobo: line.baseKobo,
    shareKobo: line.shareKobo,
    vacant: line.vacant,
  })),
  claimedKobo: payment.claimedKobo,
  unclaimedKobo: payment.unclaimedKobo,
  centralKobo: payment.centralKobo,
  reversalOf: payment.reversalOf ? String(payment.reversalOf) : null,
  note: payment.note,
  recordedBy: payment.recordedBy ? String(payment.recordedBy) : null,
  automatic: payment.source === 'paystack',
  createdAt: payment.createdAt ? new Date(payment.createdAt).toISOString() : null,
});

/** The signed-in person's own view: money they earned, never who else earned what. */
function forOfficer(view, personId) {
  return {
    ...view,
    lines: view.lines.filter((line) => String(line.beneficiaryId) === String(personId)),
    unclaimedKobo: undefined,
    centralKobo: undefined,
    claimedKobo: undefined,
    recordedBy: undefined,
  };
}

// ---- rules ------------------------------------------------------------------------------

export async function listRules() {
  ensureDatabaseReady();
  const rules = await FinancialRule.find({}).sort({ effectiveFrom: -1, createdAt: -1 });
  return rules.map(ruleView);
}

/**
 * Financial admins propose; their rule waits for the Accountant General (or the Pastor).
 * The Accountant General heads all finance, so his own proposal is approved immediately.
 * (Pending confirmation with the church.)
 */
export async function proposeRule(input, actor) {
  ensureDatabaseReady();
  const clean = validateRuleInput(input);
  const effectiveFrom = new Date(input.effectiveFrom);
  if (Number.isNaN(effectiveFrom.getTime()))
    throw fail('Choose a valid effective date.', 'VALIDATION_ERROR', 400);
  const autoApprove = hasPermission(actor.permissions, 'finance:approve');
  const rule = await FinancialRule.create({
    ...clean,
    effectiveFrom,
    note: String(input.note ?? '').trim(),
    proposedBy: actor.id,
    ...(autoApprove ? { status: 'approved', decidedBy: actor.id, decidedAt: new Date() } : {}),
  });
  return ruleView(rule);
}

export async function decideRule(ruleId, { decision, note = '' }, actor) {
  ensureDatabaseReady();
  const rule = await FinancialRule.findById(ruleId);
  if (!rule) throw fail('Rule not found.', 'NOT_FOUND', 404);
  if (rule.status !== 'pending')
    throw fail('This rule has already been decided.', 'ALREADY_DECIDED', 409);
  if (String(rule.proposedBy) === String(actor.id))
    throw fail('You cannot decide your own proposal.', 'SELF_APPROVAL', 403);
  const claimed = await FinancialRule.findOneAndUpdate(
    { _id: rule._id, status: 'pending' },
    {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionNote: String(note).trim(),
    },
    { new: true },
  );
  if (!claimed) throw fail('This rule has already been decided.', 'ALREADY_DECIDED', 409);
  return ruleView(claimed);
}

// ---- payments ---------------------------------------------------------------------------

/** Entering a payment (history now, Paystack later). Shares are worked out and stored once. */
export async function recordPayment(input, actor) {
  return createPayment(input, { source: 'manual-history', recordedBy: actor.id });
}

/**
 * Shared by manual entry and the Paystack webhook. `source` says which; `recordedBy` is null for
 * automatic payments. Shares and the month settled are worked out here, once, and stored.
 */
export async function createPayment(input, { source, recordedBy }) {
  ensureDatabaseReady();
  const paidAt = new Date(input.paidAt);
  if (Number.isNaN(paidAt.getTime()))
    throw fail('Choose a valid payment date.', 'VALIDATION_ERROR', 400);
  // A small allowance for clock differences with Paystack; manual entries may not be future-dated.
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000)
    throw fail('A payment cannot be dated in the future.', 'VALIDATION_ERROR', 400);

  const [{ units, appointments }, rules] = await Promise.all([
    loadStructure(),
    FinancialRule.find({ status: 'approved' }).lean(),
  ]);
  const parish = await OrganisationUnit.findById(input.parishId);
  if (!parish) throw fail('Church not found.', 'NOT_FOUND', 404);
  // Any payment settles the oldest unpaid month first (the parish's backlog), unless a month is chosen.
  const earlier = await Payment.find({ parish: parish._id })
    .select('amountKobo period coversPeriod')
    .lean();
  const unpaid = buildInvoice({
    parishName: parish.name,
    startPeriod: parish.billingStartPeriod,
    currentPeriod: periodOf(new Date()),
    payments: earlier,
  }).unpaid;
  const coversPeriod = chooseCoveredPeriod({
    requested: input.coversPeriod,
    unpaid,
    currentPeriod: periodOf(new Date()),
  });

  const record = buildPaymentRecord({
    coversPeriod,
    parishId: input.parishId,
    amountKobo: input.amountKobo,
    feeKobo: input.feeKobo ?? 0,
    paidAt,
    units,
    appointments,
    rules: rules.map((rule) => ({ ...rule, id: String(rule._id) })),
  });
  const payment = await insertPayment(record, {
    source,
    reference: input.reference?.trim() || null,
    note: String(input.note ?? '').trim(),
    recordedBy,
  });
  return paymentView(payment);
}

/** Writes one ledger record built by buildPaymentRecord. Used by manual entry, Paystack and corrections. */
export function insertPayment(
  record,
  { source, reference = null, note = '', recordedBy, correctionOf = null },
) {
  return Payment.create({
    parish: record.parishId,
    payer: record.payerPersonId,
    amountKobo: record.amountKobo,
    feeKobo: record.feeKobo ?? 0,
    estimatedIncomeKobo: record.estimatedIncomeKobo,
    paidAt: record.paidAt,
    period: record.period,
    coversPeriod: record.coversPeriod,
    source,
    reference,
    rule: record.ruleId,
    ruleSnapshot: record.ruleSnapshot,
    lines: record.lines.map((line) => ({ ...line, beneficiary: line.beneficiaryId })),
    claimedKobo: record.claimedKobo,
    unclaimedKobo: record.unclaimedKobo,
    centralKobo: record.centralKobo,
    note,
    recordedBy,
    correctionOf,
  });
}

export { paymentView };

/** A mistake is corrected by a new, opposite record. Only people who may edit finance may do it. */
export async function reversePayment(paymentId, { reason }, actor) {
  ensureDatabaseReady();
  const original = await Payment.findById(paymentId);
  if (!original) throw fail('Payment not found.', 'NOT_FOUND', 404);
  if (original.reversalOf)
    throw fail(
      'A reversal cannot itself be reversed. Record the payment again.',
      'INVALID_REVERSAL',
      409,
    );
  if (!String(reason ?? '').trim())
    throw fail('Give a reason for the reversal.', 'VALIDATION_ERROR', 400);
  const view = paymentView(original);
  const reversal = buildReversal(
    {
      ...view,
      id: view.id,
      coversPeriod: view.coversPeriod,
      paidAt: original.paidAt,
      ruleId: view.ruleId,
      ruleSnapshot: original.ruleSnapshot,
      lines: view.lines,
    },
    { reason },
  );
  try {
    const created = await Payment.create({
      parish: reversal.parishId,
      payer: reversal.payerPersonId,
      amountKobo: reversal.amountKobo,
      feeKobo: reversal.feeKobo ?? 0,
      estimatedIncomeKobo: reversal.estimatedIncomeKobo,
      paidAt: reversal.paidAt,
      period: reversal.period,
      coversPeriod: reversal.coversPeriod,
      source: original.source,
      rule: reversal.ruleId,
      ruleSnapshot: reversal.ruleSnapshot,
      lines: reversal.lines.map((line) => ({ ...line, beneficiary: line.beneficiaryId })),
      claimedKobo: reversal.claimedKobo,
      unclaimedKobo: reversal.unclaimedKobo,
      centralKobo: reversal.centralKobo,
      reversalOf: original._id,
      note: reversal.note,
      recordedBy: actor.id,
    });
    return paymentView(created);
  } catch (error) {
    if (error.code === 11000)
      throw fail('This payment has already been reversed.', 'ALREADY_REVERSED', 409);
    throw error;
  }
}

/**
 * Finance staff see every payment. Field officers see payments only for parishes under them
 * (a shepherd: his own parish), and only the lines that are their own earnings.
 */
export async function listPayments(actor, { period, parishId, page = 1, limit = 25 } = {}) {
  ensureDatabaseReady();
  const filter = {};
  if (period) filter.period = period;
  const seesAll = hasPermission(actor.permissions, 'finance:read');
  if (!seesAll) {
    if (!actor.personId) return { items: [], pagination: { page, limit, total: 0, pages: 1 } };
    const { units, appointments } = await loadStructure();
    const allowed = visibleParishIds(units, appointments, actor.personId);
    filter.parish = { $in: allowed };
  }
  if (parishId) {
    if (filter.parish && !filter.parish.$in.includes(String(parishId))) {
      return { items: [], pagination: { page, limit, total: 0, pages: 1 } };
    }
    filter.parish = parishId;
  }
  const [rows, total] = await Promise.all([
    Payment.find(filter)
      .sort({ paidAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Payment.countDocuments(filter),
  ]);
  // Which of these the signed-in person may ask to have corrected (only the one who posted it).
  const reversed = new Set(
    (
      await Payment.find({ reversalOf: { $in: rows.map((row) => row._id) } })
        .select('reversalOf')
        .lean()
    ).map((row) => String(row.reversalOf)),
  );
  const items = rows.map((row) => {
    const view = paymentView(row);
    const canCorrect =
      canInitiateCorrection({
        payment: {
          source: row.source,
          recordedBy: row.recordedBy,
          payerPersonId: row.payer,
          reversalOf: row.reversalOf,
          isReversed: reversed.has(String(row._id)),
        },
        actor,
      }).ok && hasPermission(actor.permissions, 'correction:request');
    return {
      ...(seesAll ? view : forOfficer(view, actor.personId)),
      canCorrect,
      reversed: reversed.has(String(row._id)),
    };
  });
  return {
    items,
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

/** Monthly earnings for the signed-in officer. Parish shepherds earn nothing, so theirs is empty. */
export async function myEarnings(actor, { period } = {}) {
  ensureDatabaseReady();
  if (!actor.personId) return { items: [] };
  const rows = await Payment.find({
    'lines.beneficiary': actor.personId,
    ...(period ? { period } : {}),
  });
  const records = rows.map((row) => {
    const view = paymentView(row);
    return { period: view.period, lines: view.lines };
  });
  return { items: summariseEarnings(records, { personId: actor.personId, period }) };
}

/** Parishes to choose from when entering a payment. Finance staff have no other access to the structure. */
export async function listParishesForPayment() {
  ensureDatabaseReady();
  // Every unit can pay (a parish, or a superintendency, general superintendency or region run by its head).
  const parishes = await OrganisationUnit.find({ status: 'active' }).sort({ name: 1 }).limit(1000);
  return parishes.map((parish) => ({
    id: String(parish._id),
    name: parish.name,
    code: parish.code,
    type: parish.type,
  }));
}

/** Parishes this person may see invoices for: finance staff all, officers only those under them. */
async function parishesInScope(actor) {
  if (hasPermission(actor.permissions, 'finance:read')) {
    return OrganisationUnit.find({ status: 'active' }).sort({ name: 1 });
  }
  if (!actor.personId) return [];
  const { units, appointments } = await loadStructure();
  const ids = visibleParishIds(units, appointments, actor.personId);
  return OrganisationUnit.find({ _id: { $in: ids }, status: 'active' }).sort({ name: 1 });
}

async function invoiceFor(parish) {
  const payments = await Payment.find({ parish: parish._id })
    .select('amountKobo period coversPeriod')
    .lean();
  return {
    parishId: String(parish._id),
    ...buildInvoice({
      parishName: parish.name,
      startPeriod: parish.billingStartPeriod,
      currentPeriod: periodOf(new Date()),
      payments,
    }),
  };
}

/** What one parish owes. Officers can only ask about parishes under them. */
export async function getInvoice(parishId, actor) {
  ensureDatabaseReady();
  const parishes = await parishesInScope(actor);
  const parish = parishes.find((entry) => String(entry._id) === String(parishId));
  if (!parish) throw fail('Parish not found.', 'NOT_FOUND', 404);
  return invoiceFor(parish);
}

/** Every parish in scope that has unpaid months. */
export async function listArrears(actor) {
  ensureDatabaseReady();
  const parishes = await parishesInScope(actor);
  const invoices = await Promise.all(parishes.map(invoiceFor));
  return { items: invoices.filter((invoice) => invoice.unpaid.length > 0) };
}
