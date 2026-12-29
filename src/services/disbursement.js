/**
 * Pure rules for how money leaves the church each month (no database, no payment gateway).
 *
 * The chain (church decision, 2026-12-28; the church may change it later):
 *   1. Accountant General      2. Director of Admin      3. Pastor
 * Each gives one approval, in that order, and a different person must give each one.
 * Any of the three may reject while the list is waiting for him.
 * After the third approval the list is released to the bank:
 *   approved -> (bank letter and list downloaded, taken to the bank) sent-to-bank -> (the bank pays and replies) paid.
 * This system never moves money itself.
 */
import { hasPermission } from './role-permissions.js';
import { PayoutError } from './payout.js';

/** In order. `status` is the batch status while it waits for that person. */
export const APPROVAL_STEPS = Object.freeze([
  { key: 'accountant', status: 'pending', permission: 'payout:approve', label: 'Accountant General' },
  { key: 'director', status: 'awaiting-director', permission: 'payout:approve-director', label: 'Director of Admin' },
  { key: 'pastor', status: 'awaiting-pastor', permission: 'payout:approve-pastor', label: 'Pastor' },
]);

export const BATCH_STATUSES = Object.freeze([
  ...APPROVAL_STEPS.map((step) => step.status),
  'approved',
  'sent-to-bank',
  'paid',
  'rejected',
]);

/** Statuses that count as "a live payout for this month" (a rejected one can be prepared again). */
export const LIVE_STATUSES = Object.freeze(BATCH_STATUSES.filter((status) => status !== 'rejected'));

export const stepForStatus = (status) => APPROVAL_STEPS.find((step) => step.status === status) ?? null;

/** Who is being waited for, for the screen. Null once all three have approved (or it was rejected). */
export function waitingFor(status) {
  const step = stepForStatus(status);
  return step ? { key: step.key, label: step.label } : null;
}

/** The three steps as the screen draws them: done (who, when), waiting, or not reached yet. */
export function approvalProgress(batch) {
  const done = new Map((batch.approvals ?? []).map((entry) => [entry.step, entry]));
  const current = stepForStatus(batch.status)?.key ?? null;
  return APPROVAL_STEPS.map((step) => {
    const entry = done.get(step.key);
    return {
      key: step.key,
      label: step.label,
      state: entry ? 'done' : step.key === current ? 'waiting' : 'later',
      byName: entry?.byName ?? '',
      at: entry?.at ? new Date(entry.at).toISOString() : null,
      note: entry?.note ?? '',
    };
  });
}

/**
 * Whether this account may approve or reject the list right now. Returns the step it would be.
 * @param batch  { status, approvals:[{step, by}] }
 * @param actor  { id, permissions }
 */
export function assertCanDecideStep({ batch, actor }) {
  const step = stepForStatus(batch.status);
  if (!step) throw new PayoutError('This payout is not waiting for anyone to approve it.', 'ALREADY_DECIDED', 409);
  if (!hasPermission(actor.permissions ?? [], step.permission))
    throw new PayoutError(`This step belongs to the ${step.label}.`, 'WRONG_APPROVER', 403);
  if ((batch.approvals ?? []).some((entry) => String(entry.by) === String(actor.id)))
    throw new PayoutError('One person cannot give two of the three approvals.', 'SAME_PERSON', 403);
  return step;
}

/** The status after this step is approved. */
export function statusAfterApproval(step) {
  const index = APPROVAL_STEPS.findIndex((item) => item.key === step.key);
  return APPROVAL_STEPS[index + 1]?.status ?? 'approved';
}

export function assertCanMarkSent(batch) {
  if (batch.status === 'sent-to-bank' || batch.status === 'paid')
    throw new PayoutError('This list has already been marked as sent to the bank.', 'ALREADY_SENT', 409);
  if (batch.status !== 'approved')
    throw new PayoutError('The bank letter is released only after all three approvals.', 'NOT_APPROVED', 409);
}

export function assertBankListReleased(batch) {
  if (!['approved', 'sent-to-bank', 'paid'].includes(batch.status))
    throw new PayoutError('The bank letter is released only after all three approvals.', 'NOT_APPROVED', 409);
}

/** The bank's answer: its reference number, or a picture of its receipt (or both), and the day it paid. */
export function validateBankConfirmation(input, { hasReceiptImage = false, now = new Date() } = {}) {
  const bankReference = String(input?.bankReference ?? '').trim();
  if (bankReference.length > 80) throw new PayoutError('The bank reference is too long.', 'INVALID_BANK_REFERENCE');
  if (!bankReference && !hasReceiptImage)
    throw new PayoutError('Enter the bank\'s reference number, or upload the receipt or message the bank sent. Either one is enough.', 'PROOF_REQUIRED');
  const paidOn = String(input?.paidOn ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(`${paidOn}T00:00:00Z`)))
    throw new PayoutError('Enter the date the bank paid, like 2026-12-15.', 'INVALID_DATE');
  const today = new Date(now.getTime() + 3600_000).toISOString().slice(0, 10);
  if (paidOn > today) throw new PayoutError('The date cannot be in the future.', 'INVALID_DATE');
  const note = String(input?.note ?? '').trim().slice(0, 500);
  return { bankReference, paidOn, note };
}

export function assertCanConfirmBank(batch) {
  if (batch.status === 'paid') throw new PayoutError('The bank payment has already been recorded.', 'ALREADY_PAID', 409);
  if (batch.status !== 'sent-to-bank')
    throw new PayoutError('First mark the list as sent to the bank.', 'NOT_SENT', 409);
}

/**
 * Splits the list into people the bank can be told to pay and people it cannot (no bank details, or
 * details nobody has checked yet). Only checked details go in the letter.
 * @param lines  [{ personId, name, earnedKobo, bank: null | { bankName, accountName, accountNumber, confirmed } }]
 */
export function buildBankList(lines) {
  const rows = [];
  const excluded = [];
  for (const line of lines) {
    const bank = line.bank;
    if (!bank?.accountNumber) excluded.push({ personId: line.personId, name: line.name, earnedKobo: line.earnedKobo, reason: 'no-bank-details' });
    else if (!bank.confirmed) excluded.push({ personId: line.personId, name: line.name, earnedKobo: line.earnedKobo, reason: 'not-confirmed' });
    else
      rows.push({
        personId: line.personId,
        name: line.name,
        accountName: bank.accountName || line.name,
        bankName: bank.bankName || '',
        accountNumber: bank.accountNumber,
        amountKobo: line.earnedKobo,
      });
  }
  return {
    rows,
    excluded,
    totalKobo: rows.reduce((sum, row) => sum + row.amountKobo, 0),
    excludedKobo: excluded.reduce((sum, row) => sum + row.earnedKobo, 0),
  };
}
