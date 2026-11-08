import { mongoose } from '../config/database.js';
import { createLogger } from '../config/logger.js';
import { AuthEvent } from '../models/auth-event.model.js';

/** Best effort and never throws: logging must not break signing in. */
export async function recordAuthEvent({
  type,
  email = '',
  accountId = null,
  ip = '',
  userAgent = '',
}) {
  if (mongoose.connection.readyState !== 1) return;
  try {
    await AuthEvent.create({
      type,
      email: String(email).trim().toLowerCase().slice(0, 200),
      account: accountId,
      ip: String(ip).slice(0, 64),
      userAgent: String(userAgent).slice(0, 300),
    });
  } catch (error) {
    createLogger().error({ err: error, type }, 'AUTH EVENT WRITE FAILED');
  }
}

/** Same email failing repeatedly, newest first, for user admins to review. */
export async function listAuthEvents({ type, page = 1, limit = 50 } = {}) {
  const filter = type ? { type } : {};
  const [rows, total] = await Promise.all([
    AuthEvent.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuthEvent.countDocuments(filter),
  ]);
  return {
    items: rows.map((row) => ({
      id: String(row._id),
      type: row.type,
      email: row.email,
      ip: row.ip,
      userAgent: row.userAgent,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}
