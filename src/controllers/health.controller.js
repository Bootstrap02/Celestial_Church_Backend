import { env } from '../config/env.js';
import { checkDatabase } from '../config/database.js';
import { checkRedis } from '../config/redis.js';

export async function getHealth(_request, response) {
  const [database, redis] = await Promise.all([checkDatabase(), checkRedis()]);
  response.json({
    success: true,
    message: 'Server is running successfully.',
    data: {
      status: 'running',
      application: env.APP_NAME,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      database,
      redis,
    },
  });
}

export async function getDatabaseHealth(_request, response) {
  const database = await checkDatabase();
  response.status(database.status === 'connected' ? 200 : 503).json({
    success: database.status === 'connected',
    message: database.message,
    data: database,
  });
}

export async function getRedisHealth(_request, response) {
  const redis = await checkRedis();
  response.status(redis.status === 'connected' ? 200 : 503).json({
    success: redis.status === 'connected',
    message: redis.message,
    data: redis,
  });
}
