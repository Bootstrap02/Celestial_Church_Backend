/**
 * Pure monthly payout rules (no database, no Paystack).
 *
 * Owner's rules: each person is paid whatever they EARNED THAT MONTH, nothing carries over, the
 * Accountant General approves the list, and nothing is sent unless he has approved it.
 * A month's earnings are the shares in payments RECEIVED in that month (`period`), with
 * reversals netted off. Vacant levels and the central remainder are never paid out.
 */
import { createHash } from 'node:crypto';
import { summariseEarnings } from './payment-record.js';

export class PayoutError extends Error {
  constructor(message, code = 'INVALID_PAYOUT', status = 400) {
    super(message);
    this.name = 'PayoutError';
    this.code = code;
    this.status = status;
  }
}

/** A month can only be paid once it is over. */
export function assertPeriodClosed(period, currentPeriod) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    throw new PayoutError('Month must look like 2026-11.');
  if (period >= currentPeriod) {
    throw new PayoutError(
      'That month is not over yet. Payouts are prepared after the month ends.',
      'PERIOD_NOT_CLOSED',
      409,
    );
  }
}

/**
 * @param payments  records with { period, amountKobo, centralKobo, lines:[{beneficiaryId, shareKobo}] }
 * @returns {{period, lines, totalKobo, receivedKobo, centralKobo, warnings}}
 *   lines: people to pay (earned > 0), largest first. warnings: people whose month nets to a
 *   NEGATIVE amount (a reversal after an earlier payout): they are not paid, and finance must look.
 */
export function computePayout(payments, period) {
  const inMonth = payments.filter((payment) => payment.period === period);
  const totals = summariseEarnings(inMonth, { period });
  const lines = totals
    .filter((entry) => entry.earnedKobo > 0)
    .map((entry) => ({
      personId: entry.personId,
      earnedKobo: entry.earnedKobo,
      payments: entry.payments,
    }))
    .sort((a, b) => b.earnedKobo - a.earnedKobo || a.personId.localeCompare(b.personId));
  const warnings = totals
    .filter((entry) => entry.earnedKobo < 0)
    .map((entry) => ({ personId: entry.personId, earnedKobo: entry.earnedKobo }));
  return {
    period,
    lines,
    totalKobo: lines.reduce((sum, line) => sum + line.earnedKobo, 0),
    receivedKobo: inMonth.reduce((sum, payment) => sum + payment.amountKobo, 0),
    centralKobo: inMonth.reduce((sum, payment) => sum + payment.centralKobo, 0),
    warnings,
  };
}

/** Same lines and amounts give the same fingerprint, so a stale approval can be detected. */
export function fingerprint(lines) {
  const text = [...lines]
    .sort((a, b) => a.personId.localeCompare(b.personId))
    .map((line) => `${line.personId}:${line.earnedKobo}`)
    .join('|');
  return createHash('sha256').update(text).digest('hex');
}

/** Lines that differ between what was prepared and what the payments say now. */
export function diffLines(prepared, current) {
  const before = new Map(prepared.map((line) => [line.personId, line.earnedKobo]));
  const after = new Map(current.map((line) => [line.personId, line.earnedKobo]));
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids]
    .filter((id) => (before.get(id) ?? 0) !== (after.get(id) ?? 0))
    .map((id) => ({
      personId: id,
      preparedKobo: before.get(id) ?? 0,
      currentKobo: after.get(id) ?? 0,
    }));
}

const NEXT = { pending: ['approved', 'rejected'], approved: [], rejected: [] };

export function assertCanDecide(batch) {
  if (!NEXT[batch.status]?.length) {
    throw new PayoutError('This payout has already been decided.', 'ALREADY_DECIDED', 409);
  }
}
