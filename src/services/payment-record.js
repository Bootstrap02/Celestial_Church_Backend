/**
 * Pure: turns "a parish paid X on date D" into the immutable record that is stored.
 * The record keeps a snapshot of the rule and of who held each level, so it can be explained
 * and re-checked years later, even after rules or appointments change.
 */
import { calculateEarnings, estimateGrossIncome } from './earnings-calculator.js';
import { positionForType, resolveEarningChain } from './hierarchy.js';
import { levelsForCalculation, ruleInForce } from './financial-rules.js';

/** YYYY-MM of the payment date in Nigerian time (UTC+1), used to group monthly earnings. */
export function periodOf(date) {
  const shifted = new Date(new Date(date).getTime() + 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 7);
}

export function buildPaymentRecord({
  parishId,
  amountKobo,
  feeKobo = 0,
  paidAt,
  units,
  appointments,
  rules,
  coversPeriod,
}) {
  // The Paystack fee comes off first; the sharing starts from what is left (church decision, 2026-12-17).
  if (!Number.isSafeInteger(feeKobo) || feeKobo < 0 || feeKobo >= amountKobo)
    throw new Error('The Paystack fee must be zero or more, and less than the payment.');
  const rule = ruleInForce(rules, paidAt);
  const chain = resolveEarningChain(units, appointments, parishId, paidAt);
  // A unit pays only the levels above itself (a superintendency pays its general superintendent and
  // regional head, and so on), so only those levels of the rule apply to this payment.
  const earnerKeys = new Set(chain.map((entry) => entry.key));
  const applicableRule = { ...rule, levels: rule.levels.filter((level) => earnerKeys.has(level.key)) };
  const result = calculateEarnings({
    amountKobo: amountKobo - feeKobo,
    levels: levelsForCalculation(applicableRule, chain),
    rounding: rule.rounding,
  });
  const payerUnit = units.find((unit) => String(unit.id) === String(parishId));
  const payerPosition = payerUnit ? positionForType(payerUnit.type) : 'priest';
  const payer = appointments.find(
    (item) =>
      String(item.unitId) === String(parishId) &&
      item.position === payerPosition &&
      (!item.endDate || new Date(item.endDate) > new Date(paidAt)) &&
      new Date(item.startDate) <= new Date(paidAt),
  );
  return {
    parishId: String(parishId),
    payerPersonId: payer ? String(payer.personId) : null,
    amountKobo,
    // Paystack's charge, taken off before the sharing. Zero for hand-entered payments.
    feeKobo,
    // What the shepherd's income is taken to be. A figure for reports, never a verified one.
    estimatedIncomeKobo: estimateGrossIncome(amountKobo, rule.submissionRateBp, rule.rounding),
    paidAt: new Date(paidAt),
    // Earnings are credited in the month the money arrived (`period`); `coversPeriod` is the month it settles.
    period: periodOf(paidAt),
    coversPeriod: coversPeriod ?? periodOf(paidAt),
    ruleId: String(rule.id),
    ruleSnapshot: {
      submissionRateBp: rule.submissionRateBp,
      rounding: rule.rounding,
      levels: rule.levels,
    },
    lines: result.shares.map((share) => ({
      key: share.key,
      beneficiaryId: share.beneficiaryId,
      rateBp: share.rateBp,
      baseKobo: share.baseKobo,
      shareKobo: share.shareKobo,
      vacant: share.vacant,
    })),
    claimedKobo: result.claimedKobo,
    unclaimedKobo: result.unclaimedKobo,
    centralKobo: result.centralKobo,
  };
}

/** Sums earnings per person for a set of payment records (optionally one month). */
export function summariseEarnings(records, { personId, period } = {}) {
  const totals = new Map();
  for (const record of records) {
    if (period && record.period !== period) continue;
    for (const line of record.lines) {
      if (!line.beneficiaryId || (personId && String(line.beneficiaryId) !== String(personId)))
        continue;
      const key = `${line.beneficiaryId}|${record.period}`;
      const entry = totals.get(key) ?? {
        personId: String(line.beneficiaryId),
        period: record.period,
        earnedKobo: 0,
        payments: 0,
      };
      entry.earnedKobo += line.shareKobo;
      entry.payments += 1;
      totals.set(key, entry);
    }
  }
  return [...totals.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/**
 * A correction is a NEW record that cancels an earlier one (same lines, negative amounts),
 * never an edit or a deletion. Totals then come out right and the history stays visible.
 */
export function buildReversal(record, { reason }) {
  return {
    parishId: record.parishId,
    payerPersonId: record.payerPersonId,
    amountKobo: -record.amountKobo,
    feeKobo: -(record.feeKobo ?? 0),
    estimatedIncomeKobo: -record.estimatedIncomeKobo,
    paidAt: record.paidAt,
    period: record.period,
    coversPeriod: record.coversPeriod ?? record.period,
    ruleId: record.ruleId,
    ruleSnapshot: record.ruleSnapshot,
    lines: record.lines.map((line) => ({
      ...line,
      baseKobo: -line.baseKobo,
      shareKobo: -line.shareKobo,
    })),
    claimedKobo: -record.claimedKobo,
    unclaimedKobo: -record.unclaimedKobo,
    centralKobo: -record.centralKobo,
    reversalOf: String(record.id),
    note: String(reason ?? '').trim(),
  };
}
