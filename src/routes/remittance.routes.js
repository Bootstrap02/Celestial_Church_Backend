import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import {
  decideRemittance,
  listRemittances,
  remittanceOptions,
  submitRemittance,
} from '../services/remittance.service.js';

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

// Which churches a person may pay for is decided by the post he holds (checked in the service).
router.get(
  '/options',
  authorize({ permissions: ['payment:submit'] }),
  send((request) => remittanceOptions(request.user), 200, 'Options retrieved successfully.'),
);
router.get(
  '/',
  authorize({ permissions: ['self:read'] }),
  send((request) => listRemittances(request.user, request.query), 200, 'Payments retrieved successfully.'),
);
router.post(
  '/',
  authorize({ permissions: ['payment:submit'] }),
  send(
    (request) => submitRemittance(request.body, request.user).then((payment) => ({ payment })),
    201,
    'Payment sent for confirmation.',
  ),
);
router.post(
  '/:id/confirm',
  authorize({ permissions: ['payment:confirm'] }),
  send(
    (request) =>
      decideRemittance(request.params.id, { ...request.body, action: 'confirm' }, request.user).then(
        (payment) => ({ payment }),
      ),
    200,
    'Payment confirmed.',
  ),
);
router.post(
  '/:id/reject',
  authorize({ permissions: ['payment:confirm'] }),
  send(
    (request) =>
      decideRemittance(request.params.id, { ...request.body, action: 'reject' }, request.user).then(
        (payment) => ({ payment }),
      ),
    200,
    'Payment rejected.',
  ),
);

export default router;
