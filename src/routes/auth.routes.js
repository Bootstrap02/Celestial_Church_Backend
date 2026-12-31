import { Router } from 'express';
import {
  changePassword,
  getCurrentUser,
  loginUser,
  logoutUser,
  refreshUser,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authLimiter } from '../middleware/rate-limits.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
} from '../validators/auth.validator.js';

const router = Router();

// Public routes: strict per-IP limit because this is where password guessing happens.
router.post('/login', authLimiter, validateRequest(loginSchema), loginUser);
router.post('/refresh', authLimiter, validateRequest(refreshSchema), refreshUser);

// Signed-in routes.
router.post('/logout', authenticate, validateRequest(logoutSchema), logoutUser);
router.get('/me', authenticate, getCurrentUser);
router.post(
  '/change-password',
  authenticate,
  validateRequest(changePasswordSchema),
  changePassword,
);

export default router;
