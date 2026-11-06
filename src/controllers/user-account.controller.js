import {
  createUserAccountForPerson,
  deactivateUserAccount,
  getUserAccountById,
  listUserAccounts,
  updateUserAccountById,
} from '../services/user-account.service.js';

export async function listUserAccountsController(request, response, next) {
  try {
    const { q = '', page = 1, limit = 25 } = request.validatedQuery || request.query;
    const payload = await listUserAccounts({
      q: String(q),
      page: Number(page) || 1,
      limit: Number(limit) || 25,
    });
    return response.status(200).json({
      success: true,
      message: 'User accounts retrieved successfully.',
      data: payload,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getUserAccountController(request, response, next) {
  try {
    const payload = await getUserAccountById(request.params.id);
    return response.status(200).json({
      success: true,
      message: 'User account retrieved successfully.',
      data: payload,
    });
  } catch (error) {
    return next(error);
  }
}

export async function createUserAccountController(request, response, next) {
  try {
    const payload = await createUserAccountForPerson(request.body || {}, request.user);
    return response.status(201).json({
      success: true,
      message: 'User account created successfully.',
      data: payload,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateUserAccountController(request, response, next) {
  try {
    const payload = await updateUserAccountById(
      request.params.id,
      request.body || {},
      request.user,
    );
    return response.status(200).json({
      success: true,
      message: 'User account updated successfully.',
      data: payload,
    });
  } catch (error) {
    return next(error);
  }
}

export async function deactivateUserAccountController(request, response, next) {
  try {
    const payload = await deactivateUserAccount(request.params.id, request.user);
    return response.status(200).json({
      success: true,
      message: 'User account deactivated successfully.',
      data: payload,
    });
  } catch (error) {
    return next(error);
  }
}
