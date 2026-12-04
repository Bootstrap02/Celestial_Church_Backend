import { passwordProblem } from './password-policy.js';
import { mongoose } from '../config/database.js';
import { Person } from '../models/person.model.js';
import { personSearchFilter } from './person.service.js';
import { UserAccount } from '../models/user-account.model.js';
import { hashPassword } from '../utils/auth.js';
import {
  canManageRoles,
  hasPermission,
  normalizeRole,
  permissionsForRoles,
  rolesOf,
  USER_ACCOUNT_ROLES,
} from './role-permissions.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    const error = new Error(
      'Database access is unavailable. Configure MongoDB to manage user accounts.',
    );
    error.code = 'DATABASE_UNAVAILABLE';
    error.status = 503;
    throw error;
  }
}

function normalizePermissions(roles) {
  return permissionsForRoles(roles);
}

/** Accepts `roles` (list) or the older single `role`. Returns a clean, de-duplicated list. */
function parseRoles(input) {
  const raw = Array.isArray(input.roles) ? input.roles : [input.role];
  const roles = [
    ...new Set(
      raw
        .filter((value) => value !== undefined && value !== '')
        .map((value) => normalizeRole(String(value))),
    ),
  ];
  if (roles.length === 0 || roles.some((role) => !USER_ACCOUNT_ROLES.includes(role))) {
    const error = new Error('The selected role is not valid for this project.');
    error.code = 'INVALID_ROLE';
    error.status = 400;
    throw error;
  }
  return roles;
}

function serializeUserAccount(account) {
  return {
    id: String(account._id),
    personId: account.person ? String(account.person._id || account.person) : null,
    person: account.person
      ? {
          id: String(account.person._id || account.person),
          firstName: account.person.firstName || '',
          lastName: account.person.lastName || '',
          middleName: account.person.middleName || '',
          fullName:
            account.person.fullName ||
            `${account.person.firstName || ''} ${account.person.lastName || ''}`.trim(),
          email: account.person.email || '',
        }
      : null,
    email: account.email,
    role: rolesOf(account)[0],
    roles: rolesOf(account),
    permissions: permissionsForRoles(rolesOf(account)),
    status: account.status,
    lastLoginAt: account.lastLoginAt ? new Date(account.lastLoginAt).toISOString() : null,
    createdAt: account.createdAt ? new Date(account.createdAt).toISOString() : null,
    updatedAt: account.updatedAt ? new Date(account.updatedAt).toISOString() : null,
  };
}

function authorizeUserManagement(actor) {
  if (!actor) {
    const error = new Error('Authentication is required.');
    error.code = 'UNAUTHENTICATED';
    error.status = 401;
    throw error;
  }

  // Permissions come from the actor's current role, never from values the caller supplies.
  if (!hasPermission(permissionsForRoles(rolesOf(actor)), 'user:write')) {
    const error = new Error('You are not authorised to manage user accounts.');
    error.code = 'FORBIDDEN';
    error.status = 403;
    throw error;
  }
}

function requireAssignableRole(actor, roles) {
  const list = Array.isArray(roles) ? roles : [roles];
  if (!canManageRoles(rolesOf(actor), list.map(normalizeRole))) {
    const error = new Error('You are not allowed to manage accounts with that role.');
    error.code = 'FORBIDDEN';
    error.status = 403;
    throw error;
  }
}

function forbidSelfChange(actor, accountId) {
  const actorId = actor.id ?? actor.sub;
  if (actorId && String(actorId) === String(accountId)) {
    const error = new Error('You cannot change your own role or status.');
    error.code = 'FORBIDDEN';
    error.status = 403;
    throw error;
  }
}

export async function listUserAccounts({ page = 1, limit = 25, q = '' } = {}) {
  ensureDatabaseReady();

  const normalizedPage = Math.max(1, Number(page) || 1);
  const normalizedLimit = Math.min(Math.max(1, Number(limit) || 25), 100);
  const skip = (normalizedPage - 1) * normalizedLimit;

  const query = {};
  if (q) {
    const safeQuery = String(q)
      .slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const clauses = [
      { email: { $regex: safeQuery, $options: 'i' } },
      { role: { $regex: safeQuery, $options: 'i' } },
    ];
    // Also find an account by the owner's name (first name, last name, or both, in any order).
    const personFilter = personSearchFilter(q);
    if (personFilter) {
      const matches = await Person.find(personFilter).select('_id').limit(500).lean();
      if (matches.length > 0) clauses.push({ person: { $in: matches.map((entry) => entry._id) } });
    }
    query.$or = clauses;
  }

  const [users, total] = await Promise.all([
    UserAccount.find(query)
      .populate('person')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(normalizedLimit),
    UserAccount.countDocuments(query),
  ]);

  return {
    items: users.map(serializeUserAccount),
    pagination: {
      page: normalizedPage,
      limit: normalizedLimit,
      total,
      pages: Math.max(1, Math.ceil(total / normalizedLimit)),
    },
  };
}

export async function getUserAccountById(userId) {
  ensureDatabaseReady();
  const user = await UserAccount.findById(userId).populate('person');
  if (!user) {
    const error = new Error('User account not found.');
    error.code = 'USER_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  return serializeUserAccount(user);
}

export async function createUserAccountForPerson(input = {}, actor) {
  authorizeUserManagement(actor);
  ensureDatabaseReady();

  const personId = String(input.personId ?? '').trim();
  const email = String(input.email ?? '')
    .trim()
    .toLowerCase();
  const rawPassword = String(input.password ?? '');

  if (!personId || !email || rawPassword.length < 8) {
    const error = new Error('Person ID, email, password and a valid role are required.');
    error.code = 'VALIDATION_ERROR';
    error.status = 400;
    throw error;
  }

  const weak = passwordProblem(rawPassword, { email });
  if (weak) {
    const error = new Error(`Choose a stronger password. ${weak}`);
    error.code = 'WEAK_PASSWORD';
    error.status = 400;
    throw error;
  }

  const roles = parseRoles(input);
  requireAssignableRole(actor, roles);

  const person = await Person.findById(personId);
  if (!person) {
    const error = new Error('The referenced person record does not exist.');
    error.code = 'PERSON_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  const existingAccount = await UserAccount.findOne({ person: personId });
  if (existingAccount) {
    const error = new Error('This person already has a platform account.');
    error.code = 'USER_ALREADY_EXISTS';
    error.status = 409;
    throw error;
  }

  const emailExists = await UserAccount.findOne({ email });
  if (emailExists) {
    const error = new Error('Another account already uses this email address.');
    error.code = 'EMAIL_ALREADY_EXISTS';
    error.status = 409;
    throw error;
  }

  const passwordHash = await hashPassword(rawPassword);
  const created = await UserAccount.create({
    person: personId,
    email,
    passwordHash,
    role: roles[0],
    roles,
    permissions: normalizePermissions(roles),
    status: input.status ?? 'active',
  });

  const populated = await created.populate('person');
  return serializeUserAccount(populated);
}

export async function updateUserAccountById(userId, updates = {}, actor) {
  authorizeUserManagement(actor);
  ensureDatabaseReady();

  const user = await UserAccount.findById(userId).populate('person');
  if (!user) {
    const error = new Error('User account not found.');
    error.code = 'USER_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  requireAssignableRole(actor, rolesOf(user));
  if (updates.role !== undefined || updates.roles !== undefined || updates.status !== undefined) {
    forbidSelfChange(actor, user._id);
  }

  if (updates.email !== undefined) {
    const email = String(updates.email).trim().toLowerCase();
    if (!email) {
      const error = new Error('Email is required.');
      error.code = 'VALIDATION_ERROR';
      error.status = 400;
      throw error;
    }
    const existing = await UserAccount.findOne({ email, _id: { $ne: user._id } });
    if (existing) {
      const error = new Error('Another account already uses this email address.');
      error.code = 'EMAIL_ALREADY_EXISTS';
      error.status = 409;
      throw error;
    }
    user.email = email;
  }

  if (updates.role !== undefined || updates.roles !== undefined) {
    const nextRoles = parseRoles(updates);
    requireAssignableRole(actor, nextRoles);
    user.role = nextRoles[0];
    user.roles = nextRoles;
    user.permissions = normalizePermissions(nextRoles);
  }

  if (updates.permissions !== undefined) {
    const error = new Error('Permissions are assigned by role and cannot be edited directly.');
    error.code = 'VALIDATION_ERROR';
    error.status = 400;
    throw error;
  }

  if (updates.status !== undefined) {
    const nextStatus = String(updates.status);
    if (!['active', 'inactive', 'suspended'].includes(nextStatus)) {
      const error = new Error('The selected account status is invalid.');
      error.code = 'INVALID_STATUS';
      error.status = 400;
      throw error;
    }
    user.status = nextStatus;
    if (nextStatus !== 'active') user.refreshSessions = [];
  }

  if (updates.password !== undefined) {
    const password = String(updates.password ?? '');
    const weak = passwordProblem(password, { email: updates.email ?? user.email });
    if (weak) {
      const error = new Error(`Choose a stronger password. ${weak}`);
      error.code = 'WEAK_PASSWORD';
      error.status = 400;
      throw error;
    }
    user.passwordHash = await hashPassword(password);
    user.refreshSessions = [];
  }

  await user.save();
  return serializeUserAccount(user);
}

export async function deactivateUserAccount(userId, actor) {
  authorizeUserManagement(actor);
  ensureDatabaseReady();
  const user = await UserAccount.findById(userId);
  if (!user) {
    const error = new Error('User account not found.');
    error.code = 'USER_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  requireAssignableRole(actor, rolesOf(user));
  forbidSelfChange(actor, user._id);

  user.status = 'inactive';
  user.refreshSessions = [];
  await user.save();
  return serializeUserAccount(await UserAccount.findById(userId).populate('person'));
}
