import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const userFindOneMock = vi.fn();
const userCreateMock = vi.fn();
const userFindByIdMock = vi.fn();

vi.mock('../src/models/user-account.model.js', () => ({
  UserAccount: {
    findOne: userFindOneMock,
    findById: userFindByIdMock,
    create: userCreateMock,
  },
}));

const { hashPassword } = await import('../src/utils/auth.js');
const app = (await import('../src/app.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('auth routes', () => {
  it('does not expose public account registration', async () => {
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        firstName: 'Sarah',
        lastName: 'Adebayo',
        email: 'sarah@example.com',
        password: 'StrongPass123',
      })
      .expect(404);
    expect(userCreateMock).not.toHaveBeenCalled();
  });

  it('logs in a valid user and issues a fresh session', async () => {
    const hashedPassword = await hashPassword('StrongPass123');
    userFindOneMock.mockResolvedValue({
      _id: 'user-1',
      email: 'sarah@example.com',
      role: 'parish-priest',
      passwordHash: hashedPassword,
      permissions: ['parish:read', 'finance:read', 'finance:submit'],
      status: 'active',
      person: {
        _id: 'person-1',
        firstName: 'Sarah',
        lastName: 'Adebayo',
        middleName: '',
        fullName: 'Sarah Adebayo',
      },
      save: vi.fn().mockResolvedValue(true),
    });

    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sarah@example.com', password: 'StrongPass123' })
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.data.user.email).toBe('sarah@example.com');
    expect(response.body.data.accessToken).toBeTruthy();
    expect(response.body.data.refreshToken).toBeTruthy();
  });

  it('requires sign-in to log out or change a password', async () => {
    await request(app).post('/api/v1/auth/logout').send({}).expect(401);
    await request(app)
      .post('/api/v1/auth/change-password')
      .send({ currentPassword: 'a', newPassword: 'StrongPass123' })
      .expect(401);
  });

  it('answers a password-reset request the same way for any email', async () => {
    userFindOneMock.mockResolvedValue(null);
    const response = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' })
      .expect(200);
    expect(response.body.success).toBe(true);
    expect(userFindOneMock).toHaveBeenCalledTimes(1);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: 'not-an-email' }).expect(400);
  });

  it('answers "Request a new password" the same way for any email', async () => {
    userFindOneMock.mockResolvedValue(null);
    const response = await request(app)
      .post('/api/v1/auth/password-help')
      .send({ email: 'nobody@example.com' })
      .expect(200);
    expect(response.body.success).toBe(true);
    await request(app).post('/api/v1/auth/password-help').send({ email: 'x' }).expect(400);
  });

  it('validates reset bodies before touching the database', async () => {
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'short', password: 'x' })
      .expect(400);
    expect(userFindByIdMock).not.toHaveBeenCalled();
  });

  it('validates refresh bodies before touching the database', async () => {
    await request(app).post('/api/v1/auth/refresh').send({}).expect(400);
    expect(userFindByIdMock).not.toHaveBeenCalled();
  });
});
