import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { mongoose } from '../config/database.js';
import { UserAccount } from '../models/user-account.model.js';
import { permissionsForRoles, rolesOf } from '../services/role-permissions.js';

export async function authenticate(request, response, next) {
  const authorizationHeader = request.headers.authorization;

  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return response.status(401).json({
      success: false,
      message: 'Authentication is required.',
      error: { code: 'UNAUTHENTICATED' },
    });
  }

  const token = authorizationHeader.replace('Bearer ', '').trim();

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
  } catch {
    return response.status(401).json({
      success: false,
      message: 'Your session has expired or the token is invalid.',
      error: { code: 'INVALID_TOKEN' },
    });
  }

  if (mongoose.connection.readyState !== 1) {
    return response.status(503).json({
      success: false,
      message:
        'Authentication is temporarily unavailable because the account database is disconnected.',
      error: { code: 'DATABASE_UNAVAILABLE', requestId: request.id },
    });
  }

  try {
    const account = await UserAccount.findById(payload.sub);
    if (!account || account.status !== 'active') {
      return response.status(401).json({
        success: false,
        message: 'This account is not active.',
        error: { code: 'ACCOUNT_DISABLED', requestId: request.id },
      });
    }

    // Role and permissions always come from the database record and the current role matrix,
    // never from the token, so a demotion or deactivation takes effect immediately.
    const roles = rolesOf(account);
    request.user = {
      sub: String(account._id),
      id: String(account._id),
      personId: account.person ? String(account.person) : null,
      email: account.email,
      role: roles[0],
      roles,
      permissions: permissionsForRoles(roles),
    };
    return next();
  } catch (error) {
    return next(error);
  }
}
