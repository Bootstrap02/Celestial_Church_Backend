import { Resend } from 'resend';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';

const logger = createLogger();
const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

export function getEmailProviderStatus() {
  return resend && env.RESEND_FROM_EMAIL ? 'enabled' : 'mock';
}

export async function sendEmail({ to, subject, html }) {
  if (!resend || !env.RESEND_FROM_EMAIL) {
    logger.info(
      { recipientCount: Array.isArray(to) ? to.length : 1, subject },
      'Mock email accepted; no email sent',
    );
    return { simulated: true, accepted: true, message: 'Mock email accepted; no email was sent.' };
  }
  return resend.emails.send({ from: env.RESEND_FROM_EMAIL, to, subject, html });
}

export { emailTemplates } from './templates.js';
