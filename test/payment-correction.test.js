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
  it('only the finance staff member who confirmed a receipt payment may correct it', () => {
    const payment = { source: 'receipt', recordedBy: 'acc-fin', payerPersonId: 'p-priest' };
    expect(canInitiateCorrection({ payment, actor: admin }).ok).toBe(true);
    expect(canInitiateCorrection({ payment, actor: priest }).ok).toBe(false);
    expect(canInitiateCorrection({ payment, actor: arch }).ok).toBe(false);
  });
  it('only the finance staff member who entered a manual record may correct it', () => {
    const payment = { source: 'manual-history', recordedBy: 'acc-fin', payerPersonId: 'p-priest' };
    expect(canInitiateCorrection({ payment, actor: admin }).ok).toBe(true);
    expect(canInitiateCorrection({ payment, actor: priest }).ok).toBe(false);
  });
  it('reversals and already reversed payments cannot be corrected', () => {
    const base = { source: 'receipt', recordedBy: 'acc-priest', payerPersonId: 'p-priest' };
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
  const pending = { status: 'pending', initiatedBy: 'acc-priest' };
  const approved = { status: 'approved', initiatedBy: 'acc-priest' };
  const ag = { id: 'acc-ag' };
  it('goes pending -> approved by the Accountant General -> applied by a financial admin', () => {
    expect(nextStatus(pending, 'approve', ag)).toBe('approved');
    expect(nextStatus(approved, 'apply', admin)).toBe('applied');
  });
  it('can never be made before it is approved, or decided twice', () => {
    expect(() => nextStatus(pending, 'apply', admin)).toThrow(/cannot be made/);
    expect(() => nextStatus({ status: 'applied', initiatedBy: 'x' }, 'approve', ag)).toThrow();
    expect(() => nextStatus(approved, 'approve', ag)).toThrow();
  });
  it('the Accountant General may still decline after approving, before it is made', () => {
    expect(nextStatus(approved, 'reject', ag)).toBe('rejected');
  });
  it('the initiator cannot approve or decline his own request, but can withdraw it while pending', () => {
    expect(() => nextStatus(pending, 'approve', priest)).toThrow(/own request/);
    expect(nextStatus(pending, 'cancel', priest)).toBe('cancelled');
    expect(() => nextStatus(pending, 'cancel', admin)).toThrow(/Only the person/);
    expect(() => nextStatus(approved, 'cancel', priest)).toThrow(/cannot be/);
  });
  it("a financial admin may make his own approved request, because the approval was the Accountant General's", () => {
    expect(nextStatus({ status: 'approved', initiatedBy: 'acc-fin' }, 'apply', admin)).toBe(
      'applied',
    );
    expect(() =>
      nextStatus({ status: 'pending', initiatedBy: 'acc-fin' }, 'approve', admin),
    ).toThrow(/own request/);
  });
  it('needs the right permission for each action', () => {
    expect(permissionFor(pending, 'approve')).toBe('correction:approve');
    expect(permissionFor(pending, 'reject')).toBe('correction:approve');
    expect(permissionFor(approved, 'apply')).toBe('correction:apply');
    expect(permissionFor(pending, 'cancel')).toBe('correction:request');
  });
  it('tells the right people', () => {
    expect(recipientsFor('submitted', pending)).toEqual({
      accounts: [],
      permissions: ['correction:approve'],
    });
    expect(recipientsFor('approved', approved)).toEqual({
      accounts: ['acc-priest'],
      permissions: ['correction:apply'],
    });
    const done = recipientsFor('applied', approved);
    expect(done.accounts).toEqual(['acc-priest']);
    expect(done.permissions).toEqual(['correction:approve', 'correction:apply']);
  });
});
