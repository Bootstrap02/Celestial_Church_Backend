import { createLogger } from '../config/logger.js';
import { emailTemplates, sendEmail } from '../integrations/resend/index.js';
import { Person } from '../models/person.model.js';
import { UserAccount } from '../models/user-account.model.js';
import { ApiError } from '../utils/api-error.js';
import { hashPassword } from '../utils/auth.js';
import { generateTemporaryPassword } from './admin-password-reset.js';
import { recordAuthEvent } from './auth-event.service.js';
import { closePasswordRequests, listOpenPasswordRequests } from './password-request.service.js';
import { personSearchFilter } from './person.service.js';
import { rolesOf } from './role-permissions.js';

const logger = createLogger();

/** Only the person's name and email, never anything secret. */
function shape(account) {
  const person = account.person ?? {};
  const name = person.fullName || `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();
  return {
    accountId: String(account._id),
    name: name || account.email,
    email: account.email,
    role: rolesOf(account)[0],
    status: account.status,
  };
}

/** Finds sign-in accounts by name, phone or email, for the "Reset password" screen. */
export async function searchAccountsForReset(q) {
  const filter = personSearchFilter(q);
  if (!filter) return [];
  const people = await Person.find(filter).select('_id').limit(25).lean();
  if (people.length === 0) return [];
  const accounts = await UserAccount.find({ person: { $in: people.map((entry) => entry._id) } })
    .populate('person')
    .limit(25);
  return accounts.map(shape);
}

/** Everyone who has asked for a new password and is still waiting. */
export { listOpenPasswordRequests };

/**
 * Sets a new random password at once, signs the person out of every device, and emails the new
 * password to the Pastor or Director who asked (never to the person). Nothing is stored except the
 * usual password hash.
 */
export async function resetPasswordForAccount(actor, accountId, { ip = '', userAgent = '' } = {}) {
  const account = await UserAccount.findById(accountId).populate('person');
  if (!account) throw new ApiError(404, 'That account was not found.', 'USER_NOT_FOUND');
  if (account.status !== 'active') {
    throw new ApiError(409, 'That account is not active, so its password cannot be reset.', 'ACCOUNT_INACTIVE');
  }
  if (String(account._id) === String(actor.id)) {
    throw new ApiError(
      409,
      'Use "Change password" to change your own password.',
      'USE_CHANGE_PASSWORD',
    );
  }
  const requester = await UserAccount.findById(actor.id).select('email status');
  if (!requester || requester.status !== 'active' || !requester.email) {
    throw new ApiError(409, 'Your own account has no email to send the new password to.', 'NO_REQUESTER_EMAIL');
  }

  const temporaryPassword = generateTemporaryPassword();
  account.passwordHash = await hashPassword(temporaryPassword);
  account.refreshSessions = [];
  account.passwordResetTokenHash = null;
  account.passwordResetExpiresAt = null;
  account.passwordResetVerified = false;
  await account.save();
  recordAuthEvent({
    type: 'password-reset-by-admin',
    email: account.email,
    accountId: account._id,
    ip,
    userAgent,
  });

  await closePasswordRequests(account._id, actor.id);
  const who = shape(account);
  const template = emailTemplates.passwordResetForRequester({
    name: who.name,
    email: who.email,
    password: temporaryPassword,
  });
  try {
    await sendEmail({ to: requester.email, ...template });
  } catch (error) {
    // The password has already changed, so say so plainly: the person can be reset again.
    logger.error({ err: error, accountId: String(account._id) }, 'Reset password email failed');
    throw new ApiError(
      502,
      `The password for ${who.name} was reset, but the email to you could not be sent. Reset it again to get a new one.`,
      'RESET_EMAIL_FAILED',
    );
  }
  return { account: who, sentTo: requester.email };
}
