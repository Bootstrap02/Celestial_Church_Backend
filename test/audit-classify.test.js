import { describe, expect, it } from 'vitest';
import {
  buildAuditEntry,
  changedFields,
  classifyRequest,
  readableDomains,
  safeMeta,
} from '../src/services/audit-classify.js';

describe('which requests are audited', () => {
  it('records changes to user records', () => {
    expect(classifyRequest('PATCH', '/people/abc123')).toEqual({
      domain: 'user',
      resource: 'person',
      action: 'update',
      resourceId: 'abc123',
    });
    expect(classifyRequest('POST', '/users')).toMatchObject({
      resource: 'user-account',
      action: 'create',
      resourceId: null,
    });
  });
  it('records money actions in the finance domain', () => {
    expect(classifyRequest('POST', '/finance/payments/p9/reverse')).toMatchObject({
      domain: 'finance',
      action: 'reverse',
      resourceId: 'p9',
    });
    expect(classifyRequest('POST', '/payouts/b1/approve')).toMatchObject({
      domain: 'finance',
      resource: 'payout',
      action: 'approve',
      resourceId: 'b1',
    });
    expect(classifyRequest('POST', '/finance/rules/r1/reject')).toMatchObject({
      action: 'reject',
      resourceId: 'r1',
    });
  });
  it('records approvals of change requests', () => {
    expect(classifyRequest('POST', '/change-requests/c1/approve')).toMatchObject({
      resource: 'change-request',
      action: 'approve',
      resourceId: 'c1',
    });
  });
  it('ignores reads, sign-in and unknown routes', () => {
    expect(classifyRequest('GET', '/people')).toBeNull();
    expect(classifyRequest('POST', '/auth/login')).toBeNull();
    expect(classifyRequest('POST', '/auth/refresh')).toBeNull();
    expect(classifyRequest('PATCH', '/nothing/here')).toBeNull();
  });
  it('copes with query strings and trailing slashes', () => {
    expect(classifyRequest('PATCH', '/people/abc/?x=1')).toMatchObject({
      action: 'update',
      resourceId: 'abc',
    });
  });
});

describe('what is kept', () => {
  it('keeps field names but never secrets or values', () => {
    expect(
      changedFields({ phone: '0803', password: 'x', refreshToken: 'y', role: 'priest' }),
    ).toEqual(['phone', 'role']);
    expect(changedFields(null)).toEqual([]);
  });
  it('keeps only safe facts from the response', () => {
    expect(
      safeMeta({
        payment: { id: 'p1', amountKobo: 500, period: '2026-11', lines: [1], payerPersonId: 'x' },
      }),
    ).toEqual({
      recordId: 'p1',
      amountKobo: 500,
      period: '2026-11',
    });
    expect(safeMeta(null)).toEqual({});
  });
  it('builds an entry for a successful change and nothing for a failed one', () => {
    const base = {
      method: 'PATCH',
      path: '/people/abc',
      actor: { id: 'u1', email: 'a@b.c', roles: ['super-admin'] },
      body: { phone: '1' },
    };
    expect(buildAuditEntry({ ...base, status: 200 })).toMatchObject({
      domain: 'user',
      resourceId: 'abc',
      actorEmail: 'a@b.c',
      changedFields: ['phone'],
    });
    expect(buildAuditEntry({ ...base, status: 403 })).toBeNull();
  });
  it('takes the new record id from the response when the path has none', () => {
    const entry = buildAuditEntry({
      method: 'POST',
      path: '/finance/payments',
      status: 201,
      actor: { id: 'u1' },
      body: { amountKobo: 1 },
      responseData: { payment: { id: 'pay9', amountKobo: 1 } },
    });
    expect(entry.resourceId).toBe('pay9');
  });
});

describe('who may read which log', () => {
  it('splits by domain, and gives the pastor both', () => {
    expect(readableDomains(['audit:read:user'])).toEqual(['user']);
    expect(readableDomains(['audit:read:finance'])).toEqual(['finance']);
    expect(readableDomains(['*'])).toEqual(['user', 'finance']);
    expect(readableDomains(['self:read'])).toEqual([]);
  });
});

describe('audit rules for receipts and the bank leg', () => {
  it('records the bank steps, receipts and bank-detail checks as finance', () => {
    expect(classifyRequest('POST', '/payouts/abc/sent-to-bank')).toMatchObject({
      domain: 'finance',
      resource: 'payout',
      action: 'sent-to-bank',
      resourceId: 'abc',
    });
    expect(classifyRequest('POST', '/payouts/abc/bank-confirm')).toMatchObject({
      resource: 'payout',
      action: 'bank-confirm',
    });
    expect(classifyRequest('POST', '/remittances')).toMatchObject({
      domain: 'finance',
      resource: 'remittance',
      action: 'submit',
    });
    expect(classifyRequest('POST', '/remittances/r1/confirm')).toMatchObject({
      resource: 'remittance',
      action: 'confirm',
      resourceId: 'r1',
    });
    expect(classifyRequest('POST', '/payouts/bank-accounts/p1/confirm')).toMatchObject({
      domain: 'finance',
      resource: 'bank-account',
      action: 'confirm',
    });
  });
});

describe('audit rules for corrections', () => {
  it('records requesting and every step as finance', () => {
    expect(classifyRequest('POST', '/corrections')).toMatchObject({
      domain: 'finance',
      resource: 'correction',
      action: 'request',
    });
    expect(classifyRequest('POST', '/corrections/c1/apply')).toMatchObject({
      action: 'apply',
      resourceId: 'c1',
    });
    expect(classifyRequest('POST', '/corrections/c1/approve')).toMatchObject({ action: 'approve' });
  });
});
