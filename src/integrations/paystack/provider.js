import { env } from '../../config/env.js';
import { createLiveProvider } from './live-provider.js';
import { mockPaystackProvider } from './mock-provider.js';

let live;

/**
 * mock -> nothing leaves this server. test/live -> the real client. The env checks in
 * config/env.js already refused to start with a risky key/mode combination.
 */
export function getPaystackProvider() {
  if (env.PAYSTACK_MODE === 'mock') return mockPaystackProvider;
  live ??= createLiveProvider({
    secretKey: env.PAYSTACK_SECRET_KEY,
    baseUrl: env.PAYSTACK_BASE_URL,
    preferredBank: env.PAYSTACK_PREFERRED_BANK,
    mode: env.PAYSTACK_MODE,
  });
  return live;
}
