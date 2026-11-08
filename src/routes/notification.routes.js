import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { listNotifications, markAllRead } from '../services/notification.service.js';

const router = Router();
router.use(authenticate);

router.get('/', async (request, response, next) => {
  try {
    return response.status(200).json({
      success: true,
      message: 'Notifications retrieved successfully.',
      data: await listNotifications(request.user),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/read-all', async (request, response, next) => {
  try {
    return response
      .status(200)
      .json({ success: true, message: 'Done.', data: await markAllRead(request.user) });
  } catch (error) {
    return next(error);
  }
});

export default router;
