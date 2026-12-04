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
import { visibleParishIds } from './hierarchy.js';
import { loadStructure } from './organisation.service.js';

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
  const appointment = await Appointment.findOne({
    unit: parishId,
    position: 'priest',
    endDate: null,
  }).populate('person');
  return appointment?.person ?? null;
}

/** Gives a parish its payment account number, tied to its current shepherd. Does nothing if it has one. */
export async function provisionVirtualAccount(parishId, actor) {
  ensureDatabaseReady();
  const parish = await OrganisationUnit.findById(parishId);
  if (!parish || parish.type !== 'parish')
    throw new PaystackServiceError('Parish not found.', 'NOT_FOUND', 404);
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
    type: 'parish',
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
    OrganisationUnit.find({ type: 'parish' }).select('name'),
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
  };

  const account = charge.accountNumber
    ? await VirtualAccount.findOne({ accountNumber: charge.accountNumber, status: 'active' })
    : null;
  if (!account) {
    // Money arrived that we cannot place. Keep it where finance will see it; never guess a parish.
    await remember(key, {
      ...base,
      status: 'unmatched',
      detail: 'No parish account matches the receiving account number.',
    });
    createLogger().warn(
      { reference: charge.reference },
      'Paystack payment could not be matched to a parish',
    );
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
      accountNumber: row.accountNumber,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
  };
}

export { PaystackServiceError };
