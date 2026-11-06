import { getPaystackProvider } from './provider.js';

export function reconcileTransfer(reference) {
  return getPaystackProvider().reconcileTransfer(reference);
}
