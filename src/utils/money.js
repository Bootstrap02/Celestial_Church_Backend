/**
 * Money handling rules for the whole platform.
 *
 *  - Every amount is a whole number of KOBO (1 naira = 100 kobo), held in a JavaScript integer.
 *    Floating-point naira values are never stored or calculated with.
 *  - Percentages are whole BASIS POINTS (1 basis point = 0.01%). 5% = 500, 2.5% = 250.
 *  - Rounding is to the nearest kobo, with halves rounded up, unless a rule says otherwise.
 *  - Multiplication is done with BigInt so large amounts can never lose precision.
 */

export class MoneyError extends Error {
  constructor(message, code = 'INVALID_AMOUNT') {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
  }
}

export const KOBO_PER_NAIRA = 100;
export const BASIS_POINTS_IN_WHOLE = 10_000;
export const ROUNDING_MODES = Object.freeze(['half-up', 'half-even', 'down', 'up']);

export function assertKobo(value, label = 'Amount') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MoneyError(`${label} must be a whole, non-negative number of kobo.`);
  }
  return value;
}

export function assertBasisPoints(value, label = 'Rate') {
  if (!Number.isInteger(value) || value < 0 || value > BASIS_POINTS_IN_WHOLE) {
    throw new MoneyError(
      `${label} must be a whole number of basis points between 0 and ${BASIS_POINTS_IN_WHOLE}.`,
      'INVALID_RATE',
    );
  }
  return value;
}

/**
 * Parses a naira amount typed by a person ("50000", "50,000.5", "₦137.26") into kobo.
 * More than two decimal places is an error, never silently rounded.
 */
export function nairaToKobo(input) {
  if (typeof input === 'number' && !Number.isFinite(input)) {
    throw new MoneyError('Enter a valid amount.');
  }
  const text = String(input ?? '')
    .trim()
    .replace(/^(?:₦|NGN)\s*/i, '')
    .replace(/,/g, '');

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new MoneyError('Enter a valid amount in naira, with at most two decimals.');

  const naira = Number(match[1]);
  const kobo = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const total = naira * KOBO_PER_NAIRA + kobo;
  if (!Number.isSafeInteger(total)) throw new MoneyError('That amount is too large.');
  return total;
}

/** 5000000 -> "50,000.00" */
export function koboToNairaString(kobo) {
  assertKobo(kobo);
  const naira = Math.floor(kobo / KOBO_PER_NAIRA);
  const remainder = String(kobo % KOBO_PER_NAIRA).padStart(2, '0');
  return `${naira.toLocaleString('en-NG')}.${remainder}`;
}

export function formatNaira(kobo) {
  return `₦${koboToNairaString(kobo)}`;
}

/** 5 -> 500, 2.5 -> 250. Accepts at most two decimals of a percent. */
export function percentToBasisPoints(percent) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(percent ?? '').trim());
  if (!match) throw new MoneyError('Enter a percentage with at most two decimals.', 'INVALID_RATE');
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return assertBasisPoints(basisPoints);
}

export function basisPointsToPercent(basisPoints) {
  assertBasisPoints(basisPoints);
  return basisPoints / 100;
}

function divideAndRound(numerator, denominator, mode) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;

  switch (mode) {
    case 'down':
      return quotient;
    case 'up':
      return quotient + 1n;
    case 'half-even': {
      const twice = remainder * 2n;
      if (twice > denominator) return quotient + 1n;
      if (twice < denominator) return quotient;
      return quotient % 2n === 0n ? quotient : quotient + 1n;
    }
    case 'half-up':
      return remainder * 2n >= denominator ? quotient + 1n : quotient;
    default:
      throw new MoneyError(`Unsupported rounding mode: ${mode}`, 'INVALID_ROUNDING');
  }
}

/** amount x rate, rounded to a whole kobo. */
export function applyBasisPoints(amountKobo, basisPoints, mode = 'half-up') {
  assertKobo(amountKobo);
  assertBasisPoints(basisPoints);
  const result = divideAndRound(
    BigInt(amountKobo) * BigInt(basisPoints),
    BigInt(BASIS_POINTS_IN_WHOLE),
    mode,
  );
  return Number(result);
}

/** amount / rate, rounded to a whole kobo. Used to work back from a part to a whole. */
export function divideByBasisPoints(amountKobo, basisPoints, mode = 'half-up') {
  assertKobo(amountKobo);
  assertBasisPoints(basisPoints);
  if (basisPoints === 0) throw new MoneyError('Rate must be greater than zero.', 'INVALID_RATE');
  const result = divideAndRound(
    BigInt(amountKobo) * BigInt(BASIS_POINTS_IN_WHOLE),
    BigInt(basisPoints),
    mode,
  );
  const value = Number(result);
  if (!Number.isSafeInteger(value)) throw new MoneyError('That amount is too large.');
  return value;
}
