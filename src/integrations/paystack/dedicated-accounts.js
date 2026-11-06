import { getPaystackProvider } from './provider.js';

export function createDedicatedVirtualAccount(input) {
  return getPaystackProvider().createDedicatedVirtualAccount(input);
}
