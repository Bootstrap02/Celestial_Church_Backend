import { mongoose } from '../config/database.js';
import { Levy } from '../models/levy.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Person } from '../models/person.model.js';
import { getCloudinaryStatus, uploadReceipt } from '../integrations/cloudinary/index.js';
import { loadStructure } from './organisation.service.js';
import { notify } from './notification.service.js';
import { hasPermission } from './role-permissions.js';
import { centralAccount } from './remittance.service.js';
import {
  LEVY_KIND_LABELS, LevyError, approverOf, confirmedByFinance, assertCanDecideCall, assertCaller, callableUnits, decideEntry, initialStatus, isInvolved, recordReceived, scopeParishes,
  parseReceiptImage, receiptNumber, submitEntry, summariseLevy, validateLevyInput, visibleEntries,
} from './levy.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) throw new LevyError('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const seesAllOf = (actor) => (actor.permissions ?? []).includes('*');
const isFinanceConfirmer = (actor) => hasPermission(actor.permissions ?? [], 'payment:confirm');
const FINANCE_KINDS = ['thanksgiving-adult', 'thanksgiving-children', 'christmas'];
const centralAccountText = () => {
  const account = centralAccount();
  return account.isSet ? `${account.bankName}, ${account.accountName}, ${account.accountNumber}` : '';
};
/** The caller's own bank account, only once the Accountant General has confirmed it. */
async function callerAccountText(personId) {
  const person = await Person.findById(personId).select('+bankAccount.accountNumber bankAccount').lean();
  const bank = person?.bankAccount;
  if (!bank?.confirmedAt || !bank.accountNumber) return '';
  return `${bank.bankName || 'Bank'}, ${bank.accountName}, ${bank.accountNumber}`;
}
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const POSITION_LABEL = { superintendent: 'Superintendent', 'general-superintendent': 'General Superintendent', 'regional-head': 'Regional Head' };
const iso = (date) => (date ? new Date(date).toISOString() : null);

async function nameOf(personId) {
  const person = await Person.findById(personId).select('firstName lastName').lean();
  return person ? `${person.firstName} ${person.lastName}` : 'Unknown';
}

/** Plain shape used by levy.js rules. */
const plain = (doc) => ({
  id: String(doc._id), kind: doc.kind, status: doc.status, amountKobo: doc.amountKobo,
  createdByPersonId: String(doc.createdByPerson), approverPersonId: doc.approverPerson ? String(doc.approverPerson) : null,
  entries: doc.entries.map((entry) => ({ parishId: String(entry.parish), payerPersonId: String(entry.payerPerson), status: entry.status })),
});

function view(doc, actor) {
  const rules = plain(doc);
  const financeSees = isFinanceConfirmer(actor) && confirmedByFinance(doc.kind);
  const visible = visibleEntries({ levy: rules, actorPersonId: actor.personId, seesAll: seesAllOf(actor) || financeSees });
  const shown = new Set(visible.map((entry) => entry.parishId));
  const mine = doc.createdByPerson && String(doc.createdByPerson) === String(actor.personId);
  return {
    id: String(doc._id), kind: doc.kind, kindLabel: LEVY_KIND_LABELS[doc.kind] ?? doc.kind, title: doc.title, reason: doc.reason, payTo: doc.payTo ?? '', amountKobo: doc.amountKobo, dueDate: doc.dueDate,
    position: doc.position, unitName: doc.unitName, status: doc.status,
    createdByName: doc.createdByName, createdByMe: Boolean(mine),
    // Who confirms the payments on this call: the person who called it, or finance (central account).
    confirmedBy: confirmedByFinance(doc.kind) ? 'finance' : 'caller',
    canConfirm: confirmedByFinance(doc.kind) ? financeSees : Boolean(mine),
    approverMe: Boolean(doc.approverPerson && String(doc.approverPerson) === String(actor.personId)),
    decision: { byName: doc.decision?.byName ?? '', at: iso(doc.decision?.at), note: doc.decision?.note ?? '' },
    createdAt: iso(doc.createdAt),
    summary: summariseLevy(rules),
    entries: doc.entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => shown.has(String(entry.parish))).map(({ entry, index }) => ({
      receiptNumber: entry.status === 'confirmed' ? receiptNumber(doc._id, index) : null,
      parishId: String(entry.parish), parishName: entry.parishName, payerName: entry.payerName, payerIsMe: String(entry.payerPerson) === String(actor.personId),
      status: entry.status, reference: entry.reference, receiptUrl: entry.receiptUrl, note: entry.note,
      submittedAt: iso(entry.submittedAt), decidedAt: iso(entry.decidedAt), decisionNote: entry.decisionNote,
    })),
  };
}

/** Which units this person may call a payment for (the screen shows the form only if there is one). */
export async function levyOptions(actor) {
  ensureDatabaseReady();
  if (!actor.personId) return { units: [] };
  const { units, appointments } = await loadStructure();
  const named = await OrganisationUnit.find({}).select('name').lean();
  const names = new Map(named.map((unit) => [String(unit._id), unit.name]));
  return { units: callableUnits({ units: units.map((u) => ({ ...u, name: names.get(u.id) })), appointments, personId: actor.personId }) };
}

export async function listLevies(actor) {
  ensureDatabaseReady();
  if (!actor.personId && !seesAllOf(actor) && !isFinanceConfirmer(actor)) return { items: [] };
  const mineOr = [{ createdByPerson: actor.personId }, { approverPerson: actor.personId }, { 'entries.payerPerson': actor.personId }];
  const filter = seesAllOf(actor)
    ? {}
    : { $or: isFinanceConfirmer(actor) ? [...mineOr, { kind: { $in: FINANCE_KINDS } }] : mineOr };
  const rows = await Levy.find({ ...filter, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(100);
  return { items: rows.filter((row) => isInvolved({ levy: plain(row), actorPersonId: actor.personId, seesAll: seesAllOf(actor) || (isFinanceConfirmer(actor) && confirmedByFinance(row.kind)) })).map((row) => view(row, actor)) };
}

export async function createLevy(input, actor) {
  ensureDatabaseReady();
  if (!actor.personId) throw new LevyError('Your account is not linked to a person record.', 'NO_PERSON', 403);
  const fields = validateLevyInput(input, new Date(), {
    defaultPayTo: centralAccountText(),
    callerPayTo: await callerAccountText(actor.personId),
  });
  if (!fields.payTo) throw new LevyError('The church\'s central account has not been set up on the server yet. Ask the administrator to set it.', 'CENTRAL_ACCOUNT_MISSING', 409);
  const { units, appointments } = await loadStructure();
  const named = await OrganisationUnit.find({}).select('name').lean();
  const names = new Map(named.map((unit) => [String(unit._id), unit.name]));
  const namedUnits = units.map((unit) => ({ ...unit, name: names.get(unit.id) }));
  const allowed = callableUnits({ units: namedUnits, appointments, personId: actor.personId });
  const chosen = allowed.find((entry) => entry.unitId === String(input.unitId));
  if (!chosen) throw new LevyError('Only a regional head or general superintendent can call a payment, and only for the unit he heads.', 'NOT_ALLOWED', 403);

  const approver = chosen.needsApproval ? approverOf({ units, appointments, unitId: chosen.unitId, callerPersonId: actor.personId }) : null;
  if (chosen.needsApproval && !approver) throw new LevyError('There is no officer above you in post to approve this call.', 'NO_APPROVER', 409);
  const scope = scopeParishes({ units: namedUnits, appointments, unitId: chosen.unitId, callerPersonId: actor.personId });
  if (scope.length === 0) throw new LevyError('There are no parishes with a shepherd under that unit.', 'NO_PAYERS', 409);

  const payerNames = new Map((await Person.find({ _id: { $in: scope.map((s) => s.payerPersonId) } }).select('firstName lastName').lean()).map((p) => [String(p._id), `${p.firstName} ${p.lastName}`]));
  const callerName = await nameOf(actor.personId);
  const levy = await Levy.create({
    ...fields, position: chosen.position, unit: chosen.unitId, unitName: chosen.unitName,
    status: initialStatus(chosen.position), createdBy: actor.id, createdByPerson: actor.personId, createdByName: callerName,
    approverPerson: approver,
    entries: scope.map((s) => ({ parish: s.parishId, parishName: s.parishName, payerPerson: s.payerPersonId, payerName: payerNames.get(s.payerPersonId) ?? '' })),
  });
  if (levy.status === 'open') await announce(levy);
  else {
    await notify({ personIds: [approver], message: `${callerName} (${POSITION_LABEL[chosen.position]}) asks you to approve a payment call: "${fields.title}", ${naira(fields.amountKobo)} from ${scope.length} parish(es).`, link: '/calls', email: true });
  }
  return view(levy, actor);
}

async function announce(levy) {
  await notify({
    personIds: levy.entries.map((entry) => entry.payerPerson),
    message: `${levy.createdByName} has called a payment: "${levy.title}"${levy.reason ? ` (${levy.reason})` : ''}, ${naira(levy.amountKobo)} per parish${levy.dueDate ? `, by ${levy.dueDate}` : ''}. Pay to: ${levy.payTo}. Open Called payments to report your payment with your receipt.`,
    link: '/calls', email: true,
  });
}

async function load(id) {
  ensureDatabaseReady();
  if (!mongoose.isValidObjectId(id)) throw new LevyError('Call not found.', 'NOT_FOUND', 404);
  const levy = await Levy.findById(id);
  if (!levy) throw new LevyError('Call not found.', 'NOT_FOUND', 404);
  return levy;
}

/** The regional head approves or declines a general superintendent's call. */
export async function decideLevy(id, { decision, note = '' }, actor) {
  const levy = await load(id);
  assertCanDecideCall({ levy: plain(levy), actorPersonId: actor.personId });
  if (decision === 'decline' && !String(note).trim()) throw new LevyError('Say why you are declining it.', 'NOTE_REQUIRED');
  const claimed = await Levy.findOneAndUpdate(
    { _id: levy._id, status: 'awaiting-approval' },
    { status: decision === 'approve' ? 'open' : 'declined', decision: { byName: await nameOf(actor.personId), at: new Date(), note: String(note).trim().slice(0, 500) } },
    { new: true },
  );
  if (!claimed) throw new LevyError('This call has already been decided.', 'ALREADY_DECIDED', 409);
  if (decision === 'approve') {
    await announce(claimed);
    await notify({ personIds: [claimed.createdByPerson], message: `Your payment call "${claimed.title}" was approved and sent to the parishes.`, link: '/calls' });
  } else {
    await notify({ personIds: [claimed.createdByPerson], message: `Your payment call "${claimed.title}" was declined: ${claimed.decision.note}`, link: '/calls' });
  }
  return view(claimed, actor);
}

async function entryOf(id, parishId) {
  const levy = await load(id);
  const entry = levy.entries.find((item) => String(item.parish) === String(parishId));
  if (!entry) throw new LevyError('That parish is not part of this call.', 'NOT_FOUND', 404);
  return { levy, entry };
}

/** The parish shepherd reports that he has paid. */
export async function submitPayment(id, parishId, input, actor) {
  const { levy, entry } = await entryOf(id, parishId);
  const rules = { levy: plain(levy), entry: { payerPersonId: String(entry.payerPerson), status: entry.status }, actorPersonId: actor.personId };
  // Check everything first (who, state, reference) so a picture is only uploaded for a payment that will be accepted.
  submitEntry({ ...rules, reference: input.reference, receiptUrl: input.receiptImage ? 'https://pending.invalid/receipt' : input.receiptUrl, note: input.note });
  let receiptUrl = input.receiptUrl;
  if (input.receiptImage) {
    parseReceiptImage(input.receiptImage);
    if (getCloudinaryStatus() !== 'enabled') throw new LevyError('Picture upload is not set up on the server yet. Paste a link to the picture instead.', 'UPLOAD_UNAVAILABLE', 503);
    try {
      receiptUrl = (await uploadReceipt(input.receiptImage, { folder: 'called-payments' })).secure_url;
    } catch {
      throw new LevyError('The picture could not be uploaded. Try again, or paste a link instead.', 'UPLOAD_FAILED', 502);
    }
  }
  const change = submitEntry({ ...rules, reference: input.reference, receiptUrl, note: input.note });
  Object.assign(entry, change, { submittedAt: new Date(), decisionNote: '' });
  await levy.save();
  const message = `${entry.payerName} (${entry.parishName}) reports paying ${naira(levy.amountKobo)} for "${levy.title}". Please confirm it.`;
  if (confirmedByFinance(levy.kind)) await notify({ permissions: ['payment:confirm'], message, link: '/calls', email: true, subject: `Payment to confirm: ${entry.parishName}, ${levy.title}` });
  else await notify({ personIds: [levy.createdByPerson], message, link: '/calls' });
  return view(levy, actor);
}

/** The caller confirms or declines a reported payment, or records money he received himself. */
export async function decidePayment(id, parishId, { action, note = '' }, actor) {
  const { levy, entry } = await entryOf(id, parishId);
  const args = { levy: plain(levy), entry: { payerPersonId: String(entry.payerPerson), status: entry.status }, actorPersonId: actor.personId, note, financeConfirmer: isFinanceConfirmer(actor) };
  const change = action === 'record' ? recordReceived(args) : decideEntry({ ...args, action });
  Object.assign(entry, change, { decidedAt: new Date() });
  await levy.save();
  const said = change.status === 'confirmed' ? 'confirmed' : `declined (${change.decisionNote})`;
  await notify({ personIds: [entry.payerPerson], message: `Your payment of ${naira(levy.amountKobo)} for "${levy.title}" was ${said}.`, link: '/calls' });
  return view(levy, actor);
}

/** The caller closes the call (nothing more is expected) or withdraws it before anything is confirmed. */
export async function finishLevy(id, action, actor) {
  const levy = await load(id);
  assertCaller({ levy: plain(levy), actorPersonId: actor.personId });
  if (!['open', 'awaiting-approval'].includes(levy.status)) throw new LevyError('This call is already finished.', 'ALREADY_FINISHED', 409);
  if (action === 'cancel' && levy.entries.some((entry) => entry.status === 'confirmed')) {
    throw new LevyError('Some payments are already confirmed, so this call can only be closed, not withdrawn.', 'HAS_PAYMENTS', 409);
  }
  levy.status = action === 'cancel' ? 'cancelled' : 'closed';
  await levy.save();
  return view(levy, actor);
}
