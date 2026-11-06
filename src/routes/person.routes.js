import { Router } from 'express';
import { authorize } from '../middleware/authorize.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  directoryQuerySchema,
  personSchema,
  personUpdateSchema,
} from '../validators/admin.validator.js';
import {
  archivePersonController,
  createPersonController,
  getPersonController,
  listPeopleController,
  updatePersonController,
} from '../controllers/person.controller.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  authorize({ permissions: ['person:read'] }),
  validateRequest(directoryQuerySchema, 'query'),
  listPeopleController,
);
router.post(
  '/',
  authorize({ roles: ['central-admin'], permissions: ['person:write'] }),
  validateRequest(personSchema),
  createPersonController,
);
router.get('/:id', authorize({ permissions: ['person:read'] }), getPersonController);
router.patch(
  '/:id',
  authorize({ roles: ['central-admin'], permissions: ['person:write'] }),
  validateRequest(personUpdateSchema),
  updatePersonController,
);
router.delete(
  '/:id',
  authorize({ roles: ['central-admin'], permissions: ['person:write'] }),
  archivePersonController,
);

export default router;
