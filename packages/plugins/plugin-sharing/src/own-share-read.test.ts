// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0111 D5, ADR-0170 D4] What a person reads of `sys_record_share`: the rows
 * that name them, the rows they granted, and a rule's rows for one of their
 * business units; and what "granted to me" answers, for them and for an
 * administrator.
 *
 * On a REAL kernel: `ObjectQLPlugin` and `SharingServicePlugin` as a deployment
 * composes them, over a `SqlDriver` on in-memory SQLite. So the units reach the
 * read through the plugin's own wiring, and a request is a call on the engine
 * with a person's context, as every door makes it. The rows are written through
 * the driver, below every hook.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { filterSubtreeProvenanceOf, markFilterSubtreeProvenance } from '@objectstack/spec/data';
import { SharingServicePlugin, SysRecordShare } from './index.js';
import { ownShareRead } from './own-share-read.js';
import { UNIT_GRANTS_SERVICE, type UnitGrantReader, type UnitGrantsService } from './unit-grant-reader.js';
import type { CallerUnits } from './caller-units.js';

const A = 'org_a';
const B = 'org_b';
const SHARES = 'sys_record_share';
const OBJECT = 'deal';

let driver: SqlDriver;
let kernel: ObjectKernel;
let ql: ObjectQL;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  await kernel.use({
    name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', driver);
      ctx.registerService('app.identity', { id: 'com.objectstack.qa.own-share-read', name: 'identity', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysOrganization] });
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
});
afterAll(async () => { await kernel.shutdown(); });

const write = (object: string, row: Record<string, unknown>) => driver.create(object, row as never);
const unit = (id: string, organization_id: string, parent: string | null = null) =>
  write('sys_business_unit', { id, name: `The ${id} unit`, kind: 'department', active: true, parent_business_unit_id: parent, organization_id });
const member = (user: string, unitId: string, organization_id: string) =>
  write('sys_business_unit_member', { id: `${user}-${unitId}`, user_id: user, business_unit_id: unitId, organization_id });
const grant = (id: string, recipient_type: string, recipient_id: string, extra: Record<string, unknown> = {}) =>
  write(SHARES, {
    id, grant_key: id, object_name: 'deal', record_id: `rec_${id}`, recipient_type, recipient_id, access_level: 'read',
    source: 'rule', source_id: 'rule_1', organization_id: A, created_at: '2026-01-01T00:00:00.000Z', ...extra,
  });

const as = (userId: string, ...systemPermissions: string[]) => ({ userId, tenantId: A, positions: [], permissions: [], systemPermissions });
const ADMIN = as('ann', 'manage_sharing');
const ids = (rows: unknown) => (rows as Array<{ id: string }>).map(({ id }) => id).sort();
const read = async (context: Record<string, unknown>, where?: Record<string, unknown>) =>
  ids(await ql.find(SHARES, { ...(where ? { where } : {}), fields: ['id'] }, { context } as never));
/** The filter the shipped Granted to Me view sends. */
const grantedToMe = () => Object.fromEntries(
  ((SysRecordShare.listViews as any).granted_to_me.filter as Array<{ field: string; value: unknown }>).map(({ field, value }) => [field, value]),
);

beforeEach(async () => {
  // org_a: top > mid > low, and side. org_b: far.
  await unit('top', A);
  await unit('mid', A, 'top');
  await unit('low', A, 'mid');
  await unit('side', A);
  await unit('far', B);
  await member('ann', 'mid', A);
  await grant('named', 'user', 'ann', { source: 'manual', granted_by: 'olga' });
  await grant('gave', 'user', 'bob', { source: 'manual', granted_by: 'ann' });
  await grant('others', 'user', 'bob', { source: 'manual', granted_by: 'olga' });
  await grant('mid_own', 'business_unit', 'mid');
  await grant('mid_tree', 'unit_and_subordinates', 'mid');
  await grant('top_own', 'business_unit', 'top');
  await grant('top_tree', 'unit_and_subordinates', 'top');
  await grant('low_own', 'business_unit', 'low');
  await grant('low_tree', 'unit_and_subordinates', 'low');
  await grant('side_own', 'business_unit', 'side');
  await grant('mid_by_hand', 'business_unit', 'mid', { source: 'manual' });
  await grant('mid_elsewhere', 'business_unit', 'mid', { organization_id: B });
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const object of [SHARES, 'sys_business_unit_member', 'sys_business_unit']) await driver.execute(`DELETE FROM ${object}`);
});

/** What reaches ann through her unit `mid`: a row for `mid` alone, and the rows for `mid` or a unit above it with everything below. */
const THROUGH_UNITS = ['mid_own', 'mid_tree', 'top_tree'];

describe('[ADR-0170 D4] a person\'s own read of the grants', () => {
  it('serves the rows that name them, the rows they granted, and a rule\'s rows for their units at the right width', async () => {
    expect(await read(as('ann'))).toEqual(['gave', 'named', ...THROUGH_UNITS].sort());
  });

  it('serves a person in no unit exactly what it did before', async () => {
    expect(await read(as('bob'))).toEqual(['gave', 'others']);
  });

  it('serves one row by its id, a count and a grouped count by the same rule', async () => {
    const one = (id: string) => ql.findOne(SHARES, { where: { id } }, { context: as('ann') } as never);
    expect(await one('top_tree')).toMatchObject({ id: 'top_tree', recipient_id: 'top' });
    expect(await one('side_own')).toBeNull();
    expect(await ql.count(SHARES, {}, { context: as('ann') } as never)).toBe(5);
    const groups = await ql.aggregate(SHARES, {
      groupBy: ['recipient_type'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: as('ann') } as never);
    expect(Object.fromEntries(groups.map((g) => [g.recipient_type, Number(g.n)]))).toEqual({
      user: 2, business_unit: 1, unit_and_subordinates: 2,
    });
  });

  it('matches a row under the organization it carries, for a person with units in two', async () => {
    await member('ann', 'far', B);
    await grant('far_own', 'business_unit', 'far', { organization_id: B });
    await grant('far_marked_a', 'business_unit', 'far');
    expect(await read(as('ann'))).toEqual(['far_own', 'gave', 'named', ...THROUGH_UNITS].sort());
  });

  it('does not serve the row of a unit the person has left, on the next read', async () => {
    await driver.execute("DELETE FROM sys_business_unit_member WHERE user_id = 'ann'");
    expect(await read(as('ann'))).toEqual(['gave', 'named']);
  });

  it('serves the first two kinds when the units cannot be read', async () => {
    const find = ql.find.bind(ql);
    vi.spyOn(ql, 'find').mockImplementation((async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_business_unit_member') throw new Error('the database did not answer');
      return (find as any)(object, ...rest);
    }) as never);
    expect(await read(as('ann'))).toEqual(['gave', 'named']);
    expect(await read(as('ann'), grantedToMe())).toEqual(['named']);
  });

  it('serves nothing to a caller with no person behind it, and everything to a system read and an administrator', async () => {
    expect(await read({ positions: [], permissions: [] })).toEqual([]);
    expect(await read({ isSystem: true })).toHaveLength(12);
    expect(await read(ADMIN)).toHaveLength(12);
    expect(await read(as('ann', 'manage_platform_settings'))).toHaveLength(12);
  });
});

describe('[ADR-0170 D4] "Granted to me"', () => {
  const MINE = ['named', ...THROUGH_UNITS].sort();

  it('the shipped view serves a person what names them and what reaches them through a unit', async () => {
    expect(grantedToMe()).toEqual({ recipient_id: '{current_user_id}' });
    expect(await read(as('ann'), grantedToMe())).toEqual(MINE);
  });

  it('serves an administrator their own rows, not the table', async () => {
    expect(await read(ADMIN, grantedToMe())).toEqual(MINE);
    expect(await read(as('zoe', 'manage_sharing'), grantedToMe())).toEqual([]);
  });

  it('is answered beside the caller\'s other conditions, in each way a client writes them', async () => {
    const narrower = { source: 'rule', access_level: 'read' };
    for (const where of [
      { recipient_id: 'ann', ...narrower },
      { recipient_id: { $eq: 'ann' }, ...narrower },
      { $and: [{ recipient_id: 'ann' }, narrower] },
      { $and: [{ $and: [{ recipient_id: 'ann' }] }, { source: 'rule' }], access_level: 'read' },
    ]) expect(await read(ADMIN, where), JSON.stringify(where)).toEqual(THROUGH_UNITS);
    expect(await read(ADMIN, { recipient_id: 'ann', recipient_type: 'user' })).toEqual(['named']);
  });

  it('leaves a filter on another id, and one under $or or $not, as written', async () => {
    expect(await read(ADMIN, { recipient_id: 'bob' })).toEqual(['gave', 'others']);
    expect(await read(ADMIN, { recipient_id: 'mid' })).toEqual(['mid_by_hand', 'mid_elsewhere', 'mid_own', 'mid_tree']);
    expect(await read(ADMIN, { $or: [{ recipient_id: 'ann' }, { id: 'others' }] })).toEqual(['named', 'others']);
    expect(await read(ADMIN, { $not: { recipient_id: 'ann' } })).toHaveLength(11);
    // Nor does it reach past what the person is served.
    expect(await read(as('ann'), { recipient_id: 'bob' })).toEqual(['gave']);
  });

  it('a system read that names a recipient is answered as written', async () => {
    expect(await read({ isSystem: true, userId: 'ann' }, { recipient_id: 'ann' })).toEqual(['named']);
  });
});

describe('the kernel service the access explanation asks', () => {
  it('is registered by the plugin, and makes a new reader for each operation', async () => {
    const service = kernel.getService<UnitGrantsService>(UNIT_GRANTS_SERVICE);
    const rows = await ql.find(SHARES, { where: { id: { $in: ['mid_own', 'side_own'] } }, orderBy: [{ field: 'id', order: 'asc' }] }, { context: { isSystem: true } } as never);
    const ask = (reader: UnitGrantReader) => reader.read({ object: OBJECT, userId: 'ann', rows, askedBy: { isSystem: true } });
    expect(await ask(service.forOperation())).toEqual([
      { outcome: 'reaches', unitName: 'The mid unit' }, { outcome: 'outside', unitName: 'The side unit' },
    ]);
    await driver.execute("DELETE FROM sys_business_unit_member WHERE user_id = 'ann'");
    expect((await ask(service.forOperation())).map((answer) => answer?.outcome)).toEqual(['outside', 'outside']);
  });
});

describe('the filter the read is given', () => {
  const units = (mine = true) => ({
    of: async () => (mine ? [{ organization: A, direct: ['mid'], reach: ['mid', 'top'] }] : []),
  }) as unknown as CallerUnits;
  const DIRECT = { recipient_type: 'business_unit', source: 'rule', organization_id: A, recipient_id: { $in: ['mid'] } };
  const REACH = { recipient_type: 'unit_and_subordinates', source: 'rule', organization_id: A, recipient_id: { $in: ['mid', 'top'] } };

  it('names the units beside the person, one arm per row type and organization', async () => {
    const { where, scope } = await ownShareRead(as('ann'), undefined, undefined, units());
    expect(where).toBeUndefined();
    expect(scope).toEqual({ $or: [{ recipient_id: 'ann' }, { granted_by: 'ann' }, DIRECT, REACH] });
    expect(filterSubtreeProvenanceOf(scope)).toBe('policy');
  });

  it('leaves the organization out where the deployment has none', async () => {
    const none = { of: async () => [{ organization: null, direct: ['mid'], reach: ['mid'] }] } as unknown as CallerUnits;
    const { scope } = await ownShareRead(as('ann'), undefined, undefined, none);
    expect((scope?.$or as unknown[])[2]).toEqual({ recipient_type: 'business_unit', source: 'rule', recipient_id: { $in: ['mid'] } });
  });

  it('keeps the caller\'s own object for a person in no unit, and where no units are wired', async () => {
    const where = { recipient_id: 'ann', object_name: 'deal' };
    for (const reader of [units(false), undefined]) {
      const read = await ownShareRead(as('ann'), where, where, reader);
      expect(read.where).toBe(where);
      expect(read.scope).toEqual({ $or: [{ recipient_id: 'ann' }, { granted_by: 'ann' }] });
    }
  });

  it('reads no units for an administrator\'s list that does not ask what is granted to them', async () => {
    const of = vi.fn(async () => []);
    const where = { object_name: 'deal' };
    expect(await ownShareRead(ADMIN, where, where, { of } as never)).toEqual({ where, scope: null });
    expect(of).not.toHaveBeenCalled();
  });

  it('never answers for a scope a policy added, whatever it pins', async () => {
    const callerWhere = { object_name: 'deal' };
    const policy = markFilterSubtreeProvenance({ recipient_id: 'ann' }, 'policy');
    const where = { $and: [callerWhere, policy] };
    expect((await ownShareRead(ADMIN, where, callerWhere, units())).where).toBe(where);

    const asked = { recipient_id: 'ann' };
    const both = await ownShareRead(ADMIN, { $and: [asked, policy] }, asked, units());
    expect((both.where as { $and: unknown[] }).$and[0]).toEqual({ $and: [policy] });
  });

  it('a condition the caller wrote stays theirs, and what is added stays the policy\'s', async () => {
    const where = { recipient_id: 'ann', object_name: 'deal' };
    const answered = (await ownShareRead(ADMIN, where, where, units())).where as { $and: unknown[] };
    expect(answered).toEqual({ $and: [{ object_name: 'deal' }, { $or: [{ recipient_id: 'ann' }, DIRECT, REACH] }] });
    expect(answered.$and.map(filterSubtreeProvenanceOf)).toEqual(['author', 'policy']);
    expect(where).toEqual({ recipient_id: 'ann', object_name: 'deal' });
  });
});
