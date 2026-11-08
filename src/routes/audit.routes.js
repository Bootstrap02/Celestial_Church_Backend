import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validate-request.js';
import { listAudit } from '../services/audit.service.js';
import { readableDomains } from '../services/audit-classify.js';
import { listAuthEvents } from '../services/auth-event.service.js';
import { hasPermission } from '../services/role-permissions.js';

const router = Router();
router.use(authenticate);

const querySchema = z.object({
  domain: z.enum(['user', 'finance']).optional(),
  resource: z.string().trim().max(40).optional(),
  resourceId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

router.get('/', validateRequest(querySchema, 'query'), async (request, response, next) => {
  try {
    if (readableDomains(request.user.permissions).length === 0) {
      return response.status(403).json({
        success: false,
        message: 'You are not authorised to access this resource.',
        error: { code: 'FORBIDDEN', requestId: request.id },
      });
    }
    const data = await listAudit(request.user, request.validatedQuery);
    return response
      .status(200)
      .json({ success: true, message: 'Audit log retrieved successfully.', data });
  } catch (error) {
    return next(error);
  }
});

// Failed sign-ins and password resets. Same people who read the user audit log.
const signInQuery = z.object({
  type: z
    .enum([
      'login-failed',
      'login-blocked',
      'reset-requested',
      'reset-code-wrong',
      'reset-code-locked',
      'reset-completed',
      'password-changed',
    ])
    .optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});
router.get('/sign-ins', validateRequest(signInQuery, 'query'), async (request, response, next) => {
  try {
    if (!hasPermission(request.user.permissions, 'audit:read:user')) {
      return response.status(403).json({
        success: false,
        message: 'You are not authorised to access this resource.',
        error: { code: 'FORBIDDEN', requestId: request.id },
      });
    }
    const data = await listAuthEvents(request.validatedQuery);
    return response
      .status(200)
      .json({ success: true, message: 'Sign-in activity retrieved successfully.', data });
  } catch (error) {
    return next(error);
  }
});

export default router;
