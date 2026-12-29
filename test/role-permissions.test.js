import { describe, expect, it } from 'vitest';
import {
  ADMIN_ROLES,
  FIELD_ROLES,
  canAssignRole,
  hasPermission,
  normalizeRole,
  permissionsForRole,
} from '../src/services/role-permissions.js';

const FINANCE_PERMISSIONS = [
  'finance:read',
  'finance:edit',
  'finance:approve',
  'finance:request-change',
  'rule:write',
  'payout:approve',
];
const ADMIN_PERMISSIONS = [
  'person:write',
  'shepherd:write',
  'user:read',
  'user:write',
  'parish:write',
];

describe('role matrix', () => {
  it('keeps field officers read-only and away from administrative information', () => {
    for (const role of FIELD_ROLES) {
      const permissions = permissionsForRole(role);
      expect(permissions).toContain('payment:read');
      for (const forbidden of [...ADMIN_PERMISSIONS, ...FINANCE_PERMISSIONS, 'person:read']) {
        expect(permissions).not.toContain(forbidden);
      }
      expect(permissions.some((permission) => permission.endsWith(':write'))).toBe(false);
    }
  });

  it('gives a parish priest only his own record and payments (plus asking for a correction), and no earnings', () => {
    expect(permissionsForRole('parish-priest')).toEqual([
      'self:read',
      'payment:read',
      'payment:submit',
      'correction:request',
    ]);
  });

  it('lets earning officers see earnings and the officers beneath them', () => {
    for (const role of [
      'archdiocese',
      'superintendent',
      'general-superintendent',
      'regional-head',
    ]) {
      expect(permissionsForRole(role)).toContain('earning:read');
      expect(permissionsForRole(role)).toContain('subordinate:read');
    }
  });

  it('keeps user admins out of finance and financial admins out of user records', () => {
    const userAdmin = permissionsForRole('user-admin');
    const financialAdmin = permissionsForRole('financial-admin');

    expect(userAdmin).toContain('user:write');
    for (const permission of FINANCE_PERMISSIONS) expect(userAdmin).not.toContain(permission);

    expect(financialAdmin).toContain('finance:read');
    for (const permission of ADMIN_PERMISSIONS) expect(financialAdmin).not.toContain(permission);
    expect(financialAdmin).not.toContain('person:read');
  });

  it('lets a financial admin request changes but not apply or approve them', () => {
    const permissions = permissionsForRole('financial-admin');
    expect(permissions).toContain('finance:request-change');
    expect(permissions).not.toContain('finance:edit');
    expect(permissions).not.toContain('finance:approve');
  });

  it('gives the accountant general control of money and nothing about people', () => {
    const permissions = permissionsForRole('accountant-general');
    for (const permission of ['finance:edit', 'finance:approve', 'rule:write', 'payout:approve']) {
      expect(permissions).toContain(permission);
    }
    expect(permissions).not.toContain('user:write');
  });

  it('gives the highest authority every permission', () => {
    expect(hasPermission(permissionsForRole('highest-authority'), 'payout:approve')).toBe(true);
    expect(hasPermission(permissionsForRole('highest-authority'), 'anything:at-all')).toBe(true);
  });

  it('gives unknown or retired roles no permissions', () => {
    expect(permissionsForRole('finance-officer')).toEqual([]);
    expect(permissionsForRole('')).toEqual([]);
    expect(permissionsForRole(undefined)).toEqual([]);
  });

  it('still understands the old central-admin role name', () => {
    expect(normalizeRole('central-admin')).toBe('highest-authority');
    expect(hasPermission(permissionsForRole('central-admin'), 'user:write')).toBe(true);
  });
});

describe('who may assign which role', () => {
  it('lets only the highest authority create super admins and the accountant general', () => {
    expect(canAssignRole('highest-authority', 'super-admin')).toBe(true);
    expect(canAssignRole('highest-authority', 'accountant-general')).toBe(true);
    expect(canAssignRole('super-admin', 'super-admin')).toBe(false);
    expect(canAssignRole('super-admin', 'accountant-general')).toBe(false);
    expect(canAssignRole('user-admin', 'super-admin')).toBe(false);
  });

  it('never allows anyone to create another highest authority', () => {
    for (const role of ADMIN_ROLES) expect(canAssignRole(role, 'highest-authority')).toBe(false);
  });

  it('lets user admins manage field officers only', () => {
    for (const role of FIELD_ROLES) expect(canAssignRole('user-admin', role)).toBe(true);
    expect(canAssignRole('user-admin', 'user-admin')).toBe(false);
    expect(canAssignRole('user-admin', 'financial-admin')).toBe(false);
  });

  it('lets super admins create user admins and financial admins', () => {
    expect(canAssignRole('super-admin', 'user-admin')).toBe(true);
    expect(canAssignRole('super-admin', 'financial-admin')).toBe(true);
  });

  it('lets field officers and financial roles assign nothing', () => {
    for (const role of [...FIELD_ROLES, 'financial-admin', 'accountant-general']) {
      expect(canAssignRole(role, 'parish-priest')).toBe(false);
    }
  });
});

import { canManageRoles, permissionsForRoles, rolesOf } from '../src/services/role-permissions.js';

describe('multiple roles per person', () => {
  it('falls back to the single role field', () => {
    expect(rolesOf({ role: 'parish-priest' })).toEqual(['parish-priest']);
    expect(rolesOf({ role: 'central-admin' })).toEqual(['highest-authority']);
  });

  it('prefers the roles list and removes duplicates', () => {
    expect(rolesOf({ role: 'a', roles: ['user-admin', 'user-admin', 'financial-admin'] })).toEqual([
      'user-admin',
      'financial-admin',
    ]);
  });

  it('combines permissions from every role', () => {
    const permissions = permissionsForRoles(['archdiocese', 'user-admin']);
    expect(permissions).toContain('earning:read');
    expect(permissions).toContain('user:write');
  });

  it('lets a user admin manage only people whose roles are all field roles', () => {
    expect(canManageRoles(['user-admin'], ['parish-priest', 'archdiocese'])).toBe(true);
    expect(canManageRoles(['user-admin'], ['parish-priest', 'financial-admin'])).toBe(false);
    expect(canManageRoles(['user-admin'], [])).toBe(false);
  });

  it('lets any one of the actor roles grant the permission', () => {
    expect(canManageRoles(['parish-priest', 'super-admin'], ['financial-admin'])).toBe(true);
  });
});

describe('edit rights need approval', () => {
  it('keeps direct edit permissions to super admins and the pastor', () => {
    for (const permission of ['person:update', 'shepherd:update', 'user:update']) {
      expect(permissionsForRole('user-admin')).not.toContain(permission);
      expect(permissionsForRole('super-admin')).toContain(permission);
    }
    expect(permissionsForRole('user-admin')).toContain('change:request');
  });
});

describe('finance permissions', () => {
  it('lets financial admins propose rules and enter payments but not approve them', () => {
    const p = permissionsForRole('financial-admin');
    expect(p).toEqual(expect.arrayContaining(['rule:propose', 'payment:write', 'finance:read']));
    expect(p).not.toContain('finance:approve');
    expect(p).not.toContain('person:read');
  });
  it('lets the accountant general approve and correct', () => {
    expect(permissionsForRole('accountant-general')).toEqual(
      expect.arrayContaining(['finance:approve', 'finance:edit', 'rule:propose']),
    );
  });
  it('keeps finance away from user admins and field officers', () => {
    for (const role of ['user-admin', 'parish-priest', 'archdiocese']) {
      expect(permissionsForRole(role)).not.toContain('payment:write');
      expect(permissionsForRole(role)).not.toContain('finance:read');
    }
  });
});

describe('payout permissions', () => {
  it('lets financial admins prepare and read payouts but only the accountant general approve', () => {
    expect(permissionsForRole('financial-admin')).toContain('payout:prepare');
    expect(permissionsForRole('financial-admin')).not.toContain('payout:approve');
    expect(permissionsForRole('accountant-general')).toContain('payout:approve');
    expect(permissionsForRole('super-admin')).not.toContain('payout:approve');
    expect(permissionsForRole('highest-authority')).toContain('*');
  });
});

describe('payment and payout permissions', () => {
  it('only the Accountant General (and the Pastor) handle the bank letter', () => {
    expect(permissionsForRole('accountant-general')).toContain('payout:send');
    expect(permissionsForRole('financial-admin')).not.toContain('payout:send');
    expect(permissionsForRole('director-admin')).not.toContain('payout:send');
    expect(permissionsForRole('user-admin')).not.toContain('payout:send');
  });
  it('finance admins confirm submitted payments; church heads only submit them', () => {
    for (const role of ['financial-admin', 'accountant-general'])
      expect(permissionsForRole(role)).toContain('payment:confirm');
    for (const role of ['parish-priest', 'superintendent', 'regional-head', 'director-admin', 'user-admin'])
      expect(permissionsForRole(role)).not.toContain('payment:confirm');
    for (const role of ['parish-priest', 'archdiocese', 'superintendent', 'general-superintendent', 'regional-head'])
      expect(permissionsForRole(role)).toContain('payment:submit');
  });
  it('each of the three payout approvals belongs to its own role (the Pastor holds everything)', () => {
    expect(permissionsForRole('accountant-general')).toContain('payout:approve');
    expect(permissionsForRole('accountant-general')).not.toContain('payout:approve-director');
    expect(permissionsForRole('director-admin')).toContain('payout:approve-director');
    expect(permissionsForRole('director-admin')).not.toContain('payout:approve');
    expect(permissionsForRole('director-admin')).not.toContain('payment:confirm');
    expect(permissionsForRole('financial-admin')).not.toContain('payout:approve');
    expect(permissionsForRole('highest-authority')).toContain('*');
  });
});

describe('correction permissions', () => {
  it('only the Accountant General approves; financial admins can make approved corrections but never approve', () => {
    expect(permissionsForRole('accountant-general')).toContain('correction:approve');
    expect(permissionsForRole('accountant-general')).toContain('correction:apply');
    expect(permissionsForRole('financial-admin')).toContain('correction:apply');
    expect(permissionsForRole('financial-admin')).not.toContain('correction:approve');
    expect(permissionsForRole('parish-priest')).toContain('correction:request');
    expect(permissionsForRole('parish-priest')).not.toContain('correction:apply');
  });
});
