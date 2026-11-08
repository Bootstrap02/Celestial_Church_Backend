/**
 * Password rules, kept deliberately simple so people can meet them without help:
 *  - at least 8 characters
 *  - at least one letter and one number
 *  - not a very common password
 *  - not the person's email name
 * Returns a plain-language problem, or null when the password is fine.
 */
const COMMON = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'iloveyou1',
  'welcome1',
  'welcome123',
  'admin123',
  'letmein123',
  'abc12345',
  'church123',
  'celestial1',
  'celestial123',
  'christ123',
  'jesus123',
  'godisgood1',
  'nigeria123',
  'changeme1',
  'changeme123',
]);

export function passwordProblem(password, { email = '' } = {}) {
  const value = String(password ?? '');
  if (value.length < 8) return 'Use at least 8 characters.';
  if (value.length > 128) return 'Use at most 128 characters.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'Use both letters and numbers.';
  if (COMMON.has(value.toLowerCase())) return 'That password is too common. Choose another.';
  const name = String(email).split('@')[0].toLowerCase();
  if (name.length >= 4 && value.toLowerCase().includes(name))
    return 'Do not use your email name in your password.';
  if (/^(.)\1+$/.test(value)) return 'Do not repeat one character.';
  return null;
}

export const PASSWORD_RULES_TEXT =
  'At least 8 characters, with letters and numbers. Avoid very common passwords and your email name.';
