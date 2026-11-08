import { describe, expect, it } from 'vitest';
import {
  buildInvoice,
  chooseCoveredPeriod,
  periodRange,
  unpaidPeriods,
} from '../src/services/arrears.js';

const pay = (period, amountKobo = 100, coversPeriod) => ({
  period,
  amountKobo,
  ...(coversPeriod ? { coversPeriod } : {}),
});

describe('period range', () => {
  it('walks months across a year end', () => {
    expect(periodRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(periodRange('2026-11', '2026-11')).toEqual(['2026-11']);
    expect(periodRange('2026-12', '2026-11')).toEqual([]);
  });
  it('rejects bad months', () => {
    expect(() => periodRange('2026-13', '2026-12')).toThrow();
    expect(() => periodRange('nov 2026', '2026-12')).toThrow();
  });
});

describe('unpaid months', () => {
  const base = { startPeriod: '2026-09', currentPeriod: '2026-11' };
  it('lists every month with no payment, oldest first', () => {
    const result = unpaidPeriods({ ...base, payments: [pay('2026-10')] });
    expect(result).toEqual([
      { period: '2026-09', status: 'overdue' },
      { period: '2026-11', status: 'due' },
    ]);
  });
  it('is empty when everything is paid', () => {
    expect(
      unpaidPeriods({ ...base, payments: [pay('2026-09'), pay('2026-10'), pay('2026-11')] }),
    ).toEqual([]);
  });
  it('counts a payment towards the month it covers, not the month it was made', () => {
    // Paid in November for September.
    const result = unpaidPeriods({ ...base, payments: [pay('2026-11', 100, '2026-09')] });
    expect(result.map((entry) => entry.period)).toEqual(['2026-10', '2026-11']);
  });
  it('makes a month unpaid again when its payment is reversed', () => {
    const result = unpaidPeriods({
      ...base,
      payments: [pay('2026-09', 100), pay('2026-09', -100)],
    });
    expect(result.map((entry) => entry.period)).toContain('2026-09');
  });
  it('owes nothing before the billing start month', () => {
    expect(unpaidPeriods({ startPeriod: null, currentPeriod: '2026-11', payments: [] })).toEqual(
      [],
    );
    expect(
      unpaidPeriods({ startPeriod: '2027-01', currentPeriod: '2026-11', payments: [] }),
    ).toEqual([]);
  });
});

describe('which month a payment settles', () => {
  const unpaid = [
    { period: '2026-09', status: 'overdue' },
    { period: '2026-10', status: 'overdue' },
    { period: '2026-11', status: 'due' },
  ];
  it('takes the oldest unpaid month by default (backlog first)', () => {
    expect(chooseCoveredPeriod({ unpaid, currentPeriod: '2026-11' })).toBe('2026-09');
  });
  it('uses the current month when nothing is owed', () => {
    expect(chooseCoveredPeriod({ unpaid: [], currentPeriod: '2026-11' })).toBe('2026-11');
  });
  it('lets a chosen unpaid month be settled, but not a paid one', () => {
    expect(chooseCoveredPeriod({ requested: '2026-10', unpaid, currentPeriod: '2026-11' })).toBe(
      '2026-10',
    );
    expect(() =>
      chooseCoveredPeriod({ requested: '2026-08', unpaid, currentPeriod: '2026-11' }),
    ).toThrow(/already paid/);
  });
});

describe('invoice', () => {
  it('flags a backlog and names what the next payment settles', () => {
    const invoice = buildInvoice({
      parishName: 'Demo',
      startPeriod: '2026-09',
      currentPeriod: '2026-11',
      payments: [pay('2026-09')],
    });
    expect(invoice.hasBacklog).toBe(true);
    expect(invoice.overdueCount).toBe(1);
    expect(invoice.nextToSettle).toBe('2026-10');
  });
  it('has no backlog when only the current month is due', () => {
    const invoice = buildInvoice({
      parishName: 'Demo',
      startPeriod: '2026-09',
      currentPeriod: '2026-11',
      payments: [pay('2026-09'), pay('2026-10')],
    });
    expect(invoice.hasBacklog).toBe(false);
    expect(invoice.nextToSettle).toBe('2026-11');
  });
});
