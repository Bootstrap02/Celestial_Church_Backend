import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

export function signAccessToken(payload) {
  if (!env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET is not configured.');
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_EXPIRES_IN });
}

/** Every refresh token carries a unique id so two tokens issued in one second still differ. */
export function signRefreshToken(payload) {
  if (!env.JWT_REFRESH_SECRET) throw new Error('JWT_REFRESH_SECRET is not configured.');
  return jwt.sign({ ...payload, jti: randomUUID() }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
  });
}

/** Tokens are stored only as SHA-256 hashes so a database leak cannot be replayed. */
export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function generateOpaqueToken() {
  return randomBytes(32).toString('hex');
}
