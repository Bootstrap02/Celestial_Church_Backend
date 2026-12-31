/**
 * Pure rules for "called payments" (a regional head or general superintendent calls the parishes
 * under him to pay a set amount for a stated reason, e.g. Christmas). No database, no payment gateway:
 * the money is paid to the person who called it and is confirmed by hand. It has nothing to do
 * with the central account or the earnings shares.
 *
 * Owner's rules (2026-11-09, extended 2026-11-16):
 *  - ONLY a superintendent, a general superintendent or a regional head may call a payment.
 *  - A regional head's call needs no approval. A general superintendent's or superintendent's call
 *    must be approved by the officer above him (the nearest one in post: his general superintendent,
 *    else his regional head).
 *  - The payers are the parishes under the unit he heads; their shepherds are told. He sets the title,
 *    the reason, the amount and where the money is to be paid.
 *  - Each parish's shepherd tells the caller he has paid (with a reference or receipt link); the
 *    caller CONFIRMS it, or declines it with a reason. He may also record cash he received himself.
 *
 * Standing payments (Thanksgiving for adults, Thanksgiving for children, Christmas) use this same
 * receipt flow, with a ready-made title, but the money goes to the church's CENTRAL account (from the
 * environment file) and a finance admin or the Pastor confirms it, exactly like a monthly payment.
 * A "called" payment is paid to the account the caller states, and the caller confirms it, because
 * the money lands with him (church decision, 2026-12-28; the church may change this later).
 */
import { descendantIds, isCurrent, positionForType } from './hierarchy.js';

export class LevyError extends Error {
  constructor(message, code = 'INVALID_LEVY', status = 400) {
    super(message);
    this.name = 'LevyError';
    this.code = code;
    this.status = status;
  }
}

export const LEVY_KINDS = Object.freeze(['called', 'thanksgiving-adult', 'thanksgiving-children', 'christmas']);
export const LEVY_KIND_LABELS = Object.freeze({
  called: 'Called payment',
  'thanksgiving-adult': 'Thanksgiving (adults)',
  'thanksgiving-children': 'Thanksgiving (children)',
  christmas: 'Christmas',
});
/** Kinds that go to the central account and are confirmed by finance (not by the person who called them). */
export const FINANCE_CONFIRMED_KINDS = Object.freeze(['thanksgiving-adult', 'thanksgiving-children', 'christmas']);
export const confirmedByFinance = (kind) => FINANCE_CONFIRMED_KINDS.includes(kind);

export const LEVY_STATUSES = Object.freeze(['awaiting-approval', 'open', 'declined', 'closed', 'cancelled']);
export const ENTRY_STATUSES = Object.freeze(['owing', 'submitted', 'confirmed', 'declined']);

/** Which positions may call a payment, and over which kind of unit. */
export const CALLING_POSITIONS = Object.freeze({
  superintendent: 'superintendency',
  'general-superintendent': 'general-superintendency',
  'regional-head': 'region',
});

const norm = (id) => String(id);

/** Units this person currently heads as a superintendent, general superintendent or regional head. */
export function callableUnits({ units, appointments, personId, date = new Date() }) {
  const byId = new Map(units.map((unit) => [norm(unit.id), unit]));
  return appointments
    .filter((item) => norm(item.personId) === norm(personId) && isCurrent(item, date) && CALLING_POSITIONS[item.position])
    .map((item) => ({ unit: byId.get(norm(item.unitId)), position: item.position }))
    .filter((entry) => entry.unit && entry.unit.type === CALLING_POSITIONS[entry.position])
    .map((entry) => ({
      unitId: norm(entry.unit.id),
      unitName: entry.unit.name ?? '',
      position: entry.position,
      needsApproval: entry.position !== 'regional-head',
    }));
}

/**
 * Who must approve a call by someone below the regional head: the nearest officer above him that is in
 * post (a superintendent's general superintendent, else the regional head; a general superintendent's
 * regional head). Never the caller himself. Null when nobody above is in post.
 */
export function approverOf({ units, appointments, unitId, callerPersonId = null, date = new Date() }) {
  const byId = new Map(units.map((unit) => [norm(unit.id), unit]));
  let cursor = byId.get(norm(unitId));
  const wanted = [];
  while (cursor) {
    cursor = cursor.parentId ? byId.get(norm(cursor.parentId)) : undefined;
    if (cursor && (cursor.type === 'general-superintendency' || cursor.type === 'region')) wanted.push(cursor);
  }
  const start = byId.get(norm(unitId));
  const levels = start ? wanted.filter((unit) => unit.type !== start.type) : [];
  for (const unit of levels) {
    const position = unit.type === 'region' ? 'regional-head' : 'general-superintendent';
    const holder = appointments.find((item) => norm(item.unitId) === norm(unit.id) && item.position === position && isCurrent(item, date));
    if (holder && norm(holder.personId) !== norm(callerPersonId)) return norm(holder.personId);
  }
  return null;
}

/**
 * The parishes that must pay: every parish under the unit that has a shepherd in post. A parish run
 * by the caller himself is left out (he cannot pay himself).
 */
export function scopeParishes({ units, appointments, unitId, callerPersonId, date = new Date() }) {
  // Every unit is a church with a head who pays (a parish, or a superintendency run by its Superintendent, ...).
  const parishes = new Map(units.map((unit) => [norm(unit.id), unit]));
  const result = [];
  for (const id of descendantIds(units, unitId)) {
    const parish = parishes.get(norm(id));
    if (!parish) continue;
    const shepherd = appointments.find((item) => norm(item.unitId) === norm(id) && item.position === positionForType(parish.type) && isCurrent(item, date));
    if (!shepherd || norm(shepherd.personId) === norm(callerPersonId)) continue;
    result.push({ parishId: norm(id), parishName: parish.name ?? '', payerPersonId: norm(shepherd.personId) });
  }
  return result.sort((a, b) => a.parishName.localeCompare(b.parishName));
}

/**
 * `defaultPayTo` is the central account text, used when a standing payment names no other account.
 * `callerPayTo` is the caller's own confirmed bank account, used when a called payment names none.
 */
export function validateLevyInput(input, now = new Date(), { defaultPayTo = '', callerPayTo = '' } = {}) {
  const kind = input?.kind ?? 'called';
  if (!LEVY_KINDS.includes(kind)) throw new LevyError('Unknown kind of payment.');
  let title = String(input?.title ?? '').trim();
  // The standing payments come with a ready-made title (the caller may still change it).
  if (!title && kind !== 'called') title = `${LEVY_KIND_LABELS[kind]} ${now.getUTCFullYear()}`;
  const reason = String(input?.reason ?? '').trim();
  let payTo = String(input?.payTo ?? '').trim();
  if (!payTo) payTo = String(kind !== 'called' ? defaultPayTo : callerPayTo).trim();
  if (title.length < 3 || title.length > 120) throw new LevyError('Give the payment a title of 3 to 120 characters, for example "Christmas offering".');
  if (reason.length > 1000) throw new LevyError('The reason is too long (1000 characters at most).');
  if (payTo.length < 5 || payTo.length > 300) throw new LevyError('Say where the money is to be paid (bank, account name and number, or who to give it to), 5 to 300 characters.', 'PAY_TO_REQUIRED');
  if (!Number.isInteger(input?.amountKobo) || input.amountKobo < 100) throw new LevyError('The amount must be at least ₦1.');
  if (input.amountKobo > 100_000_000_00) throw new LevyError('That amount is too large.');
  let dueDate = null;
  if (input.dueDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.dueDate)) || Number.isNaN(Date.parse(`${input.dueDate}T00:00:00Z`))) throw new LevyError('The due date must look like 2026-12-20.');
    dueDate = String(input.dueDate);
  }
  return { kind, title, reason, payTo, amountKobo: input.amountKobo, dueDate };
}

const RECEIPT_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
export const MAX_RECEIPT_BYTES = 700_000;

/**
 * Checks a receipt picture sent as a data URL (the screen shrinks photos before sending).
 * Only real JPEG, PNG or WebP bytes of at most ~700 KB are accepted.
 */
export function parseReceiptImage(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl ?? ''));
  if (!match) throw new LevyError('The receipt must be a JPEG, PNG or WebP picture.', 'INVALID_RECEIPT_IMAGE');
  const [, mime, data] = match;
  const bytes = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (bytes > MAX_RECEIPT_BYTES) throw new LevyError('That picture is too large. Use a smaller picture.', 'RECEIPT_TOO_LARGE');
  const head = atob(data.slice(0, 16));
  const magic = RECEIPT_TYPES[mime];
  if (!magic.every((value, index) => head.charCodeAt(index) === value)) throw new LevyError('The file is not really that kind of picture.', 'INVALID_RECEIPT_IMAGE');
  return { mime, bytes };
}

/** A stable receipt number for a confirmed payment, e.g. CP-1A2B3C-004. */
export const receiptNumber = (levyId, index) => `CP-${String(levyId).slice(-6).toUpperCase()}-${String(index + 1).padStart(3, '0')}`;

/** A regional head's call opens at once; anyone below him waits for the officer above. */
export const initialStatus = (position) => (position === 'regional-head' ? 'open' : 'awaiting-approval');

/** Only the officer above (not the Pastor, not the Accountant General) approves the call. */
export function assertCanDecideCall({ levy, actorPersonId }) {
  if (levy.status !== 'awaiting-approval') throw new LevyError('This call has already been decided.', 'ALREADY_DECIDED', 409);
  if (!levy.approverPersonId || norm(levy.approverPersonId) !== norm(actorPersonId)) {
    throw new LevyError('Only the officer above you who must approve this call can decide it.', 'NOT_APPROVER', 403);
  }
}

export function assertCaller({ levy, actorPersonId }) {
  if (norm(levy.createdByPersonId) !== norm(actorPersonId)) throw new LevyError('Only the person who called this payment can do that.', 'NOT_CALLER', 403);
}

/**
 * Who may confirm or decline a payment on this call: a finance admin or the Pastor for the standing
 * payments (money in the central account), the caller for a called payment (money in his account).
 */
export function assertCanConfirm({ levy, actorPersonId, financeConfirmer = false }) {
  if (confirmedByFinance(levy.kind)) {
    if (!financeConfirmer) throw new LevyError('This payment goes to the church account, so a finance admin or the Pastor confirms it.', 'NOT_CONFIRMER', 403);
    return;
  }
  assertCaller({ levy, actorPersonId });
}

function assertOpen(levy) {
  if (levy.status !== 'open') throw new LevyError('This call is not open for payments.', 'LEVY_NOT_OPEN', 409);
}

/** The shepherd of the parish says he has paid. */
export function submitEntry({ levy, entry, actorPersonId, reference = '', receiptUrl = '', note = '' }) {
  assertOpen(levy);
  if (norm(entry.payerPersonId) !== norm(actorPersonId)) throw new LevyError('Only this parish\'s shepherd can report its payment.', 'NOT_PAYER', 403);
  if (!['owing', 'declined'].includes(entry.status)) throw new LevyError('This payment is already reported or confirmed.', 'ENTRY_LOCKED', 409);
  const ref = String(reference).trim();
  const url = String(receiptUrl).trim();
  if (!ref && !url) throw new LevyError('Give the payment reference or a link to the receipt picture.', 'RECEIPT_REQUIRED');
  if (ref.length > 120) throw new LevyError('The reference is too long.');
  if (url && !/^https:\/\/\S+$/i.test(url)) throw new LevyError('The receipt link must start with https://', 'INVALID_RECEIPT');
  return { status: 'submitted', reference: ref, receiptUrl: url, note: String(note).trim().slice(0, 500) };
}

/** The caller confirms or declines a reported payment. */
export function decideEntry({ levy, entry, action, actorPersonId, note = '', financeConfirmer = false }) {
  assertOpen(levy);
  assertCanConfirm({ levy, actorPersonId, financeConfirmer });
  if (!['confirm', 'decline'].includes(action)) throw new LevyError('Unknown action.');
  if (entry.status !== 'submitted') throw new LevyError('Only a reported payment can be confirmed or declined.', 'NOT_SUBMITTED', 409);
  const text = String(note).trim();
  if (action === 'decline' && !text) throw new LevyError('Say why you are declining it, so the shepherd can put it right.', 'NOTE_REQUIRED');
  return { status: action === 'confirm' ? 'confirmed' : 'declined', decisionNote: text.slice(0, 500) };
}

/** The caller records money he received himself (cash, or a transfer the shepherd never reported). */
export function recordReceived({ levy, entry, actorPersonId, note = '', financeConfirmer = false }) {
  assertOpen(levy);
  assertCanConfirm({ levy, actorPersonId, financeConfirmer });
  if (entry.status === 'confirmed') throw new LevyError('This payment is already confirmed.', 'ENTRY_LOCKED', 409);
  return { status: 'confirmed', decisionNote: String(note).trim().slice(0, 500) || 'Recorded by the person who called the payment.' };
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

/** A shepherd sees only his own parishes' lines; the caller, the approver and the Pastor see all. */
export function visibleEntries({ levy, actorPersonId, seesAll = false }) {
  const mine = norm(actorPersonId);
  const privileged = seesAll || norm(levy.createdByPersonId) === mine || (levy.approverPersonId && norm(levy.approverPersonId) === mine);
  if (privileged) return levy.entries;
  // A shepherd hears about a call only once it is open (not while it waits for approval, or after a decline).
  if (!['open', 'closed'].includes(levy.status)) return [];
  return levy.entries.filter((entry) => norm(entry.payerPersonId) === mine);
}

export function isInvolved({ levy, actorPersonId, seesAll = false }) {
  return visibleEntries({ levy, actorPersonId, seesAll }).length > 0 || seesAll
    || norm(levy.createdByPersonId) === norm(actorPersonId)
    || Boolean(levy.approverPersonId && norm(levy.approverPersonId) === norm(actorPersonId));
}
