import { describe, expect, it } from 'vitest';
import {
  activeSessions,
  addSession,
  hasSession,
  removeSession,
  rotateSession,
} from '../src/utils/refresh-sessions.js';

const NOW = new Date('2026-11-06T12:00:00Z');
const later = (days) => new Date(NOW.getTime() + days * 86_400_000);
const entry = (tokenHash, extra = {}) => ({
  tokenHash,
  expiresAt: later(7),
  createdAt: NOW,
  userAgent: 'test',
  ...extra,
});

describe('refresh sessions', () => {
  it('adds a session and drops expired ones', () => {
    const sessions = addSession([entry('old', { expiresAt: later(-1) })], entry('new'), {
      now: NOW,
    });
    expect(sessions.map((session) => session.tokenHash)).toEqual(['new']);
  });

  it('keeps only the newest sessions when the device limit is reached', () => {
    let sessions = [];
    for (let index = 1; index <= 4; index += 1) {
      sessions = addSession(sessions, entry(`t${index}`, { createdAt: later(index / 100) }), {
        max: 3,
        now: NOW,
      });
    }
    expect(sessions.map((session) => session.tokenHash)).toEqual(['t2', 't3', 't4']);
  });

  it('rotates a known token: the old one stops working and the new one works', () => {
    const start = addSession([], entry('first'), { now: NOW });
    const rotated = rotateSession(start, 'first', entry('second'), { now: NOW });

    expect(hasSession(rotated, 'second', NOW)).toBe(true);
    expect(hasSession(rotated, 'first', NOW)).toBe(false);
  });

  it('refuses to rotate a token that was already used (possible theft)', () => {
    const start = addSession([], entry('first'), { now: NOW });
    const rotated = rotateSession(start, 'first', entry('second'), { now: NOW });

    expect(rotateSession(rotated, 'first', entry('third'), { now: NOW })).toBeNull();
  });

  it('refuses to rotate an expired token', () => {
    const sessions = [entry('stale', { expiresAt: later(-1) })];
    expect(rotateSession(sessions, 'stale', entry('fresh'), { now: NOW })).toBeNull();
  });

  it('leaves other devices signed in when one device rotates', () => {
    let sessions = addSession([], entry('phone', { createdAt: later(0.01) }), { now: NOW });
    sessions = addSession(sessions, entry('laptop', { createdAt: later(0.02) }), { now: NOW });
    const rotated = rotateSession(sessions, 'phone', entry('phone2', { createdAt: later(0.03) }), {
      now: NOW,
    });
    expect(hasSession(rotated, 'laptop', NOW)).toBe(true);
    expect(hasSession(rotated, 'phone2', NOW)).toBe(true);
  });

  it('removes one session on logout', () => {
    const sessions = addSession(addSession([], entry('a'), { now: NOW }), entry('b'), { now: NOW });
    expect(removeSession(sessions, 'a', NOW).map((session) => session.tokenHash)).toEqual(['b']);
  });

  it('tolerates a missing list', () => {
    expect(activeSessions(undefined, NOW)).toEqual([]);
    expect(addSession(undefined, entry('x'), { now: NOW })).toHaveLength(1);
  });
});
