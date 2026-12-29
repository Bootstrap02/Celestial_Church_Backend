import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import { decisionSchema, payoutPrepareSchema } from '../validators/admin.validator.js';
import {
  bankLetterPdf,
  bankListSummary,
  bankListXlsx,
  confirmBankAccount,
  confirmBankPayment,
  decidePayout,
  getSchedule,
  listPayouts,
  markSentToBank,
  preparePayout,
} from '../services/payout.service.js';
import { scheduleFromEnv } from '../services/payout-scheduler.service.js';
import { XLSX_MIME } from '../services/xlsx-writer.js';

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
  send(() => getSchedule({ config: scheduleFromEnv() }), 200, 'Payout timetable retrieved successfully.'),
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
// The three approvals, in order: Accountant General, Director of Admin, Pastor. The service checks
// that the person holds the permission for the step the list is waiting at. Approving moves no money.
const anyApprover = authorize({
  anyPermission: ['payout:approve', 'payout:approve-director', 'payout:approve-pastor'],
});
router.post(
  '/:id/approve',
  anyApprover,
  validateRequest(decisionSchema),
  send(
    (request) =>
      decidePayout(request.params.id, { decision: 'approve', note: request.body.note }, request.user).then(
        (payout) => ({ payout }),
      ),
    200,
    'Approval recorded.',
  ),
);
router.post(
  '/:id/reject',
  anyApprover,
  validateRequest(decisionSchema),
  send(
    (request) =>
      decidePayout(request.params.id, { decision: 'reject', note: request.body.note }, request.user).then(
        (payout) => ({ payout }),
      ),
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

// The bank leg. Only after the third approval.
router.get(
  '/:id/bank-list',
  authorize({ permissions: ['payout:send'] }),
  send((request) => bankListSummary(request.params.id), 200, 'Bank list retrieved successfully.'),
);
const download = (build, type, extension) => async (request, response, next) => {
  try {
    const { period, bytes } = await build(request.params.id);
    response.set({
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="bank-payment-${period}.${extension}"`,
      'Cache-Control': 'no-store',
    });
    return response.send(Buffer.from(bytes));
  } catch (error) {
    return next(error);
  }
};
router.get('/:id/bank-letter.pdf', authorize({ permissions: ['payout:send'] }), download(bankLetterPdf, 'application/pdf', 'pdf'));
router.get('/:id/bank-list.xlsx', authorize({ permissions: ['payout:send'] }), download(bankListXlsx, XLSX_MIME, 'xlsx'));
router.post(
  '/:id/sent-to-bank',
  authorize({ permissions: ['payout:send'] }),
  send(
    (request) => markSentToBank(request.params.id, request.body, request.user).then((payout) => ({ payout })),
    200,
    'Marked as sent to the bank.',
  ),
);
router.post(
  '/:id/bank-confirm',
  authorize({ permissions: ['payout:send'] }),
  send(
    (request) => confirmBankPayment(request.params.id, request.body, request.user).then((payout) => ({ payout })),
    200,
    'Bank payment recorded.',
  ),
);

export default router;
