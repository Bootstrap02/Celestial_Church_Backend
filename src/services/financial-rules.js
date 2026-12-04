/**
 * Pure financial-rule logic (no database).
 *
 * A FINANCIAL RULE says how a payment is shared on and after its effective date:
 *   - submissionRateBp: the share of a shepherd's income that his payment represents
 *     (5000 = 50%: paying 50,000 means an income of 100,000). Display only.
 *   - levels: the earners above the parish, in order, each with the rate it takes of the amount
 *     REMAINING after the level below (500 = 5%).
 *   - rounding: how fractions of a kobo are rounded.
 * Rules are never edited. A change is a new rule with a later effectiveFrom date, so an old
 * payment can always be re-checked against the rule that applied to it.
 */
import { ROUNDING_MODES, assertBasisPoints } from '../utils/money.js';
import { POSITIONS } from './hierarchy.js';

/** Earners above the parish, bottom to top. The shepherd only pays. */
export const EARNER_KEYS = Object.freeze(POSITIONS.filter((position) => position !== 'priest'));

export class RuleError extends Error {
  constructor(message, code = 'INVALID_RULE') {
    super(message);
    this.name = 'RuleError';
    this.code = code;
    this.status = 400;
  }
}

/** The church's current rule (owner, 2026-11-06): 5% at each of the four levels, 50% submission. */
export const DEFAULT_RULE_INPUT = Object.freeze({
  submissionRateBp: 5000,
  rounding: 'half-up',
  levels: EARNER_KEYS.map((key) => ({ key, rateBp: 500 })),
});

/** Returns a clean copy or throws. Levels must be exactly the earners, in order. */
export function validateRuleInput(input) {
  const { submissionRateBp, rounding = 'half-up', levels } = input ?? {};
  assertBasisPoints(submissionRateBp, 'Submission rate');
  if (submissionRateBp === 0) throw new RuleError('Submission rate must be greater than zero.');
  if (!ROUNDING_MODES.includes(rounding))
    throw new RuleError('Unknown rounding mode.', 'INVALID_ROUNDING');
  if (!Array.isArray(levels) || levels.length !== EARNER_KEYS.length) {
    throw new RuleError(
      `A rule needs exactly ${EARNER_KEYS.length} levels: ${EARNER_KEYS.join(', ')}.`,
    );
  }
  levels.forEach((level, index) => {
    if (level?.key !== EARNER_KEYS[index]) {
      throw new RuleError(`Level ${index + 1} must be ${EARNER_KEYS[index]}.`);
    }
    assertBasisPoints(level.rateBp, `Rate for ${level.key}`);
  });
  return {
    submissionRateBp,
    rounding,
    levels: levels.map(({ key, rateBp }) => ({ key, rateBp })),
  };
}

/**
 * The rule that applies on `date`: the approved rule with the latest effectiveFrom that is not
 * after that date. Throws if there is none, so a payment can never be shared by a guess.
 */
export function ruleInForce(rules, date) {
  const at = new Date(date).getTime();
  const candidates = rules
    .filter((rule) => rule.status === 'approved' && new Date(rule.effectiveFrom).getTime() <= at)
    .sort(
      (a, b) =>
        new Date(b.effectiveFrom) - new Date(a.effectiveFrom) ||
        new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0),
    );
  if (candidates.length === 0) {
    throw new RuleError('No approved financial rule applies on that date.', 'NO_RULE_IN_FORCE');
  }
  return candidates[0];
}

/**
 * Joins the rule's rates to the people who hold each level (from resolveEarningChain), giving
 * the `levels` input of calculateEarnings. Both lists must be in the same order.
 */
export function levelsForCalculation(rule, chain) {
  if (rule.levels.length !== chain.length) throw new RuleError('Rule and structure do not match.');
  return rule.levels.map((level, index) => {
    if (chain[index].key !== level.key)
      throw new RuleError('Rule and structure levels are out of order.');
    return { key: level.key, rateBp: level.rateBp, beneficiaryId: chain[index].beneficiaryId };
  });
}
