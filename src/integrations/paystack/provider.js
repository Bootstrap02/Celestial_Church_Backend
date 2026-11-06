import { env } from '../../config/env.js';
import { mockPaystackProvider } from './mock-provider.js';

export function getPaystackProvider() {
  if (env.PAYSTACK_MODE === 'mock') return mockPaystackProvider;
  throw new Error('Live Paystack operations are not implemented in this foundation.');
}
