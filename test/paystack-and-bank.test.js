import { describe, expect, it } from 'vitest';
import { BankAccountError, maskAccountNumber, publicBankAccount, redactBankAccounts, validateBankAccount } from '../src/services/bank-account.js';
import { parseChargeSuccess, parseTransferEvent, signBody, verifySignature } from '../src/integrations/paystack/events.js';
import { payoutBlockReason, paystackConfigProblems } from '../src/integrations/paystack/guards.js';
import { planTransfers, summariseTransfers, transferReference } from '../src/services/payout-transfers.js';

const good = { accountNumber: '0123456789', bankCode: '058', accountName: 'Ada Okafor', bankName: 'GTBank' };

describe('bank account', () => {
  it('accepts a valid account and tidies spaces', () => {
    expect(validateBankAccount({ ...good, accountNumber: '0123 456 789' }).accountNumber).toBe('0123456789');
  });
  it('rejects bad numbers, missing bank and name', () => {
    expect(() => validateBankAccount({ ...good, accountNumber: '12345' })).toThrow(BankAccountError);
    expect(() => validateBankAccount({ ...good, accountNumber: '01234567ab' })).toThrow();
    expect(() => validateBankAccount({ ...good, bankCode: '' })).toThrow(/bank/i);
    expect(() => validateBankAccount({ ...good, accountName: 'A' })).toThrow(/name/i);
  });
  it('masks everything but the last four digits', () => {
    expect(maskAccountNumber('0123456789')).toBe('******6789');
    expect(maskAccountNumber('12')).toBe('');
    expect(publicBankAccount(good)).toEqual({ bankCode: '058', bankName: 'GTBank', accountName: 'Ada Okafor', accountNumberMasked: '******6789' });
    expect(publicBankAccount(null)).toBeNull();
  });
  it('redacts full numbers anywhere in a nested object', () => {
    const out = redactBankAccounts({ payload: { bankAccount: good, list: [{ accountNumber: '9999999999' }] } });
    expect(JSON.stringify(out)).not.toContain('0123456789');
    expect(JSON.stringify(out)).not.toContain('9999999999');
    expect(out.payload.bankAccount.accountNumber).toBe('******6789');
  });
});

describe('webhook signature', () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const secret = 'sk_test_abc';
  it('accepts the right signature over the exact bytes', () => {
    expect(verifySignature(body, signBody(body, secret), secret)).toBe(true);
  });
  it('rejects a wrong secret, a changed body, a missing or junk signature', () => {
    const sig = signBody(body, secret);
    expect(verifySignature(body, sig, 'sk_test_other')).toBe(false);
    expect(verifySignature(Buffer.from('{"event":"charge.success","x":1}'), sig, secret)).toBe(false);
    expect(verifySignature(body, '', secret)).toBe(false);
    expect(verifySignature(body, 'zzzz', secret)).toBe(false);
    expect(verifySignature(body, sig, '')).toBe(false);
  });
});

describe('charge.success', () => {
  const event = (data = {}) => ({
    event: 'charge.success',
    data: { status: 'success', reference: 'ref1', amount: 5_000_000, currency: 'NGN', paid_at: '2026-11-03T09:00:00.000Z',
      authorization: { receiver_bank_account_number: '9912345678' }, ...data },
  });
  it('reads reference, amount in kobo, date and receiving account', () => {
    expect(parseChargeSuccess(event())).toMatchObject({ reference: 'ref1', amountKobo: 5_000_000, accountNumber: '9912345678' });
    expect(parseChargeSuccess(event({ authorization: {}, dedicated_account: { account_number: '9900000001' } })).accountNumber).toBe('9900000001');
  });
  it('refuses odd events: failed, no reference, bad amount, foreign currency', () => {
    expect(() => parseChargeSuccess({ event: 'charge.failed', data: {} })).toThrow();
    expect(() => parseChargeSuccess(event({ status: 'failed' }))).toThrow();
    expect(() => parseChargeSuccess(event({ reference: '' }))).toThrow();
    expect(() => parseChargeSuccess(event({ amount: 10.5 }))).toThrow();
    expect(() => parseChargeSuccess(event({ amount: 0 }))).toThrow();
    expect(() => parseChargeSuccess(event({ currency: 'USD' }))).toThrow(/NGN/);
  });
  it('reads transfer outcomes', () => {
    expect(parseTransferEvent({ event: 'transfer.failed', data: { reference: 'r', reason: 'bad account' } })).toMatchObject({ status: 'failed', reference: 'r' });
    expect(() => parseTransferEvent({ event: 'charge.success', data: {} })).toThrow();
  });
});

describe('Paystack safety guards', () => {
  it('lets mock mode run with no keys', () => {
    expect(paystackConfigProblems({ mode: 'mock', secretKey: '' })).toEqual([]);
  });
  it('needs test keys in test mode', () => {
    expect(paystackConfigProblems({ mode: 'test', secretKey: 'sk_test_x' })).toEqual([]);
    expect(paystackConfigProblems({ mode: 'test', secretKey: 'sk_live_x' }).length).toBeGreaterThan(0);
    expect(paystackConfigProblems({ mode: 'test', secretKey: '' }).length).toBeGreaterThan(0);
  });
  it('blocks live mode unless explicitly allowed, and needs a live key', () => {
    expect(paystackConfigProblems({ mode: 'live', secretKey: 'sk_live_x', allowLive: false })[0]).toMatch(/blocked/i);
    expect(paystackConfigProblems({ mode: 'live', secretKey: 'sk_live_x', allowLive: true })).toEqual([]);
    expect(paystackConfigProblems({ mode: 'live', secretKey: 'sk_test_x', allowLive: true }).length).toBeGreaterThan(0);
  });
  it('never lets a live key sit in mock or test mode', () => {
    expect(paystackConfigProblems({ mode: 'mock', secretKey: 'sk_live_x' }).length).toBeGreaterThan(0);
    expect(paystackConfigProblems({ mode: 'test', secretKey: 'sk_live_x' }).length).toBeGreaterThan(0);
  });
  it('only sends approved payouts and only when switched on', () => {
    expect(payoutBlockReason({ mode: 'test', payoutsEnabled: true, batchStatus: 'pending' })).toMatch(/approved/);
    expect(payoutBlockReason({ mode: 'test', payoutsEnabled: false, batchStatus: 'approved' })).toMatch(/switched off/);
    expect(payoutBlockReason({ mode: 'test', payoutsEnabled: true, batchStatus: 'approved' })).toBeNull();
  });
});

describe('transfer plan', () => {
  const batch = { id: 'B1', status: 'approved', lines: [
    { personId: 'a', earnedKobo: 100 }, { personId: 'b', earnedKobo: 200 }, { personId: 'c', earnedKobo: 300 }, { personId: 'd', earnedKobo: 400 },
  ] };
  const people = new Map([['a', { hasBankAccount: true }], ['b', { hasBankAccount: false }], ['c', { hasBankAccount: true }], ['d', { hasBankAccount: true }]]);
  it('sends to people with accounts, skips those without, and never repeats a success', () => {
    const plan = planTransfers({ batch, people, existing: new Map([['c', 'success'], ['d', 'pending']]) });
    expect(plan.toSend.map((t) => t.personId)).toEqual(['a']);
    expect(plan.skippedNoBank).toEqual(['b']);
    expect(plan.alreadyDone).toEqual(['c']);
    expect(plan.inFlight).toEqual(['d']);
  });
  it('plans a retry of a failed transfer only when asked to (the service adds a -rN suffix to the reference)', () => {
    const plan = planTransfers({ batch, people, existing: new Map([['a', 'failed']]), retryFailed: true });
    const a = plan.toSend.find((t) => t.personId === 'a');
    expect(a).toMatchObject({ retry: true, reference: transferReference('B1', 'a'), amountKobo: 100 });
  });
  it('refuses a batch that is not approved', () => {
    expect(() => planTransfers({ batch: { ...batch, status: 'pending' }, people })).toThrow(/approved/);
  });
  it('summarises results', () => {
    const s = summariseTransfers([{ status: 'success' }, { status: 'failed' }, { status: 'skipped-no-bank' }, { status: 'pending' }]);
    expect(s).toMatchObject({ total: 4, success: 1, failed: 1, pending: 1, skippedNoBank: 1, allDone: false });
    expect(summariseTransfers([{ status: 'success' }]).allDone).toBe(true);
  });
});

describe('failed transfers are never retried by themselves', () => {
  const batch = { id: 'b1', status: 'approved', lines: [{ personId: 'p1', earnedKobo: 1000 }, { personId: 'p2', earnedKobo: 2000 }] };
  const people = new Map([['p1', { hasBankAccount: true }], ['p2', { hasBankAccount: true }]]);
  it('holds a failed one for a person; the rest still go', () => {
    const plan = planTransfers({ batch, people, existing: new Map([['p1', 'failed']]) });
    expect(plan.toSend.map((item) => item.personId)).toEqual(['p2']);
    expect(plan.needsAttention).toEqual(['p1']);
  });
  it('sends it again only when asked to retry', () => {
    const plan = planTransfers({ batch, people, existing: new Map([['p1', 'reversed'], ['p2', 'success']]), retryFailed: true });
    expect(plan.toSend.map((item) => [item.personId, item.retry])).toEqual([['p1', true]]);
  });
});
