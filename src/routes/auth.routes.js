import { Router } from 'express';
import {
  getCurrentUser,
  loginUser,
  logoutUser,
  refreshUser,
  requireAuthentication,
} from '../controllers/auth.controller.js';

const router = Router();

router.post('/login', loginUser);
router.post('/refresh', refreshUser);
router.post('/logout', requireAuthentication, logoutUser);
router.get('/me', requireAuthentication, getCurrentUser);

export default router;
