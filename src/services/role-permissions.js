/**
 * Single source of truth for who may do what.
 *
 * Status of this matrix: PROPOSAL built from the owner's instructions of 2026-11-06.
 * Items marked "pending confirmation" must be confirmed with the church before launch.
 *
 * Rules the owner has stated:
 *  - Field officers (parish shepherd, archdiocese, superintendent, general superintendent,
 *    regional head) are read-only. They see payment records (and earnings, for those who earn)
 *    within their own jurisdiction. They never see administrative information.
 *  - User admins see and manage user records only. Financial admins see financial records only.
 *  - Edits by admins (person:update, shepherd:update, user:update are held only by Super Admins and the Pastor) must be approved by the Super Admins (pending: change-request
 *    workflow; until it exists, user admins write directly).
 *  - The Accountant General heads all finance. The Pastor (highest authority) holds every
 *    permission.
 *
 * Permissions are granular strings. Controllers/routes ask for permissions, never for role
 * names. Jurisdiction (which parishes a person may see) is enforced separately, in services.
 */

export const FIELD_ROLES = Object.freeze([
  'parish-priest',
  'archdiocese',
  'superintendent',
  'general-superintendent',
  'regional-head',
]);

export const ADMIN_ROLES = Object.freeze([
  'highest-authority',
  'super-admin',
  'user-admin',
  'financial-admin',
  'accountant-general',
  'director-admin',
]);

export const ROLE_DEFINITIONS = Object.freeze([
  { key: 'parish-priest', label: 'Parish Shepherd', kind: 'field' },
  { key: 'archdiocese', label: 'Archdiocese', kind: 'field' },
  { key: 'superintendent', label: 'Superintendent', kind: 'field' },
  { key: 'general-superintendent', label: 'General Superintendent', kind: 'field' },
  { key: 'regional-head', label: 'Regional Head', kind: 'field' },
  { key: 'user-admin', label: 'User Admin', kind: 'admin' },
  { key: 'financial-admin', label: 'Financial Admin', kind: 'admin' },
  { key: 'accountant-general', label: 'Accountant General', kind: 'admin' },
  { key: 'director-admin', label: 'Director of Admin', kind: 'admin' },
  { key: 'super-admin', label: 'Super Admin', kind: 'admin' },
  { key: 'highest-authority', label: 'Highest Authority (Pastor)', kind: 'admin' },
]);

/** Role names used by earlier builds. They keep working until accounts are migrated. */
const LEGACY_ROLE_ALIASES = Object.freeze({
  'central-admin': 'highest-authority',
});

// payment:submit = may send in a payment (amount + receipt or reference) for the church he heads.
const FIELD_OFFICER_BASE = ['self:read', 'payment:read', 'payment:submit', 'correction:request'];
const FIELD_OFFICER_EARNER = [...FIELD_OFFICER_BASE, 'earning:read', 'subordinate:read'];

export const ROLE_PERMISSIONS = Object.freeze({
  // Pays only; earns nothing; sees only his own record and his own payments.
  'parish-priest': [...FIELD_OFFICER_BASE],
  // Earners: see own earnings plus the officers (and their payments) beneath them.
  archdiocese: [...FIELD_OFFICER_EARNER],
  superintendent: [...FIELD_OFFICER_EARNER, 'levy:create'],
  // Superintendent, general superintendent and regional head may call a payment (levy:create); a regional head's call opens at once, the others need the officer above to approve.
  'general-superintendent': [...FIELD_OFFICER_EARNER, 'levy:create'],
  'regional-head': [...FIELD_OFFICER_EARNER, 'levy:create'],

  // People, structure and login records only. No financial access at all.
  'user-admin': [
    'self:read',
    'person:read',
    'person:write',
    'shepherd:read',
    'shepherd:write',
    'parish:read',
    'parish:write',
    'organisation:read',
    'organisation:write',
    'user:read',
    'user:write',
    'change:request',
    'audit:read:user',
  ],

  // Financial records only. Makes corrections ONLY after the Accountant General has approved them.
  // payment:confirm = sees submitted payments and confirms or rejects them (gets an email alert for each).
  'financial-admin': [
    'self:read',
    'finance:read',
    'finance:request-change',
    'rule:read',
    'rule:propose',
    'payment:write',
    'payment:confirm',
    'payout:read',
    'payout:prepare',
    'account:provision',
    'correction:request',
    'correction:view',
    'correction:apply',
    'audit:read:finance',
  ],

  // Head of all money matters.
  'accountant-general': [
    'self:read',
    'finance:read',
    'finance:edit',
    'finance:approve',
    'rule:read',
    'rule:write',
    'rule:propose',
    'payment:write',
    'payment:confirm',
    'payout:read',
    'payout:prepare',
    // First of the three payout approvals (Accountant General, Director of Admin, Pastor).
    'payout:approve',
    // Downloads the bank letter and list, records that it went to the bank and that the bank paid.
    'payout:send',
    'account:provision',
    'correction:request',
    'correction:view',
    'correction:approve',
    'correction:apply',
    'audit:read:finance',
  ],

  // Second of the three payout approvals. Reads finance and payouts; changes nothing else.
  // Also one of only two roles (with the Pastor) that may reset anyone's password.
  'director-admin': [
    'self:read',
    'finance:read',
    'payout:read',
    'payout:approve-director',
    'password:reset',
  ],

  // Pending confirmation: whether Super Admins should also see finance. Least privilege for now.
  'super-admin': [
    'self:read',
    'person:read',
    'person:write',
    'shepherd:read',
    'shepherd:write',
    'parish:read',
    'parish:write',
    'organisation:read',
    'organisation:write',
    'user:read',
    'user:write',
    'person:update',
    'shepherd:update',
    'user:update',
    'organisation:update',
    'change:approve',
    'audit:read:user',
  ],

  'highest-authority': ['*'],
});

export const USER_ACCOUNT_ROLES = Object.freeze(Object.keys(ROLE_PERMISSIONS));

/** Who may create or manage accounts holding which role. Highest authority cannot be assigned. */
const ASSIGNABLE_ROLES = Object.freeze({
  'highest-authority': USER_ACCOUNT_ROLES.filter((role) => role !== 'highest-authority'),
  'super-admin': [...FIELD_ROLES, 'user-admin', 'financial-admin'],
  'user-admin': [...FIELD_ROLES],
});

export function normalizeRole(role) {
  const value = String(role ?? '');
  return LEGACY_ROLE_ALIASES[value] ?? value;
}

export function permissionsForRole(role) {
  return [...(ROLE_PERMISSIONS[normalizeRole(role)] ?? [])];
}

/** A person may hold several roles. `roles` wins; the single `role` field is the fallback. */
export function rolesOf(subject) {
  const list = Array.isArray(subject?.roles) && subject.roles.length ? subject.roles : [subject?.role];
  return [...new Set(list.filter(Boolean).map(normalizeRole))];
}

/** Union of the permissions of every role held. */
export function permissionsForRoles(roles) {
  return [...new Set((roles ?? []).flatMap((role) => permissionsForRole(role)))];
}

export function hasPermission(grantedPermissions, permission) {
  const granted = new Set(grantedPermissions ?? []);
  return granted.has('*') || granted.has(permission);
}

export function canAssignRole(actorRole, targetRole) {
  const assignable = ASSIGNABLE_ROLES[normalizeRole(actorRole)] ?? [];
  return assignable.includes(normalizeRole(targetRole));
}

/** The actor may assign a role if ANY role they hold allows it. */
export function canAssignRoleAs(actorRoles, targetRole) {
  return (actorRoles ?? []).some((role) => canAssignRole(role, targetRole));
}

/** True only if the actor may assign EVERY one of the target roles. */
export function canManageRoles(actorRoles, targetRoles) {
  const targets = targetRoles ?? [];
  return targets.length > 0 && targets.every((role) => canAssignRoleAs(actorRoles, role));
}
