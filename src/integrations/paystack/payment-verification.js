import { getPaystackProvider } from './provider.js';

export function verifyPayment(reference) {
  return getPaystackProvider().verifyPayment(reference);
}
