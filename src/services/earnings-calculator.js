import {
  MoneyError,
  applyBasisPoints,
  assertBasisPoints,
  assertKobo,
  divideByBasisPoints,
} from '../utils/money.js';

/**
 * Pure earnings engine. No database, no clock, no network: the same inputs always give the same
 * output, so it can be tested alone and re-run later to reproduce an old calculation.
 *
 * Model (confirmed by the owner, 2026-11-06):
 *  - A parish shepherd pays an amount into the central account. He earns nothing from the system.
 *  - Walking up the chain (archdiocese, superintendent, general superintendent, regional head),
 *    each level takes its percentage of the amount REMAINING after the level below it.
 *  - Whatever is left stays in the central account.
 *  - A vacant level still has its percentage deducted, but nobody is credited: that amount stays
 *    in the central account too. (Levels are never skipped.)
 *
 * The rates, their order and the rounding mode come from the FinancialRule in force on the
 * payment date. They are inputs here, never constants.
 */

/**
 * The shepherd's payment is treated as a share of his income. With a 50% submission rate,
 * paying 50,000 means an income of 100,000. Returned for display and reports only;
 * it is an estimate, never a verified figure.
 */
export function estimateGrossIncome(paidKobo, submissionRateBp, rounding = 'half-up') {
  assertKobo(paidKobo, 'Payment');
  assertBasisPoints(submissionRateBp, 'Submission rate');
  return divideByBasisPoints(paidKobo, submissionRateBp, rounding);
}

/**
 * @param {object} input
 * @param {number} input.amountKobo  Amount paid, in kobo. Must be greater than zero.
 * @param {Array<{key: string, rateBp: number, beneficiaryId?: string|null}>} input.levels
 *        Ordered from the first earner above the parish upward.
 *        `beneficiaryId: null` marks a vacant level.
 * @param {string} [input.rounding]  'half-up' (default), 'half-even', 'down' or 'up'.
 */
export function calculateEarnings({ amountKobo, levels = [], rounding = 'half-up' }) {
  assertKobo(amountKobo, 'Payment');
  if (amountKobo === 0) throw new MoneyError('Payment must be greater than zero.');
  if (!Array.isArray(levels)) throw new MoneyError('Levels must be a list.', 'INVALID_RULE');

  const seen = new Set();
  let remainingKobo = amountKobo;
  let claimedKobo = 0;
  let unclaimedKobo = 0;

  const shares = levels.map((level, index) => {
    if (!level || typeof level.key !== 'string' || level.key === '') {
      throw new MoneyError(`Level ${index + 1} needs a key.`, 'INVALID_RULE');
    }
    if (seen.has(level.key)) {
      throw new MoneyError(`Level "${level.key}" appears twice.`, 'INVALID_RULE');
    }
    seen.add(level.key);
    assertBasisPoints(level.rateBp, `Rate for ${level.key}`);

    const baseKobo = remainingKobo;
    const shareKobo = applyBasisPoints(baseKobo, level.rateBp, rounding);
    remainingKobo = baseKobo - shareKobo;

    const vacant = level.beneficiaryId === null || level.beneficiaryId === undefined;
    if (vacant) unclaimedKobo += shareKobo;
    else claimedKobo += shareKobo;

    return {
      key: level.key,
      beneficiaryId: vacant ? null : level.beneficiaryId,
      rateBp: level.rateBp,
      baseKobo,
      shareKobo,
      remainingKobo,
      vacant,
    };
  });

  return {
    amountKobo,
    rounding,
    shares,
    claimedKobo,
    unclaimedKobo,
    remainderKobo: remainingKobo,
    // Everything that stays in the central bank account.
    centralKobo: unclaimedKobo + remainingKobo,
  };
}
