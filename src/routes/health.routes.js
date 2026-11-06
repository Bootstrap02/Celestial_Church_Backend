import { Router } from 'express';
import { getDatabaseHealth, getHealth, getRedisHealth } from '../controllers/health.controller.js';

const router = Router();

router.get('/', getHealth);
router.get('/db', getDatabaseHealth);
router.get('/redis', getRedisHealth);

export default router;
