import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import {
  createLevy,
  decideLevy,
  decidePayment,
  finishLevy,
  levyOptions,
  listLevies,
  submitPayment,
} from '../services/levy.service.js';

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

// Who may do what is decided by the person's post (regional head, general superintendent, the parish's shepherd), checked in the service.
router.get(
  '/options',
  authorize({ permissions: ['self:read'] }),
  send((request) => levyOptions(request.user), 200, 'Options retrieved successfully.'),
);
router.get(
  '/',
  authorize({ permissions: ['self:read'] }),
  send((request) => listLevies(request.user), 200, 'Called payments retrieved successfully.'),
);
router.post(
  '/',
  authorize({ permissions: ['levy:create'] }),
  send(
    (request) => createLevy(request.body, request.user).then((levy) => ({ levy })),
    201,
    'Payment called.',
  ),
);
router.post(
  '/:id/approve',
  authorize({ permissions: ['levy:create'] }),
  send(
    (request) =>
      decideLevy(
        request.params.id,
        { decision: 'approve', note: request.body?.note },
        request.user,
      ).then((levy) => ({ levy })),
    200,
    'Call approved and sent to the parishes.',
  ),
);
router.post(
  '/:id/decline',
  authorize({ permissions: ['levy:create'] }),
  send(
    (request) =>
      decideLevy(
        request.params.id,
        { decision: 'decline', note: request.body?.note },
        request.user,
      ).then((levy) => ({ levy })),
    200,
    'Call declined.',
  ),
);
router.post(
  '/:id/close',
  authorize({ permissions: ['levy:create'] }),
  send(
    (request) => finishLevy(request.params.id, 'close', request.user).then((levy) => ({ levy })),
    200,
    'Call closed.',
  ),
);
router.post(
  '/:id/cancel',
  authorize({ permissions: ['levy:create'] }),
  send(
    (request) => finishLevy(request.params.id, 'cancel', request.user).then((levy) => ({ levy })),
    200,
    'Call withdrawn.',
  ),
);
router.post(
  '/:id/entries/:parishId/submit',
  authorize({ permissions: ['self:read'] }),
  send(
    (request) =>
      submitPayment(
        request.params.id,
        request.params.parishId,
        request.body ?? {},
        request.user,
      ).then((levy) => ({ levy })),
    200,
    'Payment reported. The caller will confirm it.',
  ),
);
for (const action of ['confirm', 'decline', 'record']) {
  router.post(
    `/:id/entries/:parishId/${action}`,
    // The caller confirms a called payment; a finance admin or the Pastor confirms the standing ones (checked in the service).
    authorize({ permissions: ['self:read'] }),
    send(
      (request) =>
        decidePayment(
          request.params.id,
          request.params.parishId,
          { action, note: request.body?.note },
          request.user,
        ).then((levy) => ({ levy })),
      200,
      'Done.',
    ),
  );
}

export default router;
