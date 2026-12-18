import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import { decisionSchema, payoutPrepareSchema } from '../validators/admin.validator.js';
import { decidePayout, listPayouts, preparePayout } from '../services/payout.service.js';
import {
  confirmBankAccount,
  getPayoutBalance,
  getTransfers,
  listProblems,
  retryTransfer,
  startSending,
} from '../services/payout-send.service.js';
import { getSchedule } from '../services/payout.service.js';
import { scheduleFromEnv } from '../services/payout-scheduler.service.js';
import { env } from '../config/env.js';

const router = Router();
router.use(authenticate);

const send =
  (handler, status = 200, message = 'Done.') =>
  async (request, response, next) => {
    try {
      return response.status(status).json({ success: true, message, data: await handler(request) });
    } catch (error) {
      return next(error);
    }
  };

router.get(
  '/schedule',
  authorize({ permissions: ['payout:read'] }),
  send(
    () =>
      getSchedule({
        config: scheduleFromEnv(),
        mode: env.PAYSTACK_MODE,
        sendingEnabled: env.SCHEDULER_ENABLED && env.PAYSTACK_PAYOUTS_ENABLED,
      }),
    200,
    'Payout timetable retrieved successfully.',
  ),
);
router.get(
  '/balance',
  authorize({ permissions: ['payout:read'] }),
  send(() => getPayoutBalance(), 200, 'Paystack balance retrieved successfully.'),
);
router.get(
  '/problems',
  authorize({ permissions: ['payout:read'] }),
  send(
    (request) => listProblems({ period: request.query.period }),
    200,
    'Transfers needing attention retrieved successfully.',
  ),
);
router.post(
  '/transfers/:id/retry',
  authorize({ permissions: ['payout:send'] }),
  send((request) => retryTransfer(request.params.id, request.user), 200, 'Transfer sent again.'),
);
router.get(
  '/',
  authorize({ permissions: ['payout:read'] }),
  send(async () => ({ items: await listPayouts() }), 200, 'Payouts retrieved successfully.'),
);
router.post(
  '/',
  authorize({ permissions: ['payout:prepare'] }),
  validateRequest(payoutPrepareSchema),
  send(
    (request) => preparePayout(request.body, request.user).then((payout) => ({ payout })),
    201,
    'Payout list prepared. It now waits for the Accountant General.',
  ),
);
// Only the Accountant General (and the Pastor). Approving does NOT send money.
router.post(
  '/:id/approve',
  authorize({ permissions: ['payout:approve'] }),
  validateRequest(decisionSchema),
  send(
    (request) =>
      decidePayout(
        request.params.id,
        { decision: 'approve', note: request.body.note },
        request.user,
      ).then((payout) => ({ payout })),
    200,
    'Payout approved.',
  ),
);
router.post(
  '/:id/reject',
  authorize({ permissions: ['payout:approve'] }),
  validateRequest(decisionSchema),
  send(
    (request) =>
      decidePayout(
        request.params.id,
        { decision: 'reject', note: request.body.note },
        request.user,
      ).then((payout) => ({ payout })),
    200,
    'Payout rejected.',
  ),
);

// Bank details are checked by the Accountant General before the first payout to that person.
router.post(
  '/bank-accounts/:personId/confirm',
  authorize({ permissions: ['payout:approve'] }),
  send(
    (request) => confirmBankAccount(request.params.personId, request.user),
    200,
    'Bank details confirmed.',
  ),
);
router.get(
  '/:id/transfers',
  authorize({ permissions: ['payout:read'] }),
  send((request) => getTransfers(request.params.id), 200, 'Transfers retrieved successfully.'),
);
// "Send now": starts (or continues) sending an APPROVED list, 100 people a minute. Refused unless approved.
router.post(
  '/:id/send',
  authorize({ permissions: ['payout:send'] }),
  send((request) => startSending(request.params.id), 200, 'Sending started.'),
);

export default router;
