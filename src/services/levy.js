/**
 * Pure rules for "called payments" (a regional head or general superintendent calls the parishes
 * under him to pay a set amount for a stated reason, e.g. Christmas). No database, no Paystack:
 * the money is paid to the person who called it and is confirmed by hand. It has nothing to do
 * with the central account or the earnings shares.
 *
 * Owner's rules (2026-11-09):
 *  - ONLY a regional head or a general superintendent may call a payment.
 *  - A general superintendent's call must be approved by his regional head first. A regional
 *    head's call needs no approval.
 *  - The payers are the parishes under the unit he heads. He sets the title, the reason and the amount.
 *  - Each parish's priest tells the caller he has paid (with a reference or receipt link); the
 *    caller CONFIRMS it, or declines it with a reason. He may also record cash he received himself.
 *
 * Standing payments (Thanksgiving for adults, Thanksgiving for children, Christmas) are NOT built
 * yet: where their money goes (the regional head's account or the central account) is waiting for
 * the church's confirmation. `kind` is here so they can be added without changing records.
 */
import { descendantIds, isCurrent } from './hierarchy.js';

export class LevyError extends Error {
  constructor(message, code = 'INVALID_LEVY', status = 400) {
    super(message);
    this.name = 'LevyError';
    this.code = code;
    this.status = status;
  }
}

export const LEVY_KINDS = Object.freeze(['called']);
export const LEVY_STATUSES = Object.freeze([
  'awaiting-approval',
  'open',
  'declined',
  'closed',
  'cancelled',
]);
export const ENTRY_STATUSES = Object.freeze(['owing', 'submitted', 'confirmed', 'declined']);

/** Which positions may call a payment, and over which kind of unit. */
export const CALLING_POSITIONS = Object.freeze({
  'regional-head': 'region',
  'general-superintendent': 'general-superintendency',
});

const norm = (id) => String(id);

/** Units this person currently heads as a regional head or general superintendent. */
export function callableUnits({ units, appointments, personId, date = new Date() }) {
  const byId = new Map(units.map((unit) => [norm(unit.id), unit]));
  return appointments
    .filter(
      (item) =>
        norm(item.personId) === norm(personId) &&
        isCurrent(item, date) &&
        CALLING_POSITIONS[item.position],
    )
    .map((item) => ({ unit: byId.get(norm(item.unitId)), position: item.position }))
    .filter((entry) => entry.unit && entry.unit.type === CALLING_POSITIONS[entry.position])
    .map((entry) => ({
      unitId: norm(entry.unit.id),
      unitName: entry.unit.name ?? '',
      position: entry.position,
      needsApproval: entry.position === 'general-superintendent',
    }));
}

/** The regional head who must approve a general superintendent's call (null when that post is vacant). */
export function approverOf({ units, appointments, unitId, date = new Date() }) {
  const byId = new Map(units.map((unit) => [norm(unit.id), unit]));
  let cursor = byId.get(norm(unitId));
  while (cursor && cursor.type !== 'region')
    cursor = cursor.parentId ? byId.get(norm(cursor.parentId)) : undefined;
  if (!cursor) return null;
  const holder = appointments.find(
    (item) =>
      norm(item.unitId) === norm(cursor.id) &&
      item.position === 'regional-head' &&
      isCurrent(item, date),
  );
  return holder ? norm(holder.personId) : null;
}

/**
 * The parishes that must pay: every parish under the unit that has a priest in post. A parish run
 * by the caller himself is left out (he cannot pay himself).
 */
export function scopeParishes({ units, appointments, unitId, callerPersonId, date = new Date() }) {
  const parishes = new Map(
    units.filter((unit) => unit.type === 'parish').map((unit) => [norm(unit.id), unit]),
  );
  const result = [];
  for (const id of descendantIds(units, unitId)) {
    const parish = parishes.get(norm(id));
    if (!parish) continue;
    const priest = appointments.find(
      (item) =>
        norm(item.unitId) === norm(id) && item.position === 'priest' && isCurrent(item, date),
    );
    if (!priest || norm(priest.personId) === norm(callerPersonId)) continue;
    result.push({
      parishId: norm(id),
      parishName: parish.name ?? '',
      payerPersonId: norm(priest.personId),
    });
  }
  return result.sort((a, b) => a.parishName.localeCompare(b.parishName));
}

export function validateLevyInput(input) {
  const title = String(input?.title ?? '').trim();
  const reason = String(input?.reason ?? '').trim();
  if (title.length < 3 || title.length > 120)
    throw new LevyError(
      'Give the payment a title of 3 to 120 characters, for example "Christmas offering".',
    );
  if (reason.length > 1000)
    throw new LevyError('The reason is too long (1000 characters at most).');
  if (!Number.isInteger(input?.amountKobo) || input.amountKobo < 100)
    throw new LevyError('The amount must be at least ₦1.');
  if (input.amountKobo > 100_000_000_00) throw new LevyError('That amount is too large.');
  let dueDate = null;
  if (input.dueDate) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(String(input.dueDate)) ||
      Number.isNaN(Date.parse(`${input.dueDate}T00:00:00Z`))
    )
      throw new LevyError('The due date must look like 2026-12-20.');
    dueDate = String(input.dueDate);
  }
  return { title, reason, amountKobo: input.amountKobo, dueDate };
}

/** A regional head's call opens at once; a general superintendent's waits for his regional head. */
export const initialStatus = (position) =>
  position === 'general-superintendent' ? 'awaiting-approval' : 'open';

/** Only the regional head above (not the Pastor, not the Accountant General) approves a general superintendent's call. */
export function assertCanDecideCall({ levy, actorPersonId }) {
  if (levy.status !== 'awaiting-approval')
    throw new LevyError('This call has already been decided.', 'ALREADY_DECIDED', 409);
  if (!levy.approverPersonId || norm(levy.approverPersonId) !== norm(actorPersonId)) {
    throw new LevyError('Only the regional head can approve this call.', 'NOT_APPROVER', 403);
  }
}

export function assertCaller({ levy, actorPersonId }) {
  if (norm(levy.createdByPersonId) !== norm(actorPersonId))
    throw new LevyError('Only the person who called this payment can do that.', 'NOT_CALLER', 403);
}

function assertOpen(levy) {
  if (levy.status !== 'open')
    throw new LevyError('This call is not open for payments.', 'LEVY_NOT_OPEN', 409);
}

/** The priest of the parish says he has paid. */
export function submitEntry({
  levy,
  entry,
  actorPersonId,
  reference = '',
  receiptUrl = '',
  note = '',
}) {
  assertOpen(levy);
  if (norm(entry.payerPersonId) !== norm(actorPersonId))
    throw new LevyError("Only this parish's priest can report its payment.", 'NOT_PAYER', 403);
  if (!['owing', 'declined'].includes(entry.status))
    throw new LevyError('This payment is already reported or confirmed.', 'ENTRY_LOCKED', 409);
  const ref = String(reference).trim();
  const url = String(receiptUrl).trim();
  if (!ref && !url)
    throw new LevyError(
      'Give the payment reference or a link to the receipt picture.',
      'RECEIPT_REQUIRED',
    );
  if (ref.length > 120) throw new LevyError('The reference is too long.');
  if (url && !/^https:\/\/\S+$/i.test(url))
    throw new LevyError('The receipt link must start with https://', 'INVALID_RECEIPT');
  return {
    status: 'submitted',
    reference: ref,
    receiptUrl: url,
    note: String(note).trim().slice(0, 500),
  };
}

/** The caller confirms or declines a reported payment. */
export function decideEntry({ levy, entry, action, actorPersonId, note = '' }) {
  assertOpen(levy);
  assertCaller({ levy, actorPersonId });
  if (!['confirm', 'decline'].includes(action)) throw new LevyError('Unknown action.');
  if (entry.status !== 'submitted')
    throw new LevyError(
      'Only a reported payment can be confirmed or declined.',
      'NOT_SUBMITTED',
      409,
    );
  const text = String(note).trim();
  if (action === 'decline' && !text)
    throw new LevyError(
      'Say why you are declining it, so the priest can put it right.',
      'NOTE_REQUIRED',
    );
  return {
    status: action === 'confirm' ? 'confirmed' : 'declined',
    decisionNote: text.slice(0, 500),
  };
}

/** The caller records money he received himself (cash, or a transfer the priest never reported). */
export function recordReceived({ levy, entry, actorPersonId, note = '' }) {
  assertOpen(levy);
  assertCaller({ levy, actorPersonId });
  if (entry.status === 'confirmed')
    throw new LevyError('This payment is already confirmed.', 'ENTRY_LOCKED', 409);
  return {
    status: 'confirmed',
    decisionNote:
      String(note).trim().slice(0, 500) || 'Recorded by the person who called the payment.',
  };
}

export function summariseLevy(levy) {
  const count = (status) => levy.entries.filter((entry) => entry.status === status).length;
  return {
    parishes: levy.entries.length,
    owing: count('owing'),
    submitted: count('submitted'),
    confirmed: count('confirmed'),
    declined: count('declined'),
    expectedKobo: levy.amountKobo * levy.entries.length,
    collectedKobo: levy.amountKobo * count('confirmed'),
  };
}

/** A priest sees only his own parishes' lines; the caller, the approver and the Pastor see all. */
export function visibleEntries({ levy, actorPersonId, seesAll = false }) {
  const mine = norm(actorPersonId);
  const privileged =
    seesAll ||
    norm(levy.createdByPersonId) === mine ||
    (levy.approverPersonId && norm(levy.approverPersonId) === mine);
  if (privileged) return levy.entries;
  // A priest hears about a call only once it is open (not while it waits for approval, or after a decline).
  if (!['open', 'closed'].includes(levy.status)) return [];
  return levy.entries.filter((entry) => norm(entry.payerPersonId) === mine);
}

export function isInvolved({ levy, actorPersonId, seesAll = false }) {
  return (
    visibleEntries({ levy, actorPersonId, seesAll }).length > 0 ||
    seesAll ||
    norm(levy.createdByPersonId) === norm(actorPersonId) ||
    Boolean(levy.approverPersonId && norm(levy.approverPersonId) === norm(actorPersonId))
  );
}
