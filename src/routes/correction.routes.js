import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  correctionQuerySchema,
  correctionSchema,
  decisionSchema,
} from '../validators/admin.validator.js';
import {
  decideCorrection,
  listCorrections,
  submitCorrection,
} from '../services/correction.service.js';

const router = Router();
router.use(authenticate);

const send =
  (handler, status = 200, message = 'Done.') =>
  async (request, response, next) => {
    try {
      return response.status(status).json({ success: true, message, data: await handler(request) });
    } catch (error) {
      return next(error);
    }
  };

const anyOf =
  (...permissions) =>
  (request, response, next) => {
    const granted = request.user?.permissions ?? [];
    if (permissions.some((permission) => granted.includes('*') || granted.includes(permission)))
      return next();
    return response.status(403).json({
      success: false,
      message: 'You are not authorised to access this resource.',
      error: { code: 'FORBIDDEN', requestId: request.id },
    });
  };

// People with only `correction:request` see their own requests; the Accountant General and financial admins see all.
router.get(
  '/',
  anyOf('correction:request', 'correction:view', 'correction:approve', 'correction:apply'),
  validateRequest(correctionQuerySchema, 'query'),
  send(
    (request) => listCorrections(request.user, request.validatedQuery),
    200,
    'Correction requests retrieved successfully.',
  ),
);
router.post(
  '/',
  authorize({ permissions: ['correction:request'] }),
  validateRequest(correctionSchema),
  send(
    (request) =>
      submitCorrection(request.body, request.user).then((correction) => ({ correction })),
    201,
    'Correction requested. It now waits for the Accountant General.',
  ),
);

// The permission each action needs depends on the stage, and is checked in the service.
for (const action of ['approve', 'reject', 'apply', 'cancel']) {
  router.post(
    `/:id/${action}`,
    validateRequest(decisionSchema),
    send(
      (request) =>
        decideCorrection(request.params.id, action, request.body, request.user).then(
          (correction) => ({ correction }),
        ),
      200,
      'Done.',
    ),
  );
}

export default router;
