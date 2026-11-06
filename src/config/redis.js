import Redis from 'ioredis';
import { env } from './env.js';
import { createLogger } from './logger.js';

const logger = createLogger();
let redis;
let connecting;

export function getRedisConnection() {
  if (!env.REDIS_URL) return null;
  redis ??= new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectTimeout: 5000,
    commandTimeout: 5000,
  });
  return redis;
}

export async function connectRedis() {
  const client = getRedisConnection();
  if (!client) {
    logger.warn('Redis is unavailable: REDIS_URL is not configured');
    return;
  }

  client.on('error', (error) => logger.error({ err: error }, 'Redis connection error'));
  client.on('ready', () => logger.info('Redis connected'));
  client.on('end', () => logger.warn('Redis disconnected'));
  if (client.status === 'ready') return;

  connecting ??= client.connect().finally(() => {
    connecting = undefined;
  });
  try {
    await connecting;
  } catch (error) {
    logger.error({ err: error }, 'Redis initial connection failed');
  }
}

export async function checkRedis() {
  if (!env.REDIS_URL) {
    return { status: 'unavailable', message: 'Redis is unavailable: REDIS_URL is not configured.' };
  }
  const client = getRedisConnection();
  if (client?.status !== 'ready') {
    return { status: 'disconnected', message: 'Redis is disconnected.' };
  }

  try {
    await client.ping();
    return { status: 'connected', message: 'Redis connected successfully.' };
  } catch (error) {
    logger.error({ err: error }, 'Redis health check failed');
    return { status: 'disconnected', message: 'Redis is disconnected.' };
  }
}

export async function closeRedis() {
  if (redis && redis.status !== 'end') await redis.quit();
  redis = undefined;
}
