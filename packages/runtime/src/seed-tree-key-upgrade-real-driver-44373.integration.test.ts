// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44373] An install seeded by an earlier version, whose dataset keys its
 * rows on a `tree` field, is put right without a second copy of any row.
 *
 * An earlier version stored the parent's NAME in a `tree` column, so its rows
 * are keyed by that text, where the record now carries the parent's id. The
 * first boot here seeds the same file with the column declared `text`: that
 * leaves exactly what an earlier version left, rows and record of landed keys
 * alike. Every later boot is a new engine, driver and loader over the file,
 * with the column declared `tree`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSeedLandedKey } from '@objectstack/platform-objects';
import { SeedLoaderRequestSchema, type EngineQueryOptions } from '@objectstack/spec/data';

const ORG = 'org_tku44373realdrv';
const GROUP = 'tku44373_group';
const PERSON = 'tku44373_person';
const SYSTEM: EngineQueryOptions = { context: { isSystem: true } };

type Row = Record<string, any>;

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/** One database file, booted as often as asked. */
function install(tree: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'os-44373-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  return async function boot(
    version: 'earlier' | 'this',
    seeds: unknown[],
    before: (engine: ObjectQL) => Promise<unknown> = async () => undefined,
  ) {
    const objects = [
      { name: PERSON, label: 'Person', fields: { name: { type: 'text' } } },
      {
        name: GROUP,
        label: 'Item group',
        fields: {
          name: { type: 'text' },
          parent_group: version === 'earlier' ? { type: 'text' } : tree,
          owner: { type: 'lookup', reference: PERSON },
          notes: { type: 'text' },
        },
      },
      SysSeedLandedKey,
    ] as any[];
    const byName = new Map(objects.map((o) => [o.name, o]));
    const metadata = { getObject: vi.fn(async (name: string) => byName.get(name)), listObjects: vi.fn(async () => objects) };
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const engine = new ObjectQL();
    try {
      engine.registerDriver(driver, true);
      await engine.init();
      for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.test.44373');
      await driver.initObjects(objects.map((o) => engine.registry.getObject(o.name)) as never);
      await before(engine);
      const result = await new SeedLoaderService(
        engine as never, metadata as never,
        { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
        { landedKeys: 'honour' },
      ).load(SeedLoaderRequestSchema.parse({ seeds, config: { organizationId: ORG } }) as never);
      const rows = (await engine.find(GROUP, SYSTEM)) as Row[];
      return { result, rows, one: (name: string) => {
        const named = rows.filter((r) => r.name === name);
        expect(named, name).toHaveLength(1);
        return named[0];
      } };
    } finally {
      await engine.destroy();
      await driver.disconnect();
    }
  };
}

const ROOTS = { object: GROUP, externalId: 'name', records: [{ name: 'Materials' }, { name: 'Services' }] };
const children = (records: Row[], mode: string, externalId = ['name', 'parent_group']) =>
  ({ object: GROUP, mode, externalId, records });

const BOARDS = { name: 'Boards', parent_group: 'Materials' };
const OAK = { name: 'Oak', parent_group: 'Boards' };

describe.each([
  ['tree', { type: 'tree', reference: GROUP }],
  ['tree with no `reference`', { type: 'tree' }],
])('a dataset keyed on a %s field, on an install an earlier version seeded', (_label, tree) => {
  describe.each(['upsert', 'ignore'])('mode `%s`', (mode) => {
    it.each([
      ['the parent first', [BOARDS, OAK]],
      ['the child first', [OAK, BOARDS]],
    ])('puts each row right in place, with no second copy: %s', async (_order, records) => {
      const boot = install(tree);
      const seeds = [ROOTS, children(records, mode)];
      const earlier = await boot('earlier', seeds);
      expect(earlier.one('Boards').parent_group).toBe('Materials');
      expect(earlier.one('Oak').parent_group).toBe('Boards');

      const upgraded = await boot('this', seeds);

      expect(upgraded.result.errors).toEqual([]);
      expect(upgraded.result.summary.totalInserted).toBe(0);
      expect(upgraded.rows).toHaveLength(4);
      expect(upgraded.one('Boards')).toMatchObject({ id: earlier.one('Boards').id, parent_group: upgraded.one('Materials').id });
      expect(upgraded.one('Oak')).toMatchObject({ id: earlier.one('Oak').id, parent_group: upgraded.one('Boards').id });

      const again = await boot('this', seeds);
      expect(again.result.summary).toMatchObject({ totalInserted: 0, totalUpdated: 0, totalSkipped: 4 });
      expect(again.rows).toEqual(upgraded.rows);
    });

    it('a row a person deleted before the upgrade stays deleted', async () => {
      const boot = install(tree);
      const seeds = [ROOTS, children([BOARDS, { name: 'Glue', parent_group: 'Materials' }], mode)];
      await boot('earlier', seeds);

      const upgraded = await boot('this', seeds, async (engine) => {
        const glue = ((await engine.find(GROUP, SYSTEM)) as Row[]).find((r) => r.name === 'Glue')!;
        await engine.delete(GROUP, { where: { id: glue.id }, ...SYSTEM } as never);
      });

      expect(upgraded.result.errors).toEqual([]);
      expect(upgraded.rows.map((r) => r.name).sort()).toEqual(['Boards', 'Materials', 'Services']);
    });

    it('a row that landed while another reference of its key was empty is found and put right', async () => {
      const boot = install(tree);
      const seeds = [ROOTS, children([{ ...BOARDS, owner: 'Alice' }], mode, ['name', 'parent_group', 'owner'])];
      const earlier = await boot('earlier', seeds);
      expect(earlier.one('Boards')).toMatchObject({ parent_group: 'Materials', owner: null });

      const upgraded = await boot('this', seeds, (engine) =>
        engine.insert(PERSON, { name: 'Alice', organization_id: ORG }, SYSTEM as never));

      expect(upgraded.result.errors).toEqual([]);
      const boards = upgraded.one('Boards');
      expect(boards).toMatchObject({ id: earlier.one('Boards').id, parent_group: upgraded.one('Materials').id });
      expect(boards.owner).toBeTruthy();
    });

    it('a parent that does not exist is reported, and the row gets no second copy', async () => {
      const boot = install(tree);
      const seeds = [ROOTS, children([{ name: 'Lost', parent_group: 'Nowhere' }], mode)];
      const earlier = await boot('earlier', seeds);

      const upgraded = await boot('this', seeds);

      expect(upgraded.result.success).toBe(false);
      expect(upgraded.result.errors).toEqual([expect.objectContaining({ field: 'parent_group', attemptedValue: 'Nowhere' })]);
      expect(upgraded.one('Lost').id).toBe(earlier.one('Lost').id);
    });
  });

  it('a row of the same name under another parent is not taken for the seeded one', async () => {
    const boot = install(tree);
    const seeds = [ROOTS, children([BOARDS], 'upsert')];
    await boot('earlier', [ROOTS]);

    const { rows } = await boot('this', seeds, async (engine) => {
      const services = ((await engine.find(GROUP, SYSTEM)) as Row[]).find((r) => r.name === 'Services')!;
      await engine.insert(GROUP, { name: 'Boards', parent_group: services.id, notes: 'by hand', organization_id: ORG }, SYSTEM as never);
    });

    const id = (name: string) => rows.find((r) => r.name === name)!.id;
    expect(rows.filter((r) => r.name === 'Boards').map((r) => [r.parent_group, r.notes ?? null]).sort()).toEqual(
      [[id('Materials'), null], [id('Services'), 'by hand']].sort(),
    );
  });
});
