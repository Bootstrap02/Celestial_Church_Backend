import { PasswordRequest } from '../models/password-request.model.js';
import { UserAccount } from '../models/user-account.model.js';
import { recordAuthEvent } from './auth-event.service.js';
import { notify } from './notification.service.js';
import { hasPermission, permissionsForRoles, rolesOf } from './role-permissions.js';

const normalize = (email) => String(email ?? '').trim().toLowerCase();

/** True for the accounts that reset other people's passwords themselves (they use the emailed code). */
const resetsOthers = (account) =>
  hasPermission(permissionsForRoles(rolesOf(account)), 'password:reset');

/**
 * Public "Request a new password". Always resolves the same way, so nobody can use it to find out who
 * has an account. For a real, active account that is not the Pastor or the Director it opens (or keeps)
 * one request and tells the Pastor and the Director of Admin, by notice and by email.
 */
export async function submitPasswordHelpRequest(email, { ip = '', userAgent = '' } = {}) {
  const address = normalize(email);
  if (!address) return;
  const account = await UserAccount.findOne({ email: address });
  recordAuthEvent({ type: 'reset-requested', email: address, accountId: account?._id ?? null, ip, userAgent });
  if (!account || account.status !== 'active' || resetsOthers(account)) return;

  await account.populate?.('person');
  const existing = await PasswordRequest.findOne({ account: account._id, status: 'open' });
  if (existing) return; // already waiting: do not nag them again
  await PasswordRequest.create({ account: account._id, email: account.email });

  const person = account.person ?? {};
  const name = `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() || account.email;
  await notify({
    permissions: ['password:reset'],
    message: `${name} (${account.email}) has forgotten their password and asked for a new one. Open Reset password to send it.`,
    link: '/reset-password',
    email: true,
    subject: `Password request: ${name}`,
  });
}

/** Open requests, oldest first, for the top of the Reset password page. */
export async function listOpenPasswordRequests() {
  const rows = await PasswordRequest.find({ status: 'open' })
    .sort({ askedAt: 1 })
    .limit(100)
    .populate({ path: 'account', populate: { path: 'person' } });
  return rows
    .filter((row) => row.account && row.account.status === 'active')
    .map((row) => {
      const person = row.account.person ?? {};
      const name = person.fullName || `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();
      return {
        requestId: String(row._id),
        accountId: String(row.account._id),
        name: name || row.account.email,
        email: row.account.email,
        role: rolesOf(row.account)[0],
        status: row.account.status,
        askedAt: row.askedAt,
      };
    });
}

/** Closes any open request for the account once its password has been reset. */
export async function closePasswordRequests(accountId, handledBy) {
  await PasswordRequest.updateMany(
    { account: accountId, status: 'open' },
    { status: 'done', handledBy, handledAt: new Date() },
  );
}
