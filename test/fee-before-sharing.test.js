import { describe, expect, it } from 'vitest';
import { DEFAULT_RULE_INPUT } from '../src/services/financial-rules.js';
import { buildPaymentRecord, buildReversal } from '../src/services/payment-record.js';
import { parseChargeSuccess } from '../src/integrations/paystack/events.js';

const units = [
  { id: 'r1', type: 'region', parentId: null },
  { id: 'g1', type: 'general-superintendency', parentId: 'r1' },
  { id: 's1', type: 'superintendency', parentId: 'g1' },
  { id: 'a1', type: 'archdiocese', parentId: 's1' },
  { id: 'p1', type: 'parish', parentId: 'a1' },
];
const appt = (unitId, personId, position) => ({
  unitId,
  personId,
  position,
  startDate: '2020-01-01',
  endDate: null,
});
const appointments = [
  appt('p1', 'priest1', 'priest'),
  appt('a1', 'arch1', 'archdiocese'),
  appt('s1', 'sup1', 'superintendent'),
  appt('g1', 'gen1', 'general-superintendent'),
  appt('r1', 'head1', 'regional-head'),
];
const rules = [
  { id: 'rule1', status: 'approved', effectiveFrom: '2026-01-01', createdAt: '2026-01-01', ...DEFAULT_RULE_INPUT },
];
const base = { parishId: 'p1', units, appointments, rules, paidAt: '2026-11-03T10:00:00Z' };

describe('Paystack fee comes off before the sharing', () => {
  it('shares 50,000 less a 300 fee, and the parts add back up', () => {
    const record = buildPaymentRecord({ ...base, amountKobo: 5_000_000, feeKobo: 30_000 });
    expect(record.feeKobo).toBe(30_000);
    expect(record.lines.map((l) => l.shareKobo)).toEqual([248_500, 236_075, 224_271, 213_058]);
    expect(record.centralKobo).toBe(4_048_096);
    expect(record.feeKobo + record.claimedKobo + record.centralKobo).toBe(5_000_000);
  });

  it('keeps the shepherd income estimate on what he actually paid', () => {
    const record = buildPaymentRecord({ ...base, amountKobo: 5_000_000, feeKobo: 30_000 });
    expect(record.estimatedIncomeKobo).toBe(10_000_000);
  });

  it('is unchanged when there is no fee (hand-entered payments)', () => {
    const record = buildPaymentRecord({ ...base, amountKobo: 5_000_000 });
    expect(record.feeKobo).toBe(0);
    expect(record.lines.map((l) => l.shareKobo)).toEqual([250_000, 237_500, 225_625, 214_344]);
    expect(record.centralKobo).toBe(4_072_531);
  });

  it('refuses a fee that is negative, fractional or not below the payment', () => {
    for (const feeKobo of [-1, 10.5, 5_000_000, 6_000_000])
      expect(() => buildPaymentRecord({ ...base, amountKobo: 5_000_000, feeKobo })).toThrow();
  });

  it('a reversal cancels the fee as well, so the books return to zero', () => {
    const record = { ...buildPaymentRecord({ ...base, amountKobo: 5_000_000, feeKobo: 30_000 }), id: 'x' };
    const reversal = buildReversal(record, { reason: 'test' });
    expect(reversal.feeKobo).toBe(-30_000);
    expect(reversal.feeKobo + reversal.claimedKobo + reversal.centralKobo).toBe(-5_000_000);
  });
});

describe('reading the fee from Paystack', () => {
  const event = (data) => ({ event: 'charge.success', data: { status: 'success', reference: 'r1', amount: 5_000_000, currency: 'NGN', ...data } });
  it('takes the fee in kobo', () => {
    expect(parseChargeSuccess(event({ fees: 30_000 })).feeKobo).toBe(30_000);
  });
  it('treats a missing or odd fee as unknown, not zero', () => {
    expect(parseChargeSuccess(event({})).feeKobo).toBeNull();
    expect(parseChargeSuccess(event({ fees: -5 })).feeKobo).toBeNull();
    expect(parseChargeSuccess(event({ fees: 1.5 })).feeKobo).toBeNull();
  });
});
