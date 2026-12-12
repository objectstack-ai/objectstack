// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The grants naming a permission
 * set with no package column are bound to the engine and its registry, so the
 * install and save doors keep such a name to one holder: read once at boot,
 * then kept current by the grant writes' after-hooks.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeCallerlessPermissionSetUses, packagelessGrantRowCount, packagelessGrantRowsNaming } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import {
  bindPackagelessGrantSetNamesAtBoot,
  PACKAGELESS_GRANT_HOOK_PACKAGE,
  registerPackagelessGrantSetNameHooks,
  unregisterPackagelessGrantSetNameHooks,
} from './packageless-grant-set-names.js';

const GRANTS = 'sys_user_permission_set';

/** A stored value as a SQL column reads it: an absent key is NULL. */
const stored = (row: Record<string, unknown>, field: string): unknown => (row[field] === undefined ? null : row[field]);

/** The filter shapes the boot read sends — equality, `$or`, `$and` — evaluated as a store would. */
function matches(row: Record<string, unknown>, where: any): boolean {
  if (!where || typeof where !== 'object') return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === '$and') return (value as any[]).every((w) => matches(row, w));
    if (key === '$or') return (value as any[]).some((w) => matches(row, w));
    return stored(row, key) === value;
  });
}

/**
 * The harness's store: `find` serves the rows its `where` matches (paged by
 * `offset` / `limit`), and `aggregate` groups what that `find` serves, so a
 * read that fails fails both.
 */
function engineWith(rows: Array<Record<string, unknown>>) {
  const hooks = new Map<string, (ctx: any) => void>();
  const registry = {};
  const engine = {
    registry,
    getObject: (name: string) => (name === GRANTS ? { name } : undefined),
    find: vi.fn(async (_object: string, options: any) => {
      const matching = rows.filter((row) => matches(row, options.where));
      const offset = options.offset ?? 0;
      return options.limit === undefined ? matching.slice(offset) : matching.slice(offset, offset + options.limit);
    }),
    aggregate: vi.fn(async (object: string, query: any, options: any) => {
      const served = (await engine.find(object, { where: query.where, ...options })) as Array<Record<string, unknown>>;
      const [field] = query.groupBy;
      const { alias } = query.aggregations[0];
      const counts = new Map<unknown, number>();
      for (const row of served) counts.set(stored(row, field), (counts.get(stored(row, field)) ?? 0) + 1);
      return [...counts].map(([key, count]) => ({ [field]: key, [alias]: count }));
    }),
    registerHook: vi.fn((event: string, handler: (ctx: any) => void) => { hooks.set(event, handler); }),
    unregisterHooksByPackage: vi.fn(),
  };
  return { engine, registry, hooks };
}

describe('the grants naming a permission set with no package are bound by name', () => {
  it('the boot read binds only the rows with no package column, readable from the engine and its registry', async () => {
    const { engine, registry } = engineWith([
      { id: 'g1', permission_set: 'crm_member', permission_set_package: null },
      { id: 'g2', permission_set: 'crm_member', permission_set_package: 'com.acme.crm' },
      { id: 'g3', permission_set: 'crm_member' },
      { id: 'g4', permission_set: '', permission_set_package: null },
    ]);
    expect(await bindPackagelessGrantSetNamesAtBoot(engine)).toBe(2);
    expect(packagelessGrantRowsNaming(engine, 'crm_member')).toEqual(['g1', 'g3']);
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual(['g1', 'g3']);
  });

  it('a read that fails binds nothing and says so once', async () => {
    const { engine, registry } = engineWith([]);
    engine.find.mockRejectedValueOnce(new Error('table locked'));
    const logger = { warn: vi.fn() };
    expect(await bindPackagelessGrantSetNamesAtBoot(engine, logger)).toBeUndefined();
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('the after-hooks keep it current: an insert notes, a package bound by update forgets, a delete forgets', async () => {
    const { engine, registry, hooks } = engineWith([]);
    await bindPackagelessGrantSetNamesAtBoot(engine);
    expect(registerPackagelessGrantSetNameHooks(engine)).toBe(true);
    hooks.get('afterInsert')!({ object: GRANTS, result: { id: 'g5', permission_set: 'crm_member', permission_set_package: null } });
    hooks.get('afterInsert')!({ object: GRANTS, result: { id: 'g6', permission_set: 'crm_member', permission_set_package: null } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual(['g5', 'g6']);
    hooks.get('afterUpdate')!({ object: GRANTS, previous: { id: 'g5', permission_set: 'crm_member', permission_set_package: null }, input: { data: { permission_set_package: 'com.acme.crm' } } });
    hooks.get('afterDelete')!({ object: GRANTS, previous: { id: 'g6' } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    // Another object's write is not a grant.
    hooks.get('afterInsert')!({ object: 'sys_user_position', result: { id: 'p1', permission_set: 'crm_member' } });
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toEqual([]);
    unregisterPackagelessGrantSetNameHooks(engine);
    expect(engine.unregisterHooksByPackage).toHaveBeenCalledWith(PACKAGELESS_GRANT_HOOK_PACKAGE);
  });
});

describe('the boot read asks the store, and keeps a handful of ids per name', () => {
  /** The predicate every read of the boot carries: the grants with no package column. */
  const PACKAGELESS = { $or: [{ permission_set_package: null }, { permission_set_package: '' }] };

  /** Does `where` carry the package-less predicate, alone or under `$and`? */
  const carriesPackageless = (where: any): boolean =>
    JSON.stringify(where) === JSON.stringify(PACKAGELESS)
    || (Array.isArray(where?.$and) && where.$and.some((w: any) => JSON.stringify(w) === JSON.stringify(PACKAGELESS)));

  it('every read carries the package-less predicate, and each id read is bounded and named', async () => {
    const rows = [
      ...Array.from({ length: 25 }, (_, i) => ({ id: `a${String(i).padStart(2, '0')}`, permission_set: 'crm_member', permission_set_package: null })),
      ...Array.from({ length: 40 }, (_, i) => ({ id: `b${String(i).padStart(2, '0')}`, permission_set: 'crm_member', permission_set_package: 'com.acme.crm' })),
      { id: 'c00', permission_set: 'crm_viewer', permission_set_package: '' },
    ];
    const { engine } = engineWith(rows);
    expect(await bindPackagelessGrantSetNamesAtBoot(engine)).toBe(26);
    expect(engine.aggregate).toHaveBeenCalledTimes(1);
    expect(carriesPackageless(engine.aggregate.mock.calls[0]![1].where)).toBe(true);
    expect(engine.aggregate.mock.calls[0]![1].groupBy).toEqual(['permission_set']);
    // The aggregate's own read in this harness, then one bounded read per name.
    const idReads = engine.find.mock.calls.filter(([, options]) => options.limit !== undefined);
    expect(idReads.map(([, options]) => options.where.$and?.[0])).toEqual([{ permission_set: 'crm_member' }, { permission_set: 'crm_viewer' }]);
    for (const [, options] of engine.find.mock.calls) expect(carriesPackageless(options.where), JSON.stringify(options.where)).toBe(true);
    for (const [, options] of idReads) expect(options.limit).toBeLessThanOrEqual(10);
  });

  it('a name with more grants than it lists keeps its full count, in the binding and in the sentence', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ id: `a${String(i).padStart(2, '0')}`, permission_set: 'crm_member', permission_set_package: null }));
    const { engine, registry } = engineWith(rows);
    await bindPackagelessGrantSetNamesAtBoot(engine);
    expect(packagelessGrantRowsNaming(registry, 'crm_member')).toHaveLength(10);
    expect(packagelessGrantRowCount(registry, 'crm_member')).toBe(25);
    const sentence = describeCallerlessPermissionSetUses('crm_member', [{ kind: 'packageless-grants', rows: packagelessGrantRowsNaming(registry, 'crm_member'), more: 15 }]);
    expect(sentence).toContain('25 grants naming no package carry it');
    expect(sentence).toContain('and 15 more');
  });

  it('a counted grant that is not listed leaves the count when a write moves it off the set, and the name stays bound until the last one goes', async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: `a${String(i).padStart(2, '0')}`, permission_set: 'crm_member', permission_set_package: null }));
    const { engine, registry, hooks } = engineWith(rows);
    await bindPackagelessGrantSetNamesAtBoot(engine);
    registerPackagelessGrantSetNameHooks(engine);
    const listed = packagelessGrantRowsNaming(registry, 'crm_member');
    const unlisted = rows.map((r) => r.id).find((id) => !listed.includes(id))!;
    // A write that keeps the unlisted grant on its set changes nothing.
    hooks.get('afterUpdate')!({ object: GRANTS, previous: { id: unlisted, permission_set: 'crm_member', permission_set_package: null }, input: { data: { valid_until: null } } });
    expect(packagelessGrantRowCount(registry, 'crm_member')).toBe(11);
    // Every listed grant deleted: the unlisted one still binds the name.
    for (const id of listed) hooks.get('afterDelete')!({ object: GRANTS, previous: { id, permission_set: 'crm_member', permission_set_package: null } });
    expect(packagelessGrantRowCount(registry, 'crm_member')).toBe(1);
    hooks.get('afterDelete')!({ object: GRANTS, previous: { id: unlisted, permission_set: 'crm_member', permission_set_package: null } });
    expect(packagelessGrantRowCount(registry, 'crm_member')).toBe(0);
  });

  it('a counted grant the hook cannot place keeps the name bound until the next boot', async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: `a${String(i).padStart(2, '0')}`, permission_set: 'crm_member', permission_set_package: null }));
    const { engine, registry, hooks } = engineWith(rows);
    await bindPackagelessGrantSetNamesAtBoot(engine);
    registerPackagelessGrantSetNameHooks(engine);
    const listed = packagelessGrantRowsNaming(registry, 'crm_member');
    for (const id of listed) hooks.get('afterDelete')!({ object: GRANTS, previous: { id } });
    // The unlisted grant's delete carries no pre-image: it is not placed, and the name stays bound.
    const unlisted = rows.map((r) => r.id).find((id) => !listed.includes(id))!;
    hooks.get('afterDelete')!({ object: GRANTS, previous: { id: unlisted } });
    expect(packagelessGrantRowCount(registry, 'crm_member')).toBe(1);
  });
});

describe('the boot read on a real engine over a SQL store', () => {
  const engines: ObjectQL[] = [];
  afterEach(async () => {
    while (engines.length) {
      try { await engines.pop()?.destroy(); } catch { /* noop */ }
    }
  });

  /** The grant table's two columns this read judges, as a minimal object of the grant's name. */
  const GrantTable = ObjectSchema.create({
    name: GRANTS,
    label: 'Grant',
    pluralLabel: 'Grants',
    isSystem: true,
    fields: {
      permission_set: Field.text({ label: 'Permission set' }),
      permission_set_package: Field.text({ label: 'Permission set package' }),
    },
  });

  it('binds the grants with no package column, by name, with a full count and a bounded list', async () => {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    engine.registerApp({ id: 'com.objectstack.qa.packageless-grants', name: 'Packageless grants', version: '1.0.0', type: 'plugin', scope: 'system', objects: [GrantTable] } as any);
    await engine.syncSchemas();
    engines.push(engine);
    const ctx = { context: { isSystem: true } } as any;
    // The tenant column the engine adds to every object is NOT NULL.
    const grant = (row: Record<string, unknown>) => engine.insert(GRANTS, { organization_id: 'org_qa', ...row }, ctx);
    for (let i = 0; i < 12; i += 1) await grant({ permission_set: 'crm_member' });
    await grant({ permission_set: 'crm_member', permission_set_package: 'com.acme.crm' });
    await grant({ permission_set: 'crm_viewer', permission_set_package: '' });
    await grant({ permission_set: 'crm_admin', permission_set_package: 'com.acme.crm' });

    expect(await bindPackagelessGrantSetNamesAtBoot(engine as any)).toBe(13);
    expect(packagelessGrantRowCount(engine.registry, 'crm_member')).toBe(12);
    expect(packagelessGrantRowsNaming(engine.registry, 'crm_member')).toHaveLength(10);
    expect(packagelessGrantRowCount(engine.registry, 'crm_viewer')).toBe(1);
    expect(packagelessGrantRowCount(engine.registry, 'crm_admin')).toBe(0);
  });
});
