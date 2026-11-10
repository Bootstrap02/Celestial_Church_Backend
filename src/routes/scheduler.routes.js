import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { tick } from '../services/payout-scheduler.service.js';

const router = Router();

const matches = (given) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(env.CRON_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
};

// For an outside timer (e.g. cron-job.org, once a minute) so a sleeping host still runs the timetable.
// Off unless CRON_SECRET is set. It only runs the same tick, which itself refuses anything not approved.
router.post('/tick', async (request, response, next) => {
  try {
    if (!env.CRON_SECRET || !matches(request.get('x-cron-secret')))
      return response.status(401).json({ success: false, message: 'Not allowed.' });
    return response.json({ success: true, message: 'Checked.', data: await tick() });
  } catch (error) {
    return next(error);
  }
});

export default router;
