import { describe, expect, it } from 'vitest';
import {
  approverOf, assertCanConfirm, assertCanDecideCall, confirmedByFinance, callableUnits, decideEntry, initialStatus, parseReceiptImage, receiptNumber, recordReceived, scopeParishes, submitEntry, summariseLevy, validateLevyInput, visibleEntries,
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
const appt = (unitId, personId, position, extra = {}) => ({ unitId, personId, position, startDate: '2020-01-01', endDate: null, ...extra });
const appointments = [
  appt('p1', 'priest1', 'priest'), appt('p2', 'gen1', 'priest'), // the general superintendent also runs Parish A
  appt('g1', 'gen1', 'general-superintendent'), appt('r1', 'head1', 'regional-head'), appt('a1', 'arch1', 'archdiocese'), appt('s1', 'sup1', 'superintendent'),
];

describe('who may call a payment', () => {
  it('a superintendent, general superintendent or regional head, over the unit he heads', () => {
    expect(callableUnits({ units, appointments, personId: 'sup1' })).toEqual([{ unitId: 's1', unitName: 'Sup 1', position: 'superintendent', needsApproval: true }]);
    expect(callableUnits({ units, appointments, personId: 'head1' })).toEqual([{ unitId: 'r1', unitName: 'Region 1', position: 'regional-head', needsApproval: false }]);
    expect(callableUnits({ units, appointments, personId: 'gen1' })).toEqual([{ unitId: 'g1', unitName: 'GS 1', position: 'general-superintendent', needsApproval: true }]);
    expect(callableUnits({ units, appointments, personId: 'arch1' })).toEqual([]);
    expect(callableUnits({ units, appointments, personId: 'priest1' })).toEqual([]);
  });
  it('anyone below the regional head needs the officer above; a regional head does not', () => {
    expect(initialStatus('general-superintendent')).toBe('awaiting-approval');
    expect(initialStatus('superintendent')).toBe('awaiting-approval');
    expect(approverOf({ units, appointments, unitId: 's1', callerPersonId: 'sup1' })).toBe('gen1'); // his general superintendent
    // general superintendent post vacant: the regional head approves
    expect(approverOf({ units, appointments: appointments.filter((a) => a.position !== 'general-superintendent'), unitId: 's1', callerPersonId: 'sup1' })).toBe('head1');
    // never himself: a person who is both superintendent and general superintendent is approved one level further up
    expect(approverOf({ units, appointments: [...appointments, appt('s1', 'gen1', 'superintendent')], unitId: 's1', callerPersonId: 'gen1' })).toBe('head1');
    expect(initialStatus('regional-head')).toBe('open');
    expect(approverOf({ units, appointments, unitId: 'g1' })).toBe('head1');
  });
  it('only that regional head can approve', () => {
    const levy = { status: 'awaiting-approval', approverPersonId: 'head1' };
    expect(() => assertCanDecideCall({ levy, actorPersonId: 'gen1' })).toThrow(/officer above/);
    expect(() => assertCanDecideCall({ levy, actorPersonId: 'head1' })).not.toThrow();
    expect(() => assertCanDecideCall({ levy: { ...levy, status: 'open' }, actorPersonId: 'head1' })).toThrow(/already/);
  });
});

describe('who must pay', () => {
  it('every church with a head in post under the unit (parishes and higher units), except ones the caller runs', () => {
    // sorted by name; vacant parish left out; the caller never pays himself
    expect(scopeParishes({ units, appointments, unitId: 'g1', callerPersonId: 'gen1' }).map((p) => p.parishId)).toEqual(['a1', 'p1', 's1']);
    expect(scopeParishes({ units, appointments, unitId: 'r1', callerPersonId: 'head1' }).map((p) => p.parishId)).toEqual(['a1', 'g1', 'p2', 'p1', 's1']);
  });
});

describe('input', () => {
  it('needs a title and a whole-kobo amount of at least ₦1', () => {
    expect(validateLevyInput({ title: 'Christmas offering', amountKobo: 500000, payTo: 'GTBank 0123456789, Church Account' })).toMatchObject({ kind: 'called', title: 'Christmas offering', amountKobo: 500000, dueDate: null });
    expect(() => validateLevyInput({ title: 'x', amountKobo: 500000, payTo: 'GTBank 0123456789' })).toThrow();
    expect(() => validateLevyInput({ title: 'Christmas', amountKobo: 500000 })).toThrow(/where the money/);
    expect(() => validateLevyInput({ title: 'Christmas', amountKobo: 50.5, payTo: 'GTBank 0123456789' })).toThrow();
    expect(() => validateLevyInput({ title: 'Christmas', amountKobo: 500000, payTo: 'GTBank 0123456789', dueDate: '20/12/2026' })).toThrow();
  });
});

describe('standing payments and receipts', () => {
  it('Christmas and the two Thanksgivings get a ready-made title', () => {
    const base = { amountKobo: 100000, payTo: 'GTBank 0123456789' };
    expect(validateLevyInput({ ...base, kind: 'christmas' }, new Date('2026-11-17T00:00:00Z')).title).toBe('Christmas 2026');
    expect(validateLevyInput({ ...base, kind: 'thanksgiving-adult' }, new Date('2026-11-17T00:00:00Z')).title).toBe('Thanksgiving (adults) 2026');
    expect(validateLevyInput({ ...base, kind: 'thanksgiving-children' }, new Date('2026-11-17T00:00:00Z')).title).toBe('Thanksgiving (children) 2026');
    expect(() => validateLevyInput({ ...base, kind: 'bonus' })).toThrow(/Unknown kind/);
    expect(() => validateLevyInput(base)).toThrow(/title/); // a plain called payment still needs its own title
  });
  it('accepts only real small pictures', () => {
    const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64')}`;
    expect(parseReceiptImage(png).mime).toBe('image/png');
    expect(() => parseReceiptImage(`data:image/png;base64,${Buffer.from('not a picture at all').toString('base64')}`)).toThrow(/not really/);
    expect(() => parseReceiptImage('data:text/html;base64,PGI+')).toThrow(/JPEG, PNG or WebP/);
    expect(() => parseReceiptImage(`data:image/jpeg;base64,${Buffer.alloc(800000, 0xff).toString('base64')}`)).toThrow(/too large/);
  });
  it('numbers a receipt from the call and the parish line', () => {
    expect(receiptNumber('64f0c0a1b2c3d4e5f6a7b8c9', 3)).toBe('CP-A7B8C9-004');
  });
});

describe('paying and confirming', () => {
  const levy = { status: 'open', createdByPersonId: 'head1' };
  const entry = { payerPersonId: 'priest1', status: 'owing' };
  it('only the parish priest reports, with a reference or receipt link', () => {
    expect(() => submitEntry({ levy, entry, actorPersonId: 'other', reference: 'R1' })).toThrow(/shepherd can report/);
    expect(() => submitEntry({ levy, entry, actorPersonId: 'priest1' })).toThrow(/reference/);
    expect(() => submitEntry({ levy, entry, actorPersonId: 'priest1', receiptUrl: 'http://x' })).toThrow(/https/);
    expect(submitEntry({ levy, entry, actorPersonId: 'priest1', reference: 'R1' }).status).toBe('submitted');
  });
  it('only the caller confirms; declining needs a reason; a confirmed payment is final', () => {
    const sent = { ...entry, status: 'submitted' };
    expect(() => decideEntry({ levy, entry: sent, action: 'confirm', actorPersonId: 'priest1' })).toThrow(/Only the person who called/);
    expect(() => decideEntry({ levy, entry: sent, action: 'decline', actorPersonId: 'head1' })).toThrow(/why/);
    expect(decideEntry({ levy, entry: sent, action: 'confirm', actorPersonId: 'head1' }).status).toBe('confirmed');
    expect(() => decideEntry({ levy, entry, action: 'confirm', actorPersonId: 'head1' })).toThrow(/Only a reported/);
    expect(() => recordReceived({ levy, entry: { ...entry, status: 'confirmed' }, actorPersonId: 'head1' })).toThrow(/already confirmed/);
    expect(recordReceived({ levy, entry, actorPersonId: 'head1' }).status).toBe('confirmed');
  });
  it('nothing can be paid on a call that is not open', () => {
    expect(() => submitEntry({ levy: { ...levy, status: 'awaiting-approval' }, entry, actorPersonId: 'priest1', reference: 'R1' })).toThrow(/not open/);
  });
});

describe('summary and visibility', () => {
  const levy = {
    status: 'open', amountKobo: 100000, createdByPersonId: 'head1', approverPersonId: null,
    entries: [{ payerPersonId: 'a', status: 'confirmed' }, { payerPersonId: 'b', status: 'owing' }, { payerPersonId: 'c', status: 'submitted' }],
  };
  it('counts and totals', () => {
    expect(summariseLevy(levy)).toMatchObject({ parishes: 3, confirmed: 1, owing: 1, submitted: 1, expectedKobo: 300000, collectedKobo: 100000 });
  });
  it('a priest cannot see a call that is still waiting for approval', () => {
    expect(visibleEntries({ levy: { ...levy, status: 'awaiting-approval' }, actorPersonId: 'b' })).toHaveLength(0);
    expect(visibleEntries({ levy: { ...levy, status: 'awaiting-approval' }, actorPersonId: 'head1' })).toHaveLength(3);
  });
  it('a priest sees only his own line; the caller sees all', () => {
    expect(visibleEntries({ levy, actorPersonId: 'b' })).toHaveLength(1);
    expect(visibleEntries({ levy, actorPersonId: 'head1' })).toHaveLength(3);
  });
});

describe('standing payments go to the central account and finance confirms them', () => {
  const open = (kind) => ({ kind, status: 'open', createdByPersonId: 'head1', entries: [] });
  const entry = { payerPersonId: 'priest1', status: 'submitted' };
  it('knows which kinds finance confirms', () => {
    expect(confirmedByFinance('christmas')).toBe(true);
    expect(confirmedByFinance('thanksgiving-adult')).toBe(true);
    expect(confirmedByFinance('thanksgiving-children')).toBe(true);
    expect(confirmedByFinance('called')).toBe(false);
  });
  it('a called payment is confirmed by the caller only (the money is in his account)', () => {
    expect(() => assertCanConfirm({ levy: open('called'), actorPersonId: 'head1' })).not.toThrow();
    expect(() => assertCanConfirm({ levy: open('called'), actorPersonId: 'x', financeConfirmer: true })).toThrow(/called/);
  });
  it('a Christmas payment is confirmed by finance, not by the person who called it', () => {
    expect(() => assertCanConfirm({ levy: open('christmas'), actorPersonId: 'x', financeConfirmer: true })).not.toThrow();
    expect(() => assertCanConfirm({ levy: open('christmas'), actorPersonId: 'head1' })).toThrow(/finance admin or the Pastor/);
    expect(decideEntry({ levy: open('christmas'), entry, action: 'confirm', actorPersonId: 'fin', financeConfirmer: true }).status).toBe('confirmed');
    expect(() => decideEntry({ levy: open('christmas'), entry, action: 'confirm', actorPersonId: 'head1' })).toThrow();
    expect(recordReceived({ levy: open('christmas'), entry: { status: 'owing' }, actorPersonId: 'fin', financeConfirmer: true }).status).toBe('confirmed');
  });
  it('a standing payment needs no account typed: the central account is used', () => {
    const base = { kind: 'christmas', amountKobo: 500_000 };
    expect(validateLevyInput(base, new Date('2026-12-01T00:00:00Z'), { defaultPayTo: 'Zenith, Church, 0123456789' }).payTo).toBe('Zenith, Church, 0123456789');
    expect(validateLevyInput({ ...base, payTo: 'Someone else, 99999' }, new Date(), { defaultPayTo: 'x' }).payTo).toBe('Someone else, 99999');
    expect(() => validateLevyInput(base, new Date(), { defaultPayTo: '' })).toThrow(/where the money/i);
    // a called payment still has to say where
    expect(() => validateLevyInput({ kind: 'called', title: 'Roof', amountKobo: 500_000 }, new Date(), { defaultPayTo: 'x' })).toThrow(/where the money/i);
  });
});
