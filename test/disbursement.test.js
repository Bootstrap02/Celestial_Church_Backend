import { describe, expect, it } from 'vitest';
import {
  APPROVAL_STEPS,
  LIVE_STATUSES,
  approvalProgress,
  assertBankListReleased,
  assertCanConfirmBank,
  assertCanDecideStep,
  assertCanMarkSent,
  buildBankList,
  statusAfterApproval,
  validateBankConfirmation,
  waitingFor,
} from '../src/services/disbursement.js';
import { permissionsForRole } from '../src/services/role-permissions.js';

const actorOf = (id, role) => ({ id, permissions: permissionsForRole(role) });
const ag = actorOf('u-ag', 'accountant-general');
const director = actorOf('u-dir', 'director-admin');
const pastor = actorOf('u-pastor', 'highest-authority');

describe('the approval chain', () => {
  it('runs Accountant General, then Director of Admin, then Pastor, then releases the list', () => {
    expect(APPROVAL_STEPS.map((step) => step.label)).toEqual(['Accountant General', 'Director of Admin', 'Pastor']);
    expect(statusAfterApproval(APPROVAL_STEPS[0])).toBe('awaiting-director');
    expect(statusAfterApproval(APPROVAL_STEPS[1])).toBe('awaiting-pastor');
    expect(statusAfterApproval(APPROVAL_STEPS[2])).toBe('approved');
  });
  it('only the person whose turn it is may decide', () => {
    expect(assertCanDecideStep({ batch: { status: 'pending' }, actor: ag }).key).toBe('accountant');
    expect(() => assertCanDecideStep({ batch: { status: 'pending' }, actor: director })).toThrow(/Accountant General/);
    expect(assertCanDecideStep({ batch: { status: 'awaiting-director' }, actor: director }).key).toBe('director');
    expect(() => assertCanDecideStep({ batch: { status: 'awaiting-director' }, actor: ag })).toThrow(/Director of Admin/);
    expect(assertCanDecideStep({ batch: { status: 'awaiting-pastor' }, actor: pastor }).key).toBe('pastor');
  });
  it('the financial admin, who confirms payments, has no say in the payout', () => {
    const finance = actorOf('u-fin', 'financial-admin');
    for (const status of ['pending', 'awaiting-director', 'awaiting-pastor'])
      expect(() => assertCanDecideStep({ batch: { status }, actor: finance })).toThrow();
  });
  it('one person cannot give two of the three approvals, even the Pastor', () => {
    const batch = { status: 'awaiting-pastor', approvals: [{ step: 'accountant', by: 'u-pastor' }] };
    expect(() => assertCanDecideStep({ batch, actor: pastor })).toThrow(/two of the three/);
    expect(assertCanDecideStep({ batch: { ...batch, approvals: [{ step: 'accountant', by: 'u-ag' }] }, actor: pastor }).key).toBe('pastor');
  });
  it('nobody decides a list that is fully approved, rejected, or already with the bank', () => {
    for (const status of ['approved', 'sent-to-bank', 'paid', 'rejected'])
      expect(() => assertCanDecideStep({ batch: { status }, actor: pastor })).toThrow(/not waiting/);
  });
  it('shows who has approved and who is being waited for', () => {
    const batch = {
      status: 'awaiting-director',
      approvals: [{ step: 'accountant', by: 'u-ag', byName: 'A. Accountant', at: '2026-12-07T09:00:00Z', note: 'ok' }],
    };
    expect(approvalProgress(batch).map((step) => step.state)).toEqual(['done', 'waiting', 'later']);
    expect(approvalProgress(batch)[0]).toMatchObject({ byName: 'A. Accountant', note: 'ok' });
    expect(waitingFor('awaiting-director')).toEqual({ key: 'director', label: 'Director of Admin' });
    expect(waitingFor('approved')).toBeNull();
  });
  it('a rejected list can be prepared again, every other status holds the month', () => {
    expect(LIVE_STATUSES).not.toContain('rejected');
    expect(LIVE_STATUSES).toEqual(expect.arrayContaining(['pending', 'awaiting-director', 'awaiting-pastor', 'approved', 'sent-to-bank', 'paid']));
  });
});

describe('the bank leg', () => {
  it('releases the letter only after the third approval', () => {
    for (const status of ['pending', 'awaiting-director', 'awaiting-pastor', 'rejected'])
      expect(() => assertBankListReleased({ status })).toThrow(/three approvals/);
    for (const status of ['approved', 'sent-to-bank', 'paid']) expect(() => assertBankListReleased({ status })).not.toThrow();
  });
  it('marks as sent once, and only when approved', () => {
    expect(() => assertCanMarkSent({ status: 'approved' })).not.toThrow();
    expect(() => assertCanMarkSent({ status: 'awaiting-pastor' })).toThrow(/three approvals/);
    expect(() => assertCanMarkSent({ status: 'sent-to-bank' })).toThrow(/already/);
  });
  it("records the bank's answer only after the list went to the bank, and only once", () => {
    expect(() => assertCanConfirmBank({ status: 'approved' })).toThrow(/sent to the bank/);
    expect(() => assertCanConfirmBank({ status: 'sent-to-bank' })).not.toThrow();
    expect(() => assertCanConfirmBank({ status: 'paid' })).toThrow(/already/);
  });
  it("needs the bank's reference or receipt, and the date it paid", () => {
    const now = new Date('2026-12-16T10:00:00+01:00');
    expect(validateBankConfirmation({ bankReference: ' ZB/2026/889 ', paidOn: '2026-12-15' }, { now })).toEqual({
      bankReference: 'ZB/2026/889',
      paidOn: '2026-12-15',
      note: '',
    });
    expect(validateBankConfirmation({ paidOn: '2026-12-15' }, { hasReceiptImage: true, now }).bankReference).toBe('');
    expect(() => validateBankConfirmation({ paidOn: '2026-12-15' }, { now })).toThrow(/reference/);
    expect(() => validateBankConfirmation({ bankReference: 'x', paidOn: '2026-12-31' }, { now })).toThrow(/future/);
    expect(() => validateBankConfirmation({ bankReference: 'x', paidOn: 'yesterday' }, { now })).toThrow(/date/);
  });
});

describe('who goes in the bank letter', () => {
  const bank = (confirmed) => ({ bankName: 'Zenith', accountName: 'A Person', accountNumber: '0123456789', confirmed });
  const lines = [
    { personId: 'a', name: 'Ade', earnedKobo: 500_000, bank: bank(true) },
    { personId: 'b', name: 'Bola', earnedKobo: 300_000, bank: null },
    { personId: 'c', name: 'Chidi', earnedKobo: 200_000, bank: bank(false) },
    { personId: 'd', name: 'Dayo', earnedKobo: 100_000, bank: { ...bank(true), accountName: '' } },
  ];
  it('lists people with checked details, and reports the rest with the reason', () => {
    const list = buildBankList(lines);
    expect(list.rows.map((row) => row.personId)).toEqual(['a', 'd']);
    expect(list.totalKobo).toBe(600_000);
    expect(list.excluded).toEqual([
      { personId: 'b', name: 'Bola', earnedKobo: 300_000, reason: 'no-bank-details' },
      { personId: 'c', name: 'Chidi', earnedKobo: 200_000, reason: 'not-confirmed' },
    ]);
    expect(list.excludedKobo).toBe(500_000);
  });
  it('falls back to the person\u2019s name when the account name is empty', () => {
    expect(buildBankList(lines).rows[1].accountName).toBe('Dayo');
  });
});
