import { getPaystackProvider } from './provider.js';

export function createSingleTransfer(input) {
  return getPaystackProvider().transfer(input);
}
