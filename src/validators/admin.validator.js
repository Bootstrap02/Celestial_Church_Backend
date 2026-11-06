import { z } from 'zod';

const optionalEmail = z.union([z.string().trim().email(), z.literal('')]).optional();
const optionalDate = z.preprocess(
  (value) => (value === '' || value === null ? null : value),
  z.coerce.date().nullable(),
);

export const personSchema = z
  .object({
    firstName: z.string().trim().min(1).max(80),
    lastName: z.string().trim().min(1).max(80),
    middleName: z.string().trim().max(80).optional(),
    email: optionalEmail,
    phone: z.string().trim().max(40).optional(),
    gender: z.enum(['male', 'female', 'other', 'prefer-not-to-say']).optional(),
    dateOfBirth: optionalDate.optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
  })
  .strict();

export const personUpdateSchema = personSchema.partial();

export const shepherdSchema = z
  .object({
    personId: z.string().regex(/^[a-f\d]{24}$/i),
    shepherdNumber: z.string().trim().min(1).max(40),
    appointment: z
      .enum(['member', 'assistant', 'priest', 'superintendent', 'regional-head'])
      .optional(),
    currentParish: z.string().trim().max(160).optional(),
    status: z.enum(['active', 'transfer', 'retired', 'suspended']).optional(),
  })
  .strict();

export const shepherdUpdateSchema = shepherdSchema
  .omit({ personId: true, shepherdNumber: true })
  .partial();

export const userAccountSchema = z
  .object({
    personId: z.string().regex(/^[a-f\d]{24}$/i),
    email: z.string().trim().email(),
    password: z.string().min(8).max(128),
    role: z.enum([
      'parish-priest',
      'finance-officer',
      'superintendent',
      'general-superintendent',
      'regional-head',
      'central-admin',
    ]),
  })
  .strict();

export const userAccountUpdateSchema = z
  .object({
    email: z.string().trim().email().optional(),
    password: z.string().min(8).max(128).optional(),
    role: userAccountSchema.shape.role.optional(),
    status: z.enum(['active', 'inactive', 'suspended']).optional(),
  })
  .strict();

export const directoryQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.string().trim().max(40).optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(25),
  })
  .strip();
