import { getPaystackProvider } from './provider.js';

export function initializePayment(input) {
  return getPaystackProvider().initializePayment(input);
}
