import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { createLogger } from '../config/logger.js';
import { emailTemplates, sendEmail } from '../integrations/resend/index.js';
import { UserAccount } from '../models/user-account.model.js';
import { ApiError } from '../utils/api-error.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
} from '../utils/auth.js';
import { addSession, removeSession, rotateSession } from '../utils/refresh-sessions.js';
import { recordAuthEvent } from './auth-event.service.js';
import { passwordProblem } from './password-policy.js';
import {
  canSendAgain,
  checkCode,
  generateCode,
  hashCode,
  MAX_CODE_ATTEMPTS,
} from './reset-code.js';
import { hasPermission, permissionsForRoles, rolesOf } from './role-permissions.js';

const logger = createLogger();

function normalizeEmail(email) {
  return String(email ?? '')
    .trim()
    .toLowerCase();
}

async function populatePerson(document) {
  if (!document) return null;
  if (typeof document.populate === 'function') {
    return document.populate('person');
  }
  return document;
}

function invalidCredentials() {
  return new ApiError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
}

function invalidToken(message = 'Your session is no longer valid. Please sign in again.') {
  return new ApiError(401, message, 'INVALID_TOKEN');
}

// Used to spend the same time on unknown emails as on wrong passwords.
let dummyHashPromise;
function getDummyHash() {
  dummyHashPromise ??= hashPassword('timing-equalisation-only');
  return dummyHashPromise;
}

function serializeUser(user) {
  if (!user) return null;

  const person = user.person ?? {};
  const roles = rolesOf(user);
  return {
    id: String(user._id ?? user.id),
    personId: person._id ? String(person._id) : null,
    email: user.email,
    role: roles[0],
    roles,
    // Always derived from the current roles so a matrix change applies without migrating accounts.
    permissions: permissionsForRoles(roles),
    status: user.status,
    lastLoginAt: user.lastLoginAt ?? null,
    fullName: person.fullName ?? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim(),
  };
}

/** Creates a new access/refresh pair. Does not persist anything. */
function createTokens(user) {
  const subject = String(user._id ?? user.id);
  const accessToken = signAccessToken({ sub: subject, email: user.email, role: rolesOf(user)[0] });
  const refreshToken = signRefreshToken({ sub: subject, type: 'refresh' });
  const decoded = jwt.decode(refreshToken);
  const expiresAt = new Date((decoded?.exp ?? 0) * 1000);
  return { accessToken, refreshToken, refreshExpiresAt: expiresAt };
}

export function buildAuthSession(user, person, tokens = createTokens(user)) {
  const safeUser = {
    ...serializeUser(user),
    person: person
      ? {
          id: String(person._id ?? person.id),
          firstName: person.firstName,
          lastName: person.lastName,
          middleName: person.middleName,
          fullName: person.fullName ?? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim(),
        }
      : null,
  };

  return {
    user: safeUser,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}

function sessionEntry(tokens, userAgent) {
  return {
    tokenHash: hashToken(tokens.refreshToken),
    expiresAt: tokens.refreshExpiresAt,
    createdAt: new Date(),
    userAgent: String(userAgent ?? '').slice(0, 300),
  };
}

export async function loginUserAccount(email, password, { userAgent = '', ip = '' } = {}) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw new ApiError(400, 'Email and password are required.', 'VALIDATION_ERROR');
  }

  const userRecord = await UserAccount.findOne({ email: normalizedEmail });
  const user = await populatePerson(userRecord);
  if (!user) {
    await verifyPassword(String(password), await getDummyHash());
    recordAuthEvent({ type: 'login-failed', email: normalizedEmail, ip, userAgent });
    throw invalidCredentials();
  }

  // Check the password first so the response never reveals the state of an account
  // to someone who does not know its password.
  const isValid = await verifyPassword(String(password), user.passwordHash);
  if (!isValid) {
    recordAuthEvent({
      type: 'login-failed',
      email: normalizedEmail,
      accountId: user._id,
      ip,
      userAgent,
    });
    throw invalidCredentials();
  }

  if (user.status !== 'active') {
    recordAuthEvent({
      type: 'login-blocked',
      email: normalizedEmail,
      accountId: user._id,
      ip,
      userAgent,
    });
    throw new ApiError(
      403,
      'This account is not active. Please contact an administrator.',
      'ACCOUNT_DISABLED',
    );
  }

  const tokens = createTokens(user);
  user.refreshSessions = addSession(user.refreshSessions, sessionEntry(tokens, userAgent), {
    max: env.MAX_ACTIVE_SESSIONS,
  });
  user.lastLoginAt = new Date();
  await user.save();

  return buildAuthSession(user, user.person, tokens);
}

/**
 * Exchanges a refresh token for a new pair. The presented token is single-use: it is replaced
 * in the stored session list. If an already-used token is presented again, assume it was stolen
 * and revoke every session on the account.
 */
export async function refreshUserSession(refreshToken, { userAgent = '' } = {}) {
  if (!refreshToken) {
    throw new ApiError(400, 'Refresh token is required.', 'VALIDATION_ERROR');
  }

  let payload;
  try {
    payload = jwt.verify(String(refreshToken), env.JWT_REFRESH_SECRET);
  } catch {
    throw invalidToken();
  }
  if (payload?.type !== 'refresh' || !payload.sub) throw invalidToken();

  const userRecord = await UserAccount.findById(payload.sub);
  const user = await populatePerson(userRecord);
  if (!user || user.status !== 'active') throw invalidToken('This account is not active.');

  const tokens = createTokens(user);
  const rotated = rotateSession(
    user.refreshSessions,
    hashToken(refreshToken),
    sessionEntry(tokens, userAgent),
    { max: env.MAX_ACTIVE_SESSIONS },
  );

  if (!rotated) {
    logger.warn({ accountId: String(user._id) }, 'Refresh token reuse detected; sessions revoked');
    user.refreshSessions = [];
    await user.save();
    throw invalidToken();
  }

  user.refreshSessions = rotated;
  await user.save();
  return buildAuthSession(user, user.person, tokens);
}

export async function logoutUserSession(userId, { refreshToken, allDevices = false } = {}) {
  const user = await UserAccount.findById(userId);
  if (!user) return;

  if (allDevices) {
    user.refreshSessions = [];
  } else if (refreshToken) {
    user.refreshSessions = removeSession(user.refreshSessions, hashToken(refreshToken));
  } else {
    return;
  }
  await user.save();
}

export async function getUserProfile(userId) {
  const userRecord = await UserAccount.findById(userId);
  const user = await populatePerson(userRecord);
  if (!user) {
    throw new ApiError(404, 'User account not found.', 'USER_NOT_FOUND');
  }

  return serializeUser(user);
}

function weakPassword(problem) {
  return new ApiError(400, problem, 'WEAK_PASSWORD');
}

const resetSecret = () => env.JWT_REFRESH_SECRET || 'dev-only-reset-secret';

/** Whether this account is one of the two (Pastor, Director of Admin) who reset other people's passwords. */
export function canResetOthers(user) {
  return hasPermission(permissionsForRoles(rolesOf(user)), 'password:reset');
}

/**
 * Sends a 6-digit code by email, ONLY for the Pastor and the Director of Admin. Always resolves without saying whether the email exists, and a
 * new code is not sent more often than once a minute. The email goes out in the background so the
 * response time does not reveal whether an account was found.
 */
export async function requestPasswordReset(email, { ip = '', userAgent = '' } = {}) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return;

  const user = await UserAccount.findOne({ email: normalizedEmail });
  recordAuthEvent({
    type: 'reset-requested',
    email: normalizedEmail,
    accountId: user?._id ?? null,
    ip,
    userAgent,
  });
  if (!user || user.status !== 'active') return;
  // Only the Pastor and the Director of Admin reset their own password by emailed code. Everyone else
  // asks them through "Request a new password" (password-request.service.js).
  if (!canResetOthers(user)) return;
  if (!canSendAgain(user.passwordResetSentAt)) return;

  const code = generateCode();
  user.passwordResetTokenHash = hashCode(code, String(user._id), resetSecret());
  user.passwordResetExpiresAt = new Date(Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60_000);
  user.passwordResetAttempts = 0;
  user.passwordResetVerified = false;
  user.passwordResetSentAt = new Date();
  await user.save();

  const template = emailTemplates.passwordRecovery({
    code,
    expiresInMinutes: env.PASSWORD_RESET_TTL_MINUTES,
  });
  sendEmail({ to: user.email, ...template }).catch((error) => {
    logger.error({ err: error, accountId: String(user._id) }, 'Password reset email failed');
  });
}

const BAD_CODE = () =>
  new ApiError(
    400,
    'That code is not correct. Check the email and try again.',
    'INVALID_RESET_CODE',
  );
const OLD_CODE = () =>
  new ApiError(
    400,
    'That code has expired or was tried too many times. Ask for a new one.',
    'RESET_CODE_EXPIRED',
  );

/**
 * Step 2: the person pastes the code. If it is right they get a one-time token that opens the
 * "choose a new password" step. Wrong tries are counted; after a few the code stops working.
 */
export async function verifyResetCode(email, code, { ip = '', userAgent = '' } = {}) {
  const normalizedEmail = normalizeEmail(email);
  const user = normalizedEmail ? await UserAccount.findOne({ email: normalizedEmail }) : null;
  if (!user || user.status !== 'active' || user.passwordResetVerified) throw BAD_CODE();

  const verdict = checkCode({
    storedHash: user.passwordResetTokenHash,
    expiresAt: user.passwordResetExpiresAt,
    attempts: user.passwordResetAttempts,
    submitted: code,
    accountId: String(user._id),
    secret: resetSecret(),
  });
  if (verdict === 'none' || verdict === 'expired') throw OLD_CODE();
  if (verdict === 'locked') {
    recordAuthEvent({
      type: 'reset-code-locked',
      email: normalizedEmail,
      accountId: user._id,
      ip,
      userAgent,
    });
    throw OLD_CODE();
  }
  if (verdict === 'wrong') {
    user.passwordResetAttempts = (user.passwordResetAttempts ?? 0) + 1;
    await user.save();
    recordAuthEvent({
      type: 'reset-code-wrong',
      email: normalizedEmail,
      accountId: user._id,
      ip,
      userAgent,
    });
    if (user.passwordResetAttempts >= MAX_CODE_ATTEMPTS) throw OLD_CODE();
    throw BAD_CODE();
  }

  const resetToken = generateOpaqueToken();
  user.passwordResetTokenHash = hashToken(resetToken);
  user.passwordResetExpiresAt = new Date(Date.now() + 15 * 60_000);
  user.passwordResetVerified = true;
  user.passwordResetAttempts = 0;
  await user.save();
  return { resetToken };
}

/** Step 3: choose the new password with the token from step 2. Signs every device out. */
export async function resetPasswordWithToken(token, newPassword, { ip = '', userAgent = '' } = {}) {
  const tokenHash = hashToken(String(token ?? ''));
  const user = await UserAccount.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetVerified: true,
    passwordResetExpiresAt: { $gt: new Date() },
  });
  if (!user || user.status !== 'active') {
    throw new ApiError(400, 'This reset has expired. Please start again.', 'INVALID_RESET_TOKEN');
  }
  const problem = passwordProblem(newPassword, { email: user.email });
  if (problem) throw weakPassword(problem);

  user.passwordHash = await hashPassword(newPassword);
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.passwordResetVerified = false;
  user.passwordResetAttempts = 0;
  user.refreshSessions = [];
  await user.save();
  recordAuthEvent({
    type: 'reset-completed',
    email: user.email,
    accountId: user._id,
    ip,
    userAgent,
  });
}

/** Signed-in password change. Ends every other session and keeps this device signed in. */
export async function changeOwnPassword(
  userId,
  currentPassword,
  newPassword,
  { userAgent = '', ip = '' } = {},
) {
  const userRecord = await UserAccount.findById(userId);
  const user = await populatePerson(userRecord);
  if (!user || user.status !== 'active') throw invalidToken('This account is not active.');

  const isValid = await verifyPassword(String(currentPassword ?? ''), user.passwordHash);
  if (!isValid) {
    throw new ApiError(400, 'Your current password is incorrect.', 'INVALID_CURRENT_PASSWORD');
  }

  const problem = passwordProblem(newPassword, { email: user.email });
  if (problem) throw weakPassword(problem);
  user.passwordHash = await hashPassword(newPassword);
  const tokens = createTokens(user);
  user.refreshSessions = addSession([], sessionEntry(tokens, userAgent), {
    max: env.MAX_ACTIVE_SESSIONS,
  });
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.passwordResetVerified = false;
  await user.save();
  recordAuthEvent({
    type: 'password-changed',
    email: user.email,
    accountId: user._id,
    ip,
    userAgent,
  });

  return buildAuthSession(user, user.person, tokens);
}
