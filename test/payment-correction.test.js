import { describe, expect, it } from 'vitest';
import {
  canInitiateCorrection,
  describeChanges,
  nextStatus,
  permissionFor,
  recipientsFor,
  validateChanges,
} from '../src/services/payment-correction.js';

const priest = { id: 'acc-priest', personId: 'p-priest' };
const arch = { id: 'acc-arch', personId: 'p-arch' };
const admin = { id: 'acc-fin', personId: 'p-fin' };

describe('who may start a correction', () => {
  it('a priest may correct his own Paystack payment, but his Archdiocese may not', () => {
    const payment = { source: 'paystack', recordedBy: null, payerPersonId: 'p-priest' };
    expect(canInitiateCorrection({ payment, actor: priest }).ok).toBe(true);
    expect(canInitiateCorrection({ payment, actor: arch }).ok).toBe(false);
  });
  it('only the finance staff member who entered a manual record may correct it', () => {
    const payment = { source: 'manual-history', recordedBy: 'acc-fin', payerPersonId: 'p-priest' };
    expect(canInitiateCorrection({ payment, actor: admin }).ok).toBe(true);
    expect(canInitiateCorrection({ payment, actor: priest }).ok).toBe(false);
  });
  it('reversals and already reversed payments cannot be corrected', () => {
    const base = { source: 'paystack', payerPersonId: 'p-priest' };
    expect(canInitiateCorrection({ payment: { ...base, reversalOf: 'x' }, actor: priest }).ok).toBe(
      false,
    );
    expect(
      canInitiateCorrection({ payment: { ...base, isReversed: true }, actor: priest }).ok,
    ).toBe(false);
  });
});

describe('what may be changed', () => {
  const now = new Date('2026-11-08T10:00:00Z');
  it('accepts amount, date, month and note', () => {
    expect(
      validateChanges(
        'amend',
        { amountKobo: 500000, coversPeriod: '2026-10', note: ' typo ' },
        { now },
      ),
    ).toEqual({ amountKobo: 500000, coversPeriod: '2026-10', note: 'typo' });
  });
  it('rejects unknown fields, bad values and empty changes', () => {
    expect(() => validateChanges('amend', { parishId: 'x' }, { now })).toThrow(
      /cannot be corrected/,
    );
    expect(() => validateChanges('amend', { amountKobo: -5 }, { now })).toThrow();
    expect(() => validateChanges('amend', { amountKobo: 10.5 }, { now })).toThrow();
    expect(() => validateChanges('amend', { paidAt: '2027-01-01' }, { now })).toThrow(/future/);
    expect(() => validateChanges('amend', {}, { now })).toThrow();
    expect(() => validateChanges('nope', {}, { now })).toThrow();
  });
  it('a void needs no changes', () => {
    expect(validateChanges('void', undefined, { now })).toEqual({});
  });
  it('describes only what differs', () => {
    const original = {
      amountKobo: 100,
      paidAt: '2026-10-01T00:00:00Z',
      coversPeriod: '2026-10',
      note: '',
    };
    expect(describeChanges(original, { amountKobo: 100, coversPeriod: '2026-09' })).toEqual([
      { field: 'coversPeriod', label: 'Month settled', before: '2026-10', after: '2026-09' },
    ]);
  });
});

describe('the approval path', () => {
  const review = { status: 'review', initiatedBy: 'acc-priest' };
  const escalated = { status: 'escalated', initiatedBy: 'acc-priest' };
  it('goes review -> escalated -> applied', () => {
    expect(nextStatus(review, 'escalate', admin)).toBe('escalated');
    expect(nextStatus(escalated, 'approve', { id: 'acc-ag' })).toBe('applied');
  });
  it('cannot skip the review stage or decide twice', () => {
    expect(() => nextStatus(review, 'approve', { id: 'acc-ag' })).toThrow(/cannot be/);
    expect(() =>
      nextStatus({ status: 'applied', initiatedBy: 'x' }, 'approve', { id: 'y' }),
    ).toThrow();
  });
  it('the initiator cannot decide on his own request, but can withdraw it', () => {
    expect(() => nextStatus(escalated, 'approve', priest)).toThrow(/own request/);
    expect(nextStatus(review, 'cancel', priest)).toBe('cancelled');
    expect(() => nextStatus(review, 'cancel', admin)).toThrow(/Only the person/);
  });
  it('needs the right permission at each stage', () => {
    expect(permissionFor(review, 'escalate')).toBe('correction:review');
    expect(permissionFor(escalated, 'approve')).toBe('correction:approve');
    expect(permissionFor(review, 'reject')).toBe('correction:review');
    expect(permissionFor(escalated, 'reject')).toBe('correction:approve');
  });
  it('tells the right people', () => {
    expect(recipientsFor('submitted', review)).toEqual({
      accounts: [],
      permissions: ['correction:review'],
    });
    expect(recipientsFor('escalated', escalated).permissions).toEqual(['correction:approve']);
    const done = recipientsFor('applied', escalated);
    expect(done.accounts).toEqual(['acc-priest']);
    expect(done.permissions).toEqual(['correction:review', 'correction:approve']);
  });
});
