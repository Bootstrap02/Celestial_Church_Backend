import { randomUUID } from 'node:crypto';

const eventTypes = new Set(['success', 'failed', 'reversed']);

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

function simulation(operation, details = {}) {
  return {
    simulated: true,
    operation,
    reference: `mock_${randomUUID()}`,
    details,
    message: 'Simulation only; no payment or transfer was initiated.',
  };
}

export const mockPaystackProvider = {
  initializePayment: (input) => simulation('initialize-payment', { email: input.email }),
  createDedicatedVirtualAccount: (input) =>
    simulation('create-dedicated-virtual-account', { customer: input.customer }),
  verifyPayment: (reference) => simulation('verify-payment', { reference }),
  createTransferRecipient: (input) => simulation('create-transfer-recipient', { name: input.name }),
  transfer: (input) => simulation('single-transfer', { amount: input.amount }),
  bulkTransfer: (input) => simulation('bulk-transfer', { count: input.transfers?.length || 0 }),
  verifyTransfer: (reference) => simulation('verify-transfer', { reference }),
  reconcileTransfer: (reference) => simulation('reconcile-transfer', { reference }),
};
