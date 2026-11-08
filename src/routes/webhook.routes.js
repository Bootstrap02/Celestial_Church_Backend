import { Router } from 'express';
import { handlePaystackWebhook } from '../services/paystack.service.js';

const router = Router();

// Public on purpose: Paystack calls it. Trust comes only from the signature on the raw body.
router.post('/paystack', async (request, response, next) => {
  try {
    const raw = request.rawBody;
    if (!Buffer.isBuffer(raw))
      return response
        .status(400)
        .json({ success: false, message: 'Body is required.', error: { code: 'INVALID_BODY' } });
    const result = await handlePaystackWebhook(raw, request.get('x-paystack-signature'));
    return response.status(200).json({ success: true, message: 'Received.', data: result });
  } catch (error) {
    return next(error);
  }
});

export default router;
