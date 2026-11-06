import {
  archivePerson,
  createPerson,
  getPersonById,
  listPeople,
  updatePerson,
} from '../services/person.service.js';

export async function listPeopleController(request, response, next) {
  try {
    const { q, status, limit, page } = request.validatedQuery || request.query;
    const people = await listPeople({
      q: String(q ?? ''),
      status: status ? String(status) : '',
      limit: limit ? Number(limit) : 50,
      page: page ? Number(page) : 1,
    });
    return response.status(200).json({
      success: true,
      message: 'People records retrieved successfully.',
      data: people,
    });
  } catch (error) {
    return next(error);
  }
}

export async function createPersonController(request, response, next) {
  try {
    const person = await createPerson(request.body || {});
    return response.status(201).json({
      success: true,
      message: 'Person record created successfully.',
      data: person,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getPersonController(request, response, next) {
  try {
    const person = await getPersonById(request.params.id);
    return response.status(200).json({
      success: true,
      message: 'Person record retrieved successfully.',
      data: person,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updatePersonController(request, response, next) {
  try {
    const person = await updatePerson(request.params.id, request.body || {});
    return response.status(200).json({
      success: true,
      message: 'Person record updated successfully.',
      data: person,
    });
  } catch (error) {
    return next(error);
  }
}

export async function archivePersonController(request, response, next) {
  try {
    const person = await archivePerson(request.params.id);
    return response.status(200).json({
      success: true,
      message: 'Person record archived successfully.',
      data: person,
    });
  } catch (error) {
    return next(error);
  }
}
