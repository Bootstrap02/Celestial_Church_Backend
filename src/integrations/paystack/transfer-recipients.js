import { getPaystackProvider } from './provider.js';

export function createTransferRecipient(input) {
  return getPaystackProvider().createTransferRecipient(input);
}
