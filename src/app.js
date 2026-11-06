import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { requestId } from './middleware/request-id.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import authRoutes from './routes/auth.routes.js';
import healthRoutes from './routes/health.routes.js';
import personRoutes from './routes/person.routes.js';
import shepherdRoutes from './routes/shepherd.routes.js';
import userAccountRoutes from './routes/user-account.routes.js';

const app = express();
const logger = createLogger();

app.disable('x-powered-by');
app.use(requestId);
app.use(pinoHttp({ logger }));
app.use(helmet());
app.use(
  cors({
    origin: env.CORS_ORIGINS,
    credentials: true,
  }),
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());
app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }),
);

app.get('/', (_request, response) => {
  response.json({
    success: true,
    message: 'Server is running successfully.',
    data: { application: env.APP_NAME },
  });
});
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/people', personRoutes);
app.use('/api/v1/shepherds', shepherdRoutes);
app.use('/api/v1/users', userAccountRoutes);
app.use('/api/v1/health', healthRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
