import { z } from 'zod';
import { paystackConfigProblems } from '../integrations/paystack/guards.js';
import { validateSchedule } from '../services/payout-schedule.js';

const booleanFlag = z
  .string()
  .default('false')
  .transform((value) => value === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    APP_NAME: z.string().default('Church Management Platform API'),
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    // Number of reverse proxies in front of the API (Render = 1). Leave empty to use the
    // safe default: 1 in production, 0 everywhere else.
    TRUST_PROXY: z.string().default(''),
    MONGODB_URI: z.string().default(''),
    JWT_ACCESS_SECRET: z.string().default(''),
    JWT_REFRESH_SECRET: z.string().default(''),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    MAX_ACTIVE_SESSIONS: z.coerce.number().int().min(1).max(20).default(5),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(15),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().min(1).default(15),
    REDIS_URL: z.string().default(''),
    RESEND_API_KEY: z.string().default(''),
    RESEND_FROM_EMAIL: z.string().default(''),
    CLOUDINARY_URL: z.string().default(''),
    CLOUDINARY_CLOUD_NAME: z.string().default(''),
    CLOUDINARY_API_KEY: z.string().default(''),
    CLOUDINARY_API_SECRET: z.string().default(''),
    PAYSTACK_PUBLIC_KEY: z.string().default(''),
    PAYSTACK_SECRET_KEY: z.string().default(''),
    PAYSTACK_WEBHOOK_SECRET: z.string().default(''),
    PAYSTACK_BASE_URL: z.string().url().default('https://api.paystack.co'),
    // mock: nothing leaves this server. test: real Paystack API with TEST keys (no real money). live: blocked unless PAYSTACK_ALLOW_LIVE=true.
    PAYSTACK_MODE: z.enum(['mock', 'test', 'live']).default('mock'),
    PAYSTACK_ALLOW_LIVE: booleanFlag,
    // Sending payouts (transfers) is off until this is true.
    PAYSTACK_PAYOUTS_ENABLED: booleanFlag,
    // Dedicated account bank. 'test-bank' works in test mode; use 'wema-bank' or 'titan-paystack' live.
    PAYSTACK_PREFERRED_BANK: z.string().default('test-bank'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SENTRY_DSN: z.string().default(''),
    WORKERS_ENABLED: booleanFlag,
    // Monthly payout timetable (Nigerian time). The scheduler only ever sends a list the Accountant General approved.
    SCHEDULER_ENABLED: booleanFlag,
    CRON_SECRET: z.string().default(''),
    PAYOUT_PREPARE_DAY: z.coerce.number().int().default(1),
    PAYOUT_AUDIT_FROM_DAY: z.coerce.number().int().default(6),
    PAYOUT_AUDIT_TO_DAY: z.coerce.number().int().default(7),
    PAYOUT_DAY: z.coerce.number().int().default(15),
    PAYOUT_HOUR: z.coerce.number().int().default(15),
    PAYOUT_BATCH_SIZE: z.coerce.number().int().default(100),
    PAYOUT_BATCH_INTERVAL_SECONDS: z.coerce.number().int().default(60),
  })
  .superRefine((value, context) => {
    // Paystack safety applies everywhere, not just production: a risky combination never starts.
    for (const message of paystackConfigProblems({
      mode: value.PAYSTACK_MODE,
      secretKey: value.PAYSTACK_SECRET_KEY,
      publicKey: value.PAYSTACK_PUBLIC_KEY,
      allowLive: value.PAYSTACK_ALLOW_LIVE,
      payoutsEnabled: value.PAYSTACK_PAYOUTS_ENABLED,
    })) {
      context.addIssue({ code: 'custom', path: ['PAYSTACK_MODE'], message });
    }
    try {
      validateSchedule({
        prepareDay: value.PAYOUT_PREPARE_DAY,
        auditFromDay: value.PAYOUT_AUDIT_FROM_DAY,
        auditToDay: value.PAYOUT_AUDIT_TO_DAY,
        payoutDay: value.PAYOUT_DAY,
        payoutHour: value.PAYOUT_HOUR,
        batchSize: value.PAYOUT_BATCH_SIZE,
        intervalSeconds: value.PAYOUT_BATCH_INTERVAL_SECONDS,
      });
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['PAYOUT_DAY'], message: error.message });
    }
    if (
      value.SCHEDULER_ENABLED &&
      value.NODE_ENV === 'production' &&
      value.CRON_SECRET &&
      value.CRON_SECRET.length < 24
    ) {
      context.addIssue({
        code: 'custom',
        path: ['CRON_SECRET'],
        message: 'must be at least 24 characters.',
      });
    }
    if (value.NODE_ENV !== 'production') return;

    const problem = (path, message) => context.addIssue({ code: 'custom', path: [path], message });
    const isLocal = (url) => /localhost|127\.0\.0\.1/i.test(url);

    if (!value.MONGODB_URI) problem('MONGODB_URI', 'is required in production.');
    if (value.JWT_ACCESS_SECRET.length < 32)
      problem('JWT_ACCESS_SECRET', 'must be at least 32 characters in production.');
    if (value.JWT_REFRESH_SECRET.length < 32)
      problem('JWT_REFRESH_SECRET', 'must be at least 32 characters in production.');
    if (value.JWT_ACCESS_SECRET && value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET)
      problem('JWT_REFRESH_SECRET', 'must differ from JWT_ACCESS_SECRET.');
    if (isLocal(value.CORS_ORIGIN))
      problem('CORS_ORIGIN', 'must list the deployed frontend origin, not localhost.');
    if (isLocal(value.FRONTEND_URL)) problem('FRONTEND_URL', 'must be the deployed frontend URL.');
  });

const parsedEnv = envSchema.safeParse(process.env);
if (!parsedEnv.success) {
  throw new Error(`Invalid environment configuration: ${parsedEnv.error.message}`);
}

const data = parsedEnv.data;
const trustProxy =
  data.TRUST_PROXY === '' ? (data.NODE_ENV === 'production' ? 1 : 0) : Number(data.TRUST_PROXY);

if (!Number.isInteger(trustProxy) || trustProxy < 0) {
  throw new Error('Invalid environment configuration: TRUST_PROXY must be a non-negative integer.');
}

export const env = {
  ...data,
  TRUST_PROXY: trustProxy,
  CORS_ORIGINS: data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};
