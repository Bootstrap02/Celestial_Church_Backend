import { describe, expect, it } from 'vitest';
import { buildPaymentRecord } from '../src/services/payment-record.js';

const units = [
  { id: 'r1', type: 'region', parentId: null },
  { id: 'g1', type: 'general-superintendency', parentId: 'r1' },
  { id: 's1', type: 'superintendency', parentId: 'g1' },
  { id: 'a1', type: 'archdiocese', parentId: 's1' },
  { id: 'p1', type: 'parish', parentId: 'a1' },
];
const appt = (unitId, personId, position) => ({
  unitId, personId, position, startDate: '2020-01-01', endDate: null,
});
const appointments = [
  appt('p1', 'shepherd', 'priest'),
  appt('a1', 'arch', 'archdiocese'),
  appt('s1', 'sup', 'superintendent'),
  appt('g1', 'gen', 'general-superintendent'),
  appt('r1', 'head', 'regional-head'),
];
const rules = [{
  id: 'rule1', status: 'approved', effectiveFrom: '2020-01-01', submissionRateBp: 5000, rounding: 'half-up',
  levels: [
    { key: 'archdiocese', rateBp: 500 },
    { key: 'superintendent', rateBp: 500 },
    { key: 'general-superintendent', rateBp: 500 },
    { key: 'regional-head', rateBp: 500 },
  ],
}];
const base = { amountKobo: 5_000_000, paidAt: '2026-11-20', units, appointments, rules };

describe('every unit can pay upward', () => {
  it('a parish still pays all four levels', () => {
    const record = buildPaymentRecord({ ...base, parishId: 'p1' });
    expect(record.lines.map((l) => l.key)).toEqual(['archdiocese', 'superintendent', 'general-superintendent', 'regional-head']);
    expect(record.payerPersonId).toBe('shepherd');
  });

  it('a superintendency pays only its general superintendent and regional head', () => {
    const record = buildPaymentRecord({ ...base, parishId: 's1' });
    expect(record.lines.map((l) => [l.key, l.beneficiaryId, l.shareKobo])).toEqual([
      ['general-superintendent', 'gen', 250000],
      ['regional-head', 'head', 237500],
    ]);
    expect(record.payerPersonId).toBe('sup');
    expect(record.centralKobo).toBe(5_000_000 - 250000 - 237500);
  });

  it('a general superintendency pays only the regional head', () => {
    const record = buildPaymentRecord({ ...base, parishId: 'g1' });
    expect(record.lines.map((l) => [l.key, l.shareKobo])).toEqual([['regional-head', 250000]]);
    expect(record.payerPersonId).toBe('gen');
  });

  it('a region pays nobody: everything stays central', () => {
    const record = buildPaymentRecord({ ...base, parishId: 'r1' });
    expect(record.lines).toEqual([]);
    expect(record.centralKobo).toBe(5_000_000);
    expect(record.payerPersonId).toBe('head');
  });

  it('no fee is taken off: the sharing starts from the full amount for a higher unit', () => {
    const record = buildPaymentRecord({ ...base, parishId: 's1' });
    expect(record.feeKobo).toBe(0);
    expect(record.lines[0].shareKobo).toBe(Math.round(5_000_000 * 0.05));
  });
});
