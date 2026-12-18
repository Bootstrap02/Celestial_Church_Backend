import { describe, expect, it } from 'vitest';
import { createLiveProvider } from '../src/integrations/paystack/live-provider.js';
import { mockPaystackProvider } from '../src/integrations/paystack/mock-provider.js';
import { balanceShortfall } from '../src/services/payout-transfers.js';
import { buildMonthlyReport } from '../src/services/report.js';

describe('balanceShortfall', () => {
  it('is zero when the balance covers the group', () => {
    expect(balanceShortfall({ balanceKobo: 5_000_000, neededKobo: 5_000_000 })).toBe(0);
    expect(balanceShortfall({ balanceKobo: 9_000_000, neededKobo: 5_000_000 })).toBe(0);
  });
  it('says how much is missing when the balance is short', () => {
    expect(balanceShortfall({ balanceKobo: 3_000_000, neededKobo: 5_000_000 })).toBe(2_000_000);
    expect(balanceShortfall({ balanceKobo: 0, neededKobo: 100 })).toBe(100);
  });
  it('never blocks when the balance is not known', () => {
    expect(balanceShortfall({ balanceKobo: null, neededKobo: 5_000_000 })).toBe(0);
    expect(balanceShortfall({ balanceKobo: undefined, neededKobo: 5_000_000 })).toBe(0);
  });
});

describe('Paystack balance', () => {
  it('reads the naira balance in kobo from the live API', async () => {
    const calls = [];
    const impl = async (url, options) => {
      calls.push({ url, method: options.method });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: true,
          data: [
            { currency: 'GHS', balance: 5 },
            { currency: 'NGN', balance: 200_000_000 },
          ],
        }),
      };
    };
    const provider = createLiveProvider({ secretKey: 'sk_test_x', fetchImpl: impl });
    const result = await provider.getBalance();
    expect(result).toEqual({ balanceKobo: 200_000_000, currency: 'NGN' });
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toContain('/balance');
  });
  it('practice mode reports no balance (so nothing is blocked)', async () => {
    const result = await mockPaystackProvider.getBalance();
    expect(result.balanceKobo).toBeNull();
    expect(result.simulated).toBe(true);
  });
});

describe('monthly report shows Paystack fees', () => {
  const units = [
    { id: 'r1', type: 'region', name: 'Lagos Region', parentId: null },
    { id: 'p1', type: 'parish', name: 'P1', parentId: 'r1' },
  ];
  const pay = (extra) => ({
    parishId: 'p1',
    period: '2026-10',
    coversPeriod: '2026-10',
    amountKobo: 5_000_000,
    estimatedIncomeKobo: 10_000_000,
    lines: [],
    unclaimedKobo: 0,
    centralKobo: 4_048_096,
    reversalOf: null,
    ...extra,
  });
  it('adds fees up per region and in the total, and treats a missing fee as zero', () => {
    const report = buildMonthlyReport({
      payments: [pay({ feeKobo: 30_000 }), pay({})],
      units,
      period: '2026-10',
    });
    expect(report.rows[0].feeKobo).toBe(30_000);
    expect(report.totals.feeKobo).toBe(30_000);
  });
});
