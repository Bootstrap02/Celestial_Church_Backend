import { describe, expect, it } from 'vitest';
import {
  assertCanDecide,
  assertPeriodClosed,
  computePayout,
  diffLines,
  fingerprint,
} from '../src/services/payout.js';

const pay = (period, amountKobo, lines, centralKobo = 0) => ({
  period,
  amountKobo,
  centralKobo,
  lines,
});
const line = (beneficiaryId, shareKobo) => ({
  key: 'x',
  beneficiaryId,
  shareKobo,
  vacant: beneficiaryId === null,
});

describe('payout for a month', () => {
  const payments = [
    pay(
      '2026-10',
      5_000_000,
      [line('arch', 250_000), line(null, 237_500), line('gs', 214_344)],
      4_000_000,
    ),
    pay('2026-10', 2_000_000, [line('arch', 100_000), line('gs', 85_000)], 1_600_000),
    pay('2026-11', 1_000_000, [line('arch', 50_000)], 800_000),
  ];

  it('pays each person only what they earned that month, largest first', () => {
    const result = computePayout(payments, '2026-10');
    expect(result.lines).toEqual([
      { personId: 'arch', earnedKobo: 350_000, payments: 2 },
      { personId: 'gs', earnedKobo: 299_344, payments: 2 },
    ]);
    expect(result.totalKobo).toBe(649_344);
  });

  it('never pays vacant levels, and does not carry October into November', () => {
    const result = computePayout(payments, '2026-11');
    expect(result.lines).toEqual([{ personId: 'arch', earnedKobo: 50_000, payments: 1 }]);
    expect(computePayout(payments, '2026-10').lines.some((l) => l.personId === null)).toBe(false);
  });

  it('reports money received and what stays central, for the reviewer', () => {
    const result = computePayout(payments, '2026-10');
    expect(result.receivedKobo).toBe(7_000_000);
    expect(result.centralKobo).toBe(5_600_000);
  });

  it('nets reversals off and flags a negative month instead of paying it', () => {
    const reversed = [
      ...payments,
      pay('2026-10', -2_000_000, [line('arch', -100_000), line('gs', -85_000)], -1_600_000),
    ];
    expect(
      computePayout(reversed, '2026-10').lines.find((l) => l.personId === 'arch').earnedKobo,
    ).toBe(250_000);
    const onlyReversal = [pay('2026-12', -1_000_000, [line('arch', -50_000)], -800_000)];
    const result = computePayout(onlyReversal, '2026-12');
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual([{ personId: 'arch', earnedKobo: -50_000 }]);
  });

  it('gives an empty payout for a month with no payments', () => {
    expect(computePayout(payments, '2026-08')).toMatchObject({ lines: [], totalKobo: 0 });
  });
});

describe('month must be over', () => {
  it('refuses the current and future months', () => {
    expect(() => assertPeriodClosed('2026-11', '2026-11')).toThrow(/not over/);
    expect(() => assertPeriodClosed('2026-12', '2026-11')).toThrow();
    expect(() => assertPeriodClosed('2026-10', '2026-11')).not.toThrow();
    expect(() => assertPeriodClosed('Oct', '2026-11')).toThrow();
  });
});

describe('detecting a stale approval', () => {
  const a = [
    { personId: 'a', earnedKobo: 100 },
    { personId: 'b', earnedKobo: 50 },
  ];
  it('has the same fingerprint for the same lines in any order', () => {
    expect(fingerprint(a)).toBe(fingerprint([...a].reverse()));
    expect(fingerprint(a)).not.toBe(fingerprint([{ personId: 'a', earnedKobo: 101 }, a[1]]));
  });
  it('lists exactly what changed', () => {
    expect(
      diffLines(a, [
        { personId: 'a', earnedKobo: 120 },
        { personId: 'c', earnedKobo: 10 },
      ]),
    ).toEqual([
      { personId: 'a', preparedKobo: 100, currentKobo: 120 },
      { personId: 'b', preparedKobo: 50, currentKobo: 0 },
      { personId: 'c', preparedKobo: 0, currentKobo: 10 },
    ]);
    expect(diffLines(a, a)).toEqual([]);
  });
});

describe('deciding', () => {
  it('only a pending payout can be decided', () => {
    expect(() => assertCanDecide({ status: 'pending' })).not.toThrow();
    expect(() => assertCanDecide({ status: 'approved' })).toThrow(/already/);
    expect(() => assertCanDecide({ status: 'rejected' })).toThrow(/already/);
  });
});
