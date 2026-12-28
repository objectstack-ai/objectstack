// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The legs of a record depth, read into one canonical form: what each kind of
// leg asks for, what an unrecognised one asks for (nobody), and that two lists
// asking for the same people are the same cache key.
import { describe, it, expect } from 'vitest';
import type { HierarchyDepthLeg } from '@objectstack/spec/contracts';
import { depthPlanKey, planDepthLegs, type DepthPlan } from './depth-legs.js';

const NOBODY: DepthPlan = { unit: [], unitAndBelow: [], ownUnits: null, reports: false };
const key = (legs: readonly HierarchyDepthLeg[]) => depthPlanKey(planDepthLegs(legs));

describe('planDepthLegs', () => {
  it('reads each kind of leg', () => {
    expect(planDepthLegs([{ scope: 'unit', units: ['a'] }])).toEqual({ ...NOBODY, unit: ['a'] });
    expect(planDepthLegs([{ scope: 'unit_and_below', units: ['a'] }])).toEqual({ ...NOBODY, unitAndBelow: ['a'] });
    expect(planDepthLegs([{ scope: 'unit', units: null }])).toEqual({ ...NOBODY, ownUnits: 'unit' });
    expect(planDepthLegs([{ scope: 'unit_and_below', units: null }])).toEqual({ ...NOBODY, ownUnits: 'unit_and_below' });
    expect(planDepthLegs([{ scope: 'own_and_reports' }])).toEqual({ ...NOBODY, reports: true });
  });

  it('is canonical: sorted, unique, a unit in one list only, the wider depth winning', () => {
    expect(planDepthLegs([
      { scope: 'unit_and_below', units: ['c', 'b', 'c'] },
      { scope: 'unit', units: ['d', 'b', 'a'] },
      { scope: 'unit', units: null },
      { scope: 'unit_and_below', units: null },
      { scope: 'unit', units: null },
    ])).toEqual({ unit: ['a', 'd'], unitAndBelow: ['b', 'c'], ownUnits: 'unit_and_below', reports: false });
  });

  it.each([
    ['an unknown scope', [{ scope: 'org', units: null }]],
    ['a scope this package does not know yet', [{ scope: 'unit_and_above', units: ['a'] }]],
    ['no scope', [{ units: ['a'] }]],
    ['a unit depth that names no units and is not null', [{ scope: 'unit' }]],
    ['units that are not a list', [{ scope: 'unit_and_below', units: 'a' }]],
    ['blank ids', [{ scope: 'unit', units: [null, undefined, ''] }]],
    ['an entry that is not a leg', [null, 7, 'unit']],
    ['no legs', []],
    ['a value that is not a list', { scope: 'unit', units: null }],
    ['null', null],
  ])('asks for nobody: %s', (_label, legs) => {
    expect(planDepthLegs(legs)).toEqual(NOBODY);
  });

  it('an unknown leg does not take the known ones with it', () => {
    expect(planDepthLegs([{ scope: 'galaxy', units: null }, { scope: 'unit', units: ['a'] }]))
      .toEqual({ ...NOBODY, unit: ['a'] });
  });
});

describe('depthPlanKey', () => {
  it('is the same whatever order the legs and their units come in', () => {
    const legs: HierarchyDepthLeg[] = [
      { scope: 'own_and_reports' }, { scope: 'unit', units: ['a', 'b'] },
      { scope: 'unit', units: null }, { scope: 'unit_and_below', units: ['c', 'd'] },
    ];
    expect(key([
      { scope: 'unit_and_below', units: ['d', 'c'] }, { scope: 'unit', units: null },
      { scope: 'unit', units: ['b', 'a'] }, { scope: 'own_and_reports' },
    ])).toBe(key(legs));
  });

  it('tells apart every depth that asks for other people', () => {
    const lists: HierarchyDepthLeg[][] = [
      [], [{ scope: 'unit', units: ['a'] }], [{ scope: 'unit_and_below', units: ['a'] }],
      [{ scope: 'unit', units: ['b'] }], [{ scope: 'unit', units: ['a', 'b'] }], [{ scope: 'unit', units: ['a,b'] }],
      [{ scope: 'unit', units: null }], [{ scope: 'unit_and_below', units: null }], [{ scope: 'own_and_reports' }],
      [{ scope: 'unit', units: ['a'] }, { scope: 'own_and_reports' }],
      [{ scope: 'unit', units: ['a'] }, { scope: 'unit', units: null }],
    ];
    expect(new Set(lists.map(key)).size).toBe(lists.length);
  });

  it('is never a bare scope name, the key of a call without legs', () => {
    for (const legs of [[], [{ scope: 'unit', units: null }], [{ scope: 'own_and_reports' }]] as HierarchyDepthLeg[][]) {
      expect(key(legs)).toMatch(/^\[/);
    }
  });
});
