export function authorize({ roles = [], permissions = [] } = {}) {
  return (request, response, next) => {
    const user = request.user;
    if (!user) {
      return response.status(401).json({
        success: false,
        message: 'Authentication is required.',
        error: { code: 'UNAUTHENTICATED', requestId: request.id },
      });
    }

    const roleAllowed = roles.length === 0 || roles.includes(user.role);
    const grantedPermissions = new Set(user.permissions || []);
    const hasWildcardPermission = grantedPermissions.has('*');
    const permissionsAllowed = permissions.every((permission) =>
      hasWildcardPermission || grantedPermissions.has(permission),
    );
    if (!roleAllowed || !permissionsAllowed) {
      return response.status(403).json({
        success: false,
        message: 'You are not authorised to access this resource.',
        error: { code: 'FORBIDDEN', requestId: request.id },
      });
    }
    return next();
  };
}
