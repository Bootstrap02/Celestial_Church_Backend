import { describe, expect, it } from 'vitest';
import {
  assertCanCancel,
  assertCanDecide,
  assertCanRequest,
  canDecideChange,
  canRequestChange,
  decidableResources,
} from '../src/services/change-request-rules.js';
import { permissionsForRoles } from '../src/services/role-permissions.js';

const perms = (...roles) => permissionsForRoles(roles);
const valid = {
  resource: 'person',
  action: 'update',
  resourceId: 'p1',
  payload: { phone: '0803' },
  reason: 'Wrong number',
};

describe('who may request and decide', () => {
  it('lets a user admin request user-record changes but not decide them', () => {
    expect(canRequestChange(perms('user-admin'), 'person')).toBe(true);
    expect(canDecideChange(perms('user-admin'), 'person')).toBe(false);
  });

  it('lets super admins and the pastor decide user-record changes', () => {
    expect(canDecideChange(perms('super-admin'), 'shepherd')).toBe(true);
    expect(canDecideChange(perms('highest-authority'), 'user-account')).toBe(true);
  });

  it('keeps finance requests with finance people', () => {
    expect(canRequestChange(perms('financial-admin'), 'financial-rule')).toBe(true);
    expect(canRequestChange(perms('financial-admin'), 'person')).toBe(false);
    expect(canDecideChange(perms('accountant-general'), 'financial-rule')).toBe(true);
    expect(canDecideChange(perms('super-admin'), 'financial-rule')).toBe(false);
  });

  it('gives field officers nothing', () => {
    for (const role of ['parish-priest', 'archdiocese', 'regional-head']) {
      expect(canRequestChange(perms(role), 'person')).toBe(false);
      expect(decidableResources(perms(role))).toEqual([]);
    }
  });

  it('adds up across several roles', () => {
    expect(canDecideChange(perms('user-admin', 'super-admin'), 'person')).toBe(true);
  });
});

describe('assertCanRequest', () => {
  const p = perms('user-admin');
  it('accepts a complete request', () => {
    expect(() => assertCanRequest({ permissions: p, ...valid })).not.toThrow();
  });
  it('needs a reason, a target and, for updates, a payload', () => {
    expect(() => assertCanRequest({ permissions: p, ...valid, reason: '  ' })).toThrow(/reason/i);
    expect(() => assertCanRequest({ permissions: p, ...valid, resourceId: '' })).toThrow();
    expect(() => assertCanRequest({ permissions: p, ...valid, payload: {} })).toThrow(
      /what should change/i,
    );
  });
  it('allows delete without a payload', () => {
    expect(() =>
      assertCanRequest({ permissions: p, ...valid, action: 'delete', payload: undefined }),
    ).not.toThrow();
  });
  it('refuses unknown actions and unknown record types', () => {
    expect(() => assertCanRequest({ permissions: p, ...valid, action: 'create' })).toThrow(
      /update or delete/,
    );
    expect(() => assertCanRequest({ permissions: p, ...valid, resource: 'x' })).toThrow(/Unknown/);
  });
  it('points finance edits to the right route instead of accepting a change request', () => {
    expect(() =>
      assertCanRequest({
        permissions: perms('financial-admin'),
        ...valid,
        resource: 'financial-rule',
      }),
    ).toThrow(/Propose a new rule/);
    expect(() =>
      assertCanRequest({
        permissions: perms('financial-admin'),
        ...valid,
        resource: 'financial-record',
      }),
    ).toThrow(/payment correction request/);
  });
  it('refuses someone without request rights', () => {
    expect(() => assertCanRequest({ permissions: perms('parish-priest'), ...valid })).toThrow(
      /not allowed/,
    );
  });
});

describe('assertCanDecide and assertCanCancel', () => {
  const pending = { resource: 'person', status: 'pending', requestedBy: 'u1' };
  it('lets a different approver decide a pending request', () => {
    expect(() =>
      assertCanDecide({ permissions: perms('super-admin'), actorId: 'u2', request: pending }),
    ).not.toThrow();
  });
  it('blocks self-approval even for the pastor', () => {
    expect(() =>
      assertCanDecide({ permissions: perms('highest-authority'), actorId: 'u1', request: pending }),
    ).toThrow(/own request/);
  });
  it('blocks deciding twice and wrong-domain approvers', () => {
    expect(() =>
      assertCanDecide({
        permissions: perms('super-admin'),
        actorId: 'u2',
        request: { ...pending, status: 'approved' },
      }),
    ).toThrow(/already/);
    expect(() =>
      assertCanDecide({
        permissions: perms('accountant-general'),
        actorId: 'u2',
        request: pending,
      }),
    ).toThrow(/not allowed/);
  });
  it('lets only the requester cancel, and only while pending', () => {
    expect(() => assertCanCancel({ actorId: 'u1', request: pending })).not.toThrow();
    expect(() => assertCanCancel({ actorId: 'u2', request: pending })).toThrow();
    expect(() =>
      assertCanCancel({ actorId: 'u1', request: { ...pending, status: 'rejected' } }),
    ).toThrow();
  });
});

describe('organisation units', () => {
  it('follow the same approval rule as other user records', () => {
    expect(canRequestChange(perms('user-admin'), 'organisation-unit')).toBe(true);
    expect(canDecideChange(perms('super-admin'), 'organisation-unit')).toBe(true);
    expect(canDecideChange(perms('user-admin'), 'organisation-unit')).toBe(false);
  });
});
