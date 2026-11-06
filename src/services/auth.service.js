import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UserAccount } from '../models/user-account.model.js';
import { signAccessToken, signRefreshToken, verifyPassword } from '../utils/auth.js';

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

function serializeUser(user) {
  if (!user) return null;

  const person = user.person ?? {};
  return {
    id: String(user._id ?? user.id),
    personId: person._id ? String(person._id) : null,
    email: user.email,
    role: user.role,
    permissions: user.permissions ?? [],
    status: user.status,
    lastLoginAt: user.lastLoginAt ?? null,
    fullName: person.fullName ?? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim(),
  };
}

export async function loginUserAccount(email, password) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    const error = new Error('Email and password are required.');
    error.code = 'VALIDATION_ERROR';
    throw error;
  }

  const userRecord = await UserAccount.findOne({ email: normalizedEmail });
  const user = await populatePerson(userRecord);
  if (!user) {
    const error = new Error('Invalid email or password.');
    error.code = 'INVALID_CREDENTIALS';
    throw error;
  }

  if (user.status !== 'active') {
    const error = new Error('This account is not active.');
    error.code = 'ACCOUNT_DISABLED';
    throw error;
  }

  const isValid = await verifyPassword(password, user.passwordHash);
  if (!isValid) {
    const error = new Error('Invalid email or password.');
    error.code = 'INVALID_CREDENTIALS';
    throw error;
  }

  user.lastLoginAt = new Date();
  await user.save();

  return buildAuthSession(user, user.person);
}

export async function refreshUserSession(refreshToken) {
  if (!refreshToken) {
    const error = new Error('Refresh token is required.');
    error.code = 'VALIDATION_ERROR';
    throw error;
  }

  const payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
  const userRecord = await UserAccount.findById(payload.sub);
  const user = await populatePerson(userRecord);

  if (!user || user.status !== 'active') {
    const error = new Error('The refresh token is no longer valid.');
    error.code = 'INVALID_TOKEN';
    throw error;
  }

  return buildAuthSession(user, user.person, true);
}

export function buildAuthSession(user, person, refreshOnly = false) {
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

  const accessToken = signAccessToken({
    sub: String(user._id ?? user.id),
    email: user.email,
    role: user.role,
    permissions: user.permissions ?? [],
  });

  const refreshToken = signRefreshToken({
    sub: String(user._id ?? user.id),
    email: user.email,
    type: 'refresh',
  });

  return {
    user: safeUser,
    accessToken,
    refreshToken,
    refreshOnly,
  };
}

export async function getUserProfile(userId) {
  const userRecord = await UserAccount.findById(userId);
  const user = await populatePerson(userRecord);
  if (!user) {
    const error = new Error('User account not found.');
    error.code = 'USER_NOT_FOUND';
    throw error;
  }

  return serializeUser(user);
}
