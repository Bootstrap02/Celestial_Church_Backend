/**
 * Pure helpers for the list of refresh-token sessions kept on a user account.
 * Entry shape: { tokenHash, expiresAt, createdAt, userAgent }.
 * Nothing here touches the database, so the rotation rules are easy to test.
 */

function toPlain(session) {
  return {
    tokenHash: session.tokenHash,
    expiresAt: new Date(session.expiresAt),
    createdAt: session.createdAt ? new Date(session.createdAt) : new Date(0),
    userAgent: session.userAgent ?? '',
  };
}

export function activeSessions(sessions = [], now = new Date()) {
  return sessions.map(toPlain).filter((session) => session.expiresAt.getTime() > now.getTime());
}

/** Adds a session, drops expired ones, and keeps only the newest `max` entries. */
export function addSession(sessions, entry, { max = 5, now = new Date() } = {}) {
  const next = [...activeSessions(sessions, now), toPlain(entry)];
  next.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return next.slice(-max);
}

export function hasSession(sessions, tokenHash, now = new Date()) {
  return activeSessions(sessions, now).some((session) => session.tokenHash === tokenHash);
}

/**
 * Swaps the presented token for its replacement.
 * Returns null when the presented token is unknown or expired. A caller must treat that as
 * possible token theft (an already-rotated token was replayed) and revoke every session.
 */
export function rotateSession(
  sessions,
  presentedHash,
  replacement,
  { max = 5, now = new Date() } = {},
) {
  if (!hasSession(sessions, presentedHash, now)) return null;
  const remaining = activeSessions(sessions, now).filter(
    (session) => session.tokenHash !== presentedHash,
  );
  return addSession(remaining, replacement, { max, now });
}

export function removeSession(sessions, tokenHash, now = new Date()) {
  return activeSessions(sessions, now).filter((session) => session.tokenHash !== tokenHash);
}
