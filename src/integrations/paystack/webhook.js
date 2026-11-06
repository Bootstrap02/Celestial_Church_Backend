import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { simulatePaymentEvent } from './mock-provider.js';

export function verifyWebhookSignature(rawBody, signature) {
  if (!env.PAYSTACK_WEBHOOK_SECRET || !signature) return false;
  const expected = Buffer.from(createHmacSignature(rawBody, env.PAYSTACK_WEBHOOK_SECRET), 'hex');
  let received;
  try {
    received = Buffer.from(signature, 'hex');
  } catch {
    return false;
  }
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function createHmacSignature(rawBody, secret) {
  return createHmac('sha512', secret).update(rawBody).digest('hex');
}

import { createHmac } from 'node:crypto';

export function handleMockWebhook(outcome = 'success') {
  return simulatePaymentEvent(outcome);
}
