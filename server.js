import 'dotenv/config';
import { createServer } from 'node:http';
import app from './src/app.js';
import { env } from './src/config/env.js';
import { connectDatabase, disconnectDatabase } from './src/config/database.js';
import { closeRedis, connectRedis } from './src/config/redis.js';
import { createLogger } from './src/config/logger.js';
import { startWorkers, stopWorkers } from './src/workers/index.js';
import { startScheduler, stopScheduler } from './src/services/payout-scheduler.service.js';

const logger = createLogger();
const server = createServer(app);
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown started');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close(async (error) => {
    if (error) logger.error({ err: error }, 'HTTP server close failed');
    stopScheduler();
    await Promise.allSettled([stopWorkers(), closeRedis(), disconnectDatabase()]);
    clearTimeout(forceExit);
    process.exit(error ? 1 : 0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await Promise.all([connectDatabase(), connectRedis()]);
  if (env.WORKERS_ENABLED) {
    try {
      await startWorkers();
    } catch (error) {
      logger.error({ err: error }, 'Worker startup failed; API remains available in degraded mode');
    }
  }
  if (env.SCHEDULER_ENABLED) startScheduler();
  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, environment: env.NODE_ENV }, 'Server is running successfully.');
  });
} catch (error) {
  logger.fatal({ err: error }, 'Application startup failed');
  await Promise.allSettled([stopWorkers(), closeRedis(), disconnectDatabase()]);
  process.exitCode = 1;
}
