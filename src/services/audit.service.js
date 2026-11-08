import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { AuditLog } from '../models/audit-log.model.js';
import { readableDomains } from './audit-classify.js';

/**
 * Best effort: a failure to write the log is reported loudly in the server log but never turns a
 * successful change into an error for the user.
 */
export async function writeAuditEntry(entry) {
  if (!entry || mongoose.connection.readyState !== 1) return;
  try {
    await AuditLog.create({ ...entry, actor: entry.actorId });
  } catch (error) {
    createLogger().error(
      { err: error, auditEntry: { ...entry, ip: undefined } },
      'AUDIT WRITE FAILED',
    );
  }
}

const view = (row) => ({
  id: String(row._id),
  domain: row.domain,
  resource: row.resource,
  action: row.action,
  resourceId: row.resourceId,
  actorEmail: row.actorEmail,
  actorRoles: row.actorRoles,
  changedFields: row.changedFields,
  meta: row.meta,
  createdAt: new Date(row.createdAt).toISOString(),
});

export async function listAudit(
  actor,
  { domain, resource, resourceId, page = 1, limit = 50 } = {},
) {
  const allowed = readableDomains(actor.permissions);
  const domains = domain ? allowed.filter((entry) => entry === domain) : allowed;
  const filter = { domain: { $in: domains } };
  if (resource) filter.resource = resource;
  if (resourceId) filter.resourceId = resourceId;
  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);
  return {
    items: rows.map(view),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}
