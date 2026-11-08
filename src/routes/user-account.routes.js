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
  authorize({ permissions: ['user:read'] }),
  validateRequest(directoryQuerySchema, 'query'),
  listUserAccountsController,
);
router.post(
  '/',
  authorize({ permissions: ['user:write'] }),
  validateRequest(userAccountSchema),
  createUserAccountController,
);
router.get('/:id', authorize({ permissions: ['user:read'] }), getUserAccountController);
router.patch(
  '/:id',
  authorize({ permissions: ['user:update'] }),
  validateRequest(userAccountUpdateSchema),
  updateUserAccountController,
);
router.delete('/:id', authorize({ permissions: ['user:update'] }), deactivateUserAccountController);

export default router;
