// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Which rows of the hierarchy count (`row-rules.ts`): a membership and a post
// within their dates, a member's records within the dates of their membership;
// a unit with `active: false` gives its own people nothing, and whoever reaches
// down from above it still reaches its members and the units below it. Held for a
// depth stated in legs and for a call without them.
//
//   now ⊃ now_a ⊃ now_a1    then ⊃ then_a    off ⊃ off_a    top ⊃ mid (off) ⊃ low
//
// Each unit's people are named after it (`p_now` in `now`, …). A test puts `lee`
// where it needs them.
import { describe, it, expect } from 'vitest';
import type { HierarchyDepthLeg, HierarchyScopeContext } from '@objectstack/spec/contracts';
import { HierarchyScopeResolver, type IncompleteReadEvent, type ResolverEngine } from './resolver.js';
import { hierarchyWorld, type HierarchyWorld } from './hierarchy-world.fixture.js';
import { singlePostureContext, walledProducerContext } from './producer-context.fixture.js';
import { OWNER_MEMBERSHIP, POST_WITHIN_DATES } from './row-rules.js';

const ORG = 'org_main';
const NOW = Date.parse('2026-07-15T00:00:00Z');
const at = (ms: number) => new Date(NOW + ms).toISOString();
const DAY = 86_400_000;

type Row = Record<string, unknown>;
const UNITS: Array<[id: string, parent: string | null, over?: Row]> = [
  ['now', null], ['now_a', 'now'], ['now_a1', 'now_a'],
  ['then', null], ['then_a', 'then'],
  ['off', null, { active: false }], ['off_a', 'off'],
  ['top', null], ['mid', 'top', { active: false }], ['low', 'mid'],
];

/** Lee's rows: a unit id, and what the row says beside it. */
type Held = Array<[unit: string | null, over?: Row]>;

function world(memberships: Held, posts: Held = [], units = UNITS): HierarchyWorld {
  return hierarchyWorld({
    sys_business_unit: units.map(([id, parent, over]) => ({ id, parent_business_unit_id: parent, organization_id: ORG, active: true, ...over })),
    sys_business_unit_member: [
      ...units.map(([id]) => ({ user_id: `p_${id}`, business_unit_id: id })),
      ...memberships.map(([id, over]) => ({ user_id: 'lee', business_unit_id: id, ...over })),
    ],
    sys_user_position: posts.map(([id, over]) => ({ user_id: 'lee', business_unit_id: id, organization_id: ORG, ...over })),
    sys_user: [{ id: 'r1', manager_id: 'lee' }],
    sys_member: [{ user_id: 'lee', organization_id: ORG }, { user_id: 'r1', organization_id: ORG }],
  });
}

const CONTEXTS: HierarchyScopeContext[] = [walledProducerContext('lee', ORG), singlePostureContext('lee')];
type Depth = 'unit' | 'unit_and_below';

/** Lee's owner set: one answer, whether or not the walk runs inside an organization. */
async function owners(engine: ResolverEngine, scope: Depth, depthLegs?: readonly HierarchyDepthLeg[]): Promise<string[]> {
  const answers = await Promise.all(CONTEXTS.map(async (context) => {
    const r = new HierarchyScopeResolver(engine, { now: () => NOW });
    return (await r.resolveOwnerIds({ ...context, ...(depthLegs ? { depthLegs } : {}) }, scope)).sort();
  }));
  expect(answers[1]).toEqual(answers[0]);
  return answers[0]!;
}
/** Both ways the platform asks for a depth in the person's own units. */
async function own(w: HierarchyWorld, scope: Depth): Promise<string[]> {
  const legs = await owners(w.engine, scope, [{ scope, units: null }]);
  expect(await owners(w.engine, scope)).toEqual(legs);
  return legs;
}
const people = (...units: string[]) => [...units.map((id) => `p_${id}`), 'lee'].sort();

describe('a membership counts within its dates', () => {
  it.each<[string, Row, boolean]>([
    ['no dates', {}, true],
    ['null dates', { effective_from: null, effective_to: null }, true],
    ['dates cleared to empty text', { effective_from: '', effective_to: '' }, true],
    ['started, no end', { effective_from: at(-DAY) }, true],
    ['starting now', { effective_from: at(0) }, true],
    ['starting later', { effective_from: at(1) }, false],
    ['ending later', { effective_to: at(1) }, true],
    ['ending now', { effective_to: at(0) }, false],
    ['ended', { effective_from: at(-2 * DAY), effective_to: at(-DAY) }, false],
    ['ended, as a Date', { effective_to: new Date(NOW - DAY) }, false],
    ['ended, as epoch milliseconds', { effective_to: NOW - DAY }, false],
  ])('%s', async (_label, dates, counts) => {
    const w = world([['now', dates]]);
    expect(await own(w, 'unit')).toEqual(counts ? people('now') : ['lee']);
    expect(await own(w, 'unit_and_below')).toEqual(counts ? people('now', 'now_a', 'now_a1') : ['lee']);
  });

  it('a live membership keeps what it gives beside an ended one', async () => {
    const w = world([['now'], ['then', { effective_to: at(-DAY) }]]);
    expect(await own(w, 'unit')).toEqual(people('now'));
    expect(await own(w, 'unit_and_below')).toEqual(people('now', 'now_a', 'now_a1'));
  });

  it('the unit\'s own dates are not read', async () => {
    const over = { effective_from: at(-2 * DAY), effective_to: at(-DAY) };
    const w = world([['now']], [['then']], UNITS.map(([id, parent]) => [id, parent, over]));
    expect(await owners(w.engine, 'unit', [{ scope: 'unit', units: ['then'] }, { scope: 'unit', units: null }])).toEqual(people('now', 'then'));
  });
});

describe('a bound that cannot be read closes the row', () => {
  // Each compares as a date that would let the row count, so the store brings it.
  it.each([['from', '0000-00-00 00:00:00'], ['from', '2026-06-99'], ['until', 'cleared'], ['until', '2026-99-99']] as const)('%s: %s', async (side, bound) => {
    const membership = { [side === 'from' ? 'effective_from' : 'effective_to']: bound };
    expect(await own(world([['now', membership]]), 'unit')).toEqual(['lee']);
    const colleague = world([['now']]);
    colleague.tables.sys_business_unit_member!.push({ user_id: 'zoe', business_unit_id: 'now', ...membership });
    expect(await own(colleague, 'unit')).toEqual(people('now'));

    const post = { [side === 'from' ? 'valid_from' : 'valid_until']: bound };
    const { engine } = world([], [['now', post]]);
    expect(await owners(engine, 'unit')).toEqual(['lee']);
    expect(await owners(engine, 'unit', [{ scope: 'unit', units: ['now'] }])).toEqual(['lee']);
  });
});

describe('a unit with `active: false` gives its own people nothing', () => {
  it('by a membership: neither its records nor those of a unit below it', async () => {
    const w = world([['off']]);
    expect(await own(w, 'unit')).toEqual(['lee']);
    expect(await own(w, 'unit_and_below')).toEqual(['lee']);
  });

  it('a live unit keeps what it gives beside it, also when it lies below', async () => {
    expect(await own(world([['off'], ['now']]), 'unit_and_below')).toEqual(people('now', 'now_a', 'now_a1'));
    expect(await own(world([['off'], ['off_a']]), 'unit_and_below')).toEqual(people('off_a'));
  });

  it.each([['null', null], ['absent', undefined], ['true', true]])('a unit whose `active` is %s is active', async (_label, active) => {
    expect(await own(world([['now']], [], UNITS.map(([id, parent]) => [id, parent, { active }])), 'unit')).toEqual(people('now'));
  });

  it('by a post, stated in legs: no unit depth, and the person\'s own units are not asked instead', async () => {
    const w = world([['now']], [['off']]);
    expect(await owners(w.engine, 'unit', [{ scope: 'unit', units: ['off'] }])).toEqual(['lee']);
    expect(await owners(w.engine, 'unit_and_below', [{ scope: 'unit_and_below', units: ['off'] }])).toEqual(['lee']);
  });

  it('by a post, on a call without legs: no unit depth, and no fallback to the membership', async () => {
    const w = world([['now']], [['off']]);
    expect(await owners(w.engine, 'unit')).toEqual(['lee']);
    expect(await owners(w.engine, 'unit_and_below')).toEqual(['lee']);
  });

  it('a post in a live unit keeps what it gives beside one in it', async () => {
    const w = world([], [['off'], ['now']]);
    expect(await owners(w.engine, 'unit')).toEqual(people('now'));
    expect(await owners(w.engine, 'unit_and_below', [{ scope: 'unit_and_below', units: ['now', 'off'] }]))
      .toEqual(people('now', 'now_a', 'now_a1'));
  });

  it('the manager chain names no unit and stands', async () => {
    const w = world([['off']]);
    expect(await owners(w.engine, 'unit', [{ scope: 'own_and_reports' }, { scope: 'unit', units: null }])).toEqual(['lee', 'r1']);
  });
});

describe('on a call without legs, the membership answers when no post anchors now', () => {
  it.each<[string, Row]>([
    ['the only anchored post is over', { valid_until: at(-DAY) }],
    ['the only anchored post has not begun', { valid_from: at(DAY) }],
  ])('%s', async (_label, dates) => {
    expect(await owners(world([['now']], [['then', dates]]).engine, 'unit')).toEqual(people('now'));
    // The unit of a post that is over decides nothing, switched off or not.
    expect(await owners(world([['now']], [['off', dates]]).engine, 'unit')).toEqual(people('now'));
  });
});

describe('whose records a unit reaches', () => {
  it.each<[string, Row, boolean]>([
    ['is within its dates', { effective_from: at(-DAY), effective_to: at(DAY) }, true],
    ['ends now', { effective_to: at(0) }, false],
    ['is over', { effective_to: at(-DAY) }, false],
    ['has not begun', { effective_from: at(DAY) }, false],
  ])('OWNER_MEMBERSHIP: the records of a member whose membership %s', async (_label, dates, counts) => {
    const w = world([['now']]);
    w.tables.sys_business_unit_member!.push({ user_id: 'zoe', business_unit_id: 'now', ...dates });
    const expected = counts ? [...people('now'), 'zoe'] : people('now');
    expect(await own(w, 'unit')).toEqual(expected);
    const above = world([['top']]);
    above.tables.sys_business_unit_member!.push({ user_id: 'zoe', business_unit_id: 'low', ...dates });
    expect(await own(above, 'unit_and_below')).toEqual([...people('low', 'mid', 'top'), ...(counts ? ['zoe'] : [])]);
  });

  it('OWNER_MEMBERSHIP: a person\'s records count in the unit they are in today, not in the one they left', async () => {
    const w = world([['now']]);
    w.tables.sys_business_unit_member!.push(
      { user_id: 'zoe', business_unit_id: 'then', effective_to: at(-DAY) },
      { user_id: 'zoe', business_unit_id: 'now', effective_from: at(-DAY) },
    );
    expect(await own(w, 'unit')).toEqual([...people('now'), 'zoe']);
    const left = world([['then']]);
    left.tables.sys_business_unit_member!.push({ user_id: 'zoe', business_unit_id: 'then', effective_to: at(-DAY) });
    expect(await own(left, 'unit')).toEqual(people('then'));
  });

  it('OWNER_MEMBERSHIP: memberships that are over take no place under the limit of the read', async () => {
    const w = world([['now']]);
    w.tables.sys_business_unit_member!.unshift(
      ...Array.from({ length: 10_000 }, (_, i) => ({ user_id: `gone_${i}`, business_unit_id: 'now', effective_to: at(-3 * DAY) })),
    );
    expect(await own(w, 'unit')).toEqual(people('now'));
  });

  it('UNIT_FROM_ABOVE: a walk down keeps a unit with `active: false` and goes on below it', async () => {
    expect(await own(world([['top']]), 'unit_and_below')).toEqual(people('low', 'mid', 'top'));
    expect(await owners(world([], [['top']]).engine, 'unit_and_below', [{ scope: 'unit_and_below', units: ['top'] }]))
      .toEqual(people('low', 'mid', 'top'));
  });
});

describe('a read that fails narrows', () => {
  const failing = (w: HierarchyWorld, broken: string): ResolverEngine => ({
    find: async (object, query) => {
      const rows = await w.engine.find(object, query);
      if (object === broken) throw new Error('store down');
      return rows;
    },
  });

  it('the units cannot be read: the person\'s own records, and the manager chain', async () => {
    const w = world([['now']], [['now']]);
    const engine = failing(w, 'sys_business_unit');
    expect(await own({ ...w, engine }, 'unit_and_below')).toEqual(['lee']);
    expect(await owners(engine, 'unit', [{ scope: 'unit', units: ['now'] }, { scope: 'own_and_reports' }])).toEqual(['lee', 'r1']);
  });

  it('the memberships cannot be read: the person\'s own records', async () => {
    const w = world([['now']]);
    expect(await own({ ...w, engine: failing(w, 'sys_business_unit_member') }, 'unit_and_below')).toEqual(['lee']);
  });

  it('it is said once per boot, and the answer is not kept: the next request reads again', async () => {
    const w = world([['now']]);
    let engine = failing(w, 'sys_business_unit_member');
    const said: IncompleteReadEvent[] = [];
    const r = new HierarchyScopeResolver({ find: (object, query) => engine.find(object, query) }, { now: () => NOW, onIncompleteRead: (event) => said.push(event) });
    const ask = () => r.resolveOwnerIds(walledProducerContext('lee', ORG), 'unit');
    expect([await ask(), await ask()]).toEqual([['lee'], ['lee']]);
    expect(said).toEqual([{ object: 'sys_business_unit_member', why: 'failed', error: 'store down' }]);
    engine = w.engine;
    const whole = await ask();
    expect(whole.length).toBeGreaterThan(1);
    // Read whole, it is kept.
    engine = failing(w, 'sys_business_unit_member');
    expect(await ask()).toEqual(whole);
  });

  it('CONTROL: an object the deployment does not have has no rows, and nothing is said', async () => {
    const said: IncompleteReadEvent[] = [];
    const none: ResolverEngine = { find: async (object) => { throw Object.assign(new Error(`Object '${object}' not found`), { code: 'OBJECT_NOT_FOUND' }); } };
    const r = new HierarchyScopeResolver(none, { onIncompleteRead: (event) => said.push(event) });
    expect(await r.resolveOwnerIds(walledProducerContext('lee', ORG), 'unit')).toEqual(['lee']);
    expect(said).toEqual([]);
    expect(r.cacheStats()!.size).toBe(1);
  });
});

it('a read that reaches its limit is said, once per boot', async () => {
  const w = world([['now']]);
  const crowd = [...Array(10_000).keys()].map((n) => ({ user_id: `p${n}` }));
  const said: IncompleteReadEvent[] = [];
  const r = new HierarchyScopeResolver({
    find: async (object, query) => (object === 'sys_business_unit_member' && (query as { where: Record<string, unknown> }).where.business_unit_id
      ? crowd : w.engine.find(object, query)),
  }, { now: () => NOW, cache: false, onIncompleteRead: (event) => said.push(event) });
  for (let i = 0; i < 2; i++) await r.resolveOwnerIds(walledProducerContext('lee', ORG), 'unit');
  expect(said).toEqual([{ object: 'sys_business_unit_member', why: 'cut' }]);
});

it('the rules take no read of their own: the fields come with the rows', async () => {
  const w = world([['now']], [['now_a']]);
  const asked: Array<[string, string[]]> = [];
  const engine: ResolverEngine = { find: async (object, query) => {
    asked.push([object, (query as { fields: string[] }).fields]);
    return w.engine.find(object, query);
  } };
  const r = new HierarchyScopeResolver(engine, { now: () => NOW });
  await r.resolveOwnerIds({ ...walledProducerContext('lee', ORG), depthLegs: [{ scope: 'unit', units: ['now_a'] }, { scope: 'unit', units: null }] }, 'unit');
  expect(asked).toEqual([
    ['sys_user_position', ['business_unit_id', ...POST_WITHIN_DATES.fields]],
    ['sys_business_unit_member', ['business_unit_id', 'effective_from', 'effective_to']],
    ['sys_business_unit', ['id', 'active']],
    ['sys_business_unit_member', ['user_id', ...OWNER_MEMBERSHIP.fields]],
  ]);
});

it('a window closes by time: the cached set stands until it expires, then the walk sees it', async () => {
  const w = world([['now', { effective_to: at(1) }]]);
  let now = NOW;
  const r = new HierarchyScopeResolver(w.engine, { now: () => now, cache: { now: () => now } });
  const ask = async () => (await r.resolveOwnerIds({ ...walledProducerContext('lee', ORG), depthLegs: [{ scope: 'unit', units: null }] }, 'unit')).sort();
  expect(await ask()).toEqual(people('now'));
  now = NOW + 59_999;
  expect(await ask()).toEqual(people('now'));
  now = NOW + 60_000;
  expect(await ask()).toEqual(['lee']);
});
