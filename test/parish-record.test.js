import { describe, expect, it } from 'vitest';
import {
  buildParishRecord,
  parishRecordToXlsx,
  searchParishes,
} from '../src/services/parish-record.js';

const parishes = [
  { id: 'p1', name: 'St Michael Parish, Ikeja', code: 'IKJ-01', priestName: 'Samuel Adeyemi' },
  { id: 'p2', name: 'Mount Zion Parish, Lekki', code: 'LEK-02', priestName: 'Grace Okafor' },
];

describe('searchParishes', () => {
  it('finds by priest name, parish name or code, in any order', () => {
    expect(searchParishes(parishes, 'adeyemi')[0].id).toBe('p1');
    expect(searchParishes(parishes, 'zion lekki')[0].id).toBe('p2');
    expect(searchParishes(parishes, 'ikj-01')[0].id).toBe('p1');
  });
  it('returns nothing for an empty or unknown search', () => {
    expect(searchParishes(parishes, '   ')).toEqual([]);
    expect(searchParishes(parishes, 'nobody')).toEqual([]);
  });
});

const line = (key, shareKobo) => ({ key, shareKobo });
const payments = [
  {
    id: 'a',
    paidAt: '2026-09-10T10:00:00Z',
    period: '2026-09',
    coversPeriod: '2026-09',
    amountKobo: 100000,
    estimatedIncomeKobo: 200000,
    source: 'paystack',
    lines: [line('archdiocese', 5000)],
    unclaimedKobo: 0,
    centralKobo: 95000,
  },
  {
    id: 'b',
    paidAt: '2026-10-12T10:00:00Z',
    period: '2026-10',
    coversPeriod: '2026-08',
    amountKobo: 50000,
    estimatedIncomeKobo: 100000,
    source: 'manual-history',
    lines: [line('archdiocese', 2500)],
    unclaimedKobo: 0,
    centralKobo: 47500,
  },
  {
    id: 'c',
    paidAt: '2026-10-13T10:00:00Z',
    period: '2026-10',
    coversPeriod: '2026-08',
    amountKobo: -50000,
    estimatedIncomeKobo: -100000,
    source: 'manual-history',
    reversalOf: 'b',
    lines: [line('archdiocese', -2500)],
    unclaimedKobo: 0,
    centralKobo: -47500,
  },
];

describe('buildParishRecord', () => {
  const record = buildParishRecord({
    parish: {
      id: 'p1',
      name: 'St Michael',
      code: 'IKJ-01',
      billingStartPeriod: '2026-08',
      regionName: 'Lagos',
      priestName: 'Samuel Adeyemi',
    },
    payments,
    currentPeriod: '2026-11',
    account: { accountNumber: '0123456789', bankName: 'Test Bank' },
  });
  it('nets reversals off the totals', () => {
    expect(record.totals.receivedKobo).toBe(100000);
    expect(record.totals.shares.archdiocese).toBe(5000);
  });
  it('lists every ledger row, newest first, including reversals', () => {
    expect(record.payments.map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(record.payments[0].kind).toBe('reversal');
  });
  it('groups money by the month it arrived', () => {
    expect(record.months.find((m) => m.period === '2026-10')).toMatchObject({
      receivedKobo: 0,
      payments: 1,
    });
  });
  it('shows months still owed (August was reversed, so it is unpaid again)', () => {
    expect(record.unpaid.map((u) => u.period)).toEqual(['2026-08', '2026-10', '2026-11']);
  });
  it('writes a workbook', () => {
    const bytes = parishRecordToXlsx(record);
    expect(bytes[0]).toBe(0x50); // zip header "PK"
    expect(bytes[1]).toBe(0x4b);
  });
});
