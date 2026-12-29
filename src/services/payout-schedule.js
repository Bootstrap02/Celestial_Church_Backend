/**
 * Pure rules for WHEN things happen in the monthly payout (no database, no payment gateway).
 *
 * The church's timetable (all in Nigerian time, UTC+1, no daylight saving):
 *  - 1st of the month: the payout list for the month that just ended is prepared automatically.
 *  - 6th and 7th: the Accountant General audits the list and approves it, then the Director of Admin
 *    and the Pastor give their approvals.
 *  - 15th, 08:00: the bank letter and list should be with the bank. Nothing is sent by this system:
 *    a person downloads the letter after the third approval and takes it to the bank.
 *  - A list that has not had all three approvals is never released to the bank.
 *
 * The days and hour are settings, because the church may change them.
 */

const WAT_OFFSET_MS = 60 * 60 * 1000;

export const DEFAULT_SCHEDULE = Object.freeze({
  prepareDay: 1,
  auditFromDay: 6,
  auditToDay: 7,
  payoutDay: 15,
  payoutHour: 8,
});

export class ScheduleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScheduleError';
    this.code = 'INVALID_SCHEDULE';
  }
}

export function validateSchedule(input = {}) {
  const config = { ...DEFAULT_SCHEDULE, ...input };
  const whole = (value, min, max, label) => {
    if (!Number.isInteger(value) || value < min || value > max)
      throw new ScheduleError(`${label} must be a whole number from ${min} to ${max}.`);
  };
  whole(config.prepareDay, 1, 28, 'Prepare day');
  whole(config.auditFromDay, 1, 28, 'Audit start day');
  whole(config.auditToDay, 1, 28, 'Audit end day');
  whole(config.payoutDay, 1, 28, 'Payout day');
  whole(config.payoutHour, 0, 23, 'Payout hour');
  if (!(
    config.prepareDay <= config.auditFromDay &&
    config.auditFromDay <= config.auditToDay &&
    config.auditToDay <= config.payoutDay
  )) {
    throw new ScheduleError('The days must run in order: prepare, audit start, audit end, payout.');
  }
  return config;
}

/** Calendar parts of an instant, in Nigerian time. */
export function watParts(date) {
  const shifted = new Date(new Date(date).getTime() + WAT_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/** The instant at which a given Nigerian wall-clock time happens. */
function watInstant(year, month, day, hour = 0, minute = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - WAT_OFFSET_MS);
}

const pad = (n) => String(n).padStart(2, '0');

function nextMonthOf(period) {
  const [year, month] = period.split('-').map(Number);
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** The month whose earnings are paid out now: the month before the current one (Nigerian time). */
export function periodToPrepare(now, config = DEFAULT_SCHEDULE) {
  const { year, month, day } = watParts(now);
  if (day < config.prepareDay) return null;
  return month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`;
}

/** The dates for paying out the earnings of `period`. */
export function timetableFor(period, config = DEFAULT_SCHEDULE) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    throw new ScheduleError('Month must look like 2026-10.');
  const { year, month } = nextMonthOf(period);
  return {
    period,
    prepareFrom: watInstant(year, month, config.prepareDay),
    auditFrom: watInstant(year, month, config.auditFromDay),
    auditUntil: watInstant(year, month, config.auditToDay + 1), // end of the audit-to day
    dueAt: watInstant(year, month, config.payoutDay, config.payoutHour),
  };
}

/** True once payday has come: the bank letter should be with the bank by now. */
export function isDue(period, now, config = DEFAULT_SCHEDULE) {
  return new Date(now).getTime() >= timetableFor(period, config).dueAt.getTime();
}

/** Where a month stands, for the screen: which step of the timetable we are in. */
export function stageOf({ period, batch, now, config = DEFAULT_SCHEDULE }) {
  const table = timetableFor(period, config);
  const at = new Date(now).getTime();
  switch (batch?.status) {
    case 'paid':
      return 'paid';
    case 'sent-to-bank':
      return 'with-bank';
    case 'approved':
      return at >= table.dueAt.getTime() ? 'send-to-bank-now' : 'ready-for-bank';
    case 'awaiting-director':
    case 'awaiting-pastor':
      return 'approving';
    case 'rejected':
      return 'rejected';
    default:
  }
  if (!batch) return at >= table.prepareFrom.getTime() ? 'not-prepared' : 'not-started';
  return at >= table.auditFrom.getTime() ? 'audit-due' : 'awaiting-audit';
}
