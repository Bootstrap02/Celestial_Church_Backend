import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_INPUT,
  EARNER_KEYS,
  RuleError,
  ruleInForce,
  validateRuleInput,
} from '../src/services/financial-rules.js';
import { buildPaymentRecord, periodOf, summariseEarnings } from '../src/services/payment-record.js';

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
const rule = (extra = {}) => ({
  id: 'rule1',
  status: 'approved',
  effectiveFrom: '2026-01-01',
  createdAt: '2026-01-01',
  ...DEFAULT_RULE_INPUT,
  ...extra,
});

describe('rule validation', () => {
  it('accepts the default rule', () => {
    expect(validateRuleInput(DEFAULT_RULE_INPUT).levels.map((l) => l.key)).toEqual(EARNER_KEYS);
  });
  it('rejects wrong order, missing levels, bad rates and rounding', () => {
    const swapped = { ...DEFAULT_RULE_INPUT, levels: [...DEFAULT_RULE_INPUT.levels].reverse() };
    expect(() => validateRuleInput(swapped)).toThrow(/must be/);
    expect(() =>
      validateRuleInput({ ...DEFAULT_RULE_INPUT, levels: DEFAULT_RULE_INPUT.levels.slice(1) }),
    ).toThrow(/exactly/);
    expect(() => validateRuleInput({ ...DEFAULT_RULE_INPUT, submissionRateBp: 0 })).toThrow(
      /greater than zero/,
    );
    expect(() => validateRuleInput({ ...DEFAULT_RULE_INPUT, rounding: 'floor' })).toThrow(
      /rounding/i,
    );
    const high = {
      ...DEFAULT_RULE_INPUT,
      levels: DEFAULT_RULE_INPUT.levels.map((l, i) => (i ? l : { ...l, rateBp: 20000 })),
    };
    expect(() => validateRuleInput(high)).toThrow();
  });
});

describe('rule in force', () => {
  const rules = [
    rule({ id: 'old', effectiveFrom: '2025-01-01' }),
    rule({ id: 'new', effectiveFrom: '2026-06-01' }),
    rule({ id: 'pending', status: 'pending', effectiveFrom: '2026-07-01' }),
    rule({ id: 'rejected', status: 'rejected', effectiveFrom: '2026-07-01' }),
  ];
  it('picks the latest approved rule not after the date', () => {
    expect(ruleInForce(rules, '2025-12-31').id).toBe('old');
    expect(ruleInForce(rules, '2026-08-01').id).toBe('new');
  });
  it('never uses pending or rejected rules', () => {
    expect(ruleInForce(rules, '2027-01-01').id).toBe('new');
  });
  it('refuses to guess when no rule applies', () => {
    expect(() => ruleInForce(rules, '2024-01-01')).toThrow(RuleError);
  });
});

describe('payment record', () => {
  const base = { parishId: 'p1', units, appointments, rules: [rule()] };

  it('shares 50,000 as the owner described and stores kobo', () => {
    const record = buildPaymentRecord({
      ...base,
      amountKobo: 5_000_000,
      paidAt: '2026-11-03T10:00:00Z',
    });
    expect(record.estimatedIncomeKobo).toBe(10_000_000); // earned 100,000
    expect(record.lines.map((l) => l.shareKobo)).toEqual([250_000, 237_500, 225_625, 214_344]);
    expect(
      record.claimedKobo + record.unclaimedKobo + (record.centralKobo - record.unclaimedKobo),
    ).toBe(5_000_000);
    expect(record.payerPersonId).toBe('priest1');
    expect(record.period).toBe('2026-11');
  });

  it('keeps a vacant level unclaimed inside the central amount', () => {
    const open = appointments.filter((a) => a.position !== 'superintendent');
    const record = buildPaymentRecord({
      ...base,
      appointments: open,
      amountKobo: 5_000_000,
      paidAt: '2026-11-03',
    });
    expect(record.lines[1]).toMatchObject({ vacant: true, beneficiaryId: null });
    expect(record.unclaimedKobo).toBe(237_500);
    expect(record.claimedKobo + record.centralKobo).toBe(5_000_000);
  });

  it('snapshots the rule so later rule changes do not alter it', () => {
    const record = buildPaymentRecord({ ...base, amountKobo: 1_000_000, paidAt: '2026-11-03' });
    expect(record.ruleSnapshot.levels).toHaveLength(4);
    expect(record.ruleId).toBe('rule1');
  });

  it('puts a payment near midnight in the Nigerian month', () => {
    expect(periodOf('2026-10-31T23:30:00Z')).toBe('2026-11');
    expect(periodOf('2026-10-31T22:30:00Z')).toBe('2026-10');
  });
});

describe('monthly earnings', () => {
  it("adds each officer's shares per month and ignores vacant lines", () => {
    const mk = (paidAt, amountKobo) =>
      buildPaymentRecord({
        parishId: 'p1',
        units,
        appointments,
        rules: [rule()],
        amountKobo,
        paidAt,
      });
    const records = [
      mk('2026-11-03', 5_000_000),
      mk('2026-11-20', 2_000_000),
      mk('2026-12-02', 1_000_000),
    ];
    const arch = summariseEarnings(records, { personId: 'arch1' });
    expect(arch).toEqual([
      { personId: 'arch1', period: '2026-11', earnedKobo: 250_000 + 100_000, payments: 2 },
      { personId: 'arch1', period: '2026-12', earnedKobo: 50_000, payments: 1 },
    ]);
    expect(summariseEarnings(records, { personId: 'priest1' })).toEqual([]); // priests earn nothing
  });
});

import { buildReversal } from '../src/services/payment-record.js';

describe('reversal', () => {
  it('cancels a payment exactly, so monthly totals return to zero', () => {
    const original = {
      ...buildPaymentRecord({
        parishId: 'p1',
        units,
        appointments,
        rules: [rule()],
        amountKobo: 5_000_000,
        paidAt: '2026-11-03',
      }),
      id: 'pay1',
    };
    const reversal = buildReversal(original, { reason: 'Entered twice' });
    expect(reversal.reversalOf).toBe('pay1');
    expect(reversal.amountKobo).toBe(-5_000_000);
    const totals = summariseEarnings([original, reversal], { personId: 'arch1' });
    expect(totals[0].earnedKobo).toBe(0);
  });
});
