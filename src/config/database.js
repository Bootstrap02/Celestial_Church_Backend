import mongoose from 'mongoose';
import { env } from './env.js';
import { createLogger } from './logger.js';

const logger = createLogger();

mongoose.connection.on('connected', () => logger.info('MongoDB connected'));
mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
mongoose.connection.on('error', (error) =>
  logger.error({ err: error }, 'MongoDB connection error'),
);

export async function connectDatabase() {
  if (!env.MONGODB_URI) {
    logger.warn('MongoDB is unavailable: MONGODB_URI is not configured');
    return;
  }

  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 5000,
    });
  } catch (error) {
    logger.error(
      { err: error },
      'MongoDB initial connection failed; API will start in degraded mode',
    );
  }
}

export async function checkDatabase() {
  if (!env.MONGODB_URI) {
    return {
      status: 'unavailable',
      message: 'MongoDB is unavailable: MONGODB_URI is not configured.',
    };
  }
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return { status: 'disconnected', message: 'MongoDB is disconnected.' };
  }

  try {
    await mongoose.connection.db.admin().ping();
    return { status: 'connected', message: 'MongoDB connected successfully.' };
  } catch (error) {
    logger.error({ err: error }, 'MongoDB health check failed');
    return { status: 'disconnected', message: 'MongoDB is disconnected.' };
  }
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

export { mongoose };
