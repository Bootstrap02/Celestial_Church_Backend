import { mongoose } from '../config/database.js';
import { env } from '../config/env.js';
import { getCloudinaryStatus, uploadReceipt } from '../integrations/cloudinary/index.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Appointment } from '../models/appointment.model.js';
import { Payment } from '../models/payment.model.js';
import { Person } from '../models/person.model.js';
import { Remittance } from '../models/remittance.model.js';
import { buildInvoice } from './arrears.js';
import { createPayment } from './finance.service.js';
import { notify } from './notification.service.js';
import { parseReceiptImage } from './levy.js';
import { hasPermission } from './role-permissions.js';
import { periodOf } from './payment-record.js';
import {
  RemittanceError,
  assertHeadsUnit,
  headedUnits,
  ledgerReference,
  paidAtFromDay,
  remittanceNumber,
  summariseRemittances,
  validateDecision,
  validateSubmission,
} from './remittance.js';

const naira = (kobo) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const iso = (date) => (date ? new Date(date).toISOString() : null);

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw new RemittanceError('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

/** The church's central account, from the environment file. Empty parts mean it is not set up yet. */
export function centralAccount() {
  const account = {
    bankName: env.CHURCH_ACCOUNT_BANK,
    accountName: env.CHURCH_ACCOUNT_NAME,
    accountNumber: env.CHURCH_ACCOUNT_NUMBER,
  };
  return { ...account, isSet: Boolean(account.bankName && account.accountName && account.accountNumber) };
}

const canConfirm = (actor) => hasPermission(actor.permissions ?? [], 'payment:confirm');

const view = (doc) => ({
  id: String(doc._id),
  number: remittanceNumber(doc._id),
  unitId: String(doc.unit),
  unitName: doc.unitName,
  payerName: doc.payerName,
  amountKobo: doc.amountKobo,
  paidOn: doc.paidOn,
  coversPeriod: doc.coversPeriod ?? null,
  reference: doc.reference ?? '',
  receiptUrl: doc.receiptUrl ?? '',
  note: doc.note ?? '',
  status: doc.status === 'confirming' ? 'pending' : doc.status,
  submittedAt: iso(doc.createdAt),
  decidedByName: doc.decidedByName ?? '',
  decidedAt: iso(doc.decidedAt),
  decisionNote: doc.decisionNote ?? '',
});

async function structureWithNames() {
  const [unitRows, appointmentRows] = await Promise.all([
    OrganisationUnit.find({}).select('type name status parent billingStartPeriod').lean(),
    Appointment.find({}).lean(),
  ]);
  return {
    units: unitRows.map((unit) => ({
      id: String(unit._id),
      type: unit.type,
      name: unit.name,
      status: unit.status,
      billingStartPeriod: unit.billingStartPeriod ?? null,
    })),
    appointments: appointmentRows.map((item) => ({
      unitId: String(item.unit),
      personId: String(item.person),
      position: item.position,
      startDate: item.startDate,
      endDate: item.endDate,
    })),
  };
}

/** What the pay page needs: the churches this person heads, the account to pay, and any months owed. */
export async function remittanceOptions(actor) {
  ensureDatabaseReady();
  const account = centralAccount();
  if (!actor.personId) return { units: [], account };
  const { units, appointments } = await structureWithNames();
  const headed = headedUnits({ units, appointments, personId: actor.personId });
  const result = [];
  for (const entry of headed) {
    const unit = units.find((item) => item.id === entry.unitId);
    const earlier = await Payment.find({ parish: entry.unitId })
      .select('amountKobo period coversPeriod')
      .lean();
    const invoice = buildInvoice({
      parishName: entry.unitName,
      startPeriod: unit.billingStartPeriod,
      currentPeriod: periodOf(new Date()),
      payments: earlier,
    });
    result.push({ ...entry, unpaid: invoice.unpaid, nextToSettle: invoice.nextToSettle });
  }
  return { units: result, account };
}

async function uploadProof(dataUrl) {
  parseReceiptImage(dataUrl);
  if (getCloudinaryStatus() !== 'enabled')
    throw new RemittanceError(
      'Picture upload is not set up on the server yet. Type the bank reference number instead.',
      'UPLOAD_UNAVAILABLE',
      503,
    );
  try {
    return (await uploadReceipt(dataUrl, { folder: 'payment-receipts' })).secure_url;
  } catch {
    throw new RemittanceError('The picture could not be uploaded. Try again, or type the reference number.', 'UPLOAD_FAILED', 502);
  }
}

/** A church head reports a payment he made. Finance admins are told by email. */
export async function submitRemittance(input, actor) {
  ensureDatabaseReady();
  if (!actor.personId)
    throw new RemittanceError('Your account is not linked to a person record.', 'NO_PERSON', 403);
  const clean = validateSubmission(input, { hasReceiptImage: Boolean(input?.receiptImage) });
  const { units, appointments } = await structureWithNames();
  const headed = headedUnits({ units, appointments, personId: actor.personId });
  const unit = assertHeadsUnit(headed, input?.unitId);

  if (clean.reference) {
    const duplicate = await Remittance.findOne({
      reference: clean.reference,
      status: { $in: ['pending', 'confirming', 'confirmed'] },
    }).lean();
    if (duplicate)
      throw new RemittanceError('That reference number has already been submitted.', 'DUPLICATE_REFERENCE', 409);
  }
  const receiptUrl = input.receiptImage ? await uploadProof(input.receiptImage) : '';
  const person = await Person.findById(actor.personId).select('firstName lastName').lean();
  const payerName = person ? `${person.firstName} ${person.lastName}` : 'A church head';
  let doc;
  try {
    doc = await Remittance.create({
      unit: unit.unitId,
      unitName: unit.unitName,
      payerPerson: actor.personId,
      payerName,
      payerAccount: actor.id,
      ...clean,
      receiptUrl,
    });
  } catch (error) {
    if (error?.code === 11000)
      throw new RemittanceError('That reference number has already been submitted.', 'DUPLICATE_REFERENCE', 409);
    throw error;
  }
  await notify({
    permissions: ['payment:confirm'],
    message: `${payerName} (${unit.unitName}) reports paying ${naira(clean.amountKobo)}. Please check your account and confirm or reject it.`,
    link: '/payments/confirm',
    email: true,
    subject: `Payment to confirm: ${unit.unitName}, ${naira(clean.amountKobo)}`,
  });
  return view(doc);
}

/** Finance sees everyone's; everybody else sees only what they sent themselves. */
export async function listRemittances(actor, { status } = {}) {
  ensureDatabaseReady();
  const filter = {};
  if (!canConfirm(actor)) filter.payerPerson = actor.personId ?? null;
  if (status === 'pending') filter.status = { $in: ['pending', 'confirming'] };
  else if (['confirmed', 'rejected'].includes(status)) filter.status = status;
  const rows = await Remittance.find(filter).sort({ createdAt: -1 }).limit(300).lean();
  const items = rows.map(view);
  const waiting = canConfirm(actor)
    ? summariseRemittances((await Remittance.find({ status: { $in: ['pending', 'confirming'] } }).select('amountKobo status').lean()).map((row) => ({ ...row, status: 'pending' })))
    : null;
  return { items, canConfirm: canConfirm(actor), waiting };
}

/** Confirm (the money is in the account: it enters the ledger and is shared) or reject (with a reason). */
export async function decideRemittance(id, body, actor) {
  ensureDatabaseReady();
  if (!mongoose.isValidObjectId(id)) throw new RemittanceError('Payment not found.', 'NOT_FOUND', 404);
  const current = await Remittance.findById(id);
  if (!current) throw new RemittanceError('Payment not found.', 'NOT_FOUND', 404);
  const decision = validateDecision({ status: current.status, action: body?.action, note: body?.note, paidOn: body?.paidOn, coversPeriod: body?.coversPeriod });
  const decider = await Person.findById(actor.personId).select('firstName lastName').lean();
  const deciderName = decider ? `${decider.firstName} ${decider.lastName}` : 'Finance';

  // Claim it first so two people cannot confirm the same payment at the same moment.
  const claimed = await Remittance.findOneAndUpdate({ _id: id, status: 'pending' }, { status: 'confirming' }, { new: true });
  if (!claimed) throw new RemittanceError('Someone else is deciding this payment. Refresh the page.', 'BUSY', 409);

  if (decision.action === 'reject') {
    claimed.set({ status: 'rejected', decidedBy: actor.id, decidedByName: deciderName, decidedAt: new Date(), decisionNote: decision.note });
    await claimed.save();
    await notify({
      personIds: [claimed.payerPerson],
      message: `Your payment of ${naira(claimed.amountKobo)} for ${claimed.unitName} was not accepted: ${decision.note}`,
      link: '/pay',
      email: true,
      subject: 'Payment not accepted',
    });
    return view(claimed);
  }

  let payment;
  try {
    payment = await createPayment(
      {
        parishId: String(claimed.unit),
        amountKobo: claimed.amountKobo,
        paidAt: paidAtFromDay(decision.paidOn ?? claimed.paidOn),
        coversPeriod: decision.coversPeriod ?? claimed.coversPeriod ?? undefined,
        reference: ledgerReference({ reference: claimed.reference, id: claimed._id }),
        note: `Receipt ${remittanceNumber(claimed._id)} from ${claimed.payerName}${claimed.note ? `: ${claimed.note}` : ''}`,
      },
      { source: 'receipt', recordedBy: actor.id },
    );
  } catch (error) {
    // Put it back so it can be tried again (for example with another month chosen).
    await Remittance.updateOne({ _id: id, status: 'confirming' }, { status: 'pending' });
    throw error;
  }
  claimed.set({
    status: 'confirmed',
    decidedBy: actor.id,
    decidedByName: deciderName,
    decidedAt: new Date(),
    decisionNote: decision.note,
    payment: payment.id ?? null,
    ...(decision.paidOn ? { paidOn: decision.paidOn } : {}),
    ...(decision.coversPeriod ? { coversPeriod: decision.coversPeriod } : {}),
  });
  await claimed.save();
  await notify({
    personIds: [claimed.payerPerson],
    message: `Your payment of ${naira(claimed.amountKobo)} for ${claimed.unitName} has been confirmed. Receipt ${remittanceNumber(claimed._id)}.`,
    link: '/pay',
    email: true,
    subject: 'Payment confirmed',
  });
  return view(claimed);
}

export { RemittanceError };
