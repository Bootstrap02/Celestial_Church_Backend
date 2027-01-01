import { Router } from 'express';
import {
  changePassword,
  forgotPassword,
  getCurrentUser,
  loginUser,
  logoutUser,
  passwordHelp,
  refreshUser,
  resetPassword,
  verifyCode,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authLimiter } from '../middleware/rate-limits.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  passwordHelpSchema,
  refreshSchema,
  resetPasswordSchema,
  verifyCodeSchema,
} from '../validators/auth.validator.js';

const router = Router();

// Public routes: strict per-IP limit because this is where password guessing happens.
router.post('/login', authLimiter, validateRequest(loginSchema), loginUser);
router.post('/refresh', authLimiter, validateRequest(refreshSchema), refreshUser);

// Pastor / Director of Admin only (others get no code): the emailed-code flow.
router.post('/forgot-password', authLimiter, validateRequest(forgotPasswordSchema), forgotPassword);
router.post('/verify-reset-code', authLimiter, validateRequest(verifyCodeSchema), verifyCode);
router.post('/reset-password', authLimiter, validateRequest(resetPasswordSchema), resetPassword);
// Everyone else: ask the Pastor / Director of Admin for a new password.
router.post('/password-help', authLimiter, validateRequest(passwordHelpSchema), passwordHelp);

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
