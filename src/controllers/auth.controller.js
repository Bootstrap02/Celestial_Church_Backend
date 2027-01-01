import { submitPasswordHelpRequest } from '../services/password-request.service.js';
import {
  changeOwnPassword,
  getUserProfile,
  loginUserAccount,
  logoutUserSession,
  refreshUserSession,
  requestPasswordReset,
  resetPasswordWithToken,
  verifyResetCode,
} from '../services/auth.service.js';

function clientInfo(request) {
  return { userAgent: request.get('user-agent') ?? '', ip: request.ip ?? '' };
}

export async function loginUser(request, response, next) {
  try {
    const { email, password } = request.body;
    const result = await loginUserAccount(email, password, clientInfo(request));
    return response.status(200).json({ success: true, message: 'Login successful.', data: result });
  } catch (error) {
    return next(error);
  }
}

export async function refreshUser(request, response, next) {
  try {
    const result = await refreshUserSession(request.body.refreshToken, clientInfo(request));
    return response
      .status(200)
      .json({ success: true, message: 'Access token refreshed.', data: result });
  } catch (error) {
    return next(error);
  }
}

export async function getCurrentUser(request, response, next) {
  try {
    const user = await getUserProfile(request.user.sub);
    return response.status(200).json({
      success: true,
      message: 'Current user profile retrieved successfully.',
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
}

export async function logoutUser(request, response, next) {
  try {
    await logoutUserSession(request.user.sub, request.body ?? {});
    return response
      .status(200)
      .json({ success: true, message: 'Logged out successfully.', data: null });
  } catch (error) {
    return next(error);
  }
}

export async function forgotPassword(request, response, next) {
  try {
    await requestPasswordReset(request.body.email, clientInfo(request));
    // Same answer whether or not the email belongs to an account.
    return response.status(200).json({
      success: true,
      message: 'If that email belongs to an account, a code has been sent to it.',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

export async function verifyCode(request, response, next) {
  try {
    const data = await verifyResetCode(request.body.email, request.body.code, clientInfo(request));
    return response
      .status(200)
      .json({ success: true, message: 'Code accepted. Choose a new password.', data });
  } catch (error) {
    return next(error);
  }
}

export async function resetPassword(request, response, next) {
  try {
    await resetPasswordWithToken(request.body.token, request.body.password, clientInfo(request));
    return response.status(200).json({
      success: true,
      message: 'Your password has been reset. You can now sign in.',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

export async function passwordHelp(request, response, next) {
  try {
    await submitPasswordHelpRequest(request.body.email, clientInfo(request));
    // Same answer whether or not the email belongs to an account.
    return response.status(200).json({
      success: true,
      message:
        'If that email belongs to an account, the Pastor and the Director of Admin have been told. They will send you a new password.',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

export async function changePassword(request, response, next) {
  try {
    const result = await changeOwnPassword(
      request.user.sub,
      request.body.currentPassword,
      request.body.newPassword,
      clientInfo(request),
    );
    return response
      .status(200)
      .json({ success: true, message: 'Your password has been changed.', data: result });
  } catch (error) {
    return next(error);
  }
}
