import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  decisionSchema,
  earningsQuerySchema,
  paymentQuerySchema,
  paymentSchema,
  reversalSchema,
  ruleSchema,
} from '../validators/admin.validator.js';
import {
  decideRule,
  getInvoice,
  listArrears,
  listParishesForPayment,
  listPayments,
  listRules,
  myEarnings,
  proposeRule,
  recordPayment,
  reversePayment,
} from '../services/finance.service.js';
import { hasPermission } from '../services/role-permissions.js';
import { monthlyReport, monthlyReportXlsx } from '../services/report.service.js';
import { XLSX_MIME } from '../services/xlsx-writer.js';
import {
  parishRecord,
  parishRecordXlsx,
  searchParishRecords,
} from '../services/parish-record.service.js';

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

// Finance staff (finance:read) or field officers (payment:read). The service narrows the result.
function canSeePayments(request, response, next) {
  const { permissions } = request.user;
  if (hasPermission(permissions, 'finance:read') || hasPermission(permissions, 'payment:read'))
    return next();
  return response.status(403).json({
    success: false,
    message: 'You are not authorised to access this resource.',
    error: { code: 'FORBIDDEN', requestId: request.id },
  });
}

// Rules
router.get(
  '/rules',
  authorize({ permissions: ['rule:read'] }),
  send(async () => ({ items: await listRules() }), 200, 'Rules retrieved successfully.'),
);
router.post(
  '/rules',
  authorize({ permissions: ['rule:propose'] }),
  validateRequest(ruleSchema),
  send(
    (request) => proposeRule(request.body, request.user).then((rule) => ({ rule })),
    201,
    'Rule submitted.',
  ),
);
router.post(
  '/rules/:id/approve',
  authorize({ permissions: ['finance:approve'] }),
  validateRequest(decisionSchema),
  send(
    (request) =>
      decideRule(
        request.params.id,
        { decision: 'approve', note: request.body.note },
        request.user,
      ).then((rule) => ({ rule })),
    200,
    'Rule approved.',
  ),
);
router.post(
  '/rules/:id/reject',
  authorize({ permissions: ['finance:approve'] }),
  validateRequest(decisionSchema),
  send(
    (request) =>
      decideRule(
        request.params.id,
        { decision: 'reject', note: request.body.note },
        request.user,
      ).then((rule) => ({ rule })),
    200,
    'Rule rejected.',
  ),
);

// Payments
router.get(
  '/parishes',
  authorize({ permissions: ['payment:write'] }),
  send(
    async () => ({ items: await listParishesForPayment() }),
    200,
    'Parishes retrieved successfully.',
  ),
);
router.get(
  '/payments',
  canSeePayments,
  validateRequest(paymentQuerySchema, 'query'),
  send(
    (request) => listPayments(request.user, request.validatedQuery),
    200,
    'Payments retrieved successfully.',
  ),
);
router.post(
  '/payments',
  authorize({ permissions: ['payment:write'] }),
  validateRequest(paymentSchema),
  send(
    (request) => recordPayment(request.body, request.user).then((payment) => ({ payment })),
    201,
    'Payment recorded.',
  ),
);
router.post(
  '/payments/:id/reverse',
  authorize({ permissions: ['finance:edit'] }),
  validateRequest(reversalSchema),
  send(
    (request) =>
      reversePayment(request.params.id, request.body, request.user).then((payment) => ({
        payment,
      })),
    201,
    'Payment reversed.',
  ),
);

// What is owed: a parish's invoice, and every parish with unpaid months (within the viewer's reach).
router.get(
  '/arrears',
  canSeePayments,
  send((request) => listArrears(request.user), 200, 'Arrears retrieved successfully.'),
);
router.get(
  '/parishes/:id/invoice',
  canSeePayments,
  send(
    (request) => getInvoice(request.params.id, request.user).then((invoice) => ({ invoice })),
    200,
    'Invoice retrieved successfully.',
  ),
);

// Earnings (officers who earn: archdiocese and above)
router.get(
  '/earnings/me',
  authorize({ permissions: ['earning:read'] }),
  validateRequest(earningsQuerySchema, 'query'),
  send(
    (request) => myEarnings(request.user, request.validatedQuery),
    200,
    'Earnings retrieved successfully.',
  ),
);

// Monthly report, BY REGION (every region in one sheet). Money counts in the month it arrived.
router.get(
  '/reports/monthly',
  authorize({ permissions: ['finance:read'] }),
  send((request) => monthlyReport(request.query.period), 200, 'Report retrieved successfully.'),
);
// One parish's whole financial record, found by the shepherd's name or the parish name.
router.get(
  '/parishes/search',
  authorize({ permissions: ['finance:read'] }),
  send((request) => searchParishRecords(request.query.q), 200, 'Parishes found.'),
);
router.get(
  '/parishes/:id/record',
  authorize({ permissions: ['finance:read'] }),
  send((request) => parishRecord(request.params.id), 200, 'Parish record retrieved successfully.'),
);
router.get(
  '/parishes/:id/record.xlsx',
  authorize({ permissions: ['finance:read'] }),
  async (request, response, next) => {
    try {
      const file = await parishRecordXlsx(request.params.id);
      response.setHeader('Content-Type', XLSX_MIME);
      response.setHeader('Content-Disposition', 'attachment; filename="parish-record.xlsx"');
      return response.send(file);
    } catch (error) {
      return next(error);
    }
  },
);
router.get(
  '/reports/monthly.xlsx',
  authorize({ permissions: ['finance:read'] }),
  async (request, response, next) => {
    try {
      const file = await monthlyReportXlsx(request.query.period);
      response.setHeader('Content-Type', XLSX_MIME);
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="monthly-report-${request.query.period}.xlsx"`,
      );
      return response.send(file);
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
