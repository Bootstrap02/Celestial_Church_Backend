import { describe, expect, it } from 'vitest';
import {
  assertValidParent,
  ancestorsOf,
  canSeeParish,
  descendantIds,
  resolveEarningChain,
  visibleParishIds,
  wouldCreateCycle,
} from '../src/services/hierarchy.js';
import { calculateEarnings } from '../src/services/earnings-calculator.js';

const units = [
  { id: 'r1', type: 'region', parentId: null },
  { id: 'g1', type: 'general-superintendency', parentId: 'r1' },
  { id: 's1', type: 'superintendency', parentId: 'g1' },
  { id: 'a1', type: 'archdiocese', parentId: 's1' },
  { id: 'a2', type: 'archdiocese', parentId: 's1' },
  { id: 'p1', type: 'parish', parentId: 'a1' },
  { id: 'p2', type: 'parish', parentId: 'a1' },
  { id: 'p3', type: 'parish', parentId: 'a2' },
];
const appt = (unitId, personId, position, extra = {}) => ({
  unitId,
  personId,
  position,
  startDate: '2020-01-01',
  endDate: null,
  ...extra,
});
const full = [
  appt('p1', 'priest1', 'priest'),
  appt('a1', 'arch1', 'archdiocese'),
  appt('s1', 'sup1', 'superintendent'),
  appt('g1', 'gen1', 'general-superintendent'),
  appt('r1', 'head1', 'regional-head'),
];

describe('parent rules', () => {
  it('needs one archdiocese above a parish', () => {
    expect(() => assertValidParent('parish', { type: 'archdiocese' })).not.toThrow();
    expect(() => assertValidParent('parish', null)).toThrow(/must belong/);
    expect(() => assertValidParent('parish', { type: 'region' })).toThrow(/not a region/);
  });
  it('lets the top level have no parent', () => {
    expect(() => assertValidParent('region', null)).not.toThrow();
    expect(() => assertValidParent('region', { type: 'region' })).toThrow(/cannot have a parent/);
  });
  it('spots cycles', () => {
    expect(wouldCreateCycle(units, 'a1', 'p1')).toBe(true);
    expect(wouldCreateCycle(units, 'p1', 'a2')).toBe(false);
  });
});

describe('walking the tree', () => {
  it('lists ancestors nearest first', () => {
    expect(ancestorsOf(units, 'p1').map((u) => u.id)).toEqual(['p1', 'a1', 's1', 'g1', 'r1']);
  });
  it('lists a unit and everything under it', () => {
    expect(descendantIds(units, 'a1').sort()).toEqual(['a1', 'p1', 'p2']);
    expect(descendantIds(units, 'r1')).toHaveLength(8);
  });
});

describe('earning chain', () => {
  it('names the holder of each level above the parish', () => {
    const chain = resolveEarningChain(units, full, 'p1');
    expect(chain.map((l) => [l.key, l.beneficiaryId])).toEqual([
      ['archdiocese', 'arch1'],
      ['superintendent', 'sup1'],
      ['general-superintendent', 'gen1'],
      ['regional-head', 'head1'],
    ]);
  });

  it('gives nothing to an officer from the parish he runs himself, but everyone else still earns', () => {
    const runsP1 = [
      ...full.filter((a) => a.position !== 'priest'),
      appt('p1', 'gen1', 'priest'),
      appt('p3', 'priest3', 'priest'),
    ];
    const own = resolveEarningChain(units, runsP1, 'p1');
    expect(own.map((l) => [l.key, l.beneficiaryId])).toEqual([
      ['archdiocese', 'arch1'],
      ['superintendent', 'sup1'],
      ['general-superintendent', null],
      ['regional-head', 'head1'],
    ]);
    expect(own[2].ownParish).toBe(true);
    // In a parish he does not run, he is paid as usual.
    expect(
      resolveEarningChain(units, [...runsP1, appt('a2', 'arch2', 'archdiocese')], 'p3').find(
        (l) => l.key === 'general-superintendent',
      ).beneficiaryId,
    ).toBe('gen1');
  });

  it('marks a vacant level without skipping it', () => {
    const withoutSuper = full.filter((a) => a.position !== 'superintendent');
    const chain = resolveEarningChain(units, withoutSuper, 'p1');
    expect(chain[1]).toMatchObject({ key: 'superintendent', beneficiaryId: null });
    expect(chain).toHaveLength(4);
  });

  it('ignores ended and not-yet-started appointments', () => {
    const history = [
      ...full.filter((a) => a.position !== 'archdiocese'),
      appt('a1', 'old', 'archdiocese', { startDate: '2015-01-01', endDate: '2019-12-31' }),
      appt('a1', 'future', 'archdiocese', { startDate: '2030-01-01' }),
    ];
    expect(resolveEarningChain(units, history, 'p1', '2018-06-01')[0].beneficiaryId).toBe('old');
    expect(resolveEarningChain(units, history, 'p1', '2024-06-01')[0].beneficiaryId).toBe(null);
  });

  it('refuses two current holders of one post', () => {
    const two = [...full, appt('a1', 'arch2', 'archdiocese')];
    expect(() => resolveEarningChain(units, two, 'p1')).toThrow(/More than one/);
  });

  it('lets a higher unit pay too: it pays only the levels above itself', () => {
    const fromSuperintendency = resolveEarningChain(units, full, 's1');
    expect(fromSuperintendency.map((level) => level.key)).toEqual([
      'general-superintendent',
      'regional-head',
    ]);
    expect(fromSuperintendency.map((level) => level.beneficiaryId)).toEqual(['gen1', 'head1']);
    const fromArchdiocese = resolveEarningChain(units, full, 'a1');
    expect(fromArchdiocese.map((level) => level.key)).toEqual([
      'superintendent',
      'general-superintendent',
      'regional-head',
    ]);
    expect(resolveEarningChain(units, full, 'g1').map((level) => level.key)).toEqual(['regional-head']);
  });

  it('a region pays nobody: its whole payment stays central', () => {
    expect(resolveEarningChain(units, full, 'r1')).toEqual([]);
  });

  it('the head of a unit never earns from his own unit, but those above him do', () => {
    // sup1 also heads the superintendency s1 (he is its Superintendent): nothing to himself.
    const chain = resolveEarningChain(units, full, 's1');
    expect(chain.find((level) => level.key === 'superintendent')).toBeUndefined();
    // The title goes with the place: a new Superintendent is paid from the same place's parishes.
    const replaced = [
      ...full.filter((a) => a.position !== 'superintendent'),
      appt('s1', 'sup2', 'superintendent', { startDate: '2026-06-01' }),
    ];
    expect(resolveEarningChain(units, replaced, 'p1', '2026-07-01').find((l) => l.key === 'superintendent').beneficiaryId).toBe('sup2');
    expect(resolveEarningChain(units, replaced, 'p1', '2026-05-01').find((l) => l.key === 'superintendent').beneficiaryId).toBe(null);
  });

  it('feeds the earnings calculator: 5% of 50,000 then 5% of what remains, vacant stays central', () => {
    const levels = resolveEarningChain(
      units,
      full.filter((a) => a.position !== 'superintendent'),
      'p1',
    ).map(({ key, beneficiaryId }) => ({ key, beneficiaryId, rateBp: 500 }));
    const result = calculateEarnings({ amountKobo: 5_000_000, levels });
    expect(result.shares[0].shareKobo).toBe(250_000); // 2,500
    expect(result.shares[1].shareKobo).toBe(237_500); // 5% of 47,500
    expect(result.shares[1].vacant).toBe(true);
    expect(result.unclaimedKobo).toBe(237_500);
    expect(result.claimedKobo + result.unclaimedKobo + result.remainderKobo).toBe(5_000_000);
  });
});

describe('jurisdiction', () => {
  it('shows a priest only his own parish', () => {
    expect(visibleParishIds(units, full, 'priest1')).toEqual(['p1']);
  });
  it('shows an archdiocese his own unit and every parish under him, and no others', () => {
    expect(visibleParishIds(units, full, 'arch1').sort()).toEqual(['a1', 'p1', 'p2']);
    expect(canSeeParish(units, full, 'arch1', 'p3')).toBe(false);
  });
  it('shows the regional head everything', () => {
    expect(visibleParishIds(units, full, 'head1')).toHaveLength(8);
  });
  it('shows nothing to people with no appointment or an ended one', () => {
    expect(visibleParishIds(units, full, 'nobody')).toEqual([]);
    const ended = [appt('a1', 'x', 'archdiocese', { endDate: '2021-01-01' })];
    expect(visibleParishIds(units, ended, 'x')).toEqual([]);
  });
  it('adds up several appointments', () => {
    const both = [...full, appt('a2', 'arch1', 'archdiocese')];
    expect(visibleParishIds(units, both, 'arch1').sort()).toEqual(['a1', 'a2', 'p1', 'p2', 'p3']);
  });
});
