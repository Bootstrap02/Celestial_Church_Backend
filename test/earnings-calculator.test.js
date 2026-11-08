import { describe, expect, it } from 'vitest';
import { calculateEarnings, estimateGrossIncome } from '../src/services/earnings-calculator.js';
import { nairaToKobo } from '../src/utils/money.js';

const chain = (overrides = {}) =>
  ['archdiocese', 'superintendent', 'general-superintendent', 'regional-head'].map((key) => ({
    key,
    rateBp: 500,
    beneficiaryId: `${key}-1`,
    ...overrides[key],
  }));

describe('calculateEarnings: sequential 5% chain', () => {
  it("matches the owner's worked example for a 50,000 payment", () => {
    const result = calculateEarnings({ amountKobo: nairaToKobo('50000'), levels: chain() });

    expect(result.shares.map((share) => share.shareKobo)).toEqual([
      250_000, // archdiocese: 5% of 50,000.00
      237_500, // superintendent: 5% of 47,500.00
      225_625, // general superintendent: 5% of 45,125.00 = 2,256.25
      214_344, // regional head: 5% of 42,868.75 = 2,143.4375, rounded to the kobo
    ]);
    expect(result.shares.map((share) => share.remainingKobo)).toEqual([
      4_750_000, 4_512_500, 4_286_875, 4_072_531,
    ]);
    expect(result.remainderKobo).toBe(4_072_531);
    expect(result.centralKobo).toBe(4_072_531);
  });

  it('applies each level to the remaining balance, not the original amount', () => {
    const result = calculateEarnings({ amountKobo: 1_000_000, levels: chain() });
    expect(result.shares[1].baseKobo).toBe(950_000);
    expect(result.shares[1].shareKobo).not.toBe(50_000);
  });

  it('always balances to the kobo', () => {
    for (const amount of [1, 7, 99, 101, 12_345, 5_000_000, 987_654_321]) {
      const result = calculateEarnings({ amountKobo: amount, levels: chain() });
      expect(result.claimedKobo + result.unclaimedKobo + result.remainderKobo).toBe(amount);
      expect(result.claimedKobo + result.centralKobo).toBe(amount);
    }
  });

  it('keeps a vacant level in the chain: its share stays in the central account', () => {
    const full = calculateEarnings({ amountKobo: 5_000_000, levels: chain() });
    const vacant = calculateEarnings({
      amountKobo: 5_000_000,
      levels: chain({ superintendent: { beneficiaryId: null } }),
    });

    // The officers above the vacancy earn exactly what they would have earned anyway.
    expect(vacant.shares[2].shareKobo).toBe(full.shares[2].shareKobo);
    expect(vacant.shares[3].shareKobo).toBe(full.shares[3].shareKobo);
    expect(vacant.shares[1].vacant).toBe(true);
    expect(vacant.unclaimedKobo).toBe(237_500);
    expect(vacant.claimedKobo).toBe(full.claimedKobo - 237_500);
    expect(vacant.centralKobo).toBe(full.centralKobo + 237_500);
  });

  it('uses whatever rates the rule supplies', () => {
    const result = calculateEarnings({
      amountKobo: 1_000_000,
      levels: [
        { key: 'a', rateBp: 1000, beneficiaryId: 'x' },
        { key: 'b', rateBp: 250, beneficiaryId: 'y' },
      ],
    });
    expect(result.shares.map((share) => share.shareKobo)).toEqual([100_000, 22_500]);
  });

  it('returns the whole payment to central when there are no levels', () => {
    const result = calculateEarnings({ amountKobo: 5_000, levels: [] });
    expect(result.centralKobo).toBe(5_000);
    expect(result.shares).toEqual([]);
  });

  it('is deterministic', () => {
    const input = { amountKobo: 3_333_333, levels: chain() };
    expect(calculateEarnings(input)).toEqual(calculateEarnings(input));
  });

  it('rejects zero, negative, fractional or unsafe amounts', () => {
    for (const amountKobo of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 2, '100', null]) {
      expect(() => calculateEarnings({ amountKobo, levels: chain() })).toThrow();
    }
  });

  it('rejects bad rules', () => {
    expect(() =>
      calculateEarnings({ amountKobo: 100, levels: [{ key: 'a', rateBp: 10_001 }] }),
    ).toThrow();
    expect(() =>
      calculateEarnings({ amountKobo: 100, levels: [{ key: 'a', rateBp: -1 }] }),
    ).toThrow();
    expect(() =>
      calculateEarnings({
        amountKobo: 100,
        levels: [
          { key: 'a', rateBp: 500 },
          { key: 'a', rateBp: 500 },
        ],
      }),
    ).toThrow();
    expect(() => calculateEarnings({ amountKobo: 100, levels: [{ rateBp: 500 }] })).toThrow();
  });
});

describe('estimateGrossIncome', () => {
  it('treats the payment as a share of income (50% -> double)', () => {
    expect(estimateGrossIncome(5_000_000, 5000)).toBe(10_000_000);
  });

  it('follows a different submission rate if the church changes it', () => {
    expect(estimateGrossIncome(5_000_000, 2500)).toBe(20_000_000);
  });

  it('refuses a zero submission rate', () => {
    expect(() => estimateGrossIncome(5_000_000, 0)).toThrow();
  });
});
