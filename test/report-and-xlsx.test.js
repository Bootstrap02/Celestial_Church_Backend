import { describe, expect, it } from 'vitest';
import { buildMonthlyReport, reportToXlsx } from '../src/services/report.js';
import { buildXlsx } from '../src/services/xlsx-writer.js';

const units = [
  { id: 'r1', type: 'region', name: 'Lagos Region', parentId: null },
  { id: 'r2', type: 'region', name: 'Ogun Region', parentId: null },
  { id: 'a1', type: 'archdiocese', name: 'A1', parentId: 'r1' },
  { id: 'a2', type: 'archdiocese', name: 'A2', parentId: 'r2' },
  { id: 'p1', type: 'parish', name: 'P1', parentId: 'a1' },
  { id: 'p2', type: 'parish', name: 'P2', parentId: 'a1' },
  { id: 'p3', type: 'parish', name: 'P3', parentId: 'a2' },
  { id: 'p4', type: 'parish', name: 'Orphan', parentId: null },
];
const lines = (a) => [
  { key: 'archdiocese', shareKobo: a },
  { key: 'superintendent', shareKobo: 0 },
  { key: 'general-superintendent', shareKobo: 0 },
  { key: 'regional-head', shareKobo: 0 },
];
const pay = (parishId, amountKobo, extra = {}) => ({
  parishId,
  period: '2026-10',
  coversPeriod: '2026-10',
  amountKobo,
  estimatedIncomeKobo: amountKobo * 2,
  lines: lines(Math.round(amountKobo * 0.05)),
  unclaimedKobo: 0,
  centralKobo: amountKobo - Math.round(amountKobo * 0.05),
  reversalOf: null,
  ...extra,
});

describe('monthly report by region', () => {
  const payments = [
    pay('p1', 100000),
    pay('p2', 50000),
    pay('p3', 200000),
    pay('p4', 10000),
    pay('p1', 80000, { period: '2026-09', coversPeriod: '2026-09' }), // other month: ignored
    pay('p3', 30000, { coversPeriod: '2026-08' }), // backlog cleared in October
  ];
  const report = buildMonthlyReport({ payments, units, period: '2026-10' });
  const byName = Object.fromEntries(report.rows.map((row) => [row.region, row]));

  it('groups every parish under its region, one row per region', () => {
    expect(report.rows.map((row) => row.region)).toEqual([
      'Lagos Region',
      'Not placed under a region',
      'Ogun Region',
    ]);
    expect(byName['Lagos Region'].receivedKobo).toBe(150000);
    expect(byName['Lagos Region'].parishesPaid).toBe(2);
    expect(byName['Ogun Region'].receivedKobo).toBe(230000);
  });
  it('counts money in the month it arrived and shows backlog cleared separately', () => {
    expect(byName['Ogun Region'].backlogKobo).toBe(30000);
    expect(report.totals.receivedKobo).toBe(150000 + 10000 + 230000);
  });
  it('totals equal the sum of the rows', () => {
    expect(report.totals.parishesPaid).toBe(4);
    expect(report.totals.shares.archdiocese).toBe(
      report.rows.reduce((n, row) => n + row.shares.archdiocese, 0),
    );
  });
  it('nets out corrections (a reversal is a negative row)', () => {
    const fixed = buildMonthlyReport({
      payments: [...payments, pay('p2', -50000, { reversalOf: 'x' })],
      units,
      period: '2026-10',
    });
    expect(fixed.rows.find((row) => row.region === 'Lagos Region').receivedKobo).toBe(100000);
    expect(fixed.rows.find((row) => row.region === 'Lagos Region').parishesPaid).toBe(1);
  });
  it('rejects a bad month', () => {
    expect(() => buildMonthlyReport({ payments, units, period: '2026-13' })).toThrow(/month/);
  });
});

describe('xlsx writer', () => {
  it('produces a zip with the workbook parts', () => {
    const bytes = reportToXlsx(
      buildMonthlyReport({ payments: [pay('p1', 100000)], units, period: '2026-10' }),
    );
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const text = Buffer.from(bytes).toString('latin1');
    for (const part of [
      '[Content_Types].xml',
      'xl/workbook.xml',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ])
      expect(text).toContain(part);
  });
  it('rejects an empty workbook', () => {
    expect(() => buildXlsx({ sheets: [] })).toThrow();
  });
});
