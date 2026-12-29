import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCHEDULE,
  isDue,
  periodToPrepare,
  stageOf,
  timetableFor,
  validateSchedule,
  watParts,
} from '../src/services/payout-schedule.js';

// Nigerian time is UTC+1: 08:00 on the 15th is 07:00 UTC.
const at = (iso) => new Date(iso);

describe('timetable', () => {
  it('prepares last month on the 1st, in Nigerian time', () => {
    expect(periodToPrepare(at('2026-11-01T00:30:00+01:00'))).toBe('2026-10');
    expect(periodToPrepare(at('2026-10-31T23:30:00+01:00'))).toBe('2026-09');
    expect(periodToPrepare(at('2027-01-05T12:00:00+01:00'))).toBe('2026-12');
  });
  it('sets the 15th at 8am Nigerian time as the send time for the month before', () => {
    const table = timetableFor('2026-10');
    expect(table.dueAt.toISOString()).toBe('2026-11-15T07:00:00.000Z');
    expect(table.auditFrom.toISOString()).toBe('2026-11-05T23:00:00.000Z');
    expect(table.prepareFrom.toISOString()).toBe('2026-10-31T23:00:00.000Z');
  });
  it('rolls over the year', () => {
    expect(timetableFor('2026-12').dueAt.toISOString()).toBe('2027-01-15T07:00:00.000Z');
  });
  it('is not due at 7:59 and is due at 8:00', () => {
    expect(isDue('2026-10', at('2026-11-15T07:59:00+01:00'))).toBe(false);
    expect(isDue('2026-10', at('2026-11-15T08:00:00+01:00'))).toBe(true);
  });
  it('reads Nigerian calendar parts', () => {
    expect(watParts(at('2026-11-14T23:30:00Z'))).toMatchObject({ month: 11, day: 15, hour: 0 });
  });
});

describe('stages and settings', () => {
  const now = (iso) => at(iso);
  const stage = (status, iso) =>
    stageOf({ period: '2026-10', batch: status ? { status } : null, now: now(iso) });
  it('names the stage of the month', () => {
    expect(stage(null, '2026-11-02T10:00:00+01:00')).toBe('not-prepared');
    expect(stage('pending', '2026-11-03T10:00:00+01:00')).toBe('awaiting-audit');
    expect(stage('pending', '2026-11-06T10:00:00+01:00')).toBe('audit-due');
    expect(stage('awaiting-director', '2026-11-07T10:00:00+01:00')).toBe('approving');
    expect(stage('awaiting-pastor', '2026-11-08T10:00:00+01:00')).toBe('approving');
  });
  it('tells the person with the letter when payday has come', () => {
    expect(stage('approved', '2026-11-10T10:00:00+01:00')).toBe('ready-for-bank');
    expect(stage('approved', '2026-11-15T08:00:00+01:00')).toBe('send-to-bank-now');
    expect(stage('sent-to-bank', '2026-11-16T08:00:00+01:00')).toBe('with-bank');
    expect(stage('paid', '2026-11-20T08:00:00+01:00')).toBe('paid');
    expect(stage('rejected', '2026-11-20T08:00:00+01:00')).toBe('rejected');
  });
  it('validates settings: days must be in order, hour within the day', () => {
    expect(validateSchedule({})).toEqual(DEFAULT_SCHEDULE);
    expect(() => validateSchedule({ payoutDay: 5 })).toThrow(/order/);
    expect(() => validateSchedule({ payoutHour: 24 })).toThrow(/hour/i);
  });
});
