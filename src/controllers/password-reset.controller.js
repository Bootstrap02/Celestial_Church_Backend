import {
  listOpenPasswordRequests,
  resetPasswordForAccount,
  searchAccountsForReset,
} from '../services/admin-password-reset.service.js';

export async function searchResetController(request, response, next) {
  try {
    const items = await searchAccountsForReset(String(request.query.q ?? '').slice(0, 100));
    return response.status(200).json({ success: true, message: 'Accounts found.', data: { items } });
  } catch (error) {
    return next(error);
  }
}

export async function openRequestsController(request, response, next) {
  try {
    const items = await listOpenPasswordRequests();
    return response.status(200).json({ success: true, message: 'Open requests.', data: { items } });
  } catch (error) {
    return next(error);
  }
}

export async function resetPasswordController(request, response, next) {
  try {
    const data = await resetPasswordForAccount({ id: request.user.sub }, request.params.accountId, {
      ip: request.ip,
      userAgent: request.get('user-agent') ?? '',
    });
    return response.status(200).json({
      success: true,
      message: `A new password was emailed to ${data.sentTo}.`,
      data,
    });
  } catch (error) {
    return next(error);
  }
}
