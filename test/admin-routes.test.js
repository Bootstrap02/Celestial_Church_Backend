import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const userFindByIdMock = vi.fn();

vi.mock('../src/models/user-account.model.js', () => ({
  UserAccount: { findById: userFindByIdMock },
}));
class FakeSchema {
  constructor(path, options) {
    this.path = path;
    this.options = options;
  }
}
FakeSchema.Types = { ObjectId: String };
const fakeModel = (definition) => ({
  name: definition && definition.modelName,
  definition,
});
vi.mock('../src/config/database.js', () => ({
  mongoose: {
    connection: { readyState: 1 },
    Schema: FakeSchema,
    Types: { ObjectId: String },
    models: {},
    model: fakeModel,
  },
  checkDatabase: vi.fn(),
}));

const app = (await import('../src/app.js')).default;

function tokenFor(role, permissions = []) {
  return jwt.sign({ sub: 'account-1', role, permissions }, process.env.JWT_ACCESS_SECRET);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('admin route security and validation', () => {
  it('requires authentication before access to administrative records', async () => {
    await request(app).get('/api/v1/users').expect(401);
    expect(userFindByIdMock).not.toHaveBeenCalled();
  });

  it('uses the current account role, not the role embedded in the token', async () => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role: 'parish-priest',
      permissions: ['person:read', 'person:write'],
      status: 'active',
    });

    await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tokenFor('central-admin', ['*'])}`)
      .expect(403);
  });

  it('does not allow a non-central role with write permissions to alter the global directory', async () => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role: 'parish-priest',
      permissions: ['person:read', 'person:write'],
      status: 'active',
    });

    await request(app)
      .post('/api/v1/people')
      .set('Authorization', `Bearer ${tokenFor('parish-priest', ['person:write'])}`)
      .send({ firstName: 'Ada', lastName: 'Ojo' })
      .expect(403);
  });

  it('rejects access tokens after the account has been deactivated', async () => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role: 'central-admin',
      permissions: ['*'],
      status: 'inactive',
    });

    const response = await request(app)
      .get('/api/v1/people')
      .set('Authorization', `Bearer ${tokenFor('central-admin', ['*'])}`)
      .expect(401);
    expect(response.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('validates person input before reaching the database', async () => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role: 'central-admin',
      permissions: ['*'],
      status: 'active',
    });

    const response = await request(app)
      .post('/api/v1/people')
      .set('Authorization', `Bearer ${tokenFor('parish-priest')}`)
      .send({ firstName: 'Ada', lastName: 'Ojo', email: 'not-an-email' })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ['email'] })]),
    );
  });

  it.each([
    ['parish-priest'],
    ['archdiocese'],
    ['superintendent'],
    ['general-superintendent'],
    ['regional-head'],
    ['financial-admin'],
    ['accountant-general'],
  ])('keeps administrative records closed to %s', async (role) => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role,
      permissions: [],
      status: 'active',
    });
    const auth = { Authorization: `Bearer ${tokenFor(role)}` };

    await request(app).get('/api/v1/people').set(auth).expect(403);
    await request(app).get('/api/v1/shepherds').set(auth).expect(403);
    await request(app).get('/api/v1/users').set(auth).expect(403);
  });

  it('ignores permissions written into the stored account and uses the role matrix', async () => {
    userFindByIdMock.mockResolvedValue({
      _id: 'account-1',
      role: 'parish-priest',
      permissions: ['*'],
      status: 'active',
    });

    await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tokenFor('parish-priest', ['*'])}`)
      .expect(403);
  });
});
