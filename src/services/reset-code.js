/**
 * Pure rules for the emailed password-reset code. The code is 6 digits, short-lived, and can be
 * tried only a few times, so guessing it is not practical. It is stored only as a hash.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_LENGTH = 6;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_WAIT_SECONDS = 60;

export function generateCode(rng = randomInt) {
  return String(rng(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
}

/** Tied to the account, so the same digits for two people give different hashes. */
export function hashCode(code, accountId, secret) {
  return createHmac('sha256', String(secret))
    .update(`${accountId}:${String(code).trim()}`)
    .digest('hex');
}

/** Normalises what a person pasted: strips spaces and dashes ("123 456" works). */
export function cleanCode(input) {
  return String(input ?? '').replace(/[\s-]/g, '');
}

/**
 * @returns 'ok' | 'none' | 'expired' | 'locked' | 'wrong'
 */
export function checkCode({
  storedHash,
  expiresAt,
  attempts = 0,
  submitted,
  accountId,
  secret,
  now = new Date(),
}) {
  if (!storedHash || !expiresAt) return 'none';
  if (new Date(expiresAt) <= now) return 'expired';
  if (attempts >= MAX_CODE_ATTEMPTS) return 'locked';
  const cleaned = cleanCode(submitted);
  if (!/^\d{6}$/.test(cleaned)) return 'wrong';
  const a = Buffer.from(hashCode(cleaned, accountId, secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'wrong';
}

/** A new code may not be sent again within RESEND_WAIT_SECONDS, so nobody can flood an inbox. */
export function canSendAgain(lastSentAt, now = new Date()) {
  return (
    !lastSentAt || now.getTime() - new Date(lastSentAt).getTime() >= RESEND_WAIT_SECONDS * 1000
  );
}
