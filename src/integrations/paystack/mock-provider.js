import { createHash, randomUUID } from 'node:crypto';

const eventTypes = new Set(['success', 'failed', 'reversed']);

/** Kept for the existing webhook simulation helper. */
export function simulatePaymentEvent(outcome = 'success') {
  if (!eventTypes.has(outcome))
    throw new Error(`Unsupported simulated payment outcome: ${outcome}`);
  const eventByOutcome = {
    success: 'charge.success',
    failed: 'charge.failed',
    reversed: 'charge.reversed',
  };
  return {
    simulated: true,
    event: eventByOutcome[outcome],
    reference: `mock_${randomUUID()}`,
    outcome,
    message: `Mock ${outcome} event; no payment was processed.`,
  };
}

/** A repeatable fake 10-digit account number, so the same shepherd always gets the same one. */
function fakeAccountNumber(seed) {
  const digits = createHash('sha256')
    .update(String(seed))
    .digest('hex')
    .replace(/[a-f]/g, (c) => String(c.charCodeAt(0) % 10));
  return `99${digits.slice(0, 8)}`;
}

/**
 * Mock provider: same return shapes as the live one, but nothing leaves this server and no money
 * moves. Used by default and in automated tests.
 */
export const mockPaystackProvider = {
  name: 'mock',
  async createDedicatedVirtualAccount({ email, firstName, lastName }) {
    return {
      customerCode: `CUS_mock_${createHash('sha256').update(String(email)).digest('hex').slice(0, 10)}`,
      accountNumber: fakeAccountNumber(email),
      bankName: 'Mock Bank (no real money)',
      accountName: `${firstName} ${lastName}`.trim().toUpperCase(),
    };
  },
  async verifyPayment(reference) {
    // The mock cannot know a real payment; webhook handling is tested with crafted events.
    return {
      reference,
      status: 'success',
      amountKobo: null,
      currency: 'NGN',
      paidAt: null,
      accountNumber: null,
      simulated: true,
    };
  },
  async getBalance() {
    // Practice mode has no real balance; nothing is ever blocked.
    return { balanceKobo: null, currency: 'NGN', simulated: true };
  },
  async createTransferRecipient({ accountNumber }) {
    return {
      recipientCode: `RCP_mock_${createHash('sha256').update(String(accountNumber)).digest('hex').slice(0, 10)}`,
    };
  },
  async transfer({ reference }) {
    return { transferCode: `TRF_mock_${reference.slice(-12)}`, status: 'success', simulated: true };
  },
  async bulkTransfer({ transfers }) {
    return {
      items: transfers.map((item) => ({
        recipientCode: item.recipientCode,
        transferCode: `TRF_mock_${item.reference.slice(-12)}`,
        status: 'success',
      })),
      simulated: true,
    };
  },
  async verifyTransfer() {
    return { status: 'success', simulated: true };
  },
};
