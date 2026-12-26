// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D2 to D4] A grant row that names a business unit, on every sharing
 * gate that reads one: the read scope, the update scope, the edit check and a
 * record's share list. Real engine, real SQL driver over in-memory SQLite, the
 * shipped grant and unit objects, the real sharing middleware.
 *
 * The rows are written as a sharing rule's: no pass writes one yet. The same
 * questions over every dialect are in `unit-share-arms-dialects.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SharedRecordIds, UnitSharedRecordIds } from '@objectstack/spec/data';
import type { SharingEngine } from './sharing-service.js';
import { WRITE_ACCESS_LEVELS } from './access-level.js';
import { unitGrantsCount } from './unit-share-arms.js';
import { A, B, DEAL, OPEN, QUEUE, SYSTEM, bootUnitShares, type UnitShareOptions, type UnitShares } from './__tests__/unit-share-arms.testkit.js';

const ANN = { userId: 'ann' };
const LEAF = 'UnitSharedRecordIds';
const GRAPH = ['sys_business_unit', 'sys_business_unit_member'];

let t: UnitShares;
afterEach(async () => {
  vi.restoreAllMocks();
  await t?.close();
});

/** a_top > a_mid > a_low, and b_top > b_low in the other organization; ann is in a_mid. */
async function boot(options?: UnitShareOptions): Promise<void> {
  t = await bootUnitShares(options);
  await t.units(A, [['a_top'], ['a_mid', 'a_top'], ['a_low', 'a_mid']]);
  await t.units(B, [['b_top'], ['b_low', 'b_top']]);
  await t.member('ann', 'a_mid', A);
}

/** The objects the driver reads while `body` runs, one entry a read. */
async function readsOf(body: () => Promise<unknown>): Promise<string[]> {
  const find = vi.spyOn(t.driver, 'find');
  await body();
  const objects = find.mock.calls.map(([object]) => String(object));
  find.mockRestore();
  return objects;
}

/** The driver as one that never declared the leaf. */
function undeclareLeaf(): void {
  const { supports } = t.driver;
  vi.spyOn(t.driver, 'supports', 'get').mockReturnValue({
    ...supports, fixedReadLeaves: (supports as { fixedReadLeaves: string[] }).fixedReadLeaves.filter((name) => name !== LEAF),
  } as never);
}

describe('[ADR-0170 D3] the arms of the scopes', () => {
  it('one per row type and organization, each with the units that answer it there', async () => {
    await boot();
    await t.member('ann', 'b_low', B);
    const levels = { accessLevels: WRITE_ACCESS_LEVELS };
    const inputs = [
      { object: DEAL, user: 'ann', recipientType: 'business_unit', organization: A, units: ['a_mid'] },
      { object: DEAL, user: 'ann', recipientType: 'unit_and_subordinates', organization: A, units: ['a_mid', 'a_top'] },
      { object: DEAL, user: 'ann', recipientType: 'business_unit', organization: B, units: ['b_low'] },
      { object: DEAL, user: 'ann', recipientType: 'unit_and_subordinates', organization: B, units: ['b_low', 'b_top'] },
    ] as const;
    const unitLeaves = (filter: unknown) => (filter as { $or: Array<{ id?: { $in: unknown } }> }).$or.slice(3).map((arm) => arm.id!.$in);
    const read = unitLeaves(await t.service.buildReadFilter(DEAL, ANN as never));
    expect(read).toEqual(inputs.map((input) => UnitSharedRecordIds.read(input)));
    const update = unitLeaves(await t.service.buildWriteFilter(DEAL, ANN as never, 'update'));
    expect(update).toEqual(inputs.map((input) => UnitSharedRecordIds.write({ ...input, ...levels })));
  });

  it('a person in no unit keeps the scope they had, at one membership read more', async () => {
    await boot();
    const BEN = { userId: 'ben' };
    const before = [
      { owner_id: 'ben' },
      { owner_id: null, queue: QUEUE },
    ];
    expect(await t.service.buildReadFilter(DEAL, BEN as never)).toEqual({ $or: [...before, { id: { $in: SharedRecordIds.read(DEAL, 'ben') } }] });
    expect(await t.service.buildWriteFilter(DEAL, BEN as never, 'update'))
      .toEqual({ $or: [...before, { id: { $in: SharedRecordIds.write(DEAL, 'ben', WRITE_ACCESS_LEVELS) } }] });

    await t.records(DEAL, ['r1']);
    const doors = {
      list: () => t.list(BEN), count: () => t.count(BEN), get: () => t.get('r1', BEN), update: () => t.updateMany(BEN),
      edit: () => t.service.checkEditMany(DEAL, ['r1', 'r1'], BEN as never),
    };
    const now: Record<string, string[]> = {};
    for (const [door, ask] of Object.entries(doors)) now[door] = await readsOf(ask);
    undeclareLeaf(); // the server before this change
    for (const [door, ask] of Object.entries(doors)) {
      const then = await readsOf(ask);
      expect(then.filter((object) => GRAPH.includes(object)), door).toEqual([]);
      expect([...now[door]!].sort(), door).toEqual([...then, 'sys_business_unit_member'].sort());
    }
  });

  it('delete is never scoped by a unit row', async () => {
    await boot();
    expect(await t.service.buildWriteFilter(DEAL, ANN as never, 'delete')).toEqual({ owner_id: 'ann' });
  });

  it('a composition with no organizations matches by the unit alone', async () => {
    t = await bootUnitShares({ organizations: false });
    await t.units(A, [['top'], ['low', 'top']]);
    await t.member('ann', 'low', B); // no organization object, so no organization is compared
    await t.records(DEAL, ['r_low', 'r_top', 'r_none']);
    await t.share('r_low', 'low', { access_level: 'edit' });
    await t.share('r_top', 'top', { organization_id: B, recipient_type: 'unit_and_subordinates' });
    await t.share('r_none', 'top');
    expect(await t.list(ANN)).toEqual(['r_low', 'r_top']);
    expect(await t.service.checkEditMany(DEAL, ['r_low', 'r_top', 'r_none'], ANN as never)).toEqual(['allow', 'deny', 'deny']);
  });
});

describe('[ADR-0170 D1, D3] whom a unit row admits', () => {
  it('the width: a unit alone reaches its own members, a unit with those below reaches their members too', async () => {
    await boot();
    await t.member('low', 'a_low', A);
    await t.member('top', 'a_top', A);
    await t.records(DEAL, ['alone', 'below']);
    await t.share('alone', 'a_mid');
    await t.share('below', 'a_mid', { recipient_type: 'unit_and_subordinates' });
    expect(await t.list(ANN)).toEqual(['alone', 'below']);
    expect(await t.list({ userId: 'low' })).toEqual(['below']);
    expect(await t.list({ userId: 'top' })).toEqual([]);
  });

  it('a person who left the unit is refused at the next request, on the same context, and no grant row is written', async () => {
    await boot();
    await t.records(DEAL, ['r1']);
    await t.share('r1', 'a_mid', { access_level: 'edit' });
    const writes = (['create', 'update', 'updateMany', 'delete', 'deleteMany', 'bulkCreate'] as const)
      .map((verb) => vi.spyOn(t.driver, verb));
    const context = { ...ANN };
    expect(await t.list(context)).toEqual(['r1']);
    expect(await t.service.checkEdit(DEAL, 'r1', context as never)).toBe('allow');
    await t.leave('ann', 'a_mid');
    expect(await t.list(context)).toEqual([]);
    expect(await t.get('r1', context)).toBe(false);
    expect(await t.service.checkEdit(DEAL, 'r1', context as never)).toBe('deny');
    expect(writes.flatMap((spy) => spy.mock.calls.map(([object]) => object))).toEqual(['sys_business_unit_member']);
  });

  it('a row is matched under the organization it carries, never under another one\'s units', async () => {
    await boot();
    await t.member('bob', 'b_low', B);
    await t.member('both', 'a_mid', A);
    await t.member('both', 'b_low', B);
    await t.records(DEAL, ['crossed', 'in_b']);
    await t.share('crossed', 'b_low', { access_level: 'edit' }); // a row of org_a that names a unit of org_b
    await t.share('in_b', 'b_top', { access_level: 'edit', organization_id: B, recipient_type: 'unit_and_subordinates' });
    for (const userId of ['bob', 'both']) {
      expect(await t.list({ userId }), userId).toEqual(['in_b']);
      expect(await t.updateMany({ userId }), userId).toEqual(['in_b']);
      expect(await t.service.checkEditMany(DEAL, ['crossed', 'in_b'], { userId } as never), userId).toEqual(['deny', 'allow']);
    }
    expect(await t.list(ANN)).toEqual([]);
  });

  it.each(['manual', 'team', 'inherited'])('a unit row whose source is %s admits nobody, in any gate', async (source) => {
    await boot();
    await t.records(DEAL, ['r1', 'r2']);
    await t.share('r1', 'a_mid', { source, access_level: 'edit' });
    await t.share('r2', 'a_mid', { source, access_level: 'edit', recipient_type: 'unit_and_subordinates' });
    expect(await t.list(ANN)).toEqual([]);
    expect(await t.updateMany(ANN)).toEqual([]);
    expect(await t.service.checkEdit(DEAL, 'r1', ANN as never)).toBe('deny');
    expect(await t.service.checkEditMany(DEAL, ['r1', 'r2'], ANN as never)).toEqual(['deny', 'deny']);
  });

  it('the level: an edit row passes the update scope and the edit check, a read row neither, and no row gives delete', async () => {
    await boot();
    await t.records(DEAL, ['edit', 'edit_below', 'none', 'read']);
    await t.share('edit', 'a_mid', { access_level: 'edit' });
    await t.share('edit_below', 'a_top', { access_level: 'edit', recipient_type: 'unit_and_subordinates' });
    await t.share('read', 'a_mid');
    const ids = ['edit', 'edit_below', 'none', 'read'];
    expect(await t.list(ANN)).toEqual(['edit', 'edit_below', 'read']);
    expect(await t.updateMany(ANN)).toEqual(['edit', 'edit_below']);
    expect(await t.service.checkEditMany(DEAL, ids, ANN as never)).toEqual(['allow', 'allow', 'deny', 'deny']);
    for (const id of ids) {
      expect(await t.service.checkEdit(DEAL, id, ANN as never), id).toBe(id.startsWith('edit') ? 'allow' : 'deny');
      expect(await t.service.checkDelete(DEAL, id, ANN as never), id).toBe('deny');
    }
    await expect(t.ql.update(DEAL, { id: 'edit', name: 'mine' }, { context: ANN } as never)).resolves.toBeTruthy();
    await expect(t.ql.update(DEAL, { id: 'read', name: 'mine' }, { context: ANN } as never)).rejects.toThrow();
    await expect(t.ql.delete(DEAL, { where: { id: 'edit' }, context: ANN } as never)).rejects.toThrow();
  });

  it('on an object open to every member, a unit row has effect for an external member only', async () => {
    await boot();
    await t.member('ext', 'a_mid', A);
    await t.records(OPEN, ['shared', 'other']);
    await t.share('shared', 'a_mid', { object_name: OPEN, access_level: 'edit' });
    expect(await t.service.buildReadFilter(OPEN, ANN as never)).toBeNull();
    expect(await t.list(ANN, OPEN)).toEqual(['other', 'shared']);
    expect(await t.service.checkEdit(OPEN, 'shared', ANN as never)).toBe('abstain');
    const EXTERNAL = { userId: 'ext', audience: 'external', posture: 'EXTERNAL' };
    expect(await t.list(EXTERNAL, OPEN)).toEqual(['shared']);
    expect(await t.service.checkEditMany(OPEN, ['shared', 'other'], EXTERNAL as never)).toEqual(['allow', 'deny']);
  });

  it('a request on behalf of a person carries each one\'s own units, and admits what both may see', async () => {
    await boot();
    await t.member('agent', 'a_low', A);
    await t.records(DEAL, ['both', 'only_agent', 'only_ann']);
    await t.share('both', 'a_mid', { recipient_type: 'unit_and_subordinates' });
    await t.share('only_ann', 'a_mid');
    await t.share('only_agent', 'a_low');
    expect(await t.list(ANN)).toEqual(['both', 'only_ann']);
    expect(await t.list({ userId: 'agent' })).toEqual(['both', 'only_agent']);
    expect(await t.list({ userId: 'agent', onBehalfOf: ANN })).toEqual(['both']);
  });
});

describe('[ADR-0170 D2, D3] when the units cannot be read, or the storage cannot serve the leaf', () => {
  it('a failed read of the units admits no unit row, says so once an operation, and the other arms go on deciding', async () => {
    const warn = vi.fn();
    await boot({
      logger: { warn },
      engine: (ql) => new Proxy(ql, {
        get: (target, key) => (key !== 'find' ? Reflect.get(target, key, target) : async (object: string, query: never) => {
          if (GRAPH.includes(object)) throw new Error('the database went away');
          return target.find(object, query);
        }),
      }) as never as SharingEngine,
    });
    await t.records(DEAL, ['by_person', 'by_unit']);
    await t.records(DEAL, ['owned'], { owner_id: 'ann' });
    await t.records(DEAL, ['queued'], { owner_id: null, queue: QUEUE });
    await t.share('by_person', 'ann', { recipient_type: 'user', access_level: 'edit' });
    await t.share('by_unit', 'a_mid', { access_level: 'edit' });
    const rest = ['by_person', 'owned', 'queued'];
    const doors = {
      list: async () => expect(await t.list(ANN)).toEqual(rest),
      update: async () => expect(await t.updateMany(ANN)).toEqual(rest),
      edit: async () => expect(await t.service.checkEditMany(DEAL, [...rest, 'by_unit'], ANN as never)).toEqual(['allow', 'allow', 'allow', 'deny']),
    };
    for (const [door, ask] of Object.entries(doors)) {
      warn.mockClear();
      await ask();
      expect(warn.mock.calls.map(([, meta]) => meta), door).toEqual([{ userId: 'ann', error: expect.stringContaining('the database went away') }]);
    }
  });

  it('where the driver does not declare the leaf there is no unit arm, the units are not read, and every read answers', async () => {
    await boot();
    await t.records(DEAL, ['by_person', 'by_unit']);
    await t.share('by_person', 'ann', { recipient_type: 'user', access_level: 'edit' });
    await t.share('by_unit', 'a_mid', { access_level: 'edit' });
    expect(unitGrantsCount(t.ql, DEAL)).toBe(true);
    expect(await t.list(ANN)).toEqual(['by_person', 'by_unit']);
    undeclareLeaf();
    expect(unitGrantsCount(t.ql, DEAL)).toBe(false);
    const reads = await readsOf(async () => {
      expect(await t.list(ANN)).toEqual(['by_person']);
      expect(await t.count(ANN)).toBe(1);
      expect(await t.updateMany(ANN)).toEqual(['by_person']);
      expect(await t.service.checkEditMany(DEAL, ['by_person', 'by_unit'], ANN as never)).toEqual(['allow', 'deny']);
    });
    expect(reads.filter((object) => GRAPH.includes(object))).toEqual([]);
  });

  it('unit rows count only on a positive answer to both questions', () => {
    const driver = { supports: { fixedReadLeaves: [LEAF] } };
    const says = (engine: Partial<SharingEngine>) => unitGrantsCount(engine as SharingEngine, DEAL);
    const yes = { fixedReadLeafClassOf: () => null, getDriverForObject: () => driver };
    expect(says(yes)).toBe(true);
    const boom = (): never => { throw new Error('no answer'); };
    for (const [why, part] of Object.entries<Partial<SharingEngine>>({
      'an engine that cannot class a leaf': { fixedReadLeafClassOf: undefined },
      'one that throws': { fixedReadLeafClassOf: boom },
      'the grant table on another datasource': { fixedReadLeafClassOf: () => ({ class: 'other-datasource' }) as never },
      'a registration on the grant table': { fixedReadLeafClassOf: () => ({ class: 'registration-by-name' }) as never },
      'an engine that cannot name the driver': { getDriverForObject: undefined },
      'a driver lookup that throws': { getDriverForObject: boom },
      'no driver': { getDriverForObject: () => undefined },
      'a driver with the person leaf alone': { getDriverForObject: () => ({ supports: { fixedReadLeaves: ['SharedRecordIds'] } }) },
    })) expect(says({ ...yes, ...part }), why).toBe(false);
  });
});

describe('[ADR-0170 D4] a record\'s share list', () => {
  it('one line per unit and width, each with its rule\'s name, and nobody in the unit listed', async () => {
    await boot();
    for (const user of ['p1', 'p2', 'p3']) await t.member(user, 'a_mid', A);
    await t.driver.create('sys_sharing_rule', {
      id: 'srule_1', name: 'east_deals', label: 'East', object_name: DEAL, recipient_type: 'business_unit', recipient_id: 'a_mid', access_level: 'read', active: true, organization_id: A,
    } as never);
    await t.records(DEAL, ['r1', 'r2']);
    await t.share('r1', 'a_mid', { source_id: 'srule_1' });
    await t.share('r1', 'a_mid', { source_id: 'srule_1', recipient_type: 'unit_and_subordinates' });
    await t.share('r1', 'a_top', { source_id: 'declared_rule' }); // a declared rule's rows carry its name
    await t.share('r1', 'ben', { source: 'manual', source_id: null, recipient_type: 'user' });
    await t.share('r2', 'ben', { source: 'manual', source_id: null, recipient_type: 'user' });
    const lines = (await t.service.listShares(DEAL, 'r1', SYSTEM as never))
      .map(({ recipient_type, recipient_id, rule_name }) => [recipient_type, recipient_id, rule_name]);
    expect(lines).toHaveLength(4);
    expect(lines).toEqual(expect.arrayContaining([
      ['business_unit', 'a_mid', 'east_deals'],
      ['unit_and_subordinates', 'a_mid', 'east_deals'],
      ['business_unit', 'a_top', 'declared_rule'],
      ['user', 'ben', undefined],
    ]));
    expect(await readsOf(() => t.service.listShares(DEAL, 'r2', SYSTEM as never))).toEqual(['sys_record_share']);
  });

  it('a list whose rules cannot be read is still answered, without the names', async () => {
    const warn = vi.fn();
    await boot({ logger: { warn } });
    await t.records(DEAL, ['r1']);
    await t.share('r1', 'a_mid');
    const find = t.ql.find.bind(t.ql);
    vi.spyOn(t.ql, 'find').mockImplementation((async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_sharing_rule') throw new Error('the database went away');
      return (find as (...args: unknown[]) => unknown)(object, ...rest);
    }) as never);
    const [line, ...others] = await t.service.listShares(DEAL, 'r1', SYSTEM as never);
    expect(others).toEqual([]);
    expect(line).toMatchObject({ recipient_type: 'business_unit', recipient_id: 'a_mid' });
    expect(line).not.toHaveProperty('rule_name');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
