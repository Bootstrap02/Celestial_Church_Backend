import { Router } from 'express';
import { authorize } from '../middleware/authorize.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validate-request.js';
import {
  directoryQuerySchema,
  userAccountSchema,
  userAccountUpdateSchema,
} from '../validators/admin.validator.js';
import {
  createUserAccountController,
  deactivateUserAccountController,
  getUserAccountController,
  listUserAccountsController,
  updateUserAccountController,
} from '../controllers/user-account.controller.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  authorize({ roles: ['central-admin'] }),
  validateRequest(directoryQuerySchema, 'query'),
  listUserAccountsController,
);
router.post(
  '/',
  authorize({ roles: ['central-admin'] }),
  validateRequest(userAccountSchema),
  createUserAccountController,
);
router.get('/:id', authorize({ roles: ['central-admin'] }), getUserAccountController);
router.patch(
  '/:id',
  authorize({ roles: ['central-admin'] }),
  validateRequest(userAccountUpdateSchema),
  updateUserAccountController,
);
router.delete('/:id', authorize({ roles: ['central-admin'] }), deactivateUserAccountController);

export default router;
