/**
 * Pure rules for a PAID-IN payment that is reported with a receipt (no database, no payment gateway).
 *
 * How it works (church decision, 2026-12-28):
 *  - The head of a church (a parish's shepherd, or the head of a superintendency, general
 *    superintendency, region or archdiocese) pays the church's central account by bank transfer.
 *  - He then signs in, enters the amount and the date, and uploads the bank receipt, or types the
 *    bank's reference number, or both. His name and church are already known, so he searches for nothing.
 *  - Every finance admin gets an email. A finance admin (or the Pastor) looks at the receipt, checks
 *    that the money really arrived, and CONFIRMS or REJECTS it (a rejection needs a reason).
 *  - Only a confirmed payment enters the ledger, and only then is it shared among the officers above.
 *
 * The same pattern carries Christmas and Thanksgiving payments (see levy.js); only the receiving
 * account differs.
 */
import { positionForType } from './hierarchy.js';

export class RemittanceError extends Error {
  constructor(message, code = 'INVALID_PAYMENT', status = 400) {
    super(message);
    this.name = 'RemittanceError';
    this.code = code;
    this.status = status;
  }
}

export const REMITTANCE_STATUSES = Object.freeze(['pending', 'confirming', 'confirmed', 'rejected']);

/** Largest payment accepted in one go (₦100,000,000), a guard against a slipped decimal point. */
export const MAX_REMITTANCE_KOBO = 100_000_000_00;

const norm = (id) => String(id);
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The bank's reference, tidied so the same one typed twice is recognised: trimmed, upper case, no inner spaces. */
export function normaliseReference(reference) {
  return String(reference ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** Today's date in Nigerian time (UTC+1), as YYYY-MM-DD. */
export function todayInNigeria(now = new Date()) {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Checks what the payer typed. Returns a clean copy or throws.
 * `hasReceiptImage` says whether a picture came with it (it is checked and uploaded separately).
 */
export function validateSubmission(input, { hasReceiptImage = false, now = new Date() } = {}) {
  if (!Number.isInteger(input?.amountKobo) || input.amountKobo < 100)
    throw new RemittanceError('Enter the amount you paid (at least ₦1).', 'INVALID_AMOUNT');
  if (input.amountKobo > MAX_REMITTANCE_KOBO)
    throw new RemittanceError('That amount is too large. Check it for a slipped decimal point.', 'INVALID_AMOUNT');

  const paidOn = String(input?.paidOn ?? '');
  if (!DAY.test(paidOn) || Number.isNaN(Date.parse(`${paidOn}T00:00:00Z`)))
    throw new RemittanceError('Enter the date you paid, like 2026-12-20.', 'INVALID_DATE');
  if (paidOn > todayInNigeria(now))
    throw new RemittanceError('The payment date cannot be in the future.', 'INVALID_DATE');

  const reference = normaliseReference(input?.reference);
  if (reference.length > 60)
    throw new RemittanceError('The reference number is too long (60 characters at most).', 'INVALID_REFERENCE');
  if (!reference && !hasReceiptImage)
    throw new RemittanceError(
      'Upload your receipt, or type the reference number from your bank. Either one is enough; you may give both.',
      'PROOF_REQUIRED',
    );

  let coversPeriod = null;
  if (input?.coversPeriod) {
    if (!PERIOD.test(String(input.coversPeriod)))
      throw new RemittanceError('The month must look like 2026-11.', 'INVALID_PERIOD');
    coversPeriod = String(input.coversPeriod);
  }
  const note = String(input?.note ?? '').trim();
  if (note.length > 500) throw new RemittanceError('The note is too long (500 characters at most).', 'INVALID_NOTE');
  return { amountKobo: input.amountKobo, paidOn, reference, coversPeriod, note };
}

/**
 * The churches this person heads right now (the only ones he may pay for): his current appointment
 * must be the head post of that kind of unit (shepherd of a parish, Superintendent of a superintendency, ...).
 */
export function headedUnits({ units, appointments, personId, date = new Date() }) {
  const byId = new Map(units.map((unit) => [norm(unit.id), unit]));
  return appointments
    .filter(
      (item) =>
        norm(item.personId) === norm(personId) &&
        (!item.endDate || new Date(item.endDate) > date) &&
        new Date(item.startDate) <= date,
    )
    .map((item) => ({ item, unit: byId.get(norm(item.unitId)) }))
    .filter(({ item, unit }) => unit && unit.status !== 'inactive' && item.position === positionForType(unit.type))
    .map(({ unit }) => ({ unitId: norm(unit.id), unitName: unit.name ?? '', type: unit.type }))
    .sort((a, b) => a.unitName.localeCompare(b.unitName));
}

/** Throws unless the person heads the unit he is paying for. */
export function assertHeadsUnit(headed, unitId) {
  const found = headed.find((entry) => entry.unitId === norm(unitId));
  if (!found)
    throw new RemittanceError('You can only submit a payment for the church you head.', 'NOT_YOUR_CHURCH', 403);
  return found;
}

/** What the ledger uses as the payment's own reference: the bank's reference, or one made from the submission id. */
export const ledgerReference = ({ reference, id }) => reference || `REM-${String(id).slice(-8).toUpperCase()}`;

/** A confirmed payment's receipt number, e.g. RC-1A2B3C. */
export const remittanceNumber = (id) => `RC-${String(id).slice(-6).toUpperCase()}`;

/** The paidAt instant for a date typed by a person: noon in Nigeria, so no time-zone shift can move the month. */
export const paidAtFromDay = (day) => new Date(`${day}T12:00:00+01:00`);

/** Checks a confirm or reject. Returns the cleaned decision. */
export function validateDecision({ status, action, note = '', paidOn, coversPeriod, now = new Date() }) {
  if (!['confirm', 'reject'].includes(action)) throw new RemittanceError('Unknown action.');
  if (status === 'confirmed' || status === 'rejected')
    throw new RemittanceError('This payment has already been decided.', 'ALREADY_DECIDED', 409);
  if (status !== 'pending')
    throw new RemittanceError('This payment is being processed. Refresh the page in a moment.', 'BUSY', 409);
  const text = String(note ?? '').trim();
  if (action === 'reject') {
    if (!text) throw new RemittanceError('Say why you are rejecting it, so the payer can put it right.', 'NOTE_REQUIRED');
    return { action, note: text.slice(0, 500) };
  }
  const decision = { action, note: text.slice(0, 500) };
  if (paidOn) {
    if (!DAY.test(String(paidOn)) || Number.isNaN(Date.parse(`${paidOn}T00:00:00Z`)))
      throw new RemittanceError('The payment date must look like 2026-12-20.', 'INVALID_DATE');
    if (String(paidOn) > todayInNigeria(now))
      throw new RemittanceError('The payment date cannot be in the future.', 'INVALID_DATE');
    decision.paidOn = String(paidOn);
  }
  if (coversPeriod) {
    if (!PERIOD.test(String(coversPeriod))) throw new RemittanceError('The month must look like 2026-11.', 'INVALID_PERIOD');
    decision.coversPeriod = String(coversPeriod);
  }
  return decision;
}

/** Counts for the finance screen's header. */
export function summariseRemittances(items) {
  const count = (status) => items.filter((item) => item.status === status).length;
  return {
    pending: count('pending'),
    confirmed: count('confirmed'),
    rejected: count('rejected'),
    pendingKobo: items.filter((item) => item.status === 'pending').reduce((sum, item) => sum + item.amountKobo, 0),
  };
}
