import pino from 'pino';
import { env } from './env.js';

let logger;

export function createLogger() {
  logger ??= pino({
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.authorization',
        '*.cookie',
        '*.password',
        '*.token',
        '*.secret',
        '*.api_key',
        '*.api_secret',
      ],
      censor: '[REDACTED]',
    },
  });
  return logger;
}
