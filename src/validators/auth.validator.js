import { z } from 'zod';

const password = z.string().min(8, 'Password must be at least 8 characters.').max(128);

export const loginSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address.'),
    password: z.string().min(1, 'Password is required.').max(128),
  })
  .strict();

export const refreshSchema = z.object({ refreshToken: z.string().min(1).max(4096) }).strict();

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(1).max(4096).optional(),
    allDevices: z.boolean().optional(),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: password,
  })
  .strict();
