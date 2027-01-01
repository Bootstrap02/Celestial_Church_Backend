import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.FRONTEND_URL = 'https://church.example.test';

const findOneMock = vi.fn();
const findByIdMock = vi.fn();
const sendEmailMock = vi.fn().mockResolvedValue({});

vi.mock('../src/models/user-account.model.js', () => ({
  UserAccount: { findOne: findOneMock, findById: findByIdMock },
}));
vi.mock('../src/integrations/resend/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  sendEmail: sendEmailMock,
}));

const bcrypt = (await import('bcrypt')).default;
const { hashToken } = await import('../src/utils/auth.js');
const {
  requestPasswordReset,
  resetPasswordWithToken,
  verifyResetCode,
  changeOwnPassword,
  loginUserAccount,
  logoutUserSession,
  refreshUserSession,
} = await import('../src/services/auth.service.js');

const PASSWORD = 'StrongPass123';
let passwordHash;

async function makeAccount(overrides = {}) {
  passwordHash ??= await bcrypt.hash(PASSWORD, 4);
  const account = {
    _id: 'account-1',
    email: 'priest@example.com',
    role: 'parish-priest',
    status: 'active',
    passwordHash,
    refreshSessions: [],
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
    person: { _id: 'person-1', firstName: 'Ada', lastName: 'Ojo' },
    save: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  account.populate = vi.fn().mockResolvedValue(account);
  return account;
}

function serve(account) {
  findOneMock.mockResolvedValue(account);
  findByIdMock.mockResolvedValue(account);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('login', () => {
  it('stores only a hash of the refresh token', async () => {
    const account = await makeAccount();
    serve(account);

    const session = await loginUserAccount('priest@example.com', PASSWORD, { userAgent: 'phone' });

    expect(account.refreshSessions).toHaveLength(1);
    expect(account.refreshSessions[0].tokenHash).toBe(hashToken(session.refreshToken));
    expect(account.refreshSessions[0].tokenHash).not.toBe(session.refreshToken);
    expect(session.user.permissions).toEqual([
      'self:read',
      'payment:read',
      'payment:submit',
      'correction:request',
    ]);
    expect(session.user).not.toHaveProperty('passwordHash');
  });

  it('gives the same error for an unknown email and a wrong password', async () => {
    findOneMock.mockResolvedValue(null);
    await expect(loginUserAccount('nobody@example.com', PASSWORD)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: 401,
    });

    serve(await makeAccount());
    await expect(loginUserAccount('priest@example.com', 'WrongPass999')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: 401,
    });
  });

  it('reveals a disabled account only after the correct password', async () => {
    serve(await makeAccount({ status: 'suspended' }));
    await expect(loginUserAccount('priest@example.com', 'WrongPass999')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(loginUserAccount('priest@example.com', PASSWORD)).rejects.toMatchObject({
      code: 'ACCOUNT_DISABLED',
      status: 403,
    });
  });
});

describe('refresh-token rotation', () => {
  it('issues a new pair and makes the old refresh token unusable', async () => {
    const account = await makeAccount();
    serve(account);
    const first = await loginUserAccount('priest@example.com', PASSWORD);

    const second = await refreshUserSession(first.refreshToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(account.refreshSessions).toHaveLength(1);
    expect(account.refreshSessions[0].tokenHash).toBe(hashToken(second.refreshToken));

    await expect(refreshUserSession(first.refreshToken)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
      status: 401,
    });
  });

  it('revokes every session when an already-used token is replayed', async () => {
    const account = await makeAccount();
    serve(account);
    const first = await loginUserAccount('priest@example.com', PASSWORD);
    await loginUserAccount('priest@example.com', PASSWORD); // second device
    expect(account.refreshSessions).toHaveLength(2);

    await refreshUserSession(first.refreshToken);
    await expect(refreshUserSession(first.refreshToken)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
    expect(account.refreshSessions).toEqual([]);
  });

  it('rejects an access token, garbage, or a missing token', async () => {
    const account = await makeAccount();
    serve(account);
    const session = await loginUserAccount('priest@example.com', PASSWORD);

    await expect(refreshUserSession(session.accessToken)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
    await expect(refreshUserSession('not-a-token')).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
    await expect(refreshUserSession('')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses to refresh a deactivated account', async () => {
    const account = await makeAccount();
    serve(account);
    const session = await loginUserAccount('priest@example.com', PASSWORD);

    account.status = 'inactive';
    await expect(refreshUserSession(session.refreshToken)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
  });

  it('caps the number of signed-in devices', async () => {
    const account = await makeAccount();
    serve(account);
    for (let index = 0; index < 8; index += 1) {
      await loginUserAccount('priest@example.com', PASSWORD);
    }
    expect(account.refreshSessions.length).toBeLessThanOrEqual(5);
  });
});

describe('logout', () => {
  it('ends only the presented session, or all of them on request', async () => {
    const account = await makeAccount();
    serve(account);
    const phone = await loginUserAccount('priest@example.com', PASSWORD);
    await loginUserAccount('priest@example.com', PASSWORD);

    await logoutUserSession('account-1', { refreshToken: phone.refreshToken });
    expect(account.refreshSessions).toHaveLength(1);

    await logoutUserSession('account-1', { allDevices: true });
    expect(account.refreshSessions).toEqual([]);
  });
});

describe('password reset', () => {
  it('stays silent for an unknown or inactive account', async () => {
    findOneMock.mockResolvedValue(null);
    await expect(requestPasswordReset('nobody@example.com')).resolves.toBeUndefined();

    const inactive = await makeAccount({ role: 'highest-authority', status: 'inactive' });
    serve(inactive);
    await requestPasswordReset('priest@example.com');
    expect(inactive.save).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('sends NO code to anyone but the Pastor and the Director of Admin', async () => {
    const shepherd = await makeAccount();
    serve(shepherd);
    await requestPasswordReset('priest@example.com');
    expect(shepherd.save).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('emails a 6-digit code and stores only its hash', async () => {
    const account = await makeAccount({ role: 'highest-authority' });
    serve(account);

    await requestPasswordReset('Priest@Example.com');

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const { to, html } = sendEmailMock.mock.calls[0][0];
    expect(to).toBe('priest@example.com');
    const code = />(\d{6})</.exec(html)[1];
    expect(account.passwordResetTokenHash).toBeTruthy();
    expect(account.passwordResetTokenHash).not.toContain(code);
    expect(account.passwordResetExpiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('turns a correct code into a one-time reset token, and counts wrong tries', async () => {
    const account = await makeAccount({ role: 'highest-authority' });
    serve(account);
    await requestPasswordReset('priest@example.com');
    const code = />(\d{6})</.exec(sendEmailMock.mock.calls[0][0].html)[1];
    const wrong = code === '000000' ? '111111' : '000000';

    await expect(verifyResetCode('priest@example.com', wrong)).rejects.toMatchObject({
      code: 'INVALID_RESET_CODE',
    });
    expect(account.passwordResetAttempts).toBe(1);

    const { resetToken } = await verifyResetCode('priest@example.com', code);
    expect(account.passwordResetVerified).toBe(true);
    expect(account.passwordResetTokenHash).toBe(hashToken(resetToken));
  });

  it('sets the new password, clears the token and signs every device out', async () => {
    const account = await makeAccount({
      role: 'highest-authority',
      refreshSessions: [{ tokenHash: 'x', expiresAt: new Date('2099-01-01') }],
      passwordResetTokenHash: hashToken('reset-token-value-1234'),
      passwordResetVerified: true,
      passwordResetExpiresAt: new Date(Date.now() + 60_000),
    });
    findOneMock.mockResolvedValue(account);

    await resetPasswordWithToken('reset-token-value-1234', 'BrandNewPass456');

    expect(findOneMock.mock.calls[0][0].passwordResetTokenHash).toBe(
      hashToken('reset-token-value-1234'),
    );
    expect(await bcrypt.compare('BrandNewPass456', account.passwordHash)).toBe(true);
    expect(account.passwordResetTokenHash).toBeNull();
    expect(account.refreshSessions).toEqual([]);
  });

  it('rejects an unknown or expired token', async () => {
    findOneMock.mockResolvedValue(null);
    await expect(
      resetPasswordWithToken('whatever-token-1234567', 'BrandNewPass456'),
    ).rejects.toMatchObject({
      code: 'INVALID_RESET_TOKEN',
      status: 400,
    });
  });
});

describe('change password', () => {
  it('needs the current password, then keeps only the current device signed in', async () => {
    const account = await makeAccount({
      refreshSessions: [{ tokenHash: 'other-device', expiresAt: new Date('2099-01-01') }],
    });
    serve(account);

    await expect(
      changeOwnPassword('account-1', 'WrongPass999', 'BrandNewPass456'),
    ).rejects.toMatchObject({
      code: 'INVALID_CURRENT_PASSWORD',
    });

    const session = await changeOwnPassword('account-1', PASSWORD, 'BrandNewPass456');
    expect(await bcrypt.compare('BrandNewPass456', account.passwordHash)).toBe(true);
    expect(account.refreshSessions).toHaveLength(1);
    expect(account.refreshSessions[0].tokenHash).toBe(hashToken(session.refreshToken));
  });
});
