import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';
import { getPaystackProvider } from '../integrations/paystack/provider.js';
import { payoutBlockReason } from '../integrations/paystack/guards.js';
import { PaystackApiError } from '../integrations/paystack/live-provider.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { PayoutTransfer } from '../models/payout-transfer.model.js';
import { Person } from '../models/person.model.js';
import { PayoutError } from './payout.js';
import { formatNaira } from '../utils/money.js';
import { balanceShortfall, planTransfers, summariseTransfers, transferReference } from './payout-transfers.js';

const fail = (message, code, status = 409) => new PayoutError(message, code, status);

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const OTP_REASON = 'Paystack is asking for an OTP to authorise this transfer, so it was not sent. Turn off "Confirm transfers before sending" in Paystack settings, then try again.';
const providerLabel = () => (env.PAYSTACK_MODE === 'mock' ? 'mock' : `paystack-${env.PAYSTACK_MODE}`);

/** Paystack said no (a 4xx): nothing was sent. Anything else (timeout, 5xx) leaves the outcome unknown. */
export const isDefinitiveRejection = (error) => error instanceof PaystackApiError && error.status >= 400 && error.status < 500;

async function transfersView(batchId) {
  const rows = await PayoutTransfer.find({ batch: batchId }).lean();
  const people = await Person.find({ _id: { $in: rows.map((row) => row.person) } }).select('firstName lastName').lean();
  const nameOf = new Map(people.map((p) => [String(p._id), `${p.firstName} ${p.lastName}`]));
  const items = rows.map((row) => ({
    id: String(row._id),
    personId: String(row.person),
    name: nameOf.get(String(row.person)) ?? 'Unknown',
    amountKobo: row.amountKobo,
    status: row.status,
    failureReason: row.failureReason,
    attempts: row.attempts,
    provider: row.provider,
    // Said plainly: a mock or test "success" is not real money.
    isReal: row.provider === 'paystack-live',
  }));
  return { items, summary: summariseTransfers(items) };
}

export async function getTransfers(batchId) {
  ensureDatabaseReady();
  return transfersView(batchId);
}

/** Accountant General confirms a person's bank details (checked against the person) before the first payout. */
export async function confirmBankAccount(personId, actor) {
  ensureDatabaseReady();
  const person = await Person.findById(personId);
  if (!person?.bankAccount?.last4) throw fail('This person has no bank details on record.', 'NO_BANK_ACCOUNT', 404);
  person.bankAccount.confirmedAt = new Date();
  person.bankAccount.confirmedBy = actor.id;
  await person.save();
  return { personId: String(person._id), confirmed: true };
}

/**
 * Sends ONE group (at most `size`, never more than 100) of an APPROVED payout, as a single Paystack
 * bulk transfer. This is the only place money is sent, and it checks approval itself, from the
 * database, every time, whoever called it (scheduler or the Accountant General's button).
 *
 * Safe to repeat: people already paid or in flight are skipped; only transfers Paystack reported
 * as failed are tried again (with a new reference). If Paystack cannot be reached the outcome is
 * UNKNOWN, so those transfers stay "pending" until they are checked with Paystack. They are never
 * guessed as failed, because retrying a transfer that actually went through would pay twice.
 *
 * @returns {{attempted, remaining, skippedNoBank, alreadyDone, inFlight, needsAttention, blocked}}
 */
export async function sendChunk(batchId, { size = 100, actor = null, personIds = null, retryFailed = false } = {}) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId); // always fresh: never trust an earlier read
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  const blocked = payoutBlockReason({ mode: env.PAYSTACK_MODE, payoutsEnabled: env.PAYSTACK_PAYOUTS_ENABLED, batchStatus: batch.status });
  if (blocked) throw fail(blocked, 'PAYOUT_SEND_BLOCKED', 409);

  const limit = Math.min(Math.max(1, size), 100);
  const lines = personIds ? batch.lines.filter((line) => personIds.includes(String(line.person))) : batch.lines;
  const people = await Person.find({ _id: { $in: lines.map((line) => line.person) } }).select('+bankAccount.accountNumber');
  const personMap = new Map(
    people.map((p) => [String(p._id), { hasBankAccount: Boolean(p.bankAccount?.accountNumber && p.bankAccount.confirmedAt), doc: p }]),
  );
  const existingRows = await PayoutTransfer.find({ batch: batch._id });
  const existing = new Map(existingRows.map((row) => [String(row.person), row.status]));

  const plan = planTransfers({
    batch: { id: String(batch._id), status: batch.status, lines: lines.map((l) => ({ personId: String(l.person), earnedKobo: l.earnedKobo })) },
    people: personMap,
    existing,
    retryFailed,
  });
  const group = plan.toSend.slice(0, limit);
  const summary = {
    attempted: 0,
    remaining: plan.toSend.length - group.length,
    skippedNoBank: plan.skippedNoBank.length,
    alreadyDone: plan.alreadyDone.length,
    inFlight: plan.inFlight.length,
    needsAttention: plan.needsAttention.length,
    blocked: null,
  };
  if (group.length === 0) return summary;

  // Not enough money in the Paystack balance for this group: stop BEFORE claiming anyone, so nothing
  // is marked failed. It is checked again at the next attempt, once the balance is topped up.
  if (env.PAYSTACK_MODE !== 'mock') {
    try {
      const { balanceKobo } = await getPaystackProvider().getBalance();
      const neededKobo = group.reduce((sum, item) => sum + item.amountKobo, 0);
      const shortfall = balanceShortfall({ balanceKobo, neededKobo });
      if (shortfall > 0) {
        summary.blocked = `The Paystack balance is ${formatNaira(balanceKobo)} but this group needs ${formatNaira(neededKobo)}. Add at least ${formatNaira(shortfall)} to the Paystack balance. Nobody was marked as failed.`;
        summary.remaining = plan.toSend.length;
        return summary;
      }
    } catch (error) {
      // Could not read the balance: carry on. Paystack itself refuses an unfunded transfer.
      createLogger().warn({ err: { message: error.message } }, 'Could not check the Paystack balance');
    }
  }

  // 1. Claim each person's transfer record first, so a second runner cannot send the same person.
  const claimed = [];
  for (const item of group) {
    const person = personMap.get(item.personId).doc;
    const previous = existingRows.find((row) => String(row.person) === item.personId);
    let record = null;
    if (previous) {
      const nextAttempt = previous.attempts + 1;
      record = await PayoutTransfer.findOneAndUpdate(
        { _id: previous._id, status: { $in: ['failed', 'reversed'] } },
        { status: 'pending', failureReason: '', attempts: nextAttempt, reference: `${transferReference(batch._id, item.personId)}-r${nextAttempt}`, automatic: !actor, sentBy: actor?.id ?? null },
        { new: true },
      );
    } else {
      try {
        record = await PayoutTransfer.create({
          batch: batch._id, person: person._id, amountKobo: item.amountKobo, reference: item.reference,
          status: 'pending', provider: providerLabel(), attempts: 1, sentBy: actor?.id ?? null, automatic: !actor,
        });
      } catch (error) {
        if (error.code !== 11000) throw error; // another runner created it first
      }
    }
    if (record) claimed.push({ record, person });
  }
  if (claimed.length === 0) return summary;
  summary.attempted = claimed.length;

  const provider = getPaystackProvider();
  const settle = async (entries, status, reason = '') => {
    for (const { record } of entries) {
      record.status = status;
      record.failureReason = reason;
      await record.save();
    }
  };

  // 2. Recipient codes: created once per bank account and remembered.
  const ready = [];
  for (const entry of claimed) {
    const { person } = entry;
    try {
      if (!person.bankAccount.recipientCode) {
        const { recipientCode } = await provider.createTransferRecipient({
          name: person.bankAccount.accountName, accountNumber: person.bankAccount.accountNumber, bankCode: person.bankAccount.bankCode,
        });
        person.bankAccount.recipientCode = recipientCode;
        await person.save();
      }
      ready.push({ ...entry, recipientCode: person.bankAccount.recipientCode });
    } catch (error) {
      if (isDefinitiveRejection(error)) await settle([entry], 'failed', `Bank details were not accepted: ${String(error.message).slice(0, 250)}`);
      else await settle([entry], 'pending', 'Could not reach Paystack to set up this account. It will be checked again.');
    }
  }
  if (ready.length === 0) return summary;

  // 3. One bulk call for the whole group.
  try {
    const result = await provider.bulkTransfer({
      transfers: ready.map(({ record, recipientCode }) => ({
        amountKobo: record.amountKobo, recipientCode, reference: record.reference, reason: `Celestial Church earnings ${batch.period}`,
      })),
    });
    const byRecipient = new Map(result.items.map((item) => [item.recipientCode, item]));
    for (const entry of ready) {
      const item = byRecipient.get(entry.recipientCode);
      entry.record.transferCode = item?.transferCode ?? null;
      if (item?.status === 'otp') {
        // Paystack is waiting for a person to type a code, so nothing was sent.
        entry.record.status = 'failed';
        entry.record.failureReason = OTP_REASON;
      } else {
        entry.record.status = item?.status === 'success' ? 'success' : 'pending'; // the webhook finalises the rest
      }
      await entry.record.save();
    }
  } catch (error) {
    createLogger().error({ err: { message: error.message, status: error.status } }, 'Paystack bulk transfer did not go through');
    if (isDefinitiveRejection(error)) await settle(ready, 'failed', `Paystack refused the transfer: ${String(error.message).slice(0, 250)}`);
    else await settle(ready, 'pending', 'Paystack did not answer, so it is not known whether this was sent. It is being checked, and will not be sent again until it is.');
  }
  return summary;
}

/**
 * Asks Paystack about transfers left "pending" for a while (unknown outcome, or waiting for the
 * webhook). A transfer Paystack has never heard of (404) was never sent, so it is marked failed.
 */
export async function reconcilePending({ olderThanSeconds = 120, limit = 200 } = {}) {
  ensureDatabaseReady();
  if (env.PAYSTACK_MODE === 'mock') return { checked: 0 };
  const cutoff = new Date(Date.now() - olderThanSeconds * 1000);
  const rows = await PayoutTransfer.find({ status: 'pending', updatedAt: { $lt: cutoff } }).limit(limit);
  const provider = getPaystackProvider();
  let checked = 0;
  for (const row of rows) {
    try {
      const result = await provider.verifyTransfer(row.reference);
      checked += 1;
      if (result.status === 'otp') {
        row.status = 'failed';
        row.failureReason = OTP_REASON;
      } else if (result.status === 'success') row.status = 'success';
      else if (result.status === 'failed' || result.status === 'reversed') {
        row.status = result.status;
        row.failureReason = result.reason || `Paystack reported the transfer as ${result.status}.`;
      } else continue; // still processing
      await row.save();
    } catch (error) {
      if (error instanceof PaystackApiError && error.status === 404) {
        row.status = 'failed';
        row.failureReason = 'Paystack has no record of this transfer, so it was never sent.';
        await row.save();
      }
    }
  }
  return { checked };
}

/** Transfers that need a person to look at them, optionally for one month. */
export async function listProblems({ period } = {}) {
  ensureDatabaseReady();
  if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period))) throw fail('Month must look like 2026-10.', 'INVALID_PERIOD', 400);
  const batchFilter = period ? { period: String(period) } : {};
  const batches = await PayoutBatch.find({ ...batchFilter, status: 'approved' }).lean();
  const periodOf = new Map(batches.map((b) => [String(b._id), b.period]));
  const ids = batches.map((b) => b._id);
  const stuckBefore = new Date(Date.now() - 30 * 60 * 1000);
  const rows = await PayoutTransfer.find({
    batch: { $in: ids },
    $or: [{ status: { $in: ['failed', 'reversed'] } }, { status: 'pending', updatedAt: { $lt: stuckBefore } }],
  }).sort({ updatedAt: -1 }).lean();

  // People with nothing sent because their bank details are missing or unconfirmed.
  const noBank = [];
  for (const batch of batches) {
    const done = new Set((await PayoutTransfer.find({ batch: batch._id }).select('person').lean()).map((t) => String(t.person)));
    const waiting = batch.lines.filter((line) => !done.has(String(line.person)));
    const people = await Person.find({ _id: { $in: waiting.map((line) => line.person) } }).select('firstName lastName bankAccount.last4 bankAccount.confirmedAt').lean();
    for (const person of people) {
      const reason = !person.bankAccount?.last4 ? 'No bank details on record.' : !person.bankAccount.confirmedAt ? 'Bank details not confirmed yet.' : null;
      const line = waiting.find((l) => String(l.person) === String(person._id));
      if (reason) noBank.push({ period: batch.period, batchId: String(batch._id), personId: String(person._id), name: `${person.firstName} ${person.lastName}`, amountKobo: line.earnedKobo, reason });
    }
  }
  const people = await Person.find({ _id: { $in: rows.map((row) => row.person) } }).select('firstName lastName').lean();
  const nameOf = new Map(people.map((p) => [String(p._id), `${p.firstName} ${p.lastName}`]));
  return {
    failed: rows.map((row) => ({
      id: String(row._id),
      batchId: String(row.batch),
      period: periodOf.get(String(row.batch)),
      personId: String(row.person),
      name: nameOf.get(String(row.person)) ?? 'Unknown',
      amountKobo: row.amountKobo,
      status: row.status === 'pending' ? 'stuck' : row.status,
      reason: row.failureReason || (row.status === 'pending' ? 'Still waiting for Paystack to confirm.' : 'No reason given by Paystack.'),
      attempts: row.attempts,
      updatedAt: new Date(row.updatedAt).toISOString(),
    })),
    noBank,
  };
}

/** Try one failed transfer again (the Accountant General, after fixing the cause). */
export async function retryTransfer(transferId, actor) {
  ensureDatabaseReady();
  const row = await PayoutTransfer.findById(transferId);
  if (!row) throw fail('Transfer not found.', 'NOT_FOUND', 404);
  if (!['failed', 'reversed'].includes(row.status)) throw fail('Only a failed or reversed transfer can be tried again.', 'NOT_RETRYABLE', 409);
  const result = await sendChunk(row.batch, { size: 1, actor, personIds: [String(row.person)], retryFailed: true });
  if (result.blocked) throw fail(result.blocked, 'INSUFFICIENT_BALANCE', 409);
  return { ...result, transfers: await transfersView(row.batch) };
}

/** Sends the next group of an approved payout by hand (also asks the scheduler to carry on after it). */
export async function startSending(batchId) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  const blocked = payoutBlockReason({ mode: env.PAYSTACK_MODE, payoutsEnabled: env.PAYSTACK_PAYOUTS_ENABLED, batchStatus: batch.status });
  if (blocked) throw fail(blocked, 'PAYOUT_SEND_BLOCKED', 409);
  await PayoutBatch.updateOne({ _id: batch._id, status: 'approved' }, { $set: { 'sending.requestedAt': new Date(), 'sending.completedAt': null } });
  return { ...(await transfersView(batch._id)), mode: env.PAYSTACK_MODE, note: 'Sending has been started. It goes out 100 people at a time, one group a minute.' };
}

/** The Paystack balance, so the Accountant General can fund it before the payout. */
export async function getPayoutBalance() {
  const result = await getPaystackProvider().getBalance();
  return {
    mode: env.PAYSTACK_MODE,
    balanceKobo: result.balanceKobo,
    currency: result.currency ?? 'NGN',
    simulated: Boolean(result.simulated),
    checkedAt: new Date().toISOString(),
  };
}
