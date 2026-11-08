import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  appointSchema,
  endAppointmentSchema,
  unitQuerySchema,
  unitSchema,
  unitUpdateSchema,
} from '../validators/admin.validator.js';
import {
  appoint,
  createUnit,
  endAppointment,
  listAppointments,
  listUnits,
  myParishes,
  updateUnit,
} from '../services/organisation.service.js';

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

// Any signed-in officer: the parishes they may see, from their own appointments. Never admin data.
router.get(
  '/my-parishes',
  authorize({ permissions: ['self:read'] }),
  send((request) => myParishes(request.user.personId), 200, 'Parishes retrieved successfully.'),
);

router.get(
  '/units',
  authorize({ permissions: ['organisation:read'] }),
  validateRequest(unitQuerySchema, 'query'),
  send(
    (request) => listUnits(request.validatedQuery).then((items) => ({ items })),
    200,
    'Units retrieved successfully.',
  ),
);
router.post(
  '/units',
  authorize({ permissions: ['organisation:write'] }),
  validateRequest(unitSchema),
  send(
    (request) => createUnit(request.body).then((unit) => ({ unit })),
    201,
    'Unit created successfully.',
  ),
);
// Edits need approval: Super Admins and the Pastor apply directly, user admins send a change request.
router.patch(
  '/units/:id',
  authorize({ permissions: ['organisation:update'] }),
  validateRequest(unitUpdateSchema),
  send(
    (request) => updateUnit(request.params.id, request.body).then((unit) => ({ unit })),
    200,
    'Unit updated successfully.',
  ),
);
router.get(
  '/units/:id/appointments',
  authorize({ permissions: ['organisation:read'] }),
  send(
    (request) => listAppointments(request.params.id).then((items) => ({ items })),
    200,
    'Appointments retrieved successfully.',
  ),
);
router.post(
  '/appointments',
  authorize({ permissions: ['organisation:write'] }),
  validateRequest(appointSchema),
  send(
    (request) => appoint(request.body, request.user).then((appointment) => ({ appointment })),
    201,
    'Appointment recorded.',
  ),
);
router.post(
  '/appointments/:id/end',
  authorize({ permissions: ['organisation:write'] }),
  validateRequest(endAppointmentSchema),
  send(
    (request) =>
      endAppointment(request.params.id, request.body, request.user).then((appointment) => ({
        appointment,
      })),
    200,
    'Appointment ended.',
  ),
);

export default router;
