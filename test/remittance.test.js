import { describe, expect, it } from 'vitest';
import {
  RemittanceError,
  assertHeadsUnit,
  headedUnits,
  ledgerReference,
  normaliseReference,
  paidAtFromDay,
  remittanceNumber,
  summariseRemittances,
  todayInNigeria,
  validateDecision,
  validateSubmission,
} from '../src/services/remittance.js';

const now = new Date('2026-12-20T10:00:00+01:00');
const good = { amountKobo: 5_000_000, paidOn: '2026-12-19', reference: ' tx 123 abc ' };

describe('what a payer may send in', () => {
  it('accepts an amount, a date and a reference, and tidies the reference', () => {
    expect(validateSubmission(good, { now })).toEqual({
      amountKobo: 5_000_000,
      paidOn: '2026-12-19',
      reference: 'TX123ABC',
      coversPeriod: null,
      note: '',
    });
  });
  it('accepts a receipt picture alone, or both', () => {
    expect(validateSubmission({ amountKobo: 100_000, paidOn: '2026-12-20' }, { hasReceiptImage: true, now }).reference).toBe('');
    expect(validateSubmission({ ...good }, { hasReceiptImage: true, now }).reference).toBe('TX123ABC');
  });
  it('needs a receipt or a reference', () => {
    expect(() => validateSubmission({ amountKobo: 100_000, paidOn: '2026-12-20' }, { now })).toThrow(/receipt/i);
  });
  it('refuses a bad amount, a future date, a bad month', () => {
    expect(() => validateSubmission({ ...good, amountKobo: 50 }, { now })).toThrow(/amount/i);
    expect(() => validateSubmission({ ...good, amountKobo: 12.5 }, { now })).toThrow(/amount/i);
    expect(() => validateSubmission({ ...good, amountKobo: 100_000_000_01 }, { now })).toThrow(/too large/i);
    expect(() => validateSubmission({ ...good, paidOn: '2026-12-22' }, { now })).toThrow(/future/);
    expect(() => validateSubmission({ ...good, paidOn: '20/12/2026' }, { now })).toThrow(/date/i);
    expect(() => validateSubmission({ ...good, coversPeriod: '2026-13' }, { now })).toThrow(/month/i);
    expect(() => validateSubmission({ ...good, note: 'x'.repeat(501) }, { now })).toThrow(/note/i);
  });
  it('allows today in Nigerian time even when UTC is still yesterday', () => {
    const lateNight = new Date('2026-12-20T23:30:00Z'); // 00:30 on the 21st in Nigeria
    expect(todayInNigeria(lateNight)).toBe('2026-12-21');
    expect(() => validateSubmission({ ...good, paidOn: '2026-12-21' }, { now: lateNight })).not.toThrow();
  });
  it('recognises the same reference typed two ways', () => {
    expect(normaliseReference(' ab 12-x ')).toBe('AB12-X');
  });
});

describe('which church a person may pay for', () => {
  const units = [
    { id: 'par', type: 'parish', name: 'St Michael', status: 'active' },
    { id: 'sup', type: 'superintendency', name: 'Ikeja Superintendency', status: 'active' },
    { id: 'old', type: 'parish', name: 'Closed Parish', status: 'inactive' },
  ];
  const appointments = [
    { personId: 'p1', unitId: 'par', position: 'priest', startDate: '2026-01-01', endDate: null },
    { personId: 'p1', unitId: 'sup', position: 'superintendent', startDate: '2026-01-01', endDate: null },
    { personId: 'p1', unitId: 'old', position: 'priest', startDate: '2026-01-01', endDate: null },
    { personId: 'p2', unitId: 'par', position: 'priest', startDate: '2026-01-01', endDate: '2026-06-01' },
    { personId: 'p3', unitId: 'par', position: 'priest', startDate: '2027-01-01', endDate: null },
  ];
  it('lists every church he heads now, and no inactive one', () => {
    const headed = headedUnits({ units, appointments, personId: 'p1', date: now });
    expect(headed.map((entry) => entry.unitName)).toEqual(['Ikeja Superintendency', 'St Michael']);
  });
  it('does not list a post that has ended or not yet started', () => {
    expect(headedUnits({ units, appointments, personId: 'p2', date: now })).toEqual([]);
    expect(headedUnits({ units, appointments, personId: 'p3', date: now })).toEqual([]);
  });
  it('refuses a church he does not head', () => {
    const headed = headedUnits({ units, appointments, personId: 'p1', date: now });
    expect(assertHeadsUnit(headed, 'par').unitName).toBe('St Michael');
    expect(() => assertHeadsUnit(headed, 'other')).toThrow(/church you head/);
    try {
      assertHeadsUnit(headed, 'other');
    } catch (error) {
      expect(error).toBeInstanceOf(RemittanceError);
      expect(error.status).toBe(403);
    }
  });
  it('a plain member post (not the head post) does not count', () => {
    const only = [{ personId: 'p9', unitId: 'sup', position: 'priest', startDate: '2026-01-01', endDate: null }];
    expect(headedUnits({ units, appointments: only, personId: 'p9', date: now })).toEqual([]);
  });
});

describe('confirming and rejecting', () => {
  it('a confirmation may correct the date and month; a rejection needs a reason', () => {
    expect(validateDecision({ status: 'pending', action: 'confirm', paidOn: '2026-12-18', coversPeriod: '2026-11', now })).toMatchObject({
      action: 'confirm',
      paidOn: '2026-12-18',
      coversPeriod: '2026-11',
    });
    expect(() => validateDecision({ status: 'pending', action: 'reject', note: '  ' })).toThrow(/why/i);
    expect(validateDecision({ status: 'pending', action: 'reject', note: 'No such transfer' }).note).toBe('No such transfer');
  });
  it('a decided or busy payment cannot be decided again', () => {
    expect(() => validateDecision({ status: 'confirmed', action: 'confirm' })).toThrow(/already/);
    expect(() => validateDecision({ status: 'rejected', action: 'confirm' })).toThrow(/already/);
    expect(() => validateDecision({ status: 'confirming', action: 'confirm' })).toThrow(/processed/);
  });
  it('refuses a future payment date at confirmation', () => {
    expect(() => validateDecision({ status: 'pending', action: 'confirm', paidOn: '2026-12-30', now })).toThrow(/future/);
  });
});

describe('references and numbers', () => {
  it('uses the bank reference in the ledger, or one made from the submission', () => {
    expect(ledgerReference({ reference: 'TX1', id: 'abc123def456' })).toBe('TX1');
    expect(ledgerReference({ reference: '', id: 'abc123def456' })).toBe('REM-23DEF456');
    expect(remittanceNumber('abc123def456')).toBe('RC-DEF456');
  });
  it('dates a payment at noon in Nigeria so the month cannot shift', () => {
    expect(paidAtFromDay('2026-12-01').toISOString()).toBe('2026-12-01T11:00:00.000Z');
  });
  it('counts what is waiting', () => {
    expect(
      summariseRemittances([
        { status: 'pending', amountKobo: 100 },
        { status: 'pending', amountKobo: 250 },
        { status: 'confirmed', amountKobo: 999 },
        { status: 'rejected', amountKobo: 5 },
      ]),
    ).toEqual({ pending: 2, confirmed: 1, rejected: 1, pendingKobo: 350 });
  });
});
