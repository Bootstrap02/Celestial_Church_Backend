import { describe, expect, it } from 'vitest';
import {
  applyBasisPoints,
  divideByBasisPoints,
  formatNaira,
  nairaToKobo,
  percentToBasisPoints,
} from '../src/utils/money.js';

describe('nairaToKobo', () => {
  it('converts typed naira amounts to whole kobo', () => {
    expect(nairaToKobo('50000')).toBe(5_000_000);
    expect(nairaToKobo('50,000.5')).toBe(5_000_050);
    expect(nairaToKobo('₦137.26')).toBe(13_726);
    expect(nairaToKobo(137.26)).toBe(13_726);
    expect(nairaToKobo('0.01')).toBe(1);
  });

  it('rejects anything that is not a plain amount with at most two decimals', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1e5', '12..3', null, undefined, NaN, Infinity]) {
      expect(() => nairaToKobo(bad)).toThrow();
    }
  });

  it('rejects amounts too large to hold exactly', () => {
    expect(() => nairaToKobo('99999999999999999999')).toThrow();
  });
});

describe('formatNaira', () => {
  it('shows kobo as naira with two decimals', () => {
    expect(formatNaira(5_000_000)).toBe('₦50,000.00');
    expect(formatNaira(13_726)).toBe('₦137.26');
    expect(formatNaira(5)).toBe('₦0.05');
  });
});

describe('percentToBasisPoints', () => {
  it('converts percentages to basis points', () => {
    expect(percentToBasisPoints('5')).toBe(500);
    expect(percentToBasisPoints('2.5')).toBe(250);
    expect(percentToBasisPoints('100')).toBe(10_000);
  });

  it('rejects rates over 100% or with too many decimals', () => {
    expect(() => percentToBasisPoints('101')).toThrow();
    expect(() => percentToBasisPoints('1.234')).toThrow();
    expect(() => percentToBasisPoints('-1')).toThrow();
  });
});

describe('applyBasisPoints rounding', () => {
  it('rounds halves up by default', () => {
    // 5% of 4,286,875 kobo = 214,343.75 -> 214,344
    expect(applyBasisPoints(4_286_875, 500)).toBe(214_344);
    // exactly half: 1 kobo at 50% = 0.5 -> 1
    expect(applyBasisPoints(1, 5000)).toBe(1);
  });

  it('supports other rounding modes', () => {
    expect(applyBasisPoints(1, 5000, 'down')).toBe(0);
    expect(applyBasisPoints(1, 5000, 'up')).toBe(1);
    expect(applyBasisPoints(1, 5000, 'half-even')).toBe(0);
    expect(applyBasisPoints(3, 5000, 'half-even')).toBe(2);
  });

  it('stays exact for very large amounts', () => {
    // 5% of 9,000,000,000,000,000 kobo would overflow a float multiplication
    expect(applyBasisPoints(9_000_000_000_000_000, 500)).toBe(450_000_000_000_000);
  });

  it('handles zero', () => {
    expect(applyBasisPoints(0, 500)).toBe(0);
    expect(applyBasisPoints(5_000_000, 0)).toBe(0);
  });
});

describe('divideByBasisPoints', () => {
  it('works back from a part to the whole', () => {
    expect(divideByBasisPoints(5_000_000, 5000)).toBe(10_000_000);
  });

  it('refuses a zero rate', () => {
    expect(() => divideByBasisPoints(100, 0)).toThrow();
  });
});
