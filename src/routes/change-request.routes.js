import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  changeRequestQuerySchema,
  changeRequestSchema,
  decisionSchema,
} from '../validators/admin.validator.js';
import {
  cancelChangeRequest,
  createChangeRequest,
  decideChangeRequest,
  listChangeRequests,
} from '../services/change-request.service.js';
import { hasPermission } from '../services/role-permissions.js';

const router = Router();
router.use(authenticate);

// Only people who can ask for, or decide, a change may use these routes at all.
function requireChangeAccess(request, response, next) {
  const allowed = ['change:request', 'change:approve', 'finance:request-change', 'finance:approve'];
  if (allowed.some((permission) => hasPermission(request.user.permissions, permission)))
    return next();
  return response.status(403).json({
    success: false,
    message: 'You are not authorised to access this resource.',
    error: { code: 'FORBIDDEN', requestId: request.id },
  });
}
router.use(requireChangeAccess);

const wrap =
  (handler, status = 200, message = 'Done.') =>
  async (request, response, next) => {
    try {
      const data = await handler(request);
      return response.status(status).json({ success: true, message, data });
    } catch (error) {
      return next(error);
    }
  };

router.get(
  '/',
  validateRequest(changeRequestQuerySchema, 'query'),
  wrap(
    (request) => listChangeRequests(request.user, request.validatedQuery),
    200,
    'Change requests retrieved successfully.',
  ),
);
router.post(
  '/',
  validateRequest(changeRequestSchema),
  wrap(
    (request) =>
      createChangeRequest(request.body, request.user).then((item) => ({ request: item })),
    201,
    'Change request submitted for approval.',
  ),
);
router.post(
  '/:id/approve',
  validateRequest(decisionSchema),
  wrap(
    (request) =>
      decideChangeRequest(
        request.params.id,
        { decision: 'approve', note: request.body.note },
        request.user,
      ).then((item) => ({ request: item })),
    200,
    'Change request approved.',
  ),
);
router.post(
  '/:id/reject',
  validateRequest(decisionSchema),
  wrap(
    (request) =>
      decideChangeRequest(
        request.params.id,
        { decision: 'reject', note: request.body.note },
        request.user,
      ).then((item) => ({ request: item })),
    200,
    'Change request rejected.',
  ),
);
router.post(
  '/:id/cancel',
  wrap(
    (request) =>
      cancelChangeRequest(request.params.id, request.user).then((item) => ({ request: item })),
    200,
    'Change request cancelled.',
  ),
);

export default router;
