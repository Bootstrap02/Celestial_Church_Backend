import {
  createShepherd,
  deactivateShepherd,
  getShepherdById,
  listShepherds,
  updateShepherd,
} from '../services/shepherd.service.js';

export async function listShepherdsController(request, response, next) {
  try {
    const { q, status, limit, page } = request.validatedQuery || request.query;
    const shepherds = await listShepherds({
      q: String(q ?? ''),
      status: status ? String(status) : '',
      limit: limit ? Number(limit) : 50,
      page: page ? Number(page) : 1,
    });
    return response.status(200).json({
      success: true,
      message: 'Shepherd records retrieved successfully.',
      data: shepherds,
    });
  } catch (error) {
    return next(error);
  }
}

export async function createShepherdController(request, response, next) {
  try {
    const shepherd = await createShepherd(request.body || {});
    return response.status(201).json({
      success: true,
      message: 'Shepherd record created successfully.',
      data: shepherd,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getShepherdController(request, response, next) {
  try {
    const shepherd = await getShepherdById(request.params.id);
    return response.status(200).json({
      success: true,
      message: 'Shepherd record retrieved successfully.',
      data: shepherd,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateShepherdController(request, response, next) {
  try {
    const shepherd = await updateShepherd(request.params.id, request.body || {});
    return response.status(200).json({
      success: true,
      message: 'Shepherd record updated successfully.',
      data: shepherd,
    });
  } catch (error) {
    return next(error);
  }
}

export async function deactivateShepherdController(request, response, next) {
  try {
    const shepherd = await deactivateShepherd(request.params.id);
    return response.status(200).json({
      success: true,
      message: 'Shepherd record retired successfully.',
      data: shepherd,
    });
  } catch (error) {
    return next(error);
  }
}
