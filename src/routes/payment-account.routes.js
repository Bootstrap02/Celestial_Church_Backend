import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import {
  listAccounts,
  assignUnmatched,
  dismissUnmatched,
  listUnmatched,
  myPaymentAccounts,
  provisionMissingAccounts,
  provisionVirtualAccount,
} from '../services/paystack.service.js';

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

// Where a shepherd (or an officer, for the parishes beneath) pays. Not admin data, so only a login is needed.
router.get(
  '/my-payment-account',
  authorize({ permissions: ['self:read'] }),
  send(
    (request) => myPaymentAccounts(request.user),
    200,
    'Payment account retrieved successfully.',
  ),
);
router.get(
  '/payment-accounts',
  authorize({ permissions: ['finance:read'] }),
  send(() => listAccounts(), 200, 'Payment accounts retrieved successfully.'),
);
router.get(
  '/unmatched-payments',
  authorize({ permissions: ['finance:read'] }),
  send(() => listUnmatched(), 200, 'Unmatched payments retrieved successfully.'),
);
router.post(
  '/unmatched-payments/:id/assign',
  authorize({ permissions: ['finance:approve'] }),
  send(
    (request) => assignUnmatched(request.params.id, request.body ?? {}, request.user),
    200,
    'Payment placed.',
  ),
);
router.post(
  '/unmatched-payments/:id/dismiss',
  authorize({ permissions: ['finance:approve'] }),
  send(
    (request) => dismissUnmatched(request.params.id, request.body ?? {}, request.user),
    200,
    'Payment set aside.',
  ),
);
router.post(
  '/payment-accounts/provision-missing',
  authorize({ permissions: ['account:provision'] }),
  send((request) => provisionMissingAccounts(request.user), 200, 'Accounts created.'),
);
router.post(
  '/payment-accounts/:parishId',
  authorize({ permissions: ['account:provision'] }),
  send(
    (request) =>
      provisionVirtualAccount(request.params.parishId, request.user).then((account) => ({
        account,
      })),
    201,
    'Account created.',
  ),
);

export default router;
