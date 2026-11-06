import { getPaystackProvider } from './provider.js';

export function createBulkTransfers(input) {
  return getPaystackProvider().bulkTransfer(input);
}
