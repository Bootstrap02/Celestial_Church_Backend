import { randomInt } from 'node:crypto';

const LOWER = 'abcdefghijkmnopqrstuvwxyz'; // no "l"
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no "I" or "O"
const DIGITS = '23456789'; // no 0 or 1, so nothing is mistaken when read out or copied by hand
const ALL = LOWER + UPPER + DIGITS;
export const TEMP_PASSWORD_LENGTH = 10;

/**
 * A random 10-character password with at least one lowercase letter, one capital and one digit.
 * Look-alike characters are left out so it can be read out over the phone.
 */
export function generateTemporaryPassword(rng = randomInt) {
  const pick = (set) => set[rng(0, set.length)];
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS)];
  while (chars.length < TEMP_PASSWORD_LENGTH) chars.push(pick(ALL));
  // Fisher-Yates shuffle so the three guaranteed characters are not always first.
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const other = rng(0, index + 1);
    [chars[index], chars[other]] = [chars[other], chars[index]];
  }
  return chars.join('');
}
