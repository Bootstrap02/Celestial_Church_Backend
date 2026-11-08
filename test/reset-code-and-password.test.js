import { describe, expect, it } from 'vitest';
import {
  canSendAgain,
  checkCode,
  cleanCode,
  generateCode,
  hashCode,
  MAX_CODE_ATTEMPTS,
} from '../src/services/reset-code.js';
import { passwordProblem } from '../src/services/password-policy.js';

const secret = 'test-secret';
const now = new Date('2026-11-08T10:00:00Z');
const later = new Date('2026-11-08T10:10:00Z');
const base = (over = {}) => ({
  storedHash: hashCode('123456', 'acc1', secret),
  expiresAt: later,
  attempts: 0,
  submitted: '123456',
  accountId: 'acc1',
  secret,
  now,
  ...over,
});

describe('reset code', () => {
  it('is six digits and keeps leading zeros', () => {
    expect(generateCode(() => 42)).toBe('000042');
    expect(generateCode()).toMatch(/^\d{6}$/);
  });
  it('accepts the right code, with spaces or dashes', () => {
    expect(checkCode(base())).toBe('ok');
    expect(checkCode(base({ submitted: '123 456' }))).toBe('ok');
    expect(cleanCode(' 12-34 56 ')).toBe('123456');
  });
  it('refuses wrong, expired, locked and missing', () => {
    expect(checkCode(base({ submitted: '654321' }))).toBe('wrong');
    expect(checkCode(base({ submitted: 'abc' }))).toBe('wrong');
    expect(checkCode(base({ expiresAt: new Date('2026-11-08T09:59:00Z') }))).toBe('expired');
    expect(checkCode(base({ attempts: MAX_CODE_ATTEMPTS }))).toBe('locked');
    expect(checkCode(base({ storedHash: null }))).toBe('none');
  });
  it('the same digits give different hashes for different accounts', () => {
    expect(hashCode('123456', 'a', secret)).not.toBe(hashCode('123456', 'b', secret));
  });
  it('limits how often a code can be sent', () => {
    expect(canSendAgain(null, now)).toBe(true);
    expect(canSendAgain(new Date('2026-11-08T09:59:30Z'), now)).toBe(false);
    expect(canSendAgain(new Date('2026-11-08T09:58:00Z'), now)).toBe(true);
  });
});

describe('password policy', () => {
  it('accepts a normal password', () => {
    expect(passwordProblem('Grace2026')).toBeNull();
    expect(passwordProblem('Password123!')).toBeNull();
  });
  it('explains what is wrong', () => {
    expect(passwordProblem('short1')).toMatch(/8/);
    expect(passwordProblem('onlyletters')).toMatch(/letters and numbers/);
    expect(passwordProblem('12345678')).toMatch(/letters and numbers/);
    expect(passwordProblem('password123')).toMatch(/common/);
    expect(passwordProblem('john.doe2026', { email: 'john.doe@x.org' })).toMatch(/email/);
  });
});
