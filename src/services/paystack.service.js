import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';
import { getPaystackProvider } from '../integrations/paystack/provider.js';
import {
  parseChargeSuccess,
  parseTransferEvent,
  PaystackEventError,
} from '../integrations/paystack/events.js';
import { verifyWebhookSignature } from '../integrations/paystack/webhook.js';
import { Appointment } from '../models/appointment.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { PaystackEvent } from '../models/paystack-event.model.js';
import { PayoutTransfer } from '../models/payout-transfer.model.js';
import { VirtualAccount } from '../models/virtual-account.model.js';
import { createPayment } from './finance.service.js';
import { notify } from './notification.service.js';
import { formatNaira } from '../utils/money.js';
import { positionForType, visibleParishIds } from './hierarchy.js';
import { loadStructure } from './organisation.service.js';

/** A fee is used only when it is a whole number of kobo, not negative, and less than the payment. */
function saneFee(fee, amountKobo) {
  return Number.isSafeInteger(fee) && fee >= 0 && fee < amountKobo ? fee : 0;
}

class PaystackServiceError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.name = 'PaystackServiceError';
    this.code = code;
    this.status = status;
  }
}

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw new PaystackServiceError('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const providerLabel = () =>
  env.PAYSTACK_MODE === 'mock' ? 'mock' : `paystack-${env.PAYSTACK_MODE}`;

const accountView = (account, parish) => ({
  parishId: String(account.parish),
  parishName: parish?.name ?? undefined,
  accountNumber: account.accountNumber,
  bankName: account.bankName,
  accountName: account.accountName,
  status: account.status,
  provider: account.provider,
  // Said plainly so nobody pays a mock number with real money.
  isMock: account.provider === 'mock',
});

// ---- virtual accounts ----------------------------------------------------------------------

async function currentPriest(parishId) {
  // The head of the unit: a parish's shepherd, or the Superintendent of a superintendency, and so on.
  const unit = await OrganisationUnit.findById(parishId).select('type');
  const appointment = await Appointment.findOne({
    unit: parishId,
    position: unit ? positionForType(unit.type) : 'priest',
    endDate: null,
  }).populate('person');
  return appointment?.person ?? null;
}

/** Gives a parish its payment account number, tied to its current shepherd. Does nothing if it has one. */
export async function provisionVirtualAccount(parishId, actor) {
  ensureDatabaseReady();
  const parish = await OrganisationUnit.findById(parishId);
  if (!parish) throw new PaystackServiceError('Church not found.', 'NOT_FOUND', 404);
  const existing = await VirtualAccount.findOne({ parish: parish._id });
  if (existing) return accountView(existing, parish);

  const shepherd = await currentPriest(parish._id);
  if (!shepherd)
    throw new PaystackServiceError(
      'This parish has no shepherd in post yet. Appoint one first.',
      'NO_PRIEST',
      409,
    );
  if (!shepherd.email)
    throw new PaystackServiceError(
      'The shepherd needs an email address on his record before an account can be created.',
      'PRIEST_EMAIL_REQUIRED',
      409,
    );

  const result = await getPaystackProvider().createDedicatedVirtualAccount({
    email: shepherd.email,
    firstName: shepherd.firstName,
    lastName: shepherd.lastName,
    phone: shepherd.phone || undefined,
  });
  try {
    const account = await VirtualAccount.create({
      parish: parish._id,
      shepherd: shepherd._id,
      accountNumber: result.accountNumber,
      bankName: result.bankName,
      accountName: result.accountName,
      customerCode: result.customerCode,
      provider: providerLabel(),
      createdBy: actor.id,
    });
    return accountView(account, parish);
  } catch (error) {
    if (error.code === 11000)
      throw new PaystackServiceError('This parish already has an account.', 'ALREADY_EXISTS', 409);
    throw error;
  }
}

/**
 * Creates accounts for parishes that have a shepherd but no account yet, a few at a time so a
 * thousand parishes never hammer Paystack in one request. Failures are listed, not hidden.
 */
export async function provisionMissingAccounts(actor, { limit = 20 } = {}) {
  ensureDatabaseReady();
  const have = (await VirtualAccount.find({}).select('parish').lean()).map((entry) =>
    String(entry.parish),
  );
  // Parishes that cannot get an account yet (no shepherd, no email) must not use up the batch, or
  // they would be retried first every time and starve the rest. So go on until `limit` are created.
  const parishes = await OrganisationUnit.find({
    status: 'active',
    _id: { $nin: have },
  }).sort({ name: 1 });
  const created = [];
  const failed = [];
  for (const parish of parishes) {
    if (created.length >= limit) break;
    try {
      created.push(await provisionVirtualAccount(parish._id, actor));
    } catch (error) {
      failed.push({
        parishId: String(parish._id),
        parishName: parish.name,
        code: error.code ?? 'ERROR',
        message: error.message,
      });
    }
  }
  const stuck = new Set(failed.map((entry) => entry.parishId));
  const remaining = parishes.filter(
    (parish) =>
      !created.some((a) => a.parishId === String(parish._id)) && !stuck.has(String(parish._id)),
  ).length;
  return { created, failed, remaining };
}

/** Accounts for the parishes this person is responsible for (a shepherd: his own). Never admin data. */
export async function myPaymentAccounts(actor) {
  ensureDatabaseReady();
  if (!actor.personId) return { items: [] };
  const { units, appointments } = await loadStructure();
  const ids = visibleParishIds(units, appointments, actor.personId);
  const [accounts, parishes] = await Promise.all([
    VirtualAccount.find({ parish: { $in: ids }, status: 'active' }),
    OrganisationUnit.find({ _id: { $in: ids } }).select('name'),
  ]);
  const nameOf = new Map(parishes.map((parish) => [String(parish._id), parish]));
  return {
    items: accounts.map((account) => accountView(account, nameOf.get(String(account.parish)))),
  };
}

export async function listAccounts() {
  ensureDatabaseReady();
  const [accounts, parishes] = await Promise.all([
    VirtualAccount.find({}).sort({ createdAt: -1 }).limit(1000),
    OrganisationUnit.find({}).select('name'),
  ]);
  const nameOf = new Map(parishes.map((parish) => [String(parish._id), parish]));
  return {
    items: accounts.map((account) => accountView(account, nameOf.get(String(account.parish)))),
  };
}

// ---- webhook ----------------------------------------------------------------------------------

async function remember(key, fields) {
  await PaystackEvent.updateOne({ key }, { $set: fields, $setOnInsert: { key } }, { upsert: true });
}

async function handleChargeSuccess(event) {
  const charge = parseChargeSuccess(event);
  const key = `charge.success:${charge.reference}`;
  const base = {
    type: 'charge.success',
    reference: charge.reference,
    amountKobo: charge.amountKobo,
    accountNumber: charge.accountNumber,
    paidAt: charge.paidAt,
    feeKobo: charge.feeKobo,
  };

  const account = charge.accountNumber
    ? await VirtualAccount.findOne({ accountNumber: charge.accountNumber, status: 'active' })
    : null;
  if (!account) {
    // Money arrived that we cannot place. Keep it where finance will see it; never guess a parish.
    const alreadySeen = await PaystackEvent.exists({ key });
    await remember(key, {
      ...base,
      status: 'unmatched',
      detail: 'No parish account matches the receiving account number.',
    });
    createLogger().warn(
      { reference: charge.reference },
      'Paystack payment could not be matched to a parish',
    );
    // Tell the Accountant General once (Paystack may deliver the same event again).
    if (!alreadySeen) {
      await notify({
        permissions: ['finance:approve'],
        message: `A payment of ${formatNaira(charge.amountKobo)} arrived that could not be matched to a parish. Please place it.`,
        link: '/finance/unmatched',
      });
    }
    return { outcome: 'unmatched' };
  }

  // Defence in depth: ask Paystack to confirm the payment before recording it.
  const check = await getPaystackProvider().verifyPayment(charge.reference);
  if (
    check.status !== 'success' ||
    (check.amountKobo != null && check.amountKobo !== charge.amountKobo)
  ) {
    await remember(key, {
      ...base,
      status: 'error',
      detail: 'Paystack did not confirm this payment or the amount differs.',
    });
    return { outcome: 'unconfirmed' };
  }

  try {
    await createPayment(
      {
        parishId: String(account.parish),
        amountKobo: charge.amountKobo,
        // Paystack's fee comes off before the sharing. Ignored if it looks wrong (not below the payment).
        feeKobo: saneFee(charge.feeKobo ?? check.feeKobo, charge.amountKobo),
        paidAt: charge.paidAt,
        reference: charge.reference,
        note: 'Paid by transfer to the parish account',
      },
      { source: 'paystack', recordedBy: null },
    );
    await remember(key, { ...base, status: 'processed', detail: '' });
    return { outcome: 'recorded' };
  } catch (error) {
    if (error.code === 11000) {
      // The same payment delivered twice (Paystack retries). Already recorded, so nothing to do.
      await remember(key, { ...base, status: 'processed', detail: 'duplicate delivery' });
      return { outcome: 'duplicate' };
    }
    await remember(key, { ...base, status: 'error', detail: String(error.message).slice(0, 300) });
    throw error; // a 5xx makes Paystack deliver it again later
  }
}

async function handleTransferEvent(event) {
  const transfer = parseTransferEvent(event);
  const existing = await PayoutTransfer.findOne({ reference: transfer.reference });
  // Cross-check: the webhook must describe the amount we sent. A different amount is never accepted
  // as "paid"; it is flagged for the Accountant General instead.
  if (existing && transfer.amountKobo != null && transfer.amountKobo !== existing.amountKobo) {
    existing.failureReason = `Paystack reported ${transfer.amountKobo} kobo but ${existing.amountKobo} kobo was sent. Check this transfer in Paystack.`;
    await existing.save();
    await remember(`${event.event}:${transfer.reference}`, {
      type: event.event,
      reference: transfer.reference,
      status: 'error',
      detail: existing.failureReason,
      amountKobo: transfer.amountKobo,
    });
    return { outcome: 'amount-mismatch' };
  }
  const updated = await PayoutTransfer.findOneAndUpdate(
    { reference: transfer.reference },
    {
      status: transfer.status,
      ...(transfer.transferCode ? { transferCode: transfer.transferCode } : {}),
      failureReason: transfer.status === 'success' ? '' : transfer.reason,
    },
    { new: true },
  );
  await remember(`${event.event}:${transfer.reference}`, {
    type: event.event,
    reference: transfer.reference,
    status: updated ? 'processed' : 'unmatched',
    detail: updated ? '' : 'No payout transfer has this reference.',
  });
  return { outcome: updated ? 'transfer-updated' : 'unmatched' };
}

/**
 * Entry point for POST /webhooks/paystack. The raw bytes are what Paystack signed, so the
 * signature is checked on them BEFORE anything is parsed or trusted.
 */
export async function handlePaystackWebhook(rawBody, signature) {
  if (!verifyWebhookSignature(rawBody, signature))
    throw new PaystackServiceError('Invalid signature.', 'INVALID_SIGNATURE', 401);
  ensureDatabaseReady();
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new PaystackServiceError('Body is not valid JSON.', 'INVALID_BODY', 400);
  }
  try {
    if (event.event === 'charge.success') return await handleChargeSuccess(event);
    if (String(event.event).startsWith('transfer.')) return await handleTransferEvent(event);
  } catch (error) {
    // A malformed event is set aside (answer 200 so it is not retried forever); anything else retries.
    if (error instanceof PaystackEventError) {
      await remember(`bad:${event.event}:${event.data?.reference ?? Date.now()}`, {
        type: String(event.event),
        reference: event.data?.reference ?? null,
        status: 'ignored',
        detail: error.message,
      });
      return { outcome: 'ignored' };
    }
    throw error;
  }
  return { outcome: 'ignored' };
}

/** Money that reached an account we cannot place, for finance to look at. */
export async function listUnmatched() {
  ensureDatabaseReady();
  const rows = await PaystackEvent.find({
    status: { $in: ['unmatched', 'error'] },
    resolved: false,
  })
    .sort({ createdAt: -1 })
    .limit(200);
  return {
    items: rows.map((row) => ({
      id: String(row._id),
      type: row.type,
      reference: row.reference,
      status: row.status,
      detail: row.detail,
      amountKobo: row.amountKobo,
      feeKobo: row.feeKobo ?? null,
      accountNumber: row.accountNumber,
      paidAt: row.paidAt ? new Date(row.paidAt).toISOString() : null,
      canAssign: row.status === 'unmatched',
      createdAt: new Date(row.createdAt).toISOString(),
    })),
  };
}

function conflict(message, code = 'CONFLICT', status = 409) {
  return new PaystackServiceError(message, code, status);
}

/**
 * The Accountant General places money that arrived but matched no parish. The payment is confirmed
 * with Paystack again, then recorded exactly like an automatic one (same sharing, fee off first).
 * The record is claimed first, so two people can never place it twice.
 */
export async function assignUnmatched(eventId, { parishId }, actor) {
  ensureDatabaseReady();
  const event = await PaystackEvent.findById(eventId);
  if (!event || event.type !== 'charge.success')
    throw new PaystackServiceError('Payment not found.', 'NOT_FOUND', 404);
  if (event.resolved) throw conflict('This payment has already been dealt with.', 'ALREADY_DONE');
  if (event.status !== 'unmatched')
    throw conflict(
      'Only money that matched no parish can be placed. Check this one in Paystack, then dismiss it with a reason.',
      'NOT_ASSIGNABLE',
    );
  const parish = await OrganisationUnit.findById(parishId).select('type name');
  if (!parish) throw new PaystackServiceError('Choose a church.', 'NOT_FOUND', 404);

  const check = await getPaystackProvider().verifyPayment(event.reference);
  if (
    check.status !== 'success' ||
    (check.amountKobo != null && check.amountKobo !== event.amountKobo)
  )
    throw conflict('Paystack does not confirm this payment, so it was not placed.', 'UNCONFIRMED');

  const claimed = await PaystackEvent.findOneAndUpdate(
    { _id: event._id, resolved: false, status: 'unmatched' },
    {
      $set: {
        resolved: true,
        resolution: 'assigned',
        resolvedAt: new Date(),
        resolvedBy: actor.id,
        assignedParish: parish._id,
      },
    },
    { new: true },
  );
  if (!claimed) throw conflict('This payment has already been dealt with.', 'ALREADY_DONE');

  try {
    const payment = await createPayment(
      {
        parishId: String(parish._id),
        amountKobo: event.amountKobo,
        feeKobo: saneFee(event.feeKobo ?? check.feeKobo, event.amountKobo),
        paidAt: event.paidAt ?? event.createdAt,
        reference: event.reference,
        note: `Placed by hand by the Accountant General (it matched no parish account).`,
      },
      { source: 'paystack', recordedBy: actor.id },
    );
    await PaystackEvent.updateOne(
      { _id: event._id },
      { $set: { status: 'processed', detail: `Placed in ${parish.name}.` } },
    );
    return { payment, parishName: parish.name };
  } catch (error) {
    // Put it back so it can be tried again; nothing was recorded.
    await PaystackEvent.updateOne(
      { _id: event._id },
      {
        $set: { resolved: false, resolution: '', resolvedAt: null, resolvedBy: null, assignedParish: null },
      },
    );
    if (error.code === 11000)
      throw conflict('A payment with this reference is already recorded.', 'DUPLICATE');
    throw error;
  }
}

/** Set a payment aside with a written reason (for example: refunded, not ours, duplicate). */
export async function dismissUnmatched(eventId, { note }, actor) {
  ensureDatabaseReady();
  const reason = String(note ?? '').trim();
  if (reason.length < 3)
    throw new PaystackServiceError('Write a short reason first.', 'VALIDATION_ERROR', 400);
  const done = await PaystackEvent.findOneAndUpdate(
    { _id: eventId, resolved: false, status: { $in: ['unmatched', 'error'] } },
    {
      $set: {
        resolved: true,
        resolution: 'dismissed',
        resolutionNote: reason.slice(0, 500),
        resolvedAt: new Date(),
        resolvedBy: actor.id,
      },
    },
    { new: true },
  );
  if (!done) throw conflict('This payment was not found or has already been dealt with.', 'ALREADY_DONE');
  return { id: String(done._id) };
}

export { PaystackServiceError };
