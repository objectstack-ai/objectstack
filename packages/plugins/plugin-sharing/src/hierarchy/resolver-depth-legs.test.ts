// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0057 D1, ADR-0090 Addendum] A post's record depth applies in the unit the
// post is anchored to; a post without a unit applies in the person's own units;
// `own_and_reports` follows the manager chain. The platform states a person's
// posts as `HierarchyScopeContext.depthLegs`, and the owner set is the person
// plus the union of the legs.
//
// Two sibling trees and a unit of its own, all in ORG, and one tree in ORG2:
//
//   north ⊃ north_a ⊃ north_a1      south ⊃ south_a      home        abroad (ORG2)
//
// Each unit's people are named after it (`p_north` in `north`, …). `lee` is a
// member of `home` only, and holds anchors at north and south (valid), at west
// (its assignment expired), at east (not yet active) and at abroad (in ORG2).
// The manager chain is lee ← r1 ← r2, and lee ← r_out, who is a member of ORG2.
import { describe, it, expect, vi } from 'vitest';
import type { HierarchyDepthLeg, HierarchyScopeContext } from '@objectstack/spec/contracts';
import { HierarchyScopeResolver, unreadDepthLegNotice, type HierarchyScopeResolverOptions, type ResolverEngine } from './resolver.js';
import { hierarchyWorld } from './hierarchy-world.fixture.js';
import { singlePostureContext, walledMissingOrgContext, walledProducerContext } from './producer-context.fixture.js';

const ORG = 'org_main';
const ORG2 = 'org_other';
const NOW = Date.parse('2026-07-15T00:00:00Z');
const DAY = 86_400_000;

const UNITS: Array<[id: string, parent: string | null, org: string]> = [
  ['north', null, ORG], ['north_a', 'north', ORG], ['north_a1', 'north_a', ORG],
  ['south', null, ORG], ['south_a', 'south', ORG],
  ['west', null, ORG], ['east', null, ORG], ['home', null, ORG], ['home_a', 'home', ORG],
  ['abroad', null, ORG2],
];

function world() {
  const post = (business_unit_id: string | null, over: Record<string, unknown> = {}) =>
    ({ user_id: 'lee', business_unit_id, organization_id: ORG, valid_from: null, valid_until: null, ...over });
  return hierarchyWorld({
    sys_business_unit: UNITS.map(([id, parent, org]) => ({ id, parent_business_unit_id: parent, organization_id: org })),
    sys_business_unit_member: [
      ...UNITS.map(([id]) => ({ user_id: `p_${id}`, business_unit_id: id })),
      { user_id: 'lee', business_unit_id: 'home' },
    ],
    sys_user_position: [
      post('north'), post('south'), post(null),
      post('west', { valid_until: new Date(NOW - DAY).toISOString() }),
      post('east', { valid_from: new Date(NOW + DAY).toISOString() }),
      post('abroad', { organization_id: ORG2 }),
    ],
    sys_user: [
      { id: 'r1', manager_id: 'lee' }, { id: 'r2', manager_id: 'r1' }, { id: 'r_out', manager_id: 'lee' },
    ],
    sys_member: [
      { user_id: 'lee', organization_id: ORG }, { user_id: 'r1', organization_id: ORG },
      { user_id: 'r2', organization_id: ORG }, { user_id: 'r_out', organization_id: ORG2 },
    ],
  });
}

const unit = (...units: string[]): HierarchyDepthLeg => ({ scope: 'unit', units });
const below = (...units: string[]): HierarchyDepthLeg => ({ scope: 'unit_and_below', units });
const OWN_UNIT: HierarchyDepthLeg = { scope: 'unit', units: null };
const OWN_BELOW: HierarchyDepthLeg = { scope: 'unit_and_below', units: null };
const REPORTS: HierarchyDepthLeg = { scope: 'own_and_reports' };

const widest = (legs: readonly HierarchyDepthLeg[]) =>
  legs.some((leg) => leg.scope === 'unit_and_below') ? 'unit_and_below' : 'unit';

function resolver(w = world(), options: HierarchyScopeResolverOptions = {}) {
  return new HierarchyScopeResolver(w.engine, { now: () => NOW, ...options });
}

async function owners(
  legs: readonly HierarchyDepthLeg[],
  context: HierarchyScopeContext = walledProducerContext('lee', ORG),
  r = resolver(),
): Promise<string[]> {
  return (await r.resolveOwnerIds({ ...context, depthLegs: legs }, widest(legs))).sort();
}

const people = (...units: string[]) => [...units.map((id) => `p_${id}`), 'lee'].sort();

const POSTURES: Array<[string, (userId: string) => HierarchyScopeContext]> = [
  ['isolated', (userId) => walledProducerContext(userId, ORG, 'isolated')],
  ['single, no organization', (userId) => singlePostureContext(userId)],
];

describe.each(POSTURES)('each depth applies in the units it is stated in — %s', (_posture, contextFor) => {
  const cases: Array<[string, HierarchyDepthLeg[], string[]]> = [
    ['unit', [unit('north')], people('north')],
    ['unit in two units', [unit('north', 'south')], people('north', 'south')],
    ['unit and below', [below('north')], people('north', 'north_a', 'north_a1')],
    ['unit and below in one unit, unit in the other', [unit('south'), below('north')],
      people('north', 'north_a', 'north_a1', 'south')],
    ['the reverse', [unit('north'), below('south')], people('north', 'south', 'south_a')],
    ['own units: a member of home', [OWN_UNIT], people('home')],
    ['own units and below', [OWN_BELOW], people('home', 'home_a')],
    ['a named unit beside own units', [unit('north'), OWN_UNIT], people('home', 'north')],
    ['a wider depth in own units than in the named one', [unit('north'), OWN_BELOW], people('home', 'home_a', 'north')],
    ['no legs in the list', [], ['lee']],
  ];
  it.each(cases)('%s', async (_label, legs, want) => {
    expect(await owners(legs, contextFor('lee'))).toEqual(want);
  });
});

describe('a named unit counts only while it is a live anchor of the caller', () => {
  it.each<[string, HierarchyDepthLeg]>([
    ['its assignment expired', below('west')],
    ['its assignment is not active yet', below('east')],
    ['the caller holds no assignment there', below('north_a')],
    ['the caller is only a member there', unit('home')],
    ['the unit does not exist', unit('nowhere')],
  ])('%s: the leg answers nobody', async (_label, leg) => {
    expect(await owners([leg])).toEqual(['lee']);
    expect(await owners([leg], singlePostureContext('lee'))).toEqual(['lee']);
  });

  it('drops that unit alone, and keeps the live ones of the same leg', async () => {
    expect(await owners([unit('west', 'north', 'north_a')])).toEqual(people('north'));
  });

  it('a person with no assignment at all has no named unit, and still has their own', async () => {
    const pam = walledProducerContext('p_south', ORG);
    expect(await owners([unit('south')], pam)).toEqual(['p_south']);
    expect(await owners([OWN_BELOW], pam)).toEqual(['p_south', 'p_south_a']);
  });
});

describe('own units are the membership, whether or not the caller holds an anchor', () => {
  it('an anchor elsewhere neither replaces nor joins them', async () => {
    expect(await owners([OWN_UNIT])).toEqual(people('home'));
  });

  it('a person who is a member of no unit has none', async () => {
    const w = world();
    w.tables.sys_business_unit_member = w.tables.sys_business_unit_member!.filter((row) => row.user_id !== 'lee');
    expect(await owners([OWN_UNIT], undefined, resolver(w))).toEqual(['lee']);
  });
});

describe('the organization holds for every leg', () => {
  it('an anchor in another organization is not live in this one', async () => {
    expect(await owners([below('abroad'), unit('north')])).toEqual(people('north'));
    expect(await owners([below('abroad'), unit('north')], walledProducerContext('lee', ORG2))).toEqual(people('abroad'));
  });

  it('an assignment held in another organization anchors nothing here, even at a unit of this one', async () => {
    const w = world();
    w.tables.sys_user_position!.push({ user_id: 'lee', business_unit_id: 'north_a', organization_id: ORG2, valid_from: null, valid_until: null });
    expect(await owners([below('north_a')], undefined, resolver(w))).toEqual(['lee']);
  });

  it('a unit of another organization is not expanded, however the caller came to it', async () => {
    const w = world();
    // A membership row carries no organization, and an assignment may name a unit filed elsewhere.
    w.tables.sys_business_unit_member!.push({ user_id: 'lee', business_unit_id: 'abroad' });
    w.tables.sys_user_position!.push({ user_id: 'lee', business_unit_id: 'abroad', organization_id: ORG, valid_from: null, valid_until: null });
    expect(await owners([OWN_UNIT], undefined, resolver(w))).toEqual(people('home'));
    expect(await owners([unit('abroad')], undefined, resolver(w))).toEqual(['lee']);
    expect(await owners([below('abroad', 'north'), OWN_BELOW], undefined, resolver(w)))
      .toEqual(people('home', 'home_a', 'north', 'north_a', 'north_a1'));
  });

  it('a unit below that sits in another organization is not walked into', async () => {
    const w = world();
    w.tables.sys_business_unit!.find((row) => row.id === 'abroad')!.parent_business_unit_id = 'north';
    expect(await owners([below('north')], undefined, resolver(w))).toEqual(people('north', 'north_a', 'north_a1'));
  });

  it('no organization: the caller alone, nothing read, nothing cached', async () => {
    const w = world();
    const onFailClosed = vi.fn();
    const r = resolver(w, { onFailClosed });
    for (const legs of [[below('north')], [OWN_BELOW], [REPORTS, unit('north')]]) {
      expect(await owners(legs, walledMissingOrgContext('lee', ORG, 'isolated'), r)).toEqual(['lee']);
    }
    expect(w.reads).toEqual([]);
    expect(r.cacheStats()!.size).toBe(0);
    // One line per (user, scope), as for a call without legs.
    expect(onFailClosed.mock.calls.map(([event]) => event.scope)).toEqual(['unit_and_below', 'unit']);
  });
});

describe('the manager chain beside the unit depths', () => {
  it('adds everyone below the caller, in no unit of theirs, and no other leg narrows it', async () => {
    expect(await owners([REPORTS, unit('north')])).toEqual([...people('north'), 'r1', 'r2'].sort());
    expect(await owners([REPORTS, below('west')])).toEqual(['lee', 'r1', 'r2']);
  });

  it('answers what the scope alone answers, under the same organization screen', async () => {
    for (const [, contextFor] of POSTURES) {
      const context = contextFor('lee');
      const alone = (await resolver().resolveOwnerIds(context, 'own_and_reports')).sort();
      expect(alone).toEqual(context.posture === 'single' ? ['lee', 'r1', 'r2', 'r_out'] : ['lee', 'r1', 'r2']);
      expect(await owners([REPORTS], context)).toEqual(alone);
    }
  });

  it('is walked only when it is asked for', async () => {
    const w = world();
    await owners([below('north'), OWN_UNIT], undefined, resolver(w));
    expect(w.reads).not.toContain('sys_user');
  });
});

describe('fail closed', () => {
  const ask = (depthLegs: unknown) =>
    resolver().resolveOwnerIds({ ...walledProducerContext('lee', ORG), depthLegs } as HierarchyScopeContext, 'unit_and_below');

  it('a leg it does not know answers nobody, and the others still answer', async () => {
    expect(await ask([{ scope: 'galaxy', units: null }])).toEqual(['lee']);
    expect((await ask([{ scope: 'galaxy', units: ['south'] }, unit('north')])).sort()).toEqual(people('north'));
  });

  it('legs that are present and unreadable are not a call without legs', async () => {
    expect(await ask(null)).toEqual(['lee']);
    expect(await ask('unit')).toEqual(['lee']);
  });

  it('a read that fails narrows', async () => {
    const w = world();
    const failing = { find: async (object: string, query?: Record<string, unknown>) => {
      if (object === 'sys_user_position') throw new Error('store down');
      return w.engine.find(object, query);
    } };
    const r = new HierarchyScopeResolver(failing, { now: () => NOW });
    expect(await owners([below('north'), OWN_UNIT], undefined, r)).toEqual(people('home'));
  });
});

describe('the cache', () => {
  it('two depths of one person never share an entry', async () => {
    const r = resolver();
    expect(await owners([unit('north'), below('south')], undefined, r)).toEqual(people('north', 'south', 'south_a'));
    expect(await owners([below('north'), unit('south')], undefined, r)).toEqual(people('north', 'north_a', 'north_a1', 'south'));
    expect(await owners([OWN_BELOW], undefined, r)).toEqual(people('home', 'home_a'));
    expect(await owners([REPORTS, OWN_BELOW], undefined, r)).toEqual([...people('home', 'home_a'), 'r1', 'r2'].sort());
    expect(r.cacheStats()).toMatchObject({ hits: 0, size: 4 });
  });

  it('nor with the call that states no legs, in either order', async () => {
    const context = walledProducerContext('lee', ORG);
    const all = people('north', 'north_a', 'north_a1', 'south', 'south_a');
    for (const legsFirst of [true, false]) {
      const r = resolver();
      const withLegs = () => owners([unit('north')], context, r);
      const without = async () => (await r.resolveOwnerIds(context, 'unit_and_below')).sort();
      if (legsFirst) expect(await withLegs()).toEqual(people('north'));
      expect(await without()).toEqual(all);
      expect(await withLegs()).toEqual(people('north'));
      expect(r.cacheStats()).toMatchObject({ size: 2 });
    }
  });

  it('one depth stated in another order is the same entry', async () => {
    const w = world();
    const r = resolver(w);
    const first = await owners([REPORTS, unit('north', 'south'), OWN_UNIT], undefined, r);
    w.reset();
    expect(await owners([OWN_UNIT, unit('south', 'north', 'south'), REPORTS], undefined, r)).toEqual(first);
    expect(w.reads).toEqual([]);
    expect(r.cacheStats()).toMatchObject({ hits: 1, size: 1 });
  });

  it('two organizations never share one, for the same legs', async () => {
    const r = resolver();
    expect(await owners([below('north', 'abroad')], walledProducerContext('lee', ORG), r)).toEqual(people('north', 'north_a', 'north_a1'));
    expect(await owners([below('north', 'abroad')], walledProducerContext('lee', ORG2), r)).toEqual(people('abroad'));
  });

  it('an invalidation is seen by the next call: the anchor went, a colleague came', async () => {
    const w = world();
    const r = resolver(w);
    expect(await owners([unit('north', 'south')], undefined, r)).toEqual(people('north', 'south'));
    w.tables.sys_user_position = w.tables.sys_user_position!.filter((row) => row.business_unit_id !== 'south');
    w.tables.sys_business_unit_member!.push({ user_id: 'new_hire', business_unit_id: 'north' });
    r.invalidate();
    expect(await owners([unit('north', 'south')], undefined, r)).toEqual([...people('north'), 'new_hire'].sort());
  });

  describe('an answer computed before a drop', () => {
    /** A resolver whose first walk stops with the members it has read, until `release`. */
    function heldWalk() {
      const w = world();
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let holding = true;
      const engine: ResolverEngine = { find: async (object, query) => {
        const rows = await w.engine.find(object, query);
        if (holding && object === 'sys_business_unit_member') {
          holding = false;
          await released;
        }
        return rows;
      } };
      const r = new HierarchyScopeResolver(engine, { now: () => NOW });
      return { w, r, release, first: owners([unit('north')], undefined, r) };
    }
    const joins = async ({ w, r }: ReturnType<typeof heldWalk>) => {
      await vi.waitFor(() => expect(w.reads).toContain('sys_business_unit_member'));
      w.tables.sys_business_unit_member!.push({ user_id: 'new_hire', business_unit_id: 'north' });
      r.invalidate();
    };
    const NEW = [...people('north'), 'new_hire'].sort();

    it('is given and not stored: the next call reads again', async () => {
      const walk = heldWalk();
      await joins(walk);
      walk.release();
      expect(await walk.first).toEqual(people('north'));
      expect(walk.r.cacheStats()).toMatchObject({ size: 0 });
      expect(await owners([unit('north')], undefined, walk.r)).toEqual(NEW);
      expect(walk.r.cacheStats()).toMatchObject({ hits: 0, size: 1 });
    });

    it('does not replace the one stored after it', async () => {
      const walk = heldWalk();
      await joins(walk);
      expect(await owners([unit('north')], undefined, walk.r)).toEqual(NEW);
      walk.release();
      expect(await walk.first).toEqual(people('north'));
      expect(await owners([unit('north')], undefined, walk.r)).toEqual(NEW);
      expect(walk.r.cacheStats()).toMatchObject({ hits: 1, size: 1 });
    });

    it('is stored when nothing was dropped meanwhile', async () => {
      const walk = heldWalk();
      walk.release();
      expect(await walk.first).toEqual(people('north'));
      walk.w.reset();
      expect(await owners([unit('north')], undefined, walk.r)).toEqual(people('north'));
      expect(walk.w.reads).toEqual([]);
    });
  });
});

describe('the reads of one resolve', () => {
  it.each<[string, HierarchyDepthLeg[], string[]]>([
    ['named units', [unit('north', 'south')],
      ['sys_user_position', 'sys_business_unit', 'sys_business_unit_member']],
    ['own units', [OWN_UNIT],
      ['sys_business_unit_member', 'sys_business_unit', 'sys_business_unit_member']],
    ['a subtree of depth 2 beside a flat unit and own units', [unit('south'), below('north'), OWN_UNIT],
      ['sys_user_position', 'sys_business_unit_member', 'sys_business_unit',
        'sys_business_unit', 'sys_business_unit', 'sys_business_unit', 'sys_business_unit_member']],
    ['named units that are not live', [below('west')], ['sys_user_position']],
    ['the chain alone', [REPORTS],
      ['sys_user', 'sys_member', 'sys_user', 'sys_member', 'sys_user']],
  ])('%s', async (_label, legs, want) => {
    const w = world();
    await owners(legs, undefined, resolver(w));
    expect(w.reads).toEqual(want);
  });
});

describe('a call that states no legs', () => {
  it('is answered by its scope alone, over the anchors taken together, and nothing is said', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect((await resolver().resolveOwnerIds(walledProducerContext('lee', ORG), 'unit')).sort()).toEqual(people('north', 'south'));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a leg this package cannot read', () => {
  const context = walledProducerContext('lee', ORG);
  const ask = (r: HierarchyScopeResolver, depthLegs: unknown) =>
    r.resolveOwnerIds({ ...context, depthLegs } as HierarchyScopeContext, 'unit_and_below');

  it.each<[string, unknown, string]>([
    ['a scope it does not know', [{ scope: 'galaxy', units: ['south'] }, unit('north')], 'the scope "galaxy"'],
    ['no scope', [{ units: ['south'] }, unit('north')], 'a scope that is not text'],
    ['units that are not a list', [{ scope: 'unit', units: 'south' }, unit('north')], 'the `units` of a `unit` leg'],
    ['legs that are not a list', { scope: 'unit', units: ['south'] }, 'the list of legs'],
  ])('is said once, with what it is and no person or unit: %s', async (_label, legs, what) => {
    const onUnreadDepthLeg = vi.fn();
    const r = resolver(undefined, { onUnreadDepthLeg });
    const answer = await ask(r, legs);
    expect(answer.sort()).toEqual(Array.isArray(legs) ? people('north') : ['lee']);
    await ask(r, legs);
    await ask(r, [{ scope: 'nebula', units: null }]);
    expect(onUnreadDepthLeg.mock.calls).toEqual([[{ what }]]);
  });

  it('is not said for legs it can read, nor for a call without any', async () => {
    const onUnreadDepthLeg = vi.fn();
    const r = resolver(undefined, { onUnreadDepthLeg });
    await owners([REPORTS, unit('north'), OWN_BELOW], context, r);
    await owners([], context, r);
    await r.resolveOwnerIds(context, 'unit');
    expect(onUnreadDepthLeg).not.toHaveBeenCalled();
  });

  it('a sink that throws changes no answer and is not asked again', async () => {
    const onUnreadDepthLeg = vi.fn(() => { throw new Error('log pipe closed'); });
    const r = resolver(undefined, { onUnreadDepthLeg, cache: false });
    for (let i = 0; i < 2; i++) expect((await ask(r, [{ scope: 'galaxy' }, unit('north')])).sort()).toEqual(people('north'));
    expect(onUnreadDepthLeg).toHaveBeenCalledTimes(1);
  });

  it('goes to the console, once, when no sink is given', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = resolver();
      await ask(r, [{ scope: 'galaxy' }]);
      await ask(r, [{ scope: 'galaxy' }]);
      expect(warn.mock.calls).toEqual([[unreadDepthLegNotice({ what: 'the scope "galaxy"' })]]);
    } finally {
      warn.mockRestore();
    }
  });
});

it('declares that it applies the legs', () => {
  expect(resolver().appliesDepthLegs).toBe(true);
});
