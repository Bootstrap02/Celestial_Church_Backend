import { mongoose } from '../config/database.js';
import { Appointment } from '../models/appointment.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Person } from '../models/person.model.js';
import { periodOf } from './payment-record.js';
import {
  assertValidParent,
  HierarchyError,
  LEVELS,
  isCurrent,
  visibleParishIds,
  wouldCreateCycle,
} from './hierarchy.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    const error = new HierarchyError('Database access is unavailable.', 'DATABASE_UNAVAILABLE');
    error.status = 503;
    throw error;
  }
}

function notFound(label) {
  const error = new HierarchyError(`${label} not found.`, 'NOT_FOUND');
  error.status = 404;
  return error;
}

const unitView = (unit) => ({
  id: String(unit._id),
  type: unit.type,
  name: unit.name,
  code: unit.code,
  parentId: unit.parent ? String(unit.parent._id ?? unit.parent) : null,
  status: unit.status,
  billingStartPeriod: unit.billingStartPeriod ?? null,
});

const appointmentView = (item) => ({
  id: String(item._id),
  unitId: String(item.unit._id ?? item.unit),
  personId: String(item.person._id ?? item.person),
  personName: item.person?.fullName ?? undefined,
  position: item.position,
  startDate: item.startDate ? new Date(item.startDate).toISOString() : null,
  endDate: item.endDate ? new Date(item.endDate).toISOString() : null,
});

/** Plain objects in the shape hierarchy.js expects. */
async function loadStructure() {
  const [units, appointments] = await Promise.all([
    OrganisationUnit.find({}).lean(),
    Appointment.find({}).lean(),
  ]);
  return {
    units: units.map((unit) => ({
      id: String(unit._id),
      type: unit.type,
      parentId: unit.parent ? String(unit.parent) : null,
    })),
    appointments: appointments.map((item) => ({
      id: String(item._id),
      unitId: String(item.unit),
      personId: String(item.person),
      position: item.position,
      startDate: item.startDate,
      endDate: item.endDate,
    })),
  };
}

export async function listUnits({ type, parentId, q = '' } = {}) {
  ensureDatabaseReady();
  const filter = {};
  if (type) filter.type = type;
  if (parentId) filter.parent = parentId;
  if (q) filter.name = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const units = await OrganisationUnit.find(filter).sort({ type: 1, name: 1 }).limit(500);
  const ids = units.map((unit) => unit._id);
  const current = await Appointment.find({ unit: { $in: ids }, endDate: null }).populate(
    'person',
    'firstName lastName fullName',
  );
  const holderByUnit = new Map(current.map((item) => [String(item.unit), item]));
  return units.map((unit) => ({
    ...unitView(unit),
    currentHolder: holderByUnit.has(String(unit._id))
      ? {
          appointmentId: String(holderByUnit.get(String(unit._id))._id),
          personId: String(holderByUnit.get(String(unit._id)).person._id),
          name:
            holderByUnit.get(String(unit._id)).person.fullName ||
            `${holderByUnit.get(String(unit._id)).person.firstName} ${holderByUnit.get(String(unit._id)).person.lastName}`,
        }
      : null, // vacant
  }));
}

export async function createUnit(input) {
  ensureDatabaseReady();
  const parent = input.parentId ? await OrganisationUnit.findById(input.parentId) : null;
  if (input.parentId && !parent) throw notFound('Parent unit');
  assertValidParent(input.type, parent);
  const unit = await OrganisationUnit.create({
    type: input.type,
    name: input.name,
    code: input.code,
    parent: parent?._id ?? null,
    // Every unit is a church that pays upward, so every unit has a month it is expected to start paying.
    billingStartPeriod: input.billingStartPeriod ?? periodOf(new Date()),
  });
  return unitView(unit);
}

/** Rename, move to another parent (same level above), or deactivate. Applied after approval. */
export async function updateUnit(unitId, updates = {}) {
  ensureDatabaseReady();
  const unit = await OrganisationUnit.findById(unitId);
  if (!unit) throw notFound('Unit');
  if (updates.parentId !== undefined) {
    const parent = updates.parentId ? await OrganisationUnit.findById(updates.parentId) : null;
    if (updates.parentId && !parent) throw notFound('Parent unit');
    assertValidParent(unit.type, parent);
    const { units } = await loadStructure();
    if (wouldCreateCycle(units, unit._id, parent?._id)) {
      throw new HierarchyError('A unit cannot be placed under itself.');
    }
    unit.parent = parent?._id ?? null;
  }
  if (updates.name !== undefined) unit.name = updates.name;
  if (updates.code !== undefined) unit.code = updates.code;
  if (updates.status !== undefined) unit.status = updates.status;
  await unit.save();
  return unitView(unit);
}

export async function listAppointments(unitId) {
  ensureDatabaseReady();
  const items = await Appointment.find({ unit: unitId })
    .sort({ startDate: -1 })
    .populate('person', 'firstName lastName fullName');
  return items.map(appointmentView);
}

/** Puts a person in charge of a unit. One current holder per unit: end the old one first. */
export async function appoint({ unitId, personId, startDate }, actor) {
  ensureDatabaseReady();
  const unit = await OrganisationUnit.findById(unitId);
  if (!unit) throw notFound('Unit');
  if (unit.status !== 'active') throw new HierarchyError('This unit is inactive.', 'UNIT_INACTIVE');
  const person = await Person.findById(personId);
  if (!person) throw notFound('Person');

  const position = LEVELS.find((level) => level.type === unit.type).position;
  const holder = await Appointment.findOne({ unit: unit._id, position, endDate: null });
  if (holder) {
    const error = new HierarchyError(
      'This post already has a current holder. End their appointment first.',
      'POST_ALREADY_HELD',
    );
    error.status = 409;
    throw error;
  }
  // A parish shepherd belongs to exactly one parish at a time.
  if (position === 'priest') {
    const elsewhere = await Appointment.findOne({
      person: person._id,
      position: 'priest',
      endDate: null,
    });
    if (elsewhere) {
      const error = new HierarchyError(
        'This person already leads another parish.',
        'ALREADY_APPOINTED',
      );
      error.status = 409;
      throw error;
    }
  }
  const item = await Appointment.create({
    unit: unit._id,
    person: person._id,
    position,
    startDate: startDate ? new Date(startDate) : new Date(),
    createdBy: actor.id,
  });
  return appointmentView(item);
}

export async function endAppointment(appointmentId, { endDate } = {}, actor) {
  ensureDatabaseReady();
  const item = await Appointment.findById(appointmentId);
  if (!item) throw notFound('Appointment');
  if (item.endDate)
    throw new HierarchyError('This appointment has already ended.', 'ALREADY_ENDED');
  const end = endDate ? new Date(endDate) : new Date();
  if (end < item.startDate) throw new HierarchyError('End date cannot be before the start date.');
  item.endDate = end;
  item.endedBy = actor.id;
  await item.save();
  return appointmentView(item);
}

/** Parishes a signed-in officer may see, from their own current appointments. */
export async function myParishes(personId) {
  ensureDatabaseReady();
  const { units, appointments } = await loadStructure();
  const ids = visibleParishIds(units, appointments, personId);
  const parishes = await OrganisationUnit.find({ _id: { $in: ids } }).sort({ name: 1 });
  return parishes.map(unitView);
}

export { loadStructure, isCurrent };
