import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { emailTemplates, sendEmail } from '../integrations/resend/index.js';
import { Notification } from '../models/notification.model.js';
import { UserAccount } from '../models/user-account.model.js';
import { hasPermission, permissionsForRole, USER_ACCOUNT_ROLES } from './role-permissions.js';

/** Active accounts that hold any role carrying one of these permissions. */
async function accountsWithPermissions(permissions) {
  if (permissions.length === 0) return [];
  const roles = USER_ACCOUNT_ROLES.filter((role) =>
    permissions.some((permission) => hasPermission(permissionsForRole(role), permission)),
  );
  return UserAccount.find({
    status: 'active',
    $or: [{ roles: { $in: roles } }, { role: { $in: roles } }],
  }).select('_id email');
}

/**
 * Tells people about something. Best effort: a failure here never undoes the work that caused it.
 * `email: true` also emails each person (used for the final outcome only, to avoid noise).
 */
export async function notify({
  accountIds = [],
  permissions = [],
  personIds = [],
  message,
  link = '',
  email = false,
  subject = '',
}) {
  if (mongoose.connection.readyState !== 1) return;
  try {
    const byId = new Map();
    const add = (accounts) => accounts.forEach((account) => byId.set(String(account._id), account));
    add(await accountsWithPermissions(permissions));
    if (accountIds.length)
      add(
        await UserAccount.find({ _id: { $in: accountIds }, status: 'active' }).select('_id email'),
      );
    if (personIds.length)
      add(
        await UserAccount.find({ person: { $in: personIds }, status: 'active' }).select(
          '_id email',
        ),
      );
    if (byId.size === 0) return;
    await Notification.insertMany([...byId.keys()].map((account) => ({ account, message, link })));
    if (email) {
      const template = subject
        ? { ...emailTemplates.financialNotification({ message }), subject }
        : emailTemplates.correctionUpdate({ message });
      for (const account of byId.values()) {
        if (account.email)
          sendEmail({ to: account.email, ...template }).catch((error) =>
            createLogger().error({ err: error }, 'Notification email failed'),
          );
      }
    }
  } catch (error) {
    createLogger().error({ err: error }, 'NOTIFICATION WRITE FAILED');
  }
}

export async function listNotifications(actor, { limit = 30 } = {}) {
  const rows = await Notification.find({ account: actor.id })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return {
    items: rows.map((row) => ({
      id: String(row._id),
      message: row.message,
      link: row.link,
      read: Boolean(row.readAt),
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    unread: rows.filter((row) => !row.readAt).length,
  };
}

export async function markAllRead(actor) {
  await Notification.updateMany({ account: actor.id, readAt: null }, { readAt: new Date() });
  return { ok: true };
}
