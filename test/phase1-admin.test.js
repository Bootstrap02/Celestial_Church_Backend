import { beforeEach, describe, expect, it, vi } from 'vitest';

const personCreate = vi.fn();
const personFindById = vi.fn();
const personFind = vi.fn();
const personCountDocuments = vi.fn();
const shepherdCreate = vi.fn();
const shepherdFindById = vi.fn();
const shepherdFindOne = vi.fn();
const shepherdFind = vi.fn();
const shepherdCountDocuments = vi.fn();
const userFind = vi.fn();
const userFindOne = vi.fn();
const userFindById = vi.fn();
const userCreate = vi.fn();
const userCountDocuments = vi.fn();

vi.mock('../src/config/database.js', () => ({ mongoose: { connection: { readyState: 1 } } }));
vi.mock('../src/services/auth-event.service.js', () => ({ recordAuthEvent: vi.fn() }));
vi.mock('../src/models/person.model.js', () => ({
  Person: {
    create: personCreate,
    findById: personFindById,
    find: personFind,
    countDocuments: personCountDocuments,
  },
}));
vi.mock('../src/models/shepherd.model.js', () => ({
  Shepherd: {
    create: shepherdCreate,
    findById: shepherdFindById,
    findOne: shepherdFindOne,
    find: shepherdFind,
    countDocuments: shepherdCountDocuments,
  },
}));
vi.mock('../src/models/user-account.model.js', () => ({
  UserAccount: {
    find: userFind,
    findOne: userFindOne,
    findById: userFindById,
    create: userCreate,
    countDocuments: userCountDocuments,
  },
}));
vi.mock('../src/utils/auth.js', async () => {
  const actual = await import('../src/utils/auth.js');
  return { ...actual, hashPassword: vi.fn(async (value) => `hashed:${String(value)}`) };
});

const { archivePerson, createPerson, getPersonById, listPeople, updatePerson } =
  await import('../src/services/person.service.js');
const { createShepherd, deactivateShepherd, getShepherdById, listShepherds, updateShepherd } =
  await import('../src/services/shepherd.service.js');
const { loginUserAccount } = await import('../src/services/auth.service.js');
const { createUserAccountForPerson, deactivateUserAccount, updateUserAccountById } =
  await import('../src/services/user-account.service.js');
const { authorize } = await import('../src/middleware/authorize.js');

describe('Phase 1 administration (mocked model tests)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists people with pagination and validates required fields', async () => {
    personCountDocuments.mockResolvedValue(1);
    personFind.mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        {
          _id: 'person-1',
          firstName: 'John',
          lastName: 'Aina',
          email: 'john@example.com',
          status: 'active',
        },
      ]),
    });

    const result = await listPeople({ q: 'a.*', page: 1, limit: 10 });
    expect(result.items[0].fullName).toBe('John Aina');
    expect(result.pagination).toMatchObject({ page: 1, limit: 10, total: 1 });
    expect(personFind).toHaveBeenCalledWith(
      expect.objectContaining({
        $and: [
          {
            $or: expect.arrayContaining([
              expect.objectContaining({ firstName: expect.objectContaining({ $regex: 'a\\.\\*' }) }),
            ]),
          },
        ],
      }),
    );

    // Several words: every word must match somewhere, in any order ("ada ok" finds Ada Okafor).
    personFind.mockReturnValueOnce({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    });
    await listPeople({ q: '  ada   ok ', page: 1, limit: 10 });
    expect(personFind.mock.calls.at(-1)[0].$and).toHaveLength(2);
    await expect(createPerson({ firstName: '', lastName: 'Aina' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  });

  it('creates, edits, and archives a person without deleting the record', async () => {
    personCreate.mockResolvedValue({
      _id: 'person-1',
      firstName: 'John',
      lastName: 'Aina',
      status: 'active',
    });
    const person = {
      _id: 'person-1',
      firstName: 'John',
      lastName: 'Aina',
      status: 'active',
      save: vi.fn().mockResolvedValue(true),
    };
    personFindById.mockResolvedValueOnce(person).mockResolvedValueOnce(person);

    const created = await createPerson({ firstName: 'John', lastName: 'Aina' });
    const changed = await updatePerson('person-1', { phone: '08012345678' });
    const archived = await archivePerson('person-1');
    expect(created.id).toBe('person-1');
    expect(changed.phone).toBe('08012345678');
    expect(archived.status).toBe('archived');
    expect(person.save).toHaveBeenCalledTimes(2);
  });

  it('retrieves a person by permanent record ID', async () => {
    personFindById.mockResolvedValue({
      _id: 'person-lookup',
      firstName: 'Miriam',
      lastName: 'Ojo',
      status: 'active',
    });
    await expect(getPersonById('person-lookup')).resolves.toMatchObject({
      id: 'person-lookup',
      fullName: 'Miriam Ojo',
    });
  });

  it('creates linked shepherds and preserves appointment/status history', async () => {
    personFindById.mockResolvedValue({ _id: 'person-2', firstName: 'Ada', lastName: 'Okafor' });
    shepherdFindOne.mockResolvedValue(null);
    shepherdCreate.mockImplementation(async (values) => ({
      _id: 'shepherd-2',
      ...values,
      person: { _id: values.person, firstName: 'Ada', lastName: 'Okafor', fullName: 'Ada Okafor' },
      populate: vi.fn().mockImplementation(async () => ({
        _id: 'shepherd-2',
        ...values,
        person: {
          _id: values.person,
          firstName: 'Ada',
          lastName: 'Okafor',
          fullName: 'Ada Okafor',
        },
      })),
    }));
    const created = await createShepherd({
      personId: 'person-2',
      shepherdNumber: 'CCC-002',
      appointment: 'assistant',
    });
    expect(created.personId).toBe('person-2');
    expect(created.person.fullName).toBe('Ada Okafor');
    expect(created.appointmentHistory).toHaveLength(1);

    const shepherd = {
      _id: 'shepherd-2',
      person: 'person-2',
      shepherdNumber: 'CCC-002',
      appointment: 'assistant',
      currentParish: '',
      status: 'active',
      appointmentHistory: [
        {
          appointment: 'assistant',
          currentParish: '',
          status: 'active',
          effectiveAt: new Date('2024-01-01'),
          endedAt: null,
        },
      ],
      save: vi.fn().mockResolvedValue(true),
      populate: vi.fn().mockImplementation(async () => ({
        _id: 'shepherd-2',
        person: { _id: 'person-2', firstName: 'Ada', lastName: 'Okafor' },
        shepherdNumber: 'CCC-002',
        appointment: shepherd.appointment,
        currentParish: shepherd.currentParish,
        status: shepherd.status,
        appointmentHistory: shepherd.appointmentHistory,
      })),
    };
    shepherdFindById.mockResolvedValue(shepherd);
    const changed = await updateShepherd('shepherd-2', {
      appointment: 'priest',
      status: 'transfer',
    });
    expect(changed.appointmentHistory).toHaveLength(2);
    expect(changed.appointmentHistory[0].endedAt).toBeInstanceOf(Date);
    expect(changed.appointmentHistory[1]).toMatchObject({
      appointment: 'priest',
      status: 'transfer',
    });

    const retired = await deactivateShepherd('shepherd-2');
    expect(retired.status).toBe('retired');
    expect(retired.appointmentHistory).toHaveLength(3);
  });

  it('rejects duplicate shepherd/person links and missing people', async () => {
    personFindById.mockResolvedValue({ _id: 'person-3' });
    shepherdFindOne.mockResolvedValueOnce({ person: 'person-3' });
    await expect(
      createShepherd({ personId: 'person-3', shepherdNumber: 'CCC-003' }),
    ).rejects.toMatchObject({
      code: 'SHEPHERD_PERSON_EXISTS',
      status: 409,
    });

    personFindById.mockResolvedValue(null);
    await expect(
      createShepherd({ personId: 'missing', shepherdNumber: 'CCC-004' }),
    ).rejects.toMatchObject({
      code: 'PERSON_NOT_FOUND',
      status: 404,
    });
  });

  it('rejects duplicate shepherd numbers and returns a paginated directory', async () => {
    personFindById.mockResolvedValue({ _id: 'person-1' });
    shepherdFindOne.mockImplementation(({ person }) =>
      Promise.resolve(person ? null : { shepherdNumber: 'ABJ-001' }),
    );
    await expect(
      createShepherd({ personId: 'person-1', shepherdNumber: 'ABJ-001' }),
    ).rejects.toMatchObject({
      code: 'SHEPHERD_NUMBER_EXISTS',
      status: 409,
    });

    shepherdCountDocuments.mockResolvedValue(1);
    shepherdFind.mockReturnValue({
      populate: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        {
          _id: 'shepherd-1',
          person: { _id: 'person-1', firstName: 'John', lastName: 'Aina' },
          shepherdNumber: 'ABJ-001',
          appointment: 'priest',
          status: 'active',
          serviceHistory: [],
        },
      ]),
    });
    const result = await listShepherds({ page: 1, limit: 10 });
    expect(result.pagination.pages).toBe(1);
    expect(result.items[0].shepherdNumber).toBe('ABJ-001');
  });

  it('retrieves a shepherd by ID with its linked Person', async () => {
    const shepherd = {
      _id: 'shepherd-lookup',
      person: {
        _id: 'person-lookup',
        firstName: 'Miriam',
        lastName: 'Ojo',
        fullName: 'Miriam Ojo',
      },
      shepherdNumber: 'CCC-005',
      appointment: 'member',
      status: 'active',
    };
    shepherdFindById.mockReturnValue({ populate: vi.fn().mockResolvedValue(shepherd) });
    await expect(getShepherdById('shepherd-lookup')).resolves.toMatchObject({
      id: 'shepherd-lookup',
      personId: 'person-lookup',
      person: { fullName: 'Miriam Ojo' },
    });
  });

  it('creates accounts only for existing people and derives permissions from roles', async () => {
    personFindById.mockResolvedValue({ _id: 'person-4', firstName: 'Grace', lastName: 'Ojo' });
    userFindOne.mockResolvedValue(null);
    userCreate.mockImplementation(async (values) => ({
      _id: 'user-4',
      ...values,
      person: { _id: 'person-4', firstName: 'Grace', lastName: 'Ojo', fullName: 'Grace Ojo' },
      populate: vi.fn().mockImplementation(async () => ({
        _id: 'user-4',
        ...values,
        person: { _id: 'person-4', firstName: 'Grace', lastName: 'Ojo', fullName: 'Grace Ojo' },
      })),
    }));

    const account = await createUserAccountForPerson(
      {
        personId: 'person-4',
        email: 'grace@example.com',
        password: 'StrongPass123',
        role: 'parish-priest',
      },
      { role: 'central-admin' },
    );
    expect(account.personId).toBe('person-4');
    expect(account.permissions).toEqual([
      'self:read',
      'payment:read',
      'payment:submit',
      'correction:request',
    ]);
    expect(account.permissions).not.toContain('person:read');
    expect(account.permissions).not.toContain('person:write');
    expect(account.permissions).not.toContain('user:write');
    expect(userCreate).toHaveBeenCalledWith(
      expect.objectContaining({ passwordHash: 'hashed:StrongPass123' }),
    );
  });

  it('blocks privilege escalation, duplicate account links, and arbitrary permissions', async () => {
    await expect(
      updateUserAccountById(
        'user-1',
        { role: 'central-admin' },
        { role: 'parish-priest', permissions: ['user:write'] },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    personFindById.mockResolvedValue({ _id: 'person-5' });
    userFindOne.mockResolvedValueOnce({ _id: 'existing-user' });
    await expect(
      createUserAccountForPerson(
        {
          personId: 'person-5',
          email: 'person@example.com',
          password: 'StrongPass123',
          role: 'parish-priest',
        },
        { role: 'central-admin' },
      ),
    ).rejects.toMatchObject({ code: 'USER_ALREADY_EXISTS', status: 409 });

    userFindOne.mockImplementation(({ person }) =>
      Promise.resolve(person ? null : { _id: 'same-email-account' }),
    );
    await expect(
      createUserAccountForPerson(
        {
          personId: 'person-5',
          email: 'already-used@example.com',
          password: 'StrongPass123',
          role: 'parish-priest',
        },
        { role: 'central-admin' },
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_EXISTS', status: 409 });

    const account = {
      _id: 'user-5',
      email: 'person@example.com',
      role: 'parish-priest',
      permissions: ['person:read', 'person:write'],
      status: 'active',
      person: { _id: 'person-5' },
      save: vi.fn().mockResolvedValue(true),
    };
    userFindById.mockReturnValue({ populate: vi.fn().mockResolvedValue(account) });
    await expect(
      updateUserAccountById('user-5', { permissions: ['*'] }, { role: 'central-admin' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('lets a user admin manage field officers but not admins, and nobody edit themselves', async () => {
    personFindById.mockResolvedValue({ _id: 'person-8' });
    userFindOne.mockResolvedValue(null);

    await expect(
      createUserAccountForPerson(
        {
          personId: 'person-8',
          email: 'a@example.com',
          password: 'StrongPass123',
          role: 'super-admin',
        },
        { role: 'user-admin' },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    await expect(
      createUserAccountForPerson(
        {
          personId: 'person-8',
          email: 'a@example.com',
          password: 'StrongPass123',
          role: 'parish-priest',
        },
        { role: 'financial-admin' },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const superAdmin = {
      _id: 'user-9',
      role: 'super-admin',
      status: 'active',
      permissions: [],
      person: { _id: 'person-9' },
      save: vi.fn().mockResolvedValue(true),
    };
    userFindById.mockReturnValue({ populate: vi.fn().mockResolvedValue(superAdmin) });
    await expect(
      updateUserAccountById('user-9', { status: 'inactive' }, { role: 'user-admin', id: 'user-1' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(superAdmin.save).not.toHaveBeenCalled();

    const ownAccount = { ...superAdmin, _id: 'user-1', role: 'user-admin' };
    userFindById.mockReturnValue({ populate: vi.fn().mockResolvedValue(ownAccount) });
    await expect(
      updateUserAccountById(
        'user-1',
        { status: 'suspended' },
        { role: 'highest-authority', id: 'user-1' },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('deactivates accounts and clears refresh credentials', async () => {
    const account = {
      _id: 'user-6',
      email: 'user@example.com',
      role: 'parish-priest',
      permissions: ['person:read'],
      status: 'active',
      refreshSessions: [{ tokenHash: 'token-hash', expiresAt: new Date('2099-01-01') }],
      save: vi.fn().mockResolvedValue(true),
    };
    userFindById.mockResolvedValueOnce(account).mockReturnValueOnce({
      populate: vi.fn().mockResolvedValue({
        ...account,
        status: 'inactive',
        refreshSessions: [],
        person: { _id: 'person-6' },
      }),
    });
    const result = await deactivateUserAccount('user-6', { role: 'highest-authority' });
    expect(account.status).toBe('inactive');
    expect(account.refreshSessions).toEqual([]);
    expect(result.status).toBe('inactive');
  });

  it('allows an authorised administrator to activate and deactivate an account', async () => {
    const account = {
      _id: 'user-toggle',
      email: 'user@example.com',
      role: 'parish-priest',
      permissions: ['person:read'],
      status: 'active',
      refreshSessions: [{ tokenHash: 'refresh-hash', expiresAt: new Date('2099-01-01') }],
      person: { _id: 'person-toggle' },
      save: vi.fn().mockResolvedValue(true),
    };
    userFindById.mockReturnValue({ populate: vi.fn().mockResolvedValue(account) });

    const deactivated = await updateUserAccountById(
      'user-toggle',
      { status: 'inactive' },
      { role: 'central-admin' },
    );
    expect(deactivated.status).toBe('inactive');
    expect(account.refreshSessions).toEqual([]);

    const activated = await updateUserAccountById(
      'user-toggle',
      { status: 'active' },
      { role: 'central-admin' },
    );
    expect(activated.status).toBe('active');
  });

  it('prevents inactive accounts from logging in', async () => {
    const bcrypt = (await import('bcrypt')).default;
    const realHash = await bcrypt.hash('StrongPass123', 4);
    userFindOne.mockResolvedValue({
      _id: 'user-7',
      email: 'inactive@example.com',
      status: 'inactive',
      passwordHash: realHash,
      person: { firstName: 'Jane', lastName: 'Doe' },
      role: 'parish-priest',
      permissions: ['person:read'],
      populate: vi.fn().mockResolvedValue({
        _id: 'user-7',
        email: 'inactive@example.com',
        status: 'inactive',
        passwordHash: realHash,
        person: { firstName: 'Jane', lastName: 'Doe' },
        role: 'parish-priest',
        permissions: ['person:read'],
      }),
    });
    await expect(loginUserAccount('inactive@example.com', 'StrongPass123')).rejects.toMatchObject({
      code: 'ACCOUNT_DISABLED',
    });
  });

  it('rejects requests that lack required permissions', () => {
    const request = { user: { role: 'parish-priest', permissions: ['person:read'] } };
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
    const next = vi.fn();
    authorize({ permissions: ['user:write'] })(request, response, next);
    expect(response.status).toHaveBeenCalledWith(403);
  });
});
