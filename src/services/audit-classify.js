/**
 * Pure audit rules: which requests are recorded, in which domain, and what is kept.
 * Domains match the permissions: user records are read with `audit:read:user`, money with
 * `audit:read:finance`. Only changes are recorded (never reads), and only after they succeeded.
 *
 * Passwords, tokens and other secrets are never recorded, and neither are the new VALUES of
 * fields: the log says who changed which fields of which record and when, so it cannot leak
 * personal data. (The record itself, and finance payment ids, hold the details.)
 */

const SECRET_KEYS = /pass(word)?|token|secret|hash|authorization/i;

/** [method, path pattern, domain, resource, action] - first match wins. */
const RULES = [
  ['POST', /^\/people$/, 'user', 'person', 'create'],
  ['PATCH', /^\/people\/([^/]+)$/, 'user', 'person', 'update'],
  ['DELETE', /^\/people\/([^/]+)$/, 'user', 'person', 'archive'],
  ['POST', /^\/shepherds$/, 'user', 'shepherd', 'create'],
  ['PATCH', /^\/shepherds\/([^/]+)$/, 'user', 'shepherd', 'update'],
  ['DELETE', /^\/shepherds\/([^/]+)$/, 'user', 'shepherd', 'deactivate'],
  ['POST', /^\/users$/, 'user', 'user-account', 'create'],
  ['PATCH', /^\/users\/([^/]+)$/, 'user', 'user-account', 'update'],
  ['DELETE', /^\/users\/([^/]+)$/, 'user', 'user-account', 'deactivate'],
  ['POST', /^\/organisation\/units$/, 'user', 'organisation-unit', 'create'],
  ['PATCH', /^\/organisation\/units\/([^/]+)$/, 'user', 'organisation-unit', 'update'],
  ['POST', /^\/organisation\/appointments$/, 'user', 'appointment', 'appoint'],
  ['POST', /^\/organisation\/appointments\/([^/]+)\/end$/, 'user', 'appointment', 'end'],
  ['POST', /^\/change-requests$/, 'user', 'change-request', 'submit'],
  ['POST', /^\/change-requests\/([^/]+)\/(approve|reject|cancel)$/, 'user', 'change-request', '$2'],
  ['POST', /^\/auth\/change-password$/, 'user', 'user-account', 'change-password'],
  ['POST', /^\/auth\/reset-password$/, 'user', 'user-account', 'reset-password'],
  ['POST', /^\/finance\/rules$/, 'finance', 'financial-rule', 'propose'],
  ['POST', /^\/finance\/rules\/([^/]+)\/(approve|reject)$/, 'finance', 'financial-rule', '$2'],
  ['POST', /^\/finance\/payments$/, 'finance', 'payment', 'record'],
  ['POST', /^\/finance\/payments\/([^/]+)\/reverse$/, 'finance', 'payment', 'reverse'],
  ['POST', /^\/levies$/, 'finance', 'levy', 'call'],
  ['POST', /^\/levies\/([^/]+)\/(approve|decline|close|cancel)$/, 'finance', 'levy', '$2'],
  [
    'POST',
    /^\/levies\/([^/]+)\/entries\/([^/]+)\/(submit|confirm|decline|record)$/,
    'finance',
    'levy-payment',
    '$3',
  ],
  ['POST', /^\/corrections$/, 'finance', 'correction', 'request'],
  [
    'POST',
    /^\/corrections\/([^/]+)\/(approve|reject|apply|cancel)$/,
    'finance',
    'correction',
    '$2',
  ],
  ['POST', /^\/payouts$/, 'finance', 'payout', 'prepare'],
  ['POST', /^\/payouts\/([^/]+)\/(approve|reject)$/, 'finance', 'payout', '$2'],
  ['POST', /^\/payouts\/([^/]+)\/send$/, 'finance', 'payout', 'send'],
  ['POST', /^\/payouts\/bank-accounts\/([^/]+)\/confirm$/, 'finance', 'bank-account', 'confirm'],
  [
    'POST',
    /^\/finance\/payment-accounts\/provision-missing$/,
    'finance',
    'payment-account',
    'provision-missing',
  ],
  ['POST', /^\/finance\/payment-accounts\/([^/]+)$/, 'finance', 'payment-account', 'provision'],
  ['POST', /^\/finance\/unmatched-payments\/([^/]+)\/(assign|dismiss)$/, 'finance', 'unmatched-payment', '$2'],
];

export const AUDIT_DOMAINS = Object.freeze(['user', 'finance']);

/** Which audit domains a person may read, from their permissions. `*` reads both. */
export function readableDomains(permissions) {
  const has = (permission) => permissions.includes('*') || permissions.includes(permission);
  return AUDIT_DOMAINS.filter((domain) => has(`audit:read:${domain}`));
}

/** @returns {{domain, resource, action, resourceId}|null}  null = not an audited request. */
export function classifyRequest(method, path) {
  const cleanPath = String(path).split('?')[0].replace(/\/+$/, '') || '/';
  for (const [ruleMethod, pattern, domain, resource, action] of RULES) {
    if (ruleMethod !== method) continue;
    const match = pattern.exec(cleanPath);
    if (!match) continue;
    const resolved = action.startsWith('$') ? match[Number(action.slice(1))] : action;
    // The record id is the first path segment captured, when there is one and it is not the action word.
    const resourceId = match[1] && match[1] !== resolved ? match[1] : null;
    return { domain, resource, action: resolved, resourceId };
  }
  return null;
}

/** Field NAMES that were sent, minus secrets. Values are deliberately not kept. */
export function changedFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  return Object.keys(body)
    .filter((key) => !SECRET_KEYS.test(key))
    .slice(0, 30);
}

/** A few safe facts from the response, so a record can be found: new record id, period, status. */
export function safeMeta(responseData) {
  const meta = {};
  const record =
    responseData && typeof responseData === 'object'
      ? Object.values(responseData).find(
          (value) => value && typeof value === 'object' && !Array.isArray(value) && 'id' in value,
        )
      : null;
  if (!record) return meta;
  meta.recordId = String(record.id);
  for (const key of [
    'status',
    'period',
    'coversPeriod',
    'amountKobo',
    'totalKobo',
    'resource',
    'action',
  ]) {
    if (typeof record[key] === 'string' || typeof record[key] === 'number') meta[key] = record[key];
  }
  return meta;
}

export function buildAuditEntry({
  method,
  path,
  status,
  actor,
  body,
  responseData,
  requestId,
  ip,
}) {
  if (status >= 400) return null;
  const kind = classifyRequest(method, path);
  if (!kind) return null;
  const meta = safeMeta(responseData);
  return {
    domain: kind.domain,
    resource: kind.resource,
    action: kind.action,
    resourceId: kind.resourceId ?? meta.recordId ?? null,
    actorId: actor?.id ?? null,
    actorEmail: actor?.email ?? null,
    actorRoles: actor?.roles ?? (actor?.role ? [actor.role] : []),
    changedFields: changedFields(body),
    meta,
    requestId: requestId ?? null,
    ip: ip ?? null,
  };
}
