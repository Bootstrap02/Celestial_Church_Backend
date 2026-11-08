/**
 * Pure rules for admin change requests (no database).
 *
 * Owner's rule: admins may create records directly, but EDITS and DELETIONS need a request that a
 * Super Admin (or the Pastor) approves. For money records the approver is the Accountant General
 * (or the Pastor). Nobody approves their own request.
 */
import { hasPermission } from './role-permissions.js';

export const CHANGE_ACTIONS = Object.freeze(['update', 'delete']);
export const CHANGE_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'cancelled']);

/**
 * `domain` decides who may ask and who may decide.
 * `available: false` means the underlying records do not exist yet, so requests are refused.
 */
export const CHANGE_RESOURCES = Object.freeze({
  person: { domain: 'user', available: true },
  shepherd: { domain: 'user', available: true },
  'user-account': { domain: 'user', available: true },
  'organisation-unit': { domain: 'user', available: true },
  'financial-record': {
    domain: 'finance',
    available: false,
    hint: 'Payments are corrected through a payment correction request, not a change request.',
  },
  'financial-rule': {
    domain: 'finance',
    available: false,
    hint: 'Rules are never edited. Propose a new rule with a new start date instead.',
  },
});

const REQUEST_PERMISSION = { user: 'change:request', finance: 'finance:request-change' };
const DECIDE_PERMISSION = { user: 'change:approve', finance: 'finance:approve' };

export class ChangeRequestError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.name = 'ChangeRequestError';
    this.code = code;
    this.status = status;
  }
}

function resourceOf(resource) {
  const definition = CHANGE_RESOURCES[resource];
  if (!definition) throw new ChangeRequestError('Unknown record type.', 'INVALID_RESOURCE');
  return definition;
}

export function canRequestChange(permissions, resource) {
  const definition = CHANGE_RESOURCES[resource];
  return Boolean(definition) && hasPermission(permissions, REQUEST_PERMISSION[definition.domain]);
}

export function canDecideChange(permissions, resource) {
  const definition = CHANGE_RESOURCES[resource];
  return Boolean(definition) && hasPermission(permissions, DECIDE_PERMISSION[definition.domain]);
}

/** Resources whose requests this person may see in the approval queue. */
export function decidableResources(permissions) {
  return Object.keys(CHANGE_RESOURCES).filter((resource) => canDecideChange(permissions, resource));
}

export function assertCanRequest({ permissions, resource, action, resourceId, payload, reason }) {
  const definition = resourceOf(resource);
  if (!definition.available) {
    throw new ChangeRequestError(
      definition.hint ?? 'Change requests for this record type are not available yet.',
      'NOT_AVAILABLE_YET',
      409,
    );
  }
  if (!canRequestChange(permissions, resource)) {
    throw new ChangeRequestError('You are not allowed to request this change.', 'FORBIDDEN', 403);
  }
  if (!CHANGE_ACTIONS.includes(action)) {
    throw new ChangeRequestError('Action must be update or delete.', 'INVALID_ACTION');
  }
  if (!resourceId) throw new ChangeRequestError('Choose the record to change.', 'VALIDATION_ERROR');
  if (!String(reason ?? '').trim()) {
    throw new ChangeRequestError('Give a reason for the change.', 'VALIDATION_ERROR');
  }
  if (
    action === 'update' &&
    (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0)
  ) {
    throw new ChangeRequestError('Say what should change.', 'VALIDATION_ERROR');
  }
}

/** Throws unless this person may approve or reject this request right now. */
export function assertCanDecide({ permissions, actorId, request }) {
  if (!canDecideChange(permissions, request.resource)) {
    throw new ChangeRequestError('You are not allowed to decide this request.', 'FORBIDDEN', 403);
  }
  if (request.status !== 'pending') {
    throw new ChangeRequestError('This request has already been decided.', 'ALREADY_DECIDED', 409);
  }
  if (String(request.requestedBy) === String(actorId)) {
    throw new ChangeRequestError('You cannot decide your own request.', 'SELF_APPROVAL', 403);
  }
}

export function assertCanCancel({ actorId, request }) {
  if (String(request.requestedBy) !== String(actorId)) {
    throw new ChangeRequestError(
      'Only the person who made the request can cancel it.',
      'FORBIDDEN',
      403,
    );
  }
  if (request.status !== 'pending') {
    throw new ChangeRequestError('This request has already been decided.', 'ALREADY_DECIDED', 409);
  }
}
