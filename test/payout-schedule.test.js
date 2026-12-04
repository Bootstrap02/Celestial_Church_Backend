import { describe, expect, it } from 'vitest';
import {
  decideSend,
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

describe('when a batch may be sent (approval is absolute)', () => {
  const due = at('2026-11-15T09:00:00+01:00');
  it('NEVER sends an unapproved list, even long after the 15th', () => {
    for (const status of ['pending', 'rejected']) {
      expect(
        decideSend({ batch: { period: '2026-10', status }, now: at('2026-12-20T09:00:00+01:00') }),
      ).toEqual({ action: 'none', reason: 'NOT_APPROVED' });
    }
  });
  it('does not send an approved list before the 15th at 8am', () => {
    expect(
      decideSend({
        batch: { period: '2026-10', status: 'approved' },
        now: at('2026-11-14T20:00:00+01:00'),
      }),
    ).toMatchObject({ action: 'none', reason: 'NOT_DUE_YET' });
  });
  it('starts sending groups of 100 once due', () => {
    expect(decideSend({ batch: { period: '2026-10', status: 'approved' }, now: due })).toEqual({
      action: 'send',
      size: 100,
    });
  });
  it('waits for the one-minute spacing between groups', () => {
    const batch = {
      period: '2026-10',
      status: 'approved',
      sending: { lastChunkAt: at('2026-11-15T08:59:30+01:00') },
    };
    expect(decideSend({ batch, now: due })).toMatchObject({ action: 'wait', waitSeconds: 30 });
    expect(decideSend({ batch, now: at('2026-11-15T09:00:30+01:00') })).toMatchObject({
      action: 'send',
    });
  });
  it('an approved list approved late (after the 15th) goes out as soon as it is approved', () => {
    expect(
      decideSend({
        batch: { period: '2026-10', status: 'approved' },
        now: at('2026-11-16T10:00:00+01:00'),
      }),
    ).toMatchObject({ action: 'send' });
  });
  it('stops once completed, unless the Accountant General asked to send again by hand', () => {
    const done = { period: '2026-10', status: 'approved', sending: { completedAt: due } };
    expect(decideSend({ batch: done, now: at('2026-11-16T10:00:00+01:00') })).toMatchObject({
      action: 'none',
      reason: 'COMPLETED',
    });
    expect(
      decideSend({
        batch: { ...done, sending: { ...done.sending, requestedAt: due } },
        now: at('2026-11-16T10:00:00+01:00'),
      }),
    ).toMatchObject({ action: 'send' });
  });
  it('a manual start by the Accountant General works before the 15th, but only if approved', () => {
    expect(
      decideSend({
        batch: { period: '2026-10', status: 'approved', sending: { requestedAt: due } },
        now: at('2026-11-06T10:00:00+01:00'),
      }),
    ).toMatchObject({ action: 'send' });
    expect(
      decideSend({
        batch: { period: '2026-10', status: 'pending', sending: { requestedAt: due } },
        now: at('2026-11-06T10:00:00+01:00'),
      }),
    ).toMatchObject({ action: 'none' });
  });
});

describe('stages and settings', () => {
  it('names the stage of the month', () => {
    const now = (iso) => at(iso);
    expect(stageOf({ period: '2026-10', batch: null, now: now('2026-11-02T10:00:00+01:00') })).toBe(
      'not-prepared',
    );
    expect(
      stageOf({
        period: '2026-10',
        batch: { status: 'pending' },
        now: now('2026-11-03T10:00:00+01:00'),
      }),
    ).toBe('awaiting-audit');
    expect(
      stageOf({
        period: '2026-10',
        batch: { status: 'pending' },
        now: now('2026-11-06T10:00:00+01:00'),
      }),
    ).toBe('audit-due');
    expect(
      stageOf({
        period: '2026-10',
        batch: { status: 'approved' },
        now: now('2026-11-07T10:00:00+01:00'),
      }),
    ).toBe('approved-waiting');
    expect(
      stageOf({
        period: '2026-10',
        batch: { status: 'approved', sending: { startedAt: now('2026-11-15T08:00:00+01:00') } },
        now: now('2026-11-15T08:01:00+01:00'),
      }),
    ).toBe('sending');
    expect(
      stageOf({
        period: '2026-10',
        batch: { status: 'approved', sending: { startedAt: 1, completedAt: 2 } },
        now: now('2026-11-16T08:01:00+01:00'),
      }),
    ).toBe('sent');
  });
  it("validates settings: group size cannot exceed Paystack's 100, days must be in order", () => {
    expect(validateSchedule({})).toEqual(DEFAULT_SCHEDULE);
    expect(() => validateSchedule({ batchSize: 101 })).toThrow(/100/);
    expect(() => validateSchedule({ payoutDay: 5 })).toThrow(/order/);
    expect(() => validateSchedule({ payoutHour: 24 })).toThrow(/hour/i);
  });
});
