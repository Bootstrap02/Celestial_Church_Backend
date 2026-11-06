import { Router } from 'express';
import { authorize } from '../middleware/authorize.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  directoryQuerySchema,
  shepherdSchema,
  shepherdUpdateSchema,
} from '../validators/admin.validator.js';
import {
  createShepherdController,
  deactivateShepherdController,
  getShepherdController,
  listShepherdsController,
  updateShepherdController,
} from '../controllers/shepherd.controller.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  authorize({ permissions: ['shepherd:read'] }),
  validateRequest(directoryQuerySchema, 'query'),
  listShepherdsController,
);
router.post(
  '/',
  authorize({ roles: ['central-admin'], permissions: ['shepherd:write'] }),
  validateRequest(shepherdSchema),
  createShepherdController,
);
router.get('/:id', authorize({ permissions: ['shepherd:read'] }), getShepherdController);
router.patch(
  '/:id',
  authorize({ roles: ['central-admin'], permissions: ['shepherd:write'] }),
  validateRequest(shepherdUpdateSchema),
  updateShepherdController,
);
router.delete(
  '/:id',
  authorize({ roles: ['central-admin'], permissions: ['shepherd:write'] }),
  deactivateShepherdController,
);

export default router;
