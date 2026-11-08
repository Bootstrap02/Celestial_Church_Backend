import { mongoose } from '../config/database.js';
import { env } from '../config/env.js';
import { getPaystackProvider } from '../integrations/paystack/provider.js';
import { payoutBlockReason } from '../integrations/paystack/guards.js';
import { PayoutBatch } from '../models/payout-batch.model.js';
import { PayoutTransfer } from '../models/payout-transfer.model.js';
import { Person } from '../models/person.model.js';
import { PayoutError } from './payout.js';
import { planTransfers, summariseTransfers, transferReference } from './payout-transfers.js';

const fail = (message, code, status = 409) => new PayoutError(message, code, status);

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

const providerLabel = () =>
  env.PAYSTACK_MODE === 'mock' ? 'mock' : `paystack-${env.PAYSTACK_MODE}`;

async function transfersView(batchId) {
  const rows = await PayoutTransfer.find({ batch: batchId }).lean();
  const people = await Person.find({ _id: { $in: rows.map((row) => row.person) } })
    .select('firstName lastName')
    .lean();
  const nameOf = new Map(people.map((p) => [String(p._id), `${p.firstName} ${p.lastName}`]));
  const items = rows.map((row) => ({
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
  if (!person?.bankAccount?.last4)
    throw fail('This person has no bank details on record.', 'NO_BANK_ACCOUNT', 404);
  person.bankAccount.confirmedAt = new Date();
  person.bankAccount.confirmedBy = actor.id;
  await person.save();
  return { personId: String(person._id), confirmed: true };
}

/**
 * Sends an APPROVED payout, one transfer per person. Safe to call again: people already paid or in
 * flight are skipped, and only transfers Paystack reported as failed are retried. Without
 * PAYSTACK_PAYOUTS_ENABLED=true nothing is sent. In mock mode nothing leaves this server.
 */
export async function sendPayout(batchId, actor) {
  ensureDatabaseReady();
  const batch = await PayoutBatch.findById(batchId);
  if (!batch) throw fail('Payout not found.', 'NOT_FOUND', 404);
  const blocked = payoutBlockReason({
    mode: env.PAYSTACK_MODE,
    payoutsEnabled: env.PAYSTACK_PAYOUTS_ENABLED,
    batchStatus: batch.status,
  });
  if (blocked) throw fail(blocked, 'PAYOUT_SEND_BLOCKED', 409);

  const lineIds = batch.lines.map((line) => line.person);
  const people = await Person.find({ _id: { $in: lineIds } }).select('+bankAccount.accountNumber');
  const personMap = new Map(
    people.map((p) => [
      String(p._id),
      {
        hasBankAccount: Boolean(p.bankAccount?.accountNumber && p.bankAccount.confirmedAt),
        doc: p,
      },
    ]),
  );
  const existingRows = await PayoutTransfer.find({ batch: batch._id });
  const existing = new Map(existingRows.map((row) => [String(row.person), row.status]));

  const plan = planTransfers({
    batch: {
      id: String(batch._id),
      status: batch.status,
      lines: batch.lines.map((l) => ({ personId: String(l.person), earnedKobo: l.earnedKobo })),
    },
    people: personMap,
    existing,
  });

  const provider = getPaystackProvider();
  for (const item of plan.toSend) {
    const person = personMap.get(item.personId).doc;
    const previous = existingRows.find((row) => String(row.person) === item.personId);
    let record;
    if (previous) {
      // Retry only a transfer Paystack reported as failed; claim it atomically so two clicks cannot both send.
      const nextAttempt = previous.attempts + 1;
      record = await PayoutTransfer.findOneAndUpdate(
        { _id: previous._id, status: { $in: ['failed', 'reversed'] } },
        {
          status: 'pending',
          failureReason: '',
          attempts: nextAttempt,
          reference: `${transferReference(batch._id, item.personId)}-r${nextAttempt}`,
        },
        { new: true },
      );
      if (!record) continue;
    } else {
      try {
        record = await PayoutTransfer.create({
          batch: batch._id,
          person: person._id,
          amountKobo: item.amountKobo,
          reference: item.reference,
          status: 'pending',
          provider: providerLabel(),
          attempts: 1,
          sentBy: actor.id,
        });
      } catch (error) {
        if (error.code === 11000) continue; // another request created it first
        throw error;
      }
    }
    try {
      const { recipientCode } = await provider.createTransferRecipient({
        name: person.bankAccount.accountName,
        accountNumber: person.bankAccount.accountNumber,
        bankCode: person.bankAccount.bankCode,
      });
      const result = await provider.transfer({
        amountKobo: item.amountKobo,
        recipientCode,
        reference: record.reference,
        reason: `Celestial Church earnings ${batch.period}`,
      });
      record.transferCode = result.transferCode ?? null;
      record.status = result.status === 'success' ? 'success' : 'pending'; // the webhook finalises anything else
      await record.save();
    } catch (error) {
      record.status = 'failed';
      record.failureReason = String(error.message ?? 'Transfer failed').slice(0, 300);
      await record.save();
    }
  }

  const result = await transfersView(batch._id);
  return {
    ...result,
    skippedNoBank: plan.skippedNoBank.length,
    alreadyDone: plan.alreadyDone.length,
    inFlight: plan.inFlight.length,
    mode: env.PAYSTACK_MODE,
  };
}
