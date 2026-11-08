import { z } from 'zod';
import { USER_ACCOUNT_ROLES } from '../services/role-permissions.js';

const optionalEmail = z.union([z.string().trim().email(), z.literal('')]).optional();
const optionalDate = z.preprocess(
  (value) => (value === '' || value === null ? null : value),
  z.coerce.date().nullable(),
);

// Temporary list; replaced by the Appointment model linked to organisation units.
const SHEPHERD_APPOINTMENTS = [
  'member',
  'assistant',
  'priest',
  'archdiocese',
  'superintendent',
  'general-superintendent',
  'regional-head',
];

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
    bankAccount: z
      .object({
        accountNumber: z.string().trim().max(20),
        bankCode: z.string().trim().max(10),
        bankName: z.string().trim().max(100).optional(),
        accountName: z.string().trim().max(100),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export const personUpdateSchema = personSchema.partial();

export const shepherdSchema = z
  .object({
    personId: z.string().regex(/^[a-f\d]{24}$/i),
    shepherdNumber: z.string().trim().min(1).max(40),
    appointment: z.enum(SHEPHERD_APPOINTMENTS).optional(),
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
    role: z.enum(USER_ACCOUNT_ROLES).optional(),
    roles: z.array(z.enum(USER_ACCOUNT_ROLES)).min(1).max(5).optional(),
  })
  .strict();

export const userAccountUpdateSchema = z
  .object({
    email: z.string().trim().email().optional(),
    password: z.string().min(8).max(128).optional(),
    role: userAccountSchema.shape.role,
    roles: userAccountSchema.shape.roles,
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

export const changeRequestSchema = z.object({
  resource: z.enum([
    'person',
    'shepherd',
    'user-account',
    'organisation-unit',
    'financial-record',
    'financial-rule',
  ]),
  resourceId: z.string().trim().min(1).max(64),
  action: z.enum(['update', 'delete']),
  payload: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().trim().min(1).max(1000),
});

export const decisionSchema = z.object({
  note: z.string().trim().max(1000).optional().default(''),
});

export const changeRequestQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});

import { UNIT_TYPES } from '../services/hierarchy.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

export const unitSchema = z
  .object({
    type: z.enum(UNIT_TYPES),
    name: z.string().trim().min(1).max(150),
    code: z.string().trim().min(1).max(30),
    parentId: objectId.nullable().optional(),
    billingStartPeriod: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .strict();

export const unitUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),
    code: z.string().trim().min(1).max(30).optional(),
    parentId: objectId.nullable().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict();

export const unitQuerySchema = z.object({
  type: z.enum(UNIT_TYPES).optional(),
  parentId: objectId.optional(),
  q: z.string().trim().max(100).optional().default(''),
});

export const appointSchema = z
  .object({ unitId: objectId, personId: objectId, startDate: z.coerce.date().optional() })
  .strict();

export const endAppointmentSchema = z.object({ endDate: z.coerce.date().optional() }).strict();

export const ruleSchema = z
  .object({
    effectiveFrom: z.coerce.date(),
    submissionRateBp: z.number().int().min(1).max(10000),
    rounding: z.enum(['half-up', 'half-even', 'down', 'up']).default('half-up'),
    levels: z
      .array(z.object({ key: z.string(), rateBp: z.number().int().min(0).max(10000) }).strict())
      .length(4),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

export const paymentSchema = z
  .object({
    parishId: objectId,
    amountKobo: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    paidAt: z.coerce.date(),
    coversPeriod: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
    reference: z.string().trim().min(1).max(100).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

export const payoutPrepareSchema = z
  .object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
  .strict();

export const reversalSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export const paymentQuerySchema = z.object({
  period: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  parishId: objectId.optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});

export const earningsQuerySchema = z.object({
  period: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
});

export const correctionSchema = z
  .object({
    paymentId: objectId,
    kind: z.enum(['amend', 'void']),
    changes: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

export const correctionQuerySchema = z.object({
  status: z
    .enum(['review', 'escalated', 'applied', 'rejected', 'cancelled', 'apply-failed'])
    .optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});
