import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import {
  openRequestsController,
  resetPasswordController,
  searchResetController,
} from '../controllers/password-reset.controller.js';

const router = Router();

// Only the Pastor ("*") and the Director of Admin hold password:reset.
router.use(authenticate, authorize({ permissions: ['password:reset'] }));
router.get('/requests', openRequestsController);
router.get('/search', searchResetController);
router.post('/:accountId', resetPasswordController);

export default router;
