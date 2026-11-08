import { env } from '../../config/env.js';
import { simulatePaymentEvent } from './mock-provider.js';
import { verifySignature } from './events.js';

/** Paystack signs webhooks with the secret key (a separate webhook secret may override it). */
export function verifyWebhookSignature(rawBody, signature) {
  return verifySignature(
    rawBody,
    signature,
    env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_SECRET_KEY,
  );
}

export function handleMockWebhook(outcome = 'success') {
  return simulatePaymentEvent(outcome);
}
