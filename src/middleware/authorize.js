import { hasPermission } from '../services/role-permissions.js';

/**
 * Route guard. Prefer `permissions` (granular); `roles` is available for the rare route that
 * is genuinely tied to one role. Every listed permission is required; with `anyPermission`, one of
 * the listed permissions is enough.
 */
export function authorize({ roles = [], permissions = [], anyPermission = [] } = {}) {
  return (request, response, next) => {
    const user = request.user;
    if (!user) {
      return response.status(401).json({
        success: false,
        message: 'Authentication is required.',
        error: { code: 'UNAUTHENTICATED', requestId: request.id },
      });
    }

    const roleAllowed =
      roles.length === 0 || (user.roles ?? [user.role]).some((role) => roles.includes(role));
    const permissionsAllowed = permissions.every((permission) =>
      hasPermission(user.permissions, permission),
    );
    const anyAllowed =
      anyPermission.length === 0 ||
      anyPermission.some((permission) => hasPermission(user.permissions, permission));
    if (!roleAllowed || !permissionsAllowed || !anyAllowed) {
      return response.status(403).json({
        success: false,
        message: 'You are not authorised to access this resource.',
        error: { code: 'FORBIDDEN', requestId: request.id },
      });
    }
    return next();
  };
}
