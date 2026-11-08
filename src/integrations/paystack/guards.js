/**
 * Pure safety guards for Paystack. The platform starts in MOCK mode. TEST mode talks to Paystack
 * with test keys, where no real money moves. LIVE mode needs both a live key AND an explicit
 * PAYSTACK_ALLOW_LIVE=true, so live money can never move by accident or by a copied setting.
 */

export const PAYSTACK_MODES = Object.freeze(['mock', 'test', 'live']);

/** Returns a list of problems (empty = fine). Used to refuse to start with a risky combination. */
export function paystackConfigProblems({
  mode,
  secretKey,
  publicKey = '',
  allowLive = false,
  payoutsEnabled = false,
}) {
  const problems = [];
  if (!PAYSTACK_MODES.includes(mode))
    problems.push(`PAYSTACK_MODE must be one of ${PAYSTACK_MODES.join(', ')}.`);
  if (mode === 'test') {
    if (!secretKey.startsWith('sk_test_'))
      problems.push('Test mode needs a test secret key (sk_test_...).');
    if (publicKey && !publicKey.startsWith('pk_test_'))
      problems.push('Test mode needs a test public key (pk_test_...).');
  }
  if (mode === 'live') {
    if (!allowLive)
      problems.push(
        'Live mode is blocked. Set PAYSTACK_ALLOW_LIVE=true only when the church has approved real money movement.',
      );
    if (!secretKey.startsWith('sk_live_'))
      problems.push('Live mode needs a live secret key (sk_live_...).');
  }
  if (mode === 'mock' && secretKey.startsWith('sk_live_')) {
    problems.push(
      'A LIVE secret key is set while in mock mode. Remove it: live keys must not sit unused in the settings.',
    );
  }
  if (mode !== 'live' && secretKey.startsWith('sk_live_')) {
    problems.push('A live key cannot be used outside live mode.');
  }
  if (payoutsEnabled && mode === 'mock')
    problems.push('PAYSTACK_PAYOUTS_ENABLED has no effect in mock mode.');
  return problems;
}

/** Refuse to send transfers unless every guard passes. Returns a reason, or null if allowed. */
export function payoutBlockReason({ mode, payoutsEnabled, batchStatus }) {
  if (batchStatus !== 'approved')
    return 'Only a payout approved by the Accountant General can be sent.';
  if (!payoutsEnabled) return 'Sending payouts is switched off (PAYSTACK_PAYOUTS_ENABLED).';
  if (mode === 'live') return null; // allowed only if config guards passed at startup
  return null; // mock and test move no real money
}
