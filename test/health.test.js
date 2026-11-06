import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { disconnectDatabase } from '../src/config/database.js';
import { closeRedis } from '../src/config/redis.js';

afterAll(async () => {
  await Promise.all([disconnectDatabase(), closeRedis()]);
});

describe('health API', () => {
  it('reports the server as running without claiming missing dependencies are connected', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Server is running successfully.');
    expect(response.body.data.status).toBe('running');
    expect(response.body.data.timestamp).toBeTruthy();
    expect(['connected', 'disconnected', 'unavailable']).toContain(
      response.body.data.database.status,
    );
    if (response.body.data.database.status !== 'connected') {
      expect(response.body.data.database.message).not.toBe('MongoDB connected successfully.');
    }
  });

  it('independently reports database health', async () => {
    const response = await request(app).get('/api/v1/health/db');

    expect([200, 503]).toContain(response.status);
    expect(response.body.data.status).toMatch(/^(connected|disconnected|unavailable)$/);
    if (response.body.data.status === 'connected') {
      expect(response.body.message).toBe('MongoDB connected successfully.');
    }
  });

  it('independently reports Redis health', async () => {
    const response = await request(app).get('/api/v1/health/redis');

    expect([200, 503]).toContain(response.status);
    expect(response.body.data.status).toMatch(/^(connected|disconnected|unavailable)$/);
    if (response.body.data.status === 'connected') {
      expect(response.body.message).toBe('Redis connected successfully.');
    }
  });

  it('returns a standard error response for unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      message: 'Route not found.',
      error: { code: 'NOT_FOUND' },
    });
  });
});
