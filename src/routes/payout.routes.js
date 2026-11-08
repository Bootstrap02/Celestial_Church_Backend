import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import { decisionSchema, payoutPrepareSchema } from '../validators/admin.validator.js';
import { decidePayout, listPayouts, preparePayout } from '../services/payout.service.js';
import { confirmBankAccount, getTransfers, sendPayout } from '../services/payout-send.service.js';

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
// Sends the approved list. Does nothing real unless PAYSTACK_PAYOUTS_ENABLED=true; mock mode sends nothing at all.
router.post(
  '/:id/send',
  authorize({ permissions: ['payout:send'] }),
  send(
    (request) => sendPayout(request.params.id, request.user),
    200,
    'Payout sent for processing.',
  ),
);

export default router;
