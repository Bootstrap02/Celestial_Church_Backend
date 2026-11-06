import { getPaystackProvider } from './provider.js';

export function verifyTransferStatus(reference) {
  return getPaystackProvider().verifyTransfer(reference);
}
