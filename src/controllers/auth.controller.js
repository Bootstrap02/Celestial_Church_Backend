import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/authenticate.js';
import { UserAccount } from '../models/user-account.model.js';
import { getUserProfile, loginUserAccount, refreshUserSession } from '../services/auth.service.js';

export async function loginUser(request, response) {
  try {
    const result = await loginUserAccount(request.body?.email, request.body?.password);
    return response.status(200).json({
      success: true,
      message: 'Login successful.',
      data: result,
    });
  } catch (error) {
    return response.status(error.code === 'ACCOUNT_DISABLED' ? 403 : 401).json({
      success: false,
      message: error.message || 'Authentication failed.',
      error: {
        code: error.code || 'LOGIN_FAILED',
      },
    });
  }
}

export async function refreshUser(request, response) {
  try {
    const token = request.body?.refreshToken;
    const result = await refreshUserSession(token);
    return response.status(200).json({
      success: true,
      message: 'Access token refreshed.',
      data: result,
    });
  } catch (error) {
    return response.status(error.code === 'INVALID_TOKEN' ? 401 : 400).json({
      success: false,
      message: error.message || 'Unable to refresh the session.',
      error: {
        code: error.code || 'REFRESH_FAILED',
      },
    });
  }
}

export async function getCurrentUser(request, response) {
  try {
    const user = await getUserProfile(request.user.sub);
    return response.status(200).json({
      success: true,
      message: 'Current user profile retrieved successfully.',
      data: { user },
    });
  } catch (error) {
    return response.status(404).json({
      success: false,
      message: error.message || 'Unable to load the user profile.',
      error: {
        code: error.code || 'PROFILE_FETCH_FAILED',
      },
    });
  }
}

export async function logoutUser(_request, response) {
  return response.status(200).json({
    success: true,
    message: 'Logged out successfully.',
    data: null,
  });
}

export function requireAuthentication(request, response, next) {
  return authenticate(request, response, next);
}

export async function verifyTokenForTesting(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET);
}

export { UserAccount };
