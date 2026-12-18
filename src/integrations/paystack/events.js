/**
 * Pure Paystack webhook helpers. No network, no database.
 * Paystack signs every webhook body with HMAC-SHA512 using the SECRET key and sends it in the
 * `x-paystack-signature` header. A webhook without a valid signature is never acted on.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export class PaystackEventError extends Error {
  constructor(message, code = 'INVALID_EVENT') {
    super(message);
    this.name = 'PaystackEventError';
    this.code = code;
  }
}

export function signBody(rawBody, secret) {
  return createHmac('sha512', secret).update(rawBody).digest('hex');
}

/** Constant-time check of the signature over the EXACT bytes received. */
export function verifySignature(rawBody, signature, secret) {
  if (!secret || !signature || !rawBody) return false;
  const expected = Buffer.from(signBody(rawBody, secret), 'hex');
  let received;
  try {
    received = Buffer.from(String(signature), 'hex');
  } catch {
    return false;
  }
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * A money-in event from a dedicated (virtual) account.
 * @returns {{reference, amountKobo, currency, paidAt, accountNumber}}
 */
export function parseChargeSuccess(event) {
  const data = event?.data;
  if (event?.event !== 'charge.success' || !data)
    throw new PaystackEventError('Not a successful charge.', 'NOT_CHARGE_SUCCESS');
  if (data.status && data.status !== 'success')
    throw new PaystackEventError('Charge was not successful.', 'NOT_SUCCESSFUL');
  const reference = String(data.reference ?? '').trim();
  if (!reference) throw new PaystackEventError('Charge has no reference.');
  // Paystack amounts are already in the smallest unit (kobo).
  if (!Number.isSafeInteger(data.amount) || data.amount <= 0)
    throw new PaystackEventError('Charge amount is not valid.');
  if (data.currency && data.currency !== 'NGN')
    throw new PaystackEventError('Only NGN payments are accepted.', 'WRONG_CURRENCY');
  const paidAt = new Date(data.paid_at ?? data.paidAt ?? data.created_at ?? Date.now());
  if (Number.isNaN(paidAt.getTime())) throw new PaystackEventError('Charge date is not valid.');
  // The virtual account that received the money, in the places Paystack reports it.
  const accountNumber = String(
    data.dedicated_account?.account_number ??
      data.authorization?.receiver_bank_account_number ??
      '',
  ).trim();
  return {
    reference,
    amountKobo: data.amount,
    // Paystack's fee on this payment, in kobo (null when not sent).
    feeKobo: Number.isSafeInteger(data.fees) && data.fees >= 0 ? data.fees : null,
    currency: 'NGN',
    paidAt,
    accountNumber: accountNumber || null,
  };
}

/** transfer.success | transfer.failed | transfer.reversed */
export function parseTransferEvent(event) {
  const data = event?.data;
  const map = {
    'transfer.success': 'success',
    'transfer.failed': 'failed',
    'transfer.reversed': 'reversed',
  };
  if (!map[event?.event] || !data)
    throw new PaystackEventError('Not a transfer event.', 'NOT_TRANSFER');
  const reference = String(data.reference ?? '').trim();
  if (!reference) throw new PaystackEventError('Transfer has no reference.');
  return {
    reference,
    status: map[event.event],
    transferCode: data.transfer_code ?? null,
    amountKobo: Number.isInteger(data.amount) ? data.amount : null,
    reason: String(data.reason ?? data.message ?? '').slice(0, 300),
  };
}
