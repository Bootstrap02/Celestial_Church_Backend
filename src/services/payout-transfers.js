/**
 * Pure planning for sending an APPROVED payout through Paystack transfers.
 * One transfer per person, with a fixed reference so a retry can never pay anyone twice.
 */

export class TransferPlanError extends Error {
  constructor(message, code = 'INVALID_TRANSFER_PLAN') {
    super(message);
    this.name = 'TransferPlanError';
    this.code = code;
    this.status = 409;
  }
}

/** Same batch and person always give the same reference. Paystack rejects a repeated reference. */
export function transferReference(batchId, personId) {
  return `payout-${batchId}-${personId}`.toLowerCase();
}

/**
 * @param batch     { id, status, lines:[{personId, earnedKobo}] }
 * @param people    Map personId -> { hasBankAccount: boolean }
 * @param existing  Map personId -> status of a transfer already made for this batch
 * @param retryFailed  false (default): a failed/reversed transfer is NOT sent again, it waits for a person
 *                  (the scheduler must never retry by itself). true: only for the Accountant General's "Try again".
 * @returns {{toSend, skippedNoBank, alreadyDone, inFlight, needsAttention}}
 */
export function planTransfers({ batch, people, existing = new Map(), retryFailed = false }) {
  if (batch.status !== 'approved') throw new TransferPlanError('Only an approved payout can be sent.', 'NOT_APPROVED');
  const toSend = [];
  const skippedNoBank = [];
  const alreadyDone = [];
  const inFlight = [];
  const needsAttention = [];
  for (const line of batch.lines) {
    const status = existing.get(line.personId);
    if (status === 'success') {
      alreadyDone.push(line.personId);
      continue;
    }
    if (status === 'pending' || status === 'processing') {
      inFlight.push(line.personId);
      continue;
    }
    if ((status === 'failed' || status === 'reversed') && !retryFailed) {
      needsAttention.push(line.personId);
      continue;
    }
    if (!people.get(line.personId)?.hasBankAccount) {
      skippedNoBank.push(line.personId);
      continue;
    }
    toSend.push({
      personId: line.personId,
      amountKobo: line.earnedKobo,
      reference: transferReference(batch.id, line.personId),
      retry: status === 'failed' || status === 'reversed',
    });
  }
  return { toSend, skippedNoBank, alreadyDone, inFlight, needsAttention };
}

/** Summary shown to the Accountant General after a send. */
export function summariseTransfers(items) {
  const count = (status) => items.filter((item) => item.status === status).length;
  return {
    total: items.length,
    success: count('success'),
    pending: count('pending'),
    failed: count('failed') + count('reversed'),
    skippedNoBank: count('skipped-no-bank'),
    allDone: items.length > 0 && items.every((item) => item.status === 'success'),
  };
}

/**
 * How many kobo the Paystack balance is short of what a group needs. Zero when the balance is
 * enough OR not known (an unknown balance never blocks: Paystack itself refuses an unfunded transfer).
 */
export function balanceShortfall({ balanceKobo, neededKobo }) {
  if (!Number.isSafeInteger(balanceKobo) || !Number.isSafeInteger(neededKobo)) return 0;
  return Math.max(0, neededKobo - balanceKobo);
}
