import { mongoose } from '../config/database.js';
import { ChangeRequest } from '../models/change-request.model.js';
import {
  personUpdateSchema,
  shepherdUpdateSchema,
  unitUpdateSchema,
  userAccountUpdateSchema,
} from '../validators/admin.validator.js';
import {
  assertCanCancel,
  assertCanDecide,
  assertCanRequest,
  ChangeRequestError,
  decidableResources,
} from './change-request-rules.js';
import { updateUnit } from './organisation.service.js';
import { redactBankAccounts } from './bank-account.js';
import { archivePerson, updatePerson } from './person.service.js';
import { deactivateShepherd, updateShepherd } from './shepherd.service.js';
import { deactivateUserAccount, updateUserAccountById } from './user-account.service.js';

const UPDATE_SCHEMAS = {
  person: personUpdateSchema,
  shepherd: shepherdUpdateSchema,
  'user-account': userAccountUpdateSchema,
  'organisation-unit': unitUpdateSchema,
};

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    throw new ChangeRequestError('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
  }
}

function serialize(doc) {
  return {
    id: String(doc._id),
    resource: doc.resource,
    resourceId: doc.resourceId,
    action: doc.action,
    payload: redactBankAccounts(doc.payload),
    reason: doc.reason,
    status: doc.status,
    requestedBy: doc.requestedBy?._id ? String(doc.requestedBy._id) : String(doc.requestedBy),
    requestedByEmail: doc.requestedBy?.email ?? null,
    decidedBy: doc.decidedBy ? String(doc.decidedBy._id ?? doc.decidedBy) : null,
    decidedAt: doc.decidedAt ? new Date(doc.decidedAt).toISOString() : null,
    decisionNote: doc.decisionNote,
    appliedAt: doc.appliedAt ? new Date(doc.appliedAt).toISOString() : null,
    failureReason: doc.failureReason,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
  };
}

export async function createChangeRequest(input, actor) {
  ensureDatabaseReady();
  const { resource, action, resourceId, reason } = input;
  let payload = input.payload ?? null;
  assertCanRequest({
    permissions: actor.permissions,
    resource,
    action,
    resourceId,
    payload,
    reason,
  });

  if (action === 'update') {
    // Requests are stored and shown to approvers, so a password must never travel in one.
    if (resource === 'user-account' && payload && 'password' in payload) {
      throw new ChangeRequestError(
        'Passwords cannot be changed through a request. Use the password reset instead.',
        'VALIDATION_ERROR',
      );
    }
    // Reject nonsense now rather than when the approver clicks approve.
    const parsed = UPDATE_SCHEMAS[resource].safeParse(payload);
    if (!parsed.success) {
      const error = new ChangeRequestError(
        'The requested change is not valid.',
        'VALIDATION_ERROR',
      );
      error.details = parsed.error.issues.map(({ path, message }) => ({ path, message }));
      throw error;
    }
    payload = parsed.data;
  } else {
    payload = null;
  }

  const doc = await ChangeRequest.create({
    resource,
    resourceId: String(resourceId),
    action,
    payload,
    reason: String(reason).trim(),
    requestedBy: actor.id,
  });
  return serialize(doc);
}

/** Approvers see their queue; everyone else with request rights sees only their own requests. */
export async function listChangeRequests(actor, { status, page = 1, limit = 25 } = {}) {
  ensureDatabaseReady();
  const decidable = decidableResources(actor.permissions);
  const filter = {
    $or: [
      { requestedBy: actor.id },
      ...(decidable.length ? [{ resource: { $in: decidable } }] : []),
    ],
  };
  if (status) filter.status = status;
  const [items, total] = await Promise.all([
    ChangeRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('requestedBy', 'email'),
    ChangeRequest.countDocuments(filter),
  ]);
  return {
    items: items.map(serialize),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function applyChange(request, approver) {
  const { resource, resourceId, action, payload } = request;
  if (resource === 'person') {
    return action === 'delete' ? archivePerson(resourceId) : updatePerson(resourceId, payload);
  }
  if (resource === 'shepherd') {
    return action === 'delete'
      ? deactivateShepherd(resourceId)
      : updateShepherd(resourceId, payload);
  }
  if (resource === 'organisation-unit') {
    return updateUnit(resourceId, action === 'delete' ? { status: 'inactive' } : payload);
  }
  if (resource === 'user-account') {
    return action === 'delete'
      ? deactivateUserAccount(resourceId, approver)
      : updateUserAccountById(resourceId, payload, approver);
  }
  throw new ChangeRequestError('This record type cannot be changed yet.', 'NOT_AVAILABLE_YET', 409);
}

export async function decideChangeRequest(id, { decision, note = '' }, actor) {
  ensureDatabaseReady();
  const request = await ChangeRequest.findById(id);
  if (!request) throw new ChangeRequestError('Change request not found.', 'NOT_FOUND', 404);
  assertCanDecide({ permissions: actor.permissions, actorId: actor.id, request });

  // Claim the decision atomically so two approvers cannot both act on the same request.
  const claimed = await ChangeRequest.findOneAndUpdate(
    { _id: request._id, status: 'pending' },
    {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionNote: String(note).trim(),
    },
    { new: true },
  );
  if (!claimed)
    throw new ChangeRequestError('This request has already been decided.', 'ALREADY_DECIDED', 409);

  if (decision === 'approve') {
    try {
      await applyChange(claimed, actor);
      claimed.appliedAt = new Date();
    } catch (error) {
      // The decision stands, but the record did not change. Say so rather than hide it.
      claimed.failureReason = String(error.message ?? 'The change could not be applied.').slice(
        0,
        500,
      );
    }
    await claimed.save();
  }
  return serialize(claimed);
}

export async function cancelChangeRequest(id, actor) {
  ensureDatabaseReady();
  const request = await ChangeRequest.findById(id);
  if (!request) throw new ChangeRequestError('Change request not found.', 'NOT_FOUND', 404);
  assertCanCancel({ actorId: actor.id, request });
  const claimed = await ChangeRequest.findOneAndUpdate(
    { _id: request._id, status: 'pending' },
    { status: 'cancelled' },
    { new: true },
  );
  if (!claimed)
    throw new ChangeRequestError('This request has already been decided.', 'ALREADY_DECIDED', 409);
  return serialize(claimed);
}
