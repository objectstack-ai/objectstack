// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44613] The upgrade plan's count of the rows a seed replay matches, and of
 * the customer edits it overwrites, against what the replay then does: the
 * real engine, SQLite and seed loader, for a dataset keyed on a reference.
 *
 * Each case seeds version 1, edits one seeded row, asks the plan, and replays
 * version 2. The plan is right when it names exactly that edit.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { SeedLoaderRequestSchema, type EngineQueryOptions } from '@objectstack/spec/data';

const ACCOUNT = 'pur44613_account';
const LINE = 'pur44613_line';
const SYSTEM: EngineQueryOptions = { context: { isSystem: true } };

type Row = Record<string, any>;
interface SeedCounts { object: string; matchedRows: number | null; editedRows: number | null; editedKeys: string[] }

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function upgrade(input: { type: string; reference?: string; externalId: string | string[]; parent: string; organizations?: string[] }) {
  const tenancy = input.organizations ? {} : { tenancy: { enabled: false } };
  const objects: any[] = [
    { name: ACCOUNT, label: 'Account', ...tenancy, fields: { code: { type: 'text' }, title: { type: 'text' } } },
    { name: 'sys_user', label: 'User', managedBy: 'system', tenancy: { enabled: false }, fields: { name: { type: 'text' } } },
    {
      name: LINE, label: 'Line', ...tenancy,
      fields: {
        name: { type: 'text' },
        parent: { type: input.type, ...(input.reference ? { reference: input.reference } : {}) },
        note: { type: 'text' },
      },
    },
  ];
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new ObjectQLPlugin());
  await kernel.bootstrap();
  cleanups.push(() => kernel.shutdown());
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = kernel.getService<ObjectQL>('objectql');
  engine.registerDriver(driver, true);
  await driver.connect();
  for (const object of objects) engine.registry.registerObject(object, 'com.objectstack.test.44613');
  await driver.initObjects(objects.map((o) => engine.registry.getObject(o.name)) as never);
  await engine.insert('sys_user', { id: 'usr_ada', name: 'Ada' }, SYSTEM as never);

  const version = (note: string) => ({
    objects: objects.filter((o) => o.name !== 'sys_user'),
    data: [
      { object: ACCOUNT, mode: 'upsert', externalId: 'code', records: [{ code: 'C1', title: 'One' }, { code: 'C2', title: 'Two' }] },
      { object: LINE, mode: 'upsert', externalId: 'name', records: [{ name: 'Top', note: 'root' }] },
      { object: LINE, mode: 'upsert', externalId: input.externalId, records: [{ name: 'Line', parent: input.parent, note }] },
    ],
  });
  const metadata = { getObject: vi.fn(async (name: string) => objects.find((o) => o.name === name)), listObjects: vi.fn(async () => objects) };
  const replay = async (seeds: unknown[]) => {
    const total = { inserted: 0, updated: 0 };
    for (const organizationId of input.organizations ?? [undefined]) {
      const result = await new SeedLoaderService(
        engine as never, metadata as never, { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
      ).load(SeedLoaderRequestSchema.parse({ seeds, config: organizationId ? { organizationId } : {} }) as never);
      expect(result.errors).toEqual([]);
      const last = result.results.at(-1)!;
      total.inserted += last.inserted;
      total.updated += last.updated;
    }
    return total;
  };
  const lines = async () => ((await engine.find(LINE, SYSTEM)) as Row[]).filter((row) => row.name === 'Line');

  await replay(version('v1').data);
  const [first] = await lines();
  await engine.update(LINE, { id: first.id, note: 'by hand' }, SYSTEM as never);

  const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): Promise<{ environment: { seeds: SeedCounts[] } }> }>('manifest');
  const planned = (await manifest.planUpgrade(version('v1'), version('v2'))).environment.seeds.at(-1)!;
  const replayed = await replay(version('v2').data);
  return { planned, replayed, notes: (await lines()).map((row) => row.note) };
}

describe('the plan counts what the replay then writes over', () => {
  it.each([
    ['CONTROL: a text key', { type: 'lookup', reference: ACCOUNT, externalId: 'name', parent: 'C1' }, 'Line'],
    ['a lookup', { type: 'lookup', reference: ACCOUNT, externalId: 'parent', parent: 'C1' }, 'C1'],
    ['a master_detail', { type: 'master_detail', reference: ACCOUNT, externalId: 'parent', parent: 'C1' }, 'C1'],
    ['a user', { type: 'user', externalId: 'parent', parent: 'Ada' }, 'Ada'],
    ['a text column and a lookup', { type: 'lookup', reference: ACCOUNT, externalId: ['name', 'parent'], parent: 'C1' }, 'Line+C1'],
    ['a lookup and a text column', { type: 'lookup', reference: ACCOUNT, externalId: ['parent', 'name'], parent: 'C1' }, 'C1+Line'],
    ['a text column and a tree', { type: 'tree', externalId: ['name', 'parent'], parent: 'Top' }, 'Line+Top'],
  ])('%s', async (_label, input, editedKey) => {
    const { planned, replayed, notes } = await upgrade(input);
    expect(replayed).toEqual({ inserted: 0, updated: 1 });
    expect(notes).toEqual(['v2']);
    expect(planned).toMatchObject({ matchedRows: 1, editedRows: 1, editedKeys: [editedKey] });
  });

  it('two organizations, each with a target of the same key: every row is counted, the one edit named', async () => {
    const { planned, replayed, notes } = await upgrade({
      type: 'lookup', reference: ACCOUNT, externalId: ['name', 'parent'], parent: 'C1', organizations: ['org_a44613', 'org_b44613'],
    });
    expect(replayed).toEqual({ inserted: 0, updated: 2 });
    expect(notes).toEqual(['v2', 'v2']);
    expect(planned).toMatchObject({ matchedRows: 2, editedRows: 1, editedKeys: ['Line+C1'] });
  });
});
