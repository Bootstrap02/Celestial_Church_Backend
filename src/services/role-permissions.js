export const ROLE_PERMISSIONS = Object.freeze({
  'parish-priest': [
    'person:read',
    'shepherd:read',
    'parish:read',
    'finance:read',
    'finance:submit',
  ],
  'finance-officer': [
    'person:read',
    'shepherd:read',
    'parish:read',
    'finance:read',
    'finance:submit',
    'finance:review',
  ],
  superintendent: [
    'person:read',
    'shepherd:read',
    'parish:read',
    'parish:manage',
    'finance:review',
  ],
  'general-superintendent': [
    'person:read',
    'shepherd:read',
    'parish:read',
    'parish:manage',
    'finance:review',
    'region:manage',
  ],
  'regional-head': [
    'person:read',
    'shepherd:read',
    'parish:read',
    'finance:review',
    'region:manage',
  ],
  'central-admin': ['*', 'user:read', 'user:write'],
});

export const USER_ACCOUNT_ROLES = Object.keys(ROLE_PERMISSIONS);

export function permissionsForRole(role) {
  return ROLE_PERMISSIONS[role] ?? [];
}
