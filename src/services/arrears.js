/**
 * Pure backlog (arrears) rules. A parish owes a payment for every month from its billing start
 * month onward. A month with no payment covering it is UNPAID: 'overdue' once the month is over,
 * 'due' while it is the current month. Nothing is stored for a missed month; it is worked out
 * from the payments, so it can never drift out of step with them.
 *
 * Owner's rule (2026-11-07): any payment settles the OLDEST unpaid month first, and the shares
 * are worked out as usual. No fixed monthly amount has been given, so ANY amount settles a month.
 * (Pending confirmation with the church.)
 */

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ArrearsError extends Error {
  constructor(message, code = 'INVALID_PERIOD') {
    super(message);
    this.name = 'ArrearsError';
    this.code = code;
    this.status = 400;
  }
}

export function assertPeriod(period, label = 'Month') {
  if (typeof period !== 'string' || !PERIOD.test(period)) {
    throw new ArrearsError(`${label} must look like 2026-11.`);
  }
  return period;
}

/** ['2026-09', '2026-10', '2026-11'] for ('2026-09', '2026-11'). Empty if start is after end. */
export function periodRange(start, end) {
  assertPeriod(start, 'Start month');
  assertPeriod(end, 'End month');
  const result = [];
  let [year, month] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  while (year < endYear || (year === endYear && month <= endMonth)) {
    result.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return result;
}

/** Total paid towards each month. Reversals are negative, so a reversed payment un-covers it. */
export function coverageByPeriod(payments) {
  const totals = new Map();
  for (const payment of payments) {
    const period = payment.coversPeriod ?? payment.period;
    totals.set(period, (totals.get(period) ?? 0) + payment.amountKobo);
  }
  return totals;
}

/**
 * The months still owed, oldest first.
 * @returns {Array<{period: string, status: 'overdue'|'due'}>}
 */
export function unpaidPeriods({ startPeriod, currentPeriod, payments }) {
  if (!startPeriod) return [];
  const covered = coverageByPeriod(payments);
  return periodRange(startPeriod, currentPeriod)
    .filter((period) => (covered.get(period) ?? 0) <= 0)
    .map((period) => ({ period, status: period < currentPeriod ? 'overdue' : 'due' }));
}

/**
 * Which month a new payment settles. Not given: the oldest unpaid month, or the current month if
 * nothing is owed. Given: it must be one that is still unpaid (no double-covering a month).
 */
export function chooseCoveredPeriod({ requested, unpaid, currentPeriod }) {
  if (!requested) return unpaid[0]?.period ?? currentPeriod;
  assertPeriod(requested, 'Covered month');
  if (unpaid.length === 0 && requested === currentPeriod) return requested;
  if (!unpaid.some((entry) => entry.period === requested)) {
    throw new ArrearsError(
      'That month is already paid, or is before this parish started paying.',
      'PERIOD_NOT_OWED',
    );
  }
  return requested;
}

/** The invoice shown to a parish shepherd before he pays. */
export function buildInvoice({ parishName, startPeriod, currentPeriod, payments }) {
  const unpaid = unpaidPeriods({ startPeriod, currentPeriod, payments });
  return {
    parishName,
    currentPeriod,
    unpaid,
    overdueCount: unpaid.filter((entry) => entry.status === 'overdue').length,
    hasBacklog: unpaid.some((entry) => entry.status === 'overdue'),
    // What the next payment will settle first.
    nextToSettle: unpaid[0]?.period ?? null,
  };
}
