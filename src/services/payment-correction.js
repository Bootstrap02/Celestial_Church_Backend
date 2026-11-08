/**
 * Pure rules for correcting a payment record. Nobody edits a payment directly. The person who
 * posted it asks for a correction; a financial admin reviews and escalates; the Accountant
 * General approves; only then is the original reversed and (for an amendment) replaced.
 *
 * Who may start one (owner's rule, 2026-11-08): only the person who posted the record. For a
 * priest's own payment that is the priest (so his Archdiocese or Superintendent cannot); for a
 * payment entered by finance staff it is the staff member who entered it.
 */

export const CORRECTION_STATUSES = Object.freeze([
  'review',
  'escalated',
  'applied',
  'rejected',
  'cancelled',
  'apply-failed',
]);
export const OPEN_STATUSES = Object.freeze(['review', 'escalated']);
export const CORRECTION_KINDS = Object.freeze(['amend', 'void']);
const CHANGE_KEYS = ['amountKobo', 'paidAt', 'coversPeriod', 'note'];
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class CorrectionError extends Error {
  constructor(message, code = 'INVALID_CORRECTION', status = 400) {
    super(message);
    this.name = 'CorrectionError';
    this.code = code;
    this.status = status;
  }
}

/**
 * @param payment  { source, recordedBy, payerPersonId, reversalOf, isReversed }
 * @param actor    { id, personId }
 * @returns {{ok: boolean, reason?: string}}
 */
export function canInitiateCorrection({ payment, actor }) {
  if (payment.reversalOf) return { ok: false, reason: 'A reversal cannot be corrected.' };
  if (payment.isReversed) return { ok: false, reason: 'This payment has already been reversed.' };
  const own =
    payment.source === 'paystack'
      ? Boolean(payment.payerPersonId) &&
        String(payment.payerPersonId) === String(actor.personId ?? '')
      : Boolean(payment.recordedBy) && String(payment.recordedBy) === String(actor.id ?? '');
  if (!own)
    return {
      ok: false,
      reason: 'Only the person who posted this record can ask for it to be corrected.',
    };
  return { ok: true };
}

/** Checks what the person wants changed. Returns the cleaned changes. */
export function validateChanges(kind, changes, { now = new Date() } = {}) {
  if (!CORRECTION_KINDS.includes(kind))
    throw new CorrectionError('Choose whether to amend or void the payment.');
  if (kind === 'void') return {};
  if (!changes || typeof changes !== 'object') throw new CorrectionError('Say what should change.');
  const unknown = Object.keys(changes).filter((key) => !CHANGE_KEYS.includes(key));
  if (unknown.length)
    throw new CorrectionError(`These cannot be corrected here: ${unknown.join(', ')}.`);
  const clean = {};
  if (changes.amountKobo !== undefined) {
    if (!Number.isSafeInteger(changes.amountKobo) || changes.amountKobo <= 0)
      throw new CorrectionError('The amount must be more than zero.');
    clean.amountKobo = changes.amountKobo;
  }
  if (changes.paidAt !== undefined) {
    const date = new Date(changes.paidAt);
    if (Number.isNaN(date.getTime())) throw new CorrectionError('Choose a valid payment date.');
    if (date.getTime() > now.getTime() + 5 * 60 * 1000)
      throw new CorrectionError('A payment cannot be dated in the future.');
    clean.paidAt = date.toISOString();
  }
  if (changes.coversPeriod !== undefined) {
    if (!PERIOD.test(String(changes.coversPeriod)))
      throw new CorrectionError('The month must look like 2026-11.');
    clean.coversPeriod = changes.coversPeriod;
  }
  if (changes.note !== undefined) clean.note = String(changes.note).trim().slice(0, 1000);
  if (Object.keys(clean).length === 0) throw new CorrectionError('Change at least one thing.');
  return clean;
}

/** Before/after lines for the screen. Only what actually differs. */
export function describeChanges(original, changes) {
  const lines = [];
  if (changes.amountKobo !== undefined && changes.amountKobo !== original.amountKobo) {
    lines.push({
      field: 'amountKobo',
      label: 'Amount',
      before: original.amountKobo,
      after: changes.amountKobo,
    });
  }
  if (
    changes.paidAt !== undefined &&
    new Date(changes.paidAt).toISOString() !== new Date(original.paidAt).toISOString()
  ) {
    lines.push({
      field: 'paidAt',
      label: 'Date paid',
      before: new Date(original.paidAt).toISOString(),
      after: new Date(changes.paidAt).toISOString(),
    });
  }
  if (changes.coversPeriod !== undefined && changes.coversPeriod !== original.coversPeriod) {
    lines.push({
      field: 'coversPeriod',
      label: 'Month settled',
      before: original.coversPeriod,
      after: changes.coversPeriod,
    });
  }
  if (changes.note !== undefined && changes.note !== (original.note ?? '')) {
    lines.push({ field: 'note', label: 'Note', before: original.note ?? '', after: changes.note });
  }
  return lines;
}

const TRANSITIONS = {
  review: { escalate: 'escalated', reject: 'rejected', cancel: 'cancelled' },
  escalated: { approve: 'applied', reject: 'rejected', cancel: 'cancelled' },
};

/**
 * @param correction { status, initiatedBy }
 * @param action     'escalate' | 'approve' | 'reject' | 'cancel'
 * @param actor      { id, permissions-checked-by-caller }
 * @returns the status it moves to
 */
export function nextStatus(correction, action, actor) {
  const target = TRANSITIONS[correction.status]?.[action];
  if (!target) {
    throw new CorrectionError(
      `This request is ${correction.status}, so it cannot be ${action === 'cancel' ? 'cancelled' : `${action}d`}.`,
      'INVALID_STATE',
      409,
    );
  }
  const isInitiator = String(correction.initiatedBy) === String(actor.id);
  if (action === 'cancel' && !isInitiator)
    throw new CorrectionError(
      'Only the person who asked can withdraw the request.',
      'FORBIDDEN',
      403,
    );
  if (action !== 'cancel' && isInitiator)
    throw new CorrectionError('You cannot decide on your own request.', 'SELF_APPROVAL', 403);
  return target;
}

/** Which permission an action needs at the current stage. */
export function permissionFor(correction, action) {
  if (action === 'cancel') return 'correction:request';
  if (action === 'escalate') return 'correction:review';
  if (action === 'approve') return 'correction:approve';
  return correction.status === 'escalated' ? 'correction:approve' : 'correction:review'; // reject
}

/** Who should hear about an event. Returns role-permissions to look up plus fixed account ids. */
export function recipientsFor(event, correction) {
  const accounts = new Set([String(correction.initiatedBy)]);
  const permissions = [];
  if (event === 'submitted') {
    permissions.push('correction:review');
  } else if (event === 'escalated') {
    permissions.push('correction:approve');
  } else if (event === 'applied' || event === 'rejected') {
    permissions.push('correction:review', 'correction:approve');
  }
  if (event === 'submitted') accounts.delete(String(correction.initiatedBy)); // they know
  return { accounts: [...accounts], permissions };
}

export function eventMessage(event, { kind, parishName, by }) {
  const what = kind === 'void' ? 'cancellation of a payment' : 'correction of a payment';
  const where = parishName ? ` for ${parishName}` : '';
  switch (event) {
    case 'submitted':
      return `${by ?? 'A user'} asked for a ${what}${where}. It waits for a financial admin to review.`;
    case 'escalated':
      return `A ${what}${where} was sent to the Accountant General for approval.`;
    case 'applied':
      return `The ${what}${where} was approved and has been made.`;
    case 'rejected':
      return `The ${what}${where} was not approved. The record is unchanged.`;
    case 'apply-failed':
      return `The ${what}${where} was approved but could not be completed. Finance must check it.`;
    default:
      return `Update on a ${what}${where}.`;
  }
}
