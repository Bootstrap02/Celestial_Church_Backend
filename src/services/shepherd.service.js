import { mongoose } from '../config/database.js';
import { Person } from '../models/person.model.js';
import { Shepherd } from '../models/shepherd.model.js';
import { personSearchFilter } from './person.service.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    const error = new Error(
      'Database access is unavailable. Configure MongoDB to manage shepherd records.',
    );
    error.code = 'DATABASE_UNAVAILABLE';
    error.status = 503;
    throw error;
  }
}

function serializeShepherd(shepherd) {
  return {
    id: String(shepherd._id),
    personId: shepherd.person ? String(shepherd.person._id || shepherd.person) : null,
    person:
      shepherd.person && typeof shepherd.person === 'object'
        ? {
            id: String(shepherd.person._id),
            firstName: shepherd.person.firstName || '',
            lastName: shepherd.person.lastName || '',
            middleName: shepherd.person.middleName || '',
            fullName:
              shepherd.person.fullName ||
              `${shepherd.person.firstName || ''} ${shepherd.person.lastName || ''}`.trim(),
            email: shepherd.person.email || '',
            phone: shepherd.person.phone || '',
          }
        : null,
    shepherdNumber: shepherd.shepherdNumber,
    appointment: shepherd.appointment,
    currentParish: shepherd.currentParish || '',
    status: shepherd.status,
    serviceHistory: Array.isArray(shepherd.serviceHistory) ? shepherd.serviceHistory : [],
    appointmentHistory: Array.isArray(shepherd.appointmentHistory)
      ? shepherd.appointmentHistory
      : [],
    createdAt: shepherd.createdAt ? new Date(shepherd.createdAt).toISOString() : null,
    updatedAt: shepherd.updatedAt ? new Date(shepherd.updatedAt).toISOString() : null,
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listShepherds({ q = '', status, limit = 50, page = 1 } = {}) {
  ensureDatabaseReady();

  const normalizedPage = Math.max(1, Number(page) || 1);
  const normalizedLimit = Math.min(Math.max(1, Number(limit) || 50), 200);

  const filter = {};
  if (status) filter.status = status;
  if (q) {
    const query = escapeRegex(String(q).slice(0, 100));
    const clauses = [
      { shepherdNumber: { $regex: query, $options: 'i' } },
      { currentParish: { $regex: query, $options: 'i' } },
    ];
    // Also find a shepherd by the person's name, email or phone.
    const personFilter = personSearchFilter(q);
    if (personFilter) {
      const matches = await Person.find(personFilter).select('_id').limit(500).lean();
      const personIds = matches.map((entry) => entry._id);
      if (personIds.length > 0) clauses.push({ person: { $in: personIds } });
    }
    filter.$or = clauses;
  }

  const total = await Shepherd.countDocuments(filter);
  const results = await Shepherd.find(filter)
    .populate('person')
    .sort({ createdAt: -1 })
    .skip((normalizedPage - 1) * normalizedLimit)
    .limit(normalizedLimit);

  return {
    items: results.map(serializeShepherd),
    pagination: {
      page: normalizedPage,
      limit: normalizedLimit,
      total,
      pages: Math.max(1, Math.ceil(total / normalizedLimit)),
    },
  };
}

export async function getShepherdById(shepherdId) {
  ensureDatabaseReady();
  const shepherd = await Shepherd.findById(shepherdId).populate('person');
  if (!shepherd) {
    const error = new Error('Shepherd record not found.');
    error.code = 'SHEPHERD_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  return serializeShepherd(shepherd);
}

export async function createShepherd(input = {}) {
  ensureDatabaseReady();

  const personId = String(input.personId ?? input.person ?? '').trim();
  const shepherdNumber = String(input.shepherdNumber ?? '').trim();
  if (!personId || !shepherdNumber) {
    const error = new Error('Person ID and shepherd number are required.');
    error.code = 'VALIDATION_ERROR';
    error.status = 400;
    throw error;
  }

  const person = await Person.findById(personId);
  if (!person) {
    const error = new Error('The referenced person record does not exist.');
    error.code = 'PERSON_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  const personAlreadyHasShepherd = await Shepherd.findOne({ person: personId });
  if (personAlreadyHasShepherd) {
    const error = new Error('This person already has a shepherd record.');
    error.code = 'SHEPHERD_PERSON_EXISTS';
    error.status = 409;
    throw error;
  }

  const existingShepherd = await Shepherd.findOne({ shepherdNumber: shepherdNumber.toUpperCase() });
  if (existingShepherd) {
    const error = new Error('A shepherd record already exists with this number.');
    error.code = 'SHEPHERD_NUMBER_EXISTS';
    error.status = 409;
    throw error;
  }

  const shepherd = await Shepherd.create({
    person: personId,
    shepherdNumber: shepherdNumber.toUpperCase(),
    appointment: input.appointment ?? 'member',
    currentParish: String(input.currentParish ?? '').trim(),
    status: input.status ?? 'active',
    serviceHistory: Array.isArray(input.serviceHistory) ? input.serviceHistory : [],
    appointmentHistory: [
      {
        appointment: input.appointment ?? 'member',
        currentParish: String(input.currentParish ?? '').trim(),
        status: input.status ?? 'active',
        effectiveAt: new Date(),
      },
    ],
  });

  const populated = await shepherd.populate('person');
  return serializeShepherd(populated);
}

export async function updateShepherd(shepherdId, updates = {}) {
  ensureDatabaseReady();

  const shepherd = await Shepherd.findById(shepherdId);
  if (!shepherd) {
    const error = new Error('Shepherd record not found.');
    error.code = 'SHEPHERD_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  const previous = {
    appointment: shepherd.appointment,
    currentParish: shepherd.currentParish || '',
    status: shepherd.status,
  };
  if (updates.appointment !== undefined) shepherd.appointment = updates.appointment;
  if (updates.currentParish !== undefined)
    shepherd.currentParish = String(updates.currentParish).trim();
  if (updates.status !== undefined) shepherd.status = updates.status;

  if (
    previous.appointment !== shepherd.appointment ||
    previous.currentParish !== shepherd.currentParish ||
    previous.status !== shepherd.status
  ) {
    const changedAt = new Date();
    const history = shepherd.appointmentHistory || [];
    if (history.length) {
      history[history.length - 1].endedAt = changedAt;
    } else {
      history.push({
        ...previous,
        effectiveAt: shepherd.createdAt || changedAt,
        endedAt: changedAt,
      });
    }
    history.push({
      appointment: shepherd.appointment,
      currentParish: shepherd.currentParish || '',
      status: shepherd.status,
      effectiveAt: changedAt,
    });
    shepherd.appointmentHistory = history;
  }

  await shepherd.save();
  const populated = await shepherd.populate('person');
  return serializeShepherd(populated);
}

export async function deactivateShepherd(shepherdId) {
  ensureDatabaseReady();
  const shepherd = await Shepherd.findById(shepherdId);
  if (!shepherd) {
    const error = new Error('Shepherd record not found.');
    error.code = 'SHEPHERD_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  if (shepherd.status !== 'retired') {
    const previousStatus = shepherd.status;
    shepherd.status = 'retired';
    const changedAt = new Date();
    const history = shepherd.appointmentHistory || [];
    if (history.length) {
      history[history.length - 1].endedAt = changedAt;
    } else {
      history.push({
        appointment: shepherd.appointment,
        currentParish: shepherd.currentParish || '',
        status: previousStatus,
        effectiveAt: shepherd.createdAt || changedAt,
        endedAt: changedAt,
      });
    }
    history.push({
      appointment: shepherd.appointment,
      currentParish: shepherd.currentParish || '',
      status: 'retired',
      effectiveAt: changedAt,
    });
    shepherd.appointmentHistory = history;
  }
  await shepherd.save();
  const populated = await shepherd.populate('person');
  return serializeShepherd(populated);
}
