import { mongoose } from '../config/database.js';
import { Person } from '../models/person.model.js';
import { validateBankAccount } from './bank-account.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    const error = new Error(
      'Database access is unavailable. Configure MongoDB to manage people records.',
    );
    error.code = 'DATABASE_UNAVAILABLE';
    error.status = 503;
    throw error;
  }
}

function serializePerson(person) {
  return {
    id: String(person._id),
    firstName: person.firstName,
    lastName: person.lastName,
    middleName: person.middleName || '',
    fullName: person.fullName || `${person.firstName || ''} ${person.lastName || ''}`.trim(),
    email: person.email || '',
    phone: person.phone || '',
    gender: person.gender || 'prefer-not-to-say',
    dateOfBirth: person.dateOfBirth ? new Date(person.dateOfBirth).toISOString() : null,
    status: person.status || 'active',
    bankAccount: person.bankAccount?.last4
      ? {
          bankCode: person.bankAccount.bankCode,
          bankName: person.bankAccount.bankName || '',
          accountName: person.bankAccount.accountName,
          accountNumberMasked: `******${person.bankAccount.last4}`,
          confirmed: Boolean(person.bankAccount.confirmedAt),
        }
      : null,
    createdAt: person.createdAt ? new Date(person.createdAt).toISOString() : null,
    updatedAt: person.updatedAt ? new Date(person.updatedAt).toISOString() : null,
  };
}

/** Validated bank details ready to store. The full number goes in once; only the last four are shown. */
function toStoredBankAccount(input) {
  const clean = validateBankAccount(input);
  return { ...clean, last4: clean.accountNumber.slice(-4), confirmedAt: null };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Search words typed by a person: every word must be found in the first name, middle name, last name,
 * email or phone (in any order), so "ada ok" and "okafor ada" both find Ada Okafor.
 * Returns a MongoDB filter, or null when nothing was typed.
 */
export function personSearchFilter(q) {
  const words = String(q ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  if (words.length === 0) return null;
  return {
    $and: words.map((word) => {
      const query = escapeRegex(word.slice(0, 100));
      return {
        $or: [
          { firstName: { $regex: query, $options: 'i' } },
          { middleName: { $regex: query, $options: 'i' } },
          { lastName: { $regex: query, $options: 'i' } },
          { email: { $regex: query, $options: 'i' } },
          { phone: { $regex: query, $options: 'i' } },
        ],
      };
    }),
  };
}

export async function listPeople({ q = '', status, limit = 50, page = 1 } = {}) {
  ensureDatabaseReady();

  const normalizedPage = Math.max(1, Number(page) || 1);
  const normalizedLimit = Math.min(Math.max(1, Number(limit) || 50), 200);

  const filter = {};
  if (status) filter.status = status;
  const search = personSearchFilter(q);
  if (search) Object.assign(filter, search);

  const total = await Person.countDocuments(filter);
  const results = await Person.find(filter)
    .sort({ createdAt: -1 })
    .skip((normalizedPage - 1) * normalizedLimit)
    .limit(normalizedLimit);

  return {
    items: results.map(serializePerson),
    pagination: {
      page: normalizedPage,
      limit: normalizedLimit,
      total,
      pages: Math.max(1, Math.ceil(total / normalizedLimit)),
    },
  };
}

export async function getPersonById(personId) {
  ensureDatabaseReady();
  const person = await Person.findById(personId);
  if (!person) {
    const error = new Error('Person record not found.');
    error.code = 'PERSON_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  return serializePerson(person);
}

export async function createPerson(input = {}) {
  ensureDatabaseReady();

  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();

  if (!firstName || !lastName) {
    const error = new Error('First name and last name are required.');
    error.code = 'VALIDATION_ERROR';
    error.status = 400;
    throw error;
  }

  const person = await Person.create({
    firstName,
    lastName,
    middleName: String(input.middleName ?? '').trim(),
    email: String(input.email ?? '')
      .trim()
      .toLowerCase(),
    phone: String(input.phone ?? '').trim(),
    gender: input.gender ?? 'prefer-not-to-say',
    dateOfBirth: input.dateOfBirth ?? null,
    status: input.status ?? 'active',
    ...(input.bankAccount ? { bankAccount: toStoredBankAccount(input.bankAccount) } : {}),
  });

  return serializePerson(person);
}

export async function updatePerson(personId, updates = {}) {
  ensureDatabaseReady();

  const person = await Person.findById(personId);
  if (!person) {
    const error = new Error('Person record not found.');
    error.code = 'PERSON_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  if (updates.firstName !== undefined) person.firstName = String(updates.firstName).trim();
  if (updates.lastName !== undefined) person.lastName = String(updates.lastName).trim();
  if (updates.middleName !== undefined) person.middleName = String(updates.middleName).trim();
  if (updates.email !== undefined) person.email = String(updates.email).trim().toLowerCase();
  if (updates.phone !== undefined) person.phone = String(updates.phone).trim();
  if (updates.gender !== undefined) person.gender = updates.gender;
  if (updates.dateOfBirth !== undefined)
    person.dateOfBirth = updates.dateOfBirth ? new Date(updates.dateOfBirth) : null;
  if (updates.status !== undefined) person.status = updates.status;
  // New or changed bank details must be confirmed again before the next payout.
  if (updates.bankAccount !== undefined) {
    person.bankAccount = updates.bankAccount ? toStoredBankAccount(updates.bankAccount) : null;
  }

  await person.save();
  return serializePerson(person);
}

export async function archivePerson(personId) {
  ensureDatabaseReady();
  const person = await Person.findById(personId);
  if (!person) {
    const error = new Error('Person record not found.');
    error.code = 'PERSON_NOT_FOUND';
    error.status = 404;
    throw error;
  }

  person.status = 'archived';
  await person.save();
  return serializePerson(person);
}
