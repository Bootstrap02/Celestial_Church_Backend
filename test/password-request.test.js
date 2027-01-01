import { beforeEach, describe, expect, it, vi } from 'vitest';

const findOne = vi.fn();
const create = vi.fn().mockResolvedValue({});
const findOpen = vi.fn();
const notify = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/models/user-account.model.js', () => ({ UserAccount: { findOne } }));
vi.mock('../src/models/password-request.model.js', () => ({
  PasswordRequest: { findOne: findOpen, create, find: vi.fn(), updateMany: vi.fn() },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify }));
vi.mock('../src/services/auth-event.service.js', () => ({ recordAuthEvent: vi.fn() }));

const { submitPasswordHelpRequest } = await import('../src/services/password-request.service.js');

const account = (over = {}) => ({
  _id: 'a1', email: 'shep@example.com', role: 'parish-priest', status: 'active',
  person: { firstName: 'Ada', lastName: 'Ojo' }, populate: vi.fn(), ...over,
});

beforeEach(() => { vi.clearAllMocks(); findOpen.mockResolvedValue(null); });

describe('Request a new password', () => {
  it('does nothing for an unknown email', async () => {
    findOne.mockResolvedValue(null);
    await submitPasswordHelpRequest('nobody@example.com');
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('opens one request and tells the Pastor and the Director for a shepherd', async () => {
    findOne.mockResolvedValue(account());
    await submitPasswordHelpRequest('Shep@Example.com');
    expect(create).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ permissions: ['password:reset'], email: true }));
  });

  it('does not open a second request while one is waiting', async () => {
    findOne.mockResolvedValue(account());
    findOpen.mockResolvedValue({ _id: 'r1' });
    await submitPasswordHelpRequest('shep@example.com');
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('ignores the Pastor and the Director (they use the emailed code), and inactive accounts', async () => {
    for (const over of [{ role: 'highest-authority' }, { role: 'director-admin' }, { status: 'inactive' }]) {
      findOne.mockResolvedValue(account(over));
      await submitPasswordHelpRequest('x@example.com');
    }
    expect(create).not.toHaveBeenCalled();
  });
});
