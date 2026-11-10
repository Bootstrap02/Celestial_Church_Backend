import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { requestId } from './middleware/request-id.js';
import { apiLimiter } from './middleware/rate-limits.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import authRoutes from './routes/auth.routes.js';
import { auditTrail } from './middleware/audit-trail.js';
import auditRoutes from './routes/audit.routes.js';
import correctionRoutes from './routes/correction.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import changeRequestRoutes from './routes/change-request.routes.js';
import financeRoutes from './routes/finance.routes.js';
import healthRoutes from './routes/health.routes.js';
import organisationRoutes from './routes/organisation.routes.js';
import paymentAccountRoutes from './routes/payment-account.routes.js';
import webhookRoutes from './routes/webhook.routes.js';
import levyRoutes from './routes/levy.routes.js';
import payoutRoutes from './routes/payout.routes.js';
import schedulerRoutes from './routes/scheduler.routes.js';
import personRoutes from './routes/person.routes.js';
import shepherdRoutes from './routes/shepherd.routes.js';
import userAccountRoutes from './routes/user-account.routes.js';

const app = express();
const logger = createLogger();

app.disable('x-powered-by');
// Behind Render's proxy the real client address is in X-Forwarded-For. Without this every user
// appears to share one IP and rate limits would block everybody together.
app.set('trust proxy', env.TRUST_PROXY);
app.use(requestId);
app.use(pinoHttp({ logger }));
app.use(helmet());
app.use(
  cors({
    origin: env.CORS_ORIGINS,
    credentials: true,
  }),
);
// Paystack signs the exact bytes it sends, so keep them for signature checking.
app.use(
  express.json({
    limit: '1mb',
    verify: (request, _response, buffer) => {
      if (request.originalUrl.startsWith('/api/v1/webhooks/'))
        request.rawBody = Buffer.from(buffer);
    },
  }),
);
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());
app.use('/api', apiLimiter);

app.get('/', (_request, response) => {
  response.json({
    success: true,
    message: 'Server is running successfully.',
    data: { application: env.APP_NAME },
  });
});
app.use('/api/v1', auditTrail);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/audit', auditRoutes);
app.use('/api/v1/change-requests', changeRequestRoutes);
app.use('/api/v1/corrections', correctionRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/organisation', organisationRoutes);
app.use('/api/v1/webhooks', webhookRoutes);
app.use('/api/v1/finance', paymentAccountRoutes);
app.use('/api/v1/finance', financeRoutes);
app.use('/api/v1/levies', levyRoutes);
app.use('/api/v1/payouts', payoutRoutes);
app.use('/api/v1/scheduler', schedulerRoutes);
app.use('/api/v1/people', personRoutes);
app.use('/api/v1/shepherds', shepherdRoutes);
app.use('/api/v1/users', userAccountRoutes);
app.use('/api/v1/health', healthRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
