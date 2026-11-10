import { describe, expect, it } from 'vitest';
import {
  approverOf,
  assertCanDecideCall,
  callableUnits,
  decideEntry,
  initialStatus,
  recordReceived,
  scopeParishes,
  submitEntry,
  summariseLevy,
  validateLevyInput,
  visibleEntries,
} from '../src/services/levy.js';

const units = [
  { id: 'r1', type: 'region', name: 'Region 1', parentId: null },
  { id: 'g1', type: 'general-superintendency', name: 'GS 1', parentId: 'r1' },
  { id: 's1', type: 'superintendency', name: 'Sup 1', parentId: 'g1' },
  { id: 'a1', type: 'archdiocese', name: 'Arch 1', parentId: 's1' },
  { id: 'p1', type: 'parish', name: 'Parish B', parentId: 'a1' },
  { id: 'p2', type: 'parish', name: 'Parish A', parentId: 'a1' },
  { id: 'p3', type: 'parish', name: 'Vacant parish', parentId: 'a1' },
];
const appt = (unitId, personId, position, extra = {}) => ({
  unitId,
  personId,
  position,
  startDate: '2020-01-01',
  endDate: null,
  ...extra,
});
const appointments = [
  appt('p1', 'priest1', 'priest'),
  appt('p2', 'gen1', 'priest'), // the general superintendent also runs Parish A
  appt('g1', 'gen1', 'general-superintendent'),
  appt('r1', 'head1', 'regional-head'),
  appt('a1', 'arch1', 'archdiocese'),
];

describe('who may call a payment', () => {
  it('only a regional head or general superintendent, over the unit he heads', () => {
    expect(callableUnits({ units, appointments, personId: 'head1' })).toEqual([
      { unitId: 'r1', unitName: 'Region 1', position: 'regional-head', needsApproval: false },
    ]);
    expect(callableUnits({ units, appointments, personId: 'gen1' })).toEqual([
      { unitId: 'g1', unitName: 'GS 1', position: 'general-superintendent', needsApproval: true },
    ]);
    expect(callableUnits({ units, appointments, personId: 'arch1' })).toEqual([]);
    expect(callableUnits({ units, appointments, personId: 'priest1' })).toEqual([]);
  });
  it('a general superintendent needs his regional head; a regional head does not', () => {
    expect(initialStatus('general-superintendent')).toBe('awaiting-approval');
    expect(initialStatus('regional-head')).toBe('open');
    expect(approverOf({ units, appointments, unitId: 'g1' })).toBe('head1');
  });
  it('only that regional head can approve', () => {
    const levy = { status: 'awaiting-approval', approverPersonId: 'head1' };
    expect(() => assertCanDecideCall({ levy, actorPersonId: 'gen1' })).toThrow(/regional head/);
    expect(() => assertCanDecideCall({ levy, actorPersonId: 'head1' })).not.toThrow();
    expect(() =>
      assertCanDecideCall({ levy: { ...levy, status: 'open' }, actorPersonId: 'head1' }),
    ).toThrow(/already/);
  });
});

describe('who must pay', () => {
  it('every parish with a priest under the unit, except one the caller runs', () => {
    expect(
      scopeParishes({ units, appointments, unitId: 'g1', callerPersonId: 'gen1' }).map(
        (p) => p.parishId,
      ),
    ).toEqual(['p1']);
    expect(
      scopeParishes({ units, appointments, unitId: 'r1', callerPersonId: 'head1' }).map(
        (p) => p.parishId,
      ),
    ).toEqual(['p2', 'p1']); // sorted by name; vacant parish left out
  });
});

describe('input', () => {
  it('needs a title and a whole-kobo amount of at least ₦1', () => {
    expect(validateLevyInput({ title: 'Christmas offering', amountKobo: 500000 })).toMatchObject({
      title: 'Christmas offering',
      amountKobo: 500000,
      dueDate: null,
    });
    expect(() => validateLevyInput({ title: 'x', amountKobo: 500000 })).toThrow();
    expect(() => validateLevyInput({ title: 'Christmas', amountKobo: 50.5 })).toThrow();
    expect(() =>
      validateLevyInput({ title: 'Christmas', amountKobo: 500000, dueDate: '20/12/2026' }),
    ).toThrow();
  });
});

describe('paying and confirming', () => {
  const levy = { status: 'open', createdByPersonId: 'head1' };
  const entry = { payerPersonId: 'priest1', status: 'owing' };
  it('only the parish priest reports, with a reference or receipt link', () => {
    expect(() => submitEntry({ levy, entry, actorPersonId: 'other', reference: 'R1' })).toThrow(
      /priest can report/,
    );
    expect(() => submitEntry({ levy, entry, actorPersonId: 'priest1' })).toThrow(/reference/);
    expect(() =>
      submitEntry({ levy, entry, actorPersonId: 'priest1', receiptUrl: 'http://x' }),
    ).toThrow(/https/);
    expect(submitEntry({ levy, entry, actorPersonId: 'priest1', reference: 'R1' }).status).toBe(
      'submitted',
    );
  });
  it('only the caller confirms; declining needs a reason; a confirmed payment is final', () => {
    const sent = { ...entry, status: 'submitted' };
    expect(() =>
      decideEntry({ levy, entry: sent, action: 'confirm', actorPersonId: 'priest1' }),
    ).toThrow(/Only the person who called/);
    expect(() =>
      decideEntry({ levy, entry: sent, action: 'decline', actorPersonId: 'head1' }),
    ).toThrow(/why/);
    expect(
      decideEntry({ levy, entry: sent, action: 'confirm', actorPersonId: 'head1' }).status,
    ).toBe('confirmed');
    expect(() => decideEntry({ levy, entry, action: 'confirm', actorPersonId: 'head1' })).toThrow(
      /Only a reported/,
    );
    expect(() =>
      recordReceived({ levy, entry: { ...entry, status: 'confirmed' }, actorPersonId: 'head1' }),
    ).toThrow(/already confirmed/);
    expect(recordReceived({ levy, entry, actorPersonId: 'head1' }).status).toBe('confirmed');
  });
  it('nothing can be paid on a call that is not open', () => {
    expect(() =>
      submitEntry({
        levy: { ...levy, status: 'awaiting-approval' },
        entry,
        actorPersonId: 'priest1',
        reference: 'R1',
      }),
    ).toThrow(/not open/);
  });
});

describe('summary and visibility', () => {
  const levy = {
    status: 'open',
    amountKobo: 100000,
    createdByPersonId: 'head1',
    approverPersonId: null,
    entries: [
      { payerPersonId: 'a', status: 'confirmed' },
      { payerPersonId: 'b', status: 'owing' },
      { payerPersonId: 'c', status: 'submitted' },
    ],
  };
  it('counts and totals', () => {
    expect(summariseLevy(levy)).toMatchObject({
      parishes: 3,
      confirmed: 1,
      owing: 1,
      submitted: 1,
      expectedKobo: 300000,
      collectedKobo: 100000,
    });
  });
  it('a priest cannot see a call that is still waiting for approval', () => {
    expect(
      visibleEntries({ levy: { ...levy, status: 'awaiting-approval' }, actorPersonId: 'b' }),
    ).toHaveLength(0);
    expect(
      visibleEntries({ levy: { ...levy, status: 'awaiting-approval' }, actorPersonId: 'head1' }),
    ).toHaveLength(3);
  });
  it('a priest sees only his own line; the caller sees all', () => {
    expect(visibleEntries({ levy, actorPersonId: 'b' })).toHaveLength(1);
    expect(visibleEntries({ levy, actorPersonId: 'head1' })).toHaveLength(3);
  });
});
