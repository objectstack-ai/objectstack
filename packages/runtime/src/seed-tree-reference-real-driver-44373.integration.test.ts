// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44373] A seed that names a parent in a `tree` field stores the parent's id.
 *
 * Before the fix the column held the text the seed wrote ('Materials'), the
 * load reported success, and nothing that follows the tree found the parent.
 * The defect is what the database STORES, so this runs the real
 * `SeedLoaderService` behind a real `ObjectQL` over a real `SqlDriver` and
 * asserts on the stored rows. Every case runs on a `lookup` as well: the two
 * types must answer alike.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { SeedLoaderRequestSchema, type EngineQueryOptions } from '@objectstack/spec/data';

const SYSTEM: EngineQueryOptions = { context: { isSystem: true } };
const GROUP = 'tr44373_group';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function boot(parent: Record<string, unknown>, tenancy: Record<string, unknown> | null = { enabled: false }) {
  const definition = {
    name: GROUP,
    label: 'Item group',
    ...(tenancy ? { tenancy } : {}),
    fields: { name: { type: 'text' }, parent_group: parent },
  };
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  cleanups.push(async () => { await engine.destroy(); await driver.disconnect(); });
  engine.registry.registerObject(definition as never, 'com.objectstack.test.44373');
  await driver.initObjects([engine.registry.getObject(GROUP)] as never);

  const metadata = { getObject: vi.fn(async () => definition), listObjects: vi.fn(async () => [definition]) };
  const errorLog = vi.fn();
  const load = (records: Array<Record<string, unknown>>, seed: Record<string, unknown> = {}, config: Record<string, unknown> = {}) =>
    new SeedLoaderService(engine as never, metadata as never, { info: vi.fn(), warn: vi.fn(), error: errorLog, debug: vi.fn() } as never)
      .load(SeedLoaderRequestSchema.parse({ seeds: [{ object: GROUP, externalId: 'name', records, ...seed }], config }) as never);
  const rows = async () => (await engine.find(GROUP, SYSTEM)) as Array<Record<string, any>>;
  const row = async (name: string) => (await rows()).find((r) => r.name === name)!;
  return { engine, load, rows, row, errorLog };
}

const MATERIALS = { name: 'Materials' };
const BOARDS = { name: 'Boards', parent_group: 'Materials' };

describe.each([
  ['tree', { type: 'tree', reference: GROUP }],
  ['tree with no `reference`', { type: 'tree' }],
  ['lookup (CONTROL)', { type: 'lookup', reference: GROUP }],
])('a seeded parent in a %s field', (_label, parent) => {
  it.each([
    ['the parent first', [MATERIALS, BOARDS]],
    ['the child first', [BOARDS, MATERIALS]],
  ])('stores the id of the parent: %s; a second load changes nothing', async (_order, records) => {
    const { load, rows, row } = await boot(parent);

    const first = await load(records);
    expect(first.success).toBe(true);
    expect(first.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
    const materials = await row('Materials');
    expect(materials.id).toBeTruthy();
    expect(materials.id).not.toBe('Materials');
    expect((await row('Boards')).parent_group).toBe(materials.id);
    const stored = await rows();

    const second = await load(records);
    expect(second.success).toBe(true);
    expect(second.summary).toMatchObject({ totalInserted: 0, totalUpdated: 0, totalSkipped: 2 });
    expect(await rows()).toEqual(stored);
  });

  it('a parent that does not exist is named in the report, and the row lands with the parent empty', async () => {
    const { load, row, errorLog } = await boot(parent);

    const result = await load([MATERIALS, { name: 'Lost', parent_group: 'Nowhere' }]);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([expect.objectContaining({ field: 'parent_group', targetObject: GROUP, attemptedValue: 'Nowhere' })]);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('Nowhere'), undefined, expect.anything());
    expect((await row('Lost')).parent_group).toBeNull();
  });

  it('a row that holds the text of an earlier load is put right by the next `upsert` load', async () => {
    const { engine, load, row } = await boot(parent);
    await load([MATERIALS, { name: 'Boards' }]);
    const { id } = await row('Boards');
    await (engine as any).getDriver(GROUP).update(GROUP, id, { parent_group: 'Materials' });
    expect((await row('Boards')).parent_group).toBe('Materials');

    await load([MATERIALS, BOARDS], { mode: 'upsert' });

    expect((await row('Boards')).parent_group).toBe((await row('Materials')).id);
  });

  it('an `ignore` load leaves such a row as it is when the tree is no part of its key', async () => {
    const { engine, load, row } = await boot(parent);
    await load([MATERIALS, { name: 'Boards' }]);
    const { id } = await row('Boards');
    await (engine as any).getDriver(GROUP).update(GROUP, id, { parent_group: 'Materials' });

    const result = await load([MATERIALS, BOARDS], { mode: 'ignore' });

    expect(result.summary).toMatchObject({ totalInserted: 0, totalUpdated: 0, totalSkipped: 2 });
    expect((await row('Boards')).parent_group).toBe('Materials');
  });
});

it('a parent named by an authored id links each organization to its own row', async () => {
  const { load, rows } = await boot({ type: 'tree', reference: GROUP }, null);
  const records = [{ id: 'grp_materials', name: 'Materials' }, { id: 'grp_boards', name: 'Boards', parent_group: 'grp_materials' }];
  for (const organizationId of ['org_tr44373north', 'org_tr44373south']) {
    const result = await load(records, { externalId: 'id' }, { organizationId });
    expect(result.errors).toEqual([]);
    const own = (await rows()).filter((r) => r.organization_id === organizationId);
    expect(own).toHaveLength(2);
    expect(own.find((r) => r.name === 'Boards')!.parent_group).toBe(own.find((r) => r.name === 'Materials')!.id);
  }
});
