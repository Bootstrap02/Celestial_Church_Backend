import { describe, expect, it } from 'vitest';
import {
  generateTemporaryPassword,
  TEMP_PASSWORD_LENGTH,
} from '../src/services/admin-password-reset.js';
import { hasPermission, permissionsForRole } from '../src/services/role-permissions.js';
import { passwordProblem } from '../src/services/password-policy.js';

describe('temporary password', () => {
  it('is 10 characters with a lowercase letter, a capital and a digit, and passes the password rules', () => {
    for (let run = 0; run < 300; run += 1) {
      const password = generateTemporaryPassword();
      expect(password).toHaveLength(TEMP_PASSWORD_LENGTH);
      expect(password).toMatch(/^[A-Za-z0-9]+$/);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[0-9]/);
      expect(password).not.toMatch(/[0O1lI]/);
      expect(passwordProblem(password, { email: 'x@example.com' })).toBeFalsy();
    }
  });

  it('is different each time', () => {
    const seen = new Set(Array.from({ length: 50 }, () => generateTemporaryPassword()));
    expect(seen.size).toBe(50);
  });
});

describe('who may reset passwords', () => {
  it('is the Pastor and the Director of Admin only', () => {
    const roles = [
      'parish-priest', 'archdiocese', 'superintendent', 'general-superintendent', 'regional-head',
      'user-admin', 'financial-admin', 'accountant-general', 'super-admin',
    ];
    for (const role of roles) {
      expect(hasPermission(permissionsForRole(role), 'password:reset')).toBe(false);
    }
    expect(hasPermission(permissionsForRole('director-admin'), 'password:reset')).toBe(true);
    expect(hasPermission(permissionsForRole('highest-authority'), 'password:reset')).toBe(true);
  });
});
