/**
 * Pure church-structure rules (no database), so they can be tested and reused by the earnings
 * and jurisdiction code.
 *
 * Structure (confirmed by the owner): a PARISH belongs to exactly one ARCHDIOCESE; an archdiocese
 * has many parishes. Above the archdiocese the chain continues: superintendent, general
 * superintendent, regional head. The names of the levels and their order are configuration
 * (LEVELS below), because the church has not fixed the position of every level.
 *
 * A unit's `parentId` points one level up. A level with nobody currently appointed is VACANT.
 */

/** Bottom to top. `position` is the appointment held by the person who heads a unit of that type. */
export const LEVELS = Object.freeze([
  { type: 'parish', position: 'priest' },
  { type: 'archdiocese', position: 'archdiocese' },
  { type: 'superintendency', position: 'superintendent' },
  { type: 'general-superintendency', position: 'general-superintendent' },
  { type: 'region', position: 'regional-head' },
]);

export const UNIT_TYPES = Object.freeze(LEVELS.map((level) => level.type));
export const POSITIONS = Object.freeze(LEVELS.map((level) => level.position));

export class HierarchyError extends Error {
  constructor(message, code = 'INVALID_STRUCTURE') {
    super(message);
    this.name = 'HierarchyError';
    this.code = code;
    this.status = 400;
  }
}

const levelIndex = (type) => LEVELS.findIndex((level) => level.type === type);

/**
 * The post held by whoever heads a unit of this type. The authority goes with the PLACE: whoever is
 * appointed to a Superintendency is its Superintendent, and the next person appointed there takes
 * over the title and the place together.
 */
export function positionForType(type) {
  const index = levelIndex(type);
  if (index === -1) throw new HierarchyError(`Unknown unit type: ${type}`, 'INVALID_UNIT_TYPE');
  return LEVELS[index].position;
}

/** The type a unit's parent must have, or null for the top level. */
export function parentTypeFor(type) {
  const index = levelIndex(type);
  if (index === -1) throw new HierarchyError(`Unknown unit type: ${type}`, 'INVALID_UNIT_TYPE');
  return LEVELS[index + 1]?.type ?? null;
}

/**
 * Checks a unit may sit under a parent. A parish needs exactly one archdiocese parent;
 * every other level needs the level directly above it. The top level has no parent.
 */
export function assertValidParent(type, parent) {
  const expected = parentTypeFor(type);
  if (expected === null) {
    if (parent) throw new HierarchyError(`A ${type} cannot have a parent.`);
    return;
  }
  if (!parent) throw new HierarchyError(`A ${type} must belong to one ${expected}.`);
  if (parent.type !== expected) {
    throw new HierarchyError(`A ${type} must belong to a ${expected}, not a ${parent.type}.`);
  }
}

/** True if moving `unitId` under `newParentId` would put a unit under itself. */
export function wouldCreateCycle(units, unitId, newParentId) {
  const byId = new Map(units.map((unit) => [String(unit.id), unit]));
  let cursor = newParentId == null ? null : String(newParentId);
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    if (cursor === String(unitId)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ? String(byId.get(cursor).parentId) : null;
  }
  return false;
}

/** The unit itself followed by each ancestor, nearest first. */
export function ancestorsOf(units, unitId) {
  const byId = new Map(units.map((unit) => [String(unit.id), unit]));
  const chain = [];
  const seen = new Set();
  let cursor = byId.get(String(unitId));
  while (cursor && !seen.has(String(cursor.id))) {
    chain.push(cursor);
    seen.add(String(cursor.id));
    cursor = cursor.parentId ? byId.get(String(cursor.parentId)) : undefined;
  }
  return chain;
}

/** The unit itself and everything beneath it (children, grandchildren, ...). */
export function descendantIds(units, unitId) {
  const children = new Map();
  for (const unit of units) {
    const key = unit.parentId ? String(unit.parentId) : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(String(unit.id));
  }
  const result = [];
  const stack = [String(unitId)];
  while (stack.length) {
    const next = stack.pop();
    if (result.includes(next)) continue;
    result.push(next);
    stack.push(...(children.get(next) ?? []));
  }
  return result;
}

/** An appointment is current on `date` if it has started and has not ended. */
export function isCurrent(appointment, date = new Date()) {
  const at = new Date(date).getTime();
  const starts = appointment.startDate ? new Date(appointment.startDate).getTime() : -Infinity;
  const ends = appointment.endDate ? new Date(appointment.endDate).getTime() : Infinity;
  return starts <= at && at < ends;
}

/**
 * Who holds each earning level above a paying unit on a given date.
 * Returns levels from the first earner above the parish upward, ready for calculateEarnings:
 *   [{ key: 'archdiocese', unitId, beneficiaryId }, ...]
 * `beneficiaryId` is null where the level is vacant (its percentage still applies and stays
 * in the central account). The paying unit itself is not included: its head only pays.
 *
 * @param units         [{ id, type, parentId }]
 * @param appointments  [{ unitId, personId, position, startDate, endDate }]
 */
export function resolveEarningChain(units, appointments, payerUnitId, date = new Date()) {
  const chain = ancestorsOf(units, payerUnitId);
  if (chain.length === 0) throw new HierarchyError('Unit not found.', 'NOT_FOUND');
  // Every unit is a church that pays upward: a parish, and also a superintendency, a general
  // superintendency or a region run by its head. A unit pays only the levels ABOVE itself.
  const payerIndex = levelIndex(chain[0].type);
  if (payerIndex === -1) throw new HierarchyError('This unit cannot make payments.');

  const holderOf = (unit) => {
    const level = LEVELS[levelIndex(unit.type)];
    const holders = appointments.filter(
      (item) =>
        String(item.unitId) === String(unit.id) &&
        item.position === level.position &&
        isCurrent(item, date),
    );
    // Should never happen (one holder per unit is enforced), but never pay two people silently.
    if (holders.length > 1) {
      throw new HierarchyError(
        `More than one current ${level.position} for the same unit.`,
        'AMBIGUOUS_HOLDER',
      );
    }
    return holders[0]?.personId ?? null;
  };

  // Nobody earns from the church they head themselves: an officer above this unit's level who also
  // heads THIS unit pays like any shepherd, and his level counts as vacant for this unit only (that
  // share stays in the central account; levels are never skipped).
  const payerPosition = LEVELS[payerIndex].position;
  const payerHeads = appointments
    .filter(
      (item) =>
        String(item.unitId) === String(chain[0].id) &&
        item.position === payerPosition &&
        isCurrent(item, date),
    )
    .map((item) => String(item.personId));

  // Walk up from the level above the payer, and fill any missing intermediate level as vacant so no level is skipped.
  const earners = [];
  for (let index = payerIndex + 1; index < LEVELS.length; index += 1) {
    const unit = chain.find((candidate) => candidate.type === LEVELS[index].type);
    const holder = unit ? holderOf(unit) : null;
    const runsThisUnit = holder != null && payerHeads.includes(String(holder));
    earners.push({
      key: LEVELS[index].position,
      unitId: unit ? String(unit.id) : null,
      beneficiaryId: runsThisUnit ? null : holder,
      ...(runsThisUnit ? { ownParish: true } : {}),
    });
  }
  return earners;
}

/**
 * Which parishes a person may see payments for, on a given date.
 *  - The shepherd of a parish: that parish only.
 *  - An archdiocese or higher: every parish under the unit they head.
 * Returns parish unit ids. A person with several appointments gets the union.
 */
export function visibleParishIds(units, appointments, personId, date = new Date()) {
  // Every unit can pay (a parish, or a superintendency run by its head, and so on).
  const parishes = new Set(units.map((unit) => String(unit.id)));
  const visible = new Set();
  for (const item of appointments) {
    if (String(item.personId) !== String(personId) || !isCurrent(item, date)) continue;
    for (const id of descendantIds(units, item.unitId)) {
      if (parishes.has(id)) visible.add(id);
    }
  }
  return [...visible];
}

/** Whether `person` may see `parishId`'s records. */
export function canSeeParish(units, appointments, personId, parishId, date = new Date()) {
  return visibleParishIds(units, appointments, personId, date).includes(String(parishId));
}
