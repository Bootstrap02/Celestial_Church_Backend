import { describe, expect, it } from 'vitest';
import {
  createLiveProvider,
  PaystackApiError,
} from '../src/integrations/paystack/live-provider.js';
import { mockPaystackProvider } from '../src/integrations/paystack/mock-provider.js';

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({
      url,
      method: options.method,
      headers: options.headers,
      body: options.body ? JSON.parse(options.body) : null,
    });
    const next = responses.shift();
    return { ok: next.ok ?? true, status: next.status ?? 200, json: async () => next.body };
  };
  return { impl, calls };
}

describe('live provider request shapes (no network)', () => {
  it('creates a customer then a dedicated account, authenticated with the secret key', async () => {
    const { impl, calls } = fakeFetch([
      { body: { status: true, data: { customer_code: 'CUS_1' } } },
      {
        body: {
          status: true,
          data: {
            account_number: '9912345678',
            account_name: 'ADA OKAFOR',
            bank: { name: 'Test Bank' },
          },
        },
      },
    ]);
    const provider = createLiveProvider({ secretKey: 'sk_test_x', fetchImpl: impl });
    const result = await provider.createDedicatedVirtualAccount({
      email: 'a@b.c',
      firstName: 'Ada',
      lastName: 'Okafor',
      phone: '0803',
    });
    expect(result).toEqual({
      customerCode: 'CUS_1',
      accountNumber: '9912345678',
      bankName: 'Test Bank',
      accountName: 'ADA OKAFOR',
    });
    expect(calls[0].url).toBe('https://api.paystack.co/customer');
    expect(calls[0].headers.Authorization).toBe('Bearer sk_test_x');
    expect(calls[1].url).toBe('https://api.paystack.co/dedicated_account');
    expect(calls[1].body.customer).toBe('CUS_1');
    expect(calls[1].body.preferred_bank).toBe('test-bank');
  });

  it('sends a transfer in kobo from the balance with a fixed reference', async () => {
    const { impl, calls } = fakeFetch([
      { body: { status: true, data: { recipient_code: 'RCP_1' } } },
      { body: { status: true, data: { transfer_code: 'TRF_1', status: 'pending' } } },
    ]);
    const provider = createLiveProvider({ secretKey: 'sk_test_x', fetchImpl: impl });
    const recipient = await provider.createTransferRecipient({
      name: 'Ada',
      accountNumber: '0123456789',
      bankCode: '058',
    });
    const transfer = await provider.transfer({
      amountKobo: 350_000,
      recipientCode: recipient.recipientCode,
      reference: 'payout-b1-a',
      reason: 'Earnings Oct 2026',
    });
    expect(calls[0].body).toMatchObject({
      type: 'nuban',
      account_number: '0123456789',
      bank_code: '058',
      currency: 'NGN',
    });
    expect(calls[1].body).toMatchObject({
      source: 'balance',
      amount: 350_000,
      recipient: 'RCP_1',
      reference: 'payout-b1-a',
    });
    expect(transfer).toEqual({ transferCode: 'TRF_1', status: 'pending' });
  });

  it('reports Paystack failures without leaking the key', async () => {
    const { impl } = fakeFetch([
      { ok: false, status: 400, body: { status: false, message: 'Invalid account number' } },
    ]);
    const provider = createLiveProvider({ secretKey: 'sk_test_secret123', fetchImpl: impl });
    let error;
    try {
      await provider.createTransferRecipient({ name: 'x', accountNumber: '1', bankCode: '1' });
    } catch (caught) {
      error = caught;
    }
    expect(error instanceof PaystackApiError).toBe(true);
    expect(error.message).toBe('Invalid account number');
    expect(JSON.stringify(error)).not.toContain('secret123');
  });

  it('will not be built without a key', () => {
    expect(() => createLiveProvider({ secretKey: '' })).toThrow(/secret key/);
  });
});

describe('mock provider', () => {
  it('gives a repeatable fake account and never claims real money moved', async () => {
    const one = await mockPaystackProvider.createDedicatedVirtualAccount({
      email: 'a@b.c',
      firstName: 'Ada',
      lastName: 'Okafor',
    });
    const two = await mockPaystackProvider.createDedicatedVirtualAccount({
      email: 'a@b.c',
      firstName: 'Ada',
      lastName: 'Okafor',
    });
    expect(one.accountNumber).toBe(two.accountNumber);
    expect(one.accountNumber).toMatch(/^99\d{8}$/);
    expect(one.bankName).toMatch(/no real money/);
    expect((await mockPaystackProvider.transfer({ reference: 'payout-x-y' })).simulated).toBe(true);
  });
});

describe('transfer webhook amount', () => {
  it('carries the amount Paystack reports so it can be cross-checked', async () => {
    const { parseTransferEvent } = await import('../src/integrations/paystack/events.js');
    expect(
      parseTransferEvent({ event: 'transfer.success', data: { reference: 'r1', amount: 250000 } })
        .amountKobo,
    ).toBe(250000);
    expect(
      parseTransferEvent({ event: 'transfer.failed', data: { reference: 'r1' } }).amountKobo,
    ).toBeNull();
  });
});
