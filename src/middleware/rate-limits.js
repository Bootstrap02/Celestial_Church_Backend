import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const baseOptions = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Automated tests make many calls from one address.
  skip: () => env.NODE_ENV === 'test',
};

/** General limit for every API route. */
export const apiLimiter = rateLimit({
  ...baseOptions,
  windowMs: 15 * 60 * 1000,
  limit: 300,
});

/**
 * Strict limit for sign-in, refresh, and password-reset routes, where guessing happens.
 * Counted per IP address; behind Render this relies on `trust proxy` being set correctly.
 */
export const authLimiter = rateLimit({
  ...baseOptions,
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: 'Too many attempts. Please wait a few minutes and try again.',
    error: { code: 'RATE_LIMITED' },
  },
});
