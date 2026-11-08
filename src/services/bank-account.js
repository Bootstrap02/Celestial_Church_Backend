/**
 * Pure helpers for the bank account a person is paid into (Nigerian NUBAN accounts).
 * The full account number is only ever read by the payout code. Everywhere else
 * (people lists, change requests, API responses to user admins) it is masked.
 */

export class BankAccountError extends Error {
  constructor(message, code = 'INVALID_BANK_ACCOUNT') {
    super(message);
    this.name = 'BankAccountError';
    this.code = code;
    this.status = 400;
  }
}

/** Returns a clean copy or throws. */
export function validateBankAccount(input) {
  const accountNumber = String(input?.accountNumber ?? '').replace(/\s+/g, '');
  const bankCode = String(input?.bankCode ?? '').trim();
  const accountName = String(input?.accountName ?? '').trim();
  const bankName = String(input?.bankName ?? '').trim();
  if (!/^\d{10}$/.test(accountNumber))
    throw new BankAccountError('Account number must be exactly 10 digits.');
  if (!/^\d{3,6}$/.test(bankCode))
    throw new BankAccountError('Choose the bank (bank code is 3 to 6 digits).');
  if (accountName.length < 2 || accountName.length > 100)
    throw new BankAccountError('Enter the account name as the bank shows it.');
  if (bankName.length > 100) throw new BankAccountError('Bank name is too long.');
  return { accountNumber, bankCode, accountName, bankName };
}

/** '0123456789' -> '******6789' */
export function maskAccountNumber(accountNumber) {
  const text = String(accountNumber ?? '');
  if (text.length < 4) return '';
  return `${'*'.repeat(text.length - 4)}${text.slice(-4)}`;
}

/** What other screens and roles may see: everything except the full number. */
export function publicBankAccount(account) {
  if (!account?.accountNumber) return null;
  return {
    bankCode: account.bankCode,
    bankName: account.bankName || '',
    accountName: account.accountName,
    accountNumberMasked: maskAccountNumber(account.accountNumber),
  };
}

/** Strips full account numbers out of any object before it is shown or stored for review. */
export function redactBankAccounts(value) {
  if (Array.isArray(value)) return value.map(redactBankAccounts);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        key === 'accountNumber' && typeof inner === 'string'
          ? maskAccountNumber(inner)
          : redactBankAccounts(inner),
      ]),
    );
  }
  return value;
}
