// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clocked window (check:test-source-alias).
import '@objectstack/lint';
import { SeedLoaderService } from './seed-loader.js';
import { seedDatasetsAhead } from './seed-repeated-key.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';

/**
 * [#42086] A seed clash between two packages (ruling 7865226946, reading
 * 7859461694 on #41986): two packages' `upsert` / `update` datasets of one
 * object name one key and set a column both name to values that do not
 * settle. The record of the package that stands later in the environment's
 * load order is refused, naming both packages; the earlier one's value stays.
 *
 * Two shapes reach the loader: both packages in one load (the per-organization
 * replay loads the whole shared list), and a package ahead of this load
 * (`ahead`: a boot seeds one app per load, an install one package, a publish
 * one package's items). Controls: every settling shape stays legal across
 * packages, and a masked column inside one package is left as #41986 left it.
 *
 * Harness: the fake engine of `seed-loader-repeated-key-41938.test.ts`.
 */

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function createEngine(initial: Record<string, any[]> = {}) {
  const store: Record<string, any[]> = structuredClone(initial);
  const writes: string[] = [];
  let idCounter = 0;
  const engine = {
    find: vi.fn(async (objectName: string, query?: any) => {
      let records = store[objectName] || [];
      if (query?.where) {
        records = records.filter((r) =>
          Object.entries(query.where).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            return r[k] === v;
          }),
        );
      }
      if (typeof query?.limit === 'number') records = records.slice(0, query.limit);
      return records;
    }),
    findOne: vi.fn(async (objectName: string, query?: any) => {
      assertEngineFindOnePredicate(objectName, query);
      const rows = await (engine.find as any)(objectName, { ...query, limit: 1 });
      return rows[0] ?? null;
    }),
    insert: vi.fn(async (objectName: string, data: any) => {
      if (!store[objectName]) store[objectName] = [];
      const rows = (Array.isArray(data) ? data : [data]).map((d) => ({ id: `gen-${++idCounter}`, ...d }));
      for (const row of rows) writes.push(`insert ${objectName} ${row.id}`);
      store[objectName].push(...rows);
      return Array.isArray(data) ? rows : rows[0];
    }),
    update: vi.fn(async (objectName: string, data: any) => {
      assertEngineUpdateDispatch(data, undefined);
      writes.push(`update ${objectName} ${data.id}`);
      const records = store[objectName] || [];
      const idx = records.findIndex((r) => r.id === data.id);
      if (idx >= 0) records[idx] = { ...records[idx], ...data };
      return records[idx] ?? data;
    }),
    delete: vi.fn(async (_objectName: string, options?: any) => {
      assertEngineDeleteDispatch(options);
      return { deleted: 1 };
    }),
    count: vi.fn(async (objectName: string) => (store[objectName] || []).length),
    aggregate: vi.fn(async () => []),
  } as unknown as IDataEngine;
  return { engine, store, writes };
}

function createMetadata(): IMetadataService {
  const objects: Record<string, any> = {
    probe_obj: {
      name: 'probe_obj',
      fields: {
        name: { type: 'text' }, sku: { type: 'text' }, n: { type: 'number' }, m: { type: 'number' }, note: { type: 'text' },
        // [#41986] The columns a cross-dataset clash is judged by the load's own compare, or not at all.
        at: { type: 'time' }, when: { type: 'datetime' }, total: { type: 'summary' }, api_key: { type: 'secret' },
        account: { type: 'lookup', reference: 'probe_ref' },
        // [#41986] S8: a pointer column (`referenceVia`) names its target object per row.
        target_object: { type: 'text' }, target_id: { type: 'text', referenceVia: 'target_object' },
        // [#41986] N7: `referenceVia` on a non-text column (metadata at rest from before the spec's check) is no pointer.
        rank: { type: 'number', referenceVia: 'target_object' },
      },
    },
    probe_ref: { name: 'probe_ref', fields: { name: { type: 'text' } } },
  };
  return {
    getObject: vi.fn(async (name: string) => objects[name]),
    listObjects: vi.fn(async () => Object.values(objects)),
    register: vi.fn(async () => {}),
    get: vi.fn(async (_t: string, name: string) => objects[name]),
    list: vi.fn(async () => []),
    unregister: vi.fn(async () => {}),
    exists: vi.fn(async () => false),
    listNames: vi.fn(async () => []),
  } as unknown as IMetadataService;
}

const CONFIG = {
  dryRun: false,
  haltOnError: false,
  multiPass: true,
  defaultMode: 'upsert',
  batchSize: 1000,
  transaction: false,
} as any;

const ds = (pkg: string | undefined, mode: string, records: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  object: 'probe_obj',
  externalId: 'name',
  mode,
  env: ['prod', 'dev', 'test'],
  records,
  ...(pkg ? { _packageId: pkg } : {}),
  ...extra,
});

/** [#42086] L2 S4: the row the package ahead's record landed (its value is in the store). */
const landed = (fields: Record<string, unknown>) => ({ probe_obj: [{ id: 'row-e', name: 'e', ...fields }] });

const load = (engine: IDataEngine, seeds: any[], ahead: any[] = [], config: Record<string, unknown> = {}, logger = createLogger()) =>
  new SeedLoaderService(engine, createMetadata(), logger).load({ seeds, config: { ...CONFIG, ...config } }, { ahead });

/**
 * A boot that seeds one package per load, three times: package A's own load
 * (nothing ahead), then package B's with A ahead. Writes and errors per boot.
 */
async function bootThrice(a: any[], b: any[], initial: Record<string, any[]> = {}) {
  const { engine, store, writes } = createEngine(initial);
  const perBoot: Array<{ writes: number; errorsA: any[]; errorsB: any[] }> = [];
  for (let i = 0; i < 3; i++) {
    const before = writes.length;
    const ra = await load(engine, a);
    const rb = await load(engine, b, a);
    perBoot.push({ writes: writes.length - before, errorsA: ra.errors, errorsB: rb.errors });
  }
  return { perBoot, rows: store.probe_obj ?? [] };
}

describe('[#42086] a seed clash between two packages', () => {
  it('one load per package: the later package is refused on every boot, naming both packages; the earlier value stays', async () => {
    const a = [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])];
    const b = [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])];
    const { perBoot, rows } = await bootThrice(a, b);
    expect(perBoot.map((p) => p.errorsA)).toEqual([[], [], []]);
    expect(perBoot.map((p) => p.errorsB.map((e) => e.field))).toEqual([['n'], ['n'], ['n']]);
    expect(perBoot.map((p) => p.writes)).toEqual([1, 0, 0]);
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(10);
    const [error] = perBoot[0].errorsB;
    expect(error.message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' data[0] ('upsert') of package 'com.y.addon' was NOT loaded");
    expect(error.message).toContain("record #0 of a 'upsert' dataset of 'probe_obj' in package 'com.x.base', which this environment loads ahead of this load");
    // The other package's value is never printed: only this load's.
    expect(error.message).toContain(`'n' (20 here, another value there)`);
    expect(error.message).not.toMatch(/\b10\b/);
    expect(error.message).toContain("The value of package 'com.x.base' stays");
    expect(error.message).toContain('a restart or a configuration reorder');
    expect(error).toMatchObject({ sourceObject: 'probe_obj', field: 'n', attemptedValue: 20, recordIndex: 0, targetField: '(externalId)' });
  });

  it('CONTROL: the same two loads with nothing ahead rewrite the row on every boot (the defect)', async () => {
    const { engine, writes, store } = createEngine();
    const a = [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])];
    const b = [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])];
    const perBoot: number[] = [];
    for (let i = 0; i < 3; i++) {
      const before = writes.length;
      expect((await load(engine, a)).errors).toEqual([]);
      expect((await load(engine, b)).errors).toEqual([]);
      perBoot.push(writes.length - before);
    }
    expect(perBoot).toEqual([2, 2, 2]);
    expect(store.probe_obj[0].n).toBe(20);
  });

  it('an `update` of the later package is refused as well, and an `update` ahead holds its key once its row is there', async () => {
    const r1 = await bootThrice(
      [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])],
      [ds('com.y.addon', 'update', [{ name: 'e', n: 20 }])],
    );
    expect(r1.perBoot.map((p) => p.errorsB.map((e) => e.field))).toEqual([['n'], ['n'], ['n']]);
    expect(r1.rows[0].n).toBe(10);
    const r2 = await bootThrice(
      [ds('com.x.base', 'update', [{ name: 'e', n: 10 }])],
      [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])],
    );
    // [#42086] L2 S4: on an empty store the `update` ahead finds no row on the first boot, so it holds no key
    // and the later `upsert` lands its row; from the next boot the `update` writes its value first and holds it.
    expect(r2.perBoot.map((p) => p.errorsB.map((e) => e.field))).toEqual([[], ['n'], ['n']]);
    expect(r2.perBoot.map((p) => p.writes)).toEqual([1, 1, 0]);
    expect(r2.rows[0].n).toBe(10);
  });

  it('L2 S4: a record ahead whose value is not in the rows this load reads holds no key', async () => {
    const later = [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])];
    const ahead = [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])];
    // No row: the package ahead has not seeded here (another organization, or its load has not run).
    const none = createEngine();
    expect((await load(none.engine, later, ahead)).errors).toEqual([]);
    expect(none.store.probe_obj[0].n).toBe(20);
    // The row holds another value (here the later package's own, from before this change): not landed either.
    const other = createEngine(landed({ n: 20 }));
    expect((await load(other.engine, later, ahead)).errors).toEqual([]);
    // CONTROL: the row holds the value of the package ahead: refused.
    const held = createEngine(landed({ n: 10 }));
    expect((await load(held.engine, later, ahead)).errors.map((e) => e.field)).toEqual(['n']);
    expect(held.store.probe_obj[0].n).toBe(10);
  });

  it('L2 S4: a package ahead that seeded another organization holds no key in this one', async () => {
    const later = [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20, organization_id: 'org-2' }])];
    const ahead = [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])];
    const { engine } = createEngine({ probe_obj: [{ id: 'row-e', name: 'e', n: 10, organization_id: 'org-1' }] });
    const other = await load(engine, later, ahead, { organizationId: 'org-2' });
    expect(other.errors.filter((e) => e.message.includes('was NOT loaded'))).toEqual([]);
  });

  it('L2 S4: a record refused among the sources ahead holds no key (a chain of three settles as the replay settles it)', async () => {
    const { engine, store } = createEngine();
    const z = ds('com.z.first', 'upsert', [{ name: 'e', n: 1 }]);
    const a = ds('com.a.second', 'upsert', [{ name: 'e', n: 2 }]);
    const b = ds('com.b.third', 'upsert', [{ name: 'e', n: 1 }]);
    for (let i = 0; i < 2; i++) {
      const rz = await load(engine, [z]);
      const ra = await load(engine, [a], [z]);
      const rb = await load(engine, [b], [z, a]);
      expect(rz.errors).toEqual([]);
      expect(ra.errors.map((e) => e.field)).toEqual(['n']);
      // B gives Z's value, which stays; A's record was refused against Z, so it holds no key.
      expect(rb.errors).toEqual([]);
    }
    expect(store.probe_obj[0].n).toBe(1);
    // The replay (all three in one load) gives the same verdicts.
    const replay = await load(engine, [z, a, b]);
    expect(replay.errors.map((e) => e.message.split(':')[0])).toEqual([
      "Seed record #0 of 'probe_obj' data[1] ('upsert') of package 'com.a.second' was NOT loaded",
    ]);
  });

  it('L2 S4: inside one source ahead, a record its own load refuses holds no key either', async () => {
    const { engine } = createEngine(landed({ n: 1 }));
    const first = ds('com.x.base', 'upsert', [{ name: 'e', n: 1 }]);
    const refused = ds('com.x.base', 'upsert', [{ name: 'e', n: 2 }]);
    const r = await load(engine, [ds('com.y.addon', 'upsert', [{ name: 'e', n: 1 }])], [first, refused]);
    expect(r.errors).toEqual([]);
  });

  it('L2 S4 CONTROL: a record ahead that settles on the first keeps holding its key', async () => {
    const { engine } = createEngine(landed({ n: 1, m: 5 }));
    const z = ds('com.z.first', 'upsert', [{ name: 'e', n: 1 }]);
    const a = ds('com.a.second', 'upsert', [{ name: 'e', n: 1, m: 5 }]);
    const r = await load(engine, [ds('com.b.third', 'upsert', [{ name: 'e', m: 6 }])], [z, a]);
    expect(r.errors.map((e) => e.field)).toEqual(['m']);
    expect(r.errors[0].message).toContain("in package 'com.a.second'");
  });

  it('both packages in one load (the per-organization replay): the earlier on the list stays, both named', async () => {
    const { engine, writes, store } = createEngine();
    const seeds = [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }]), ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])];
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const before = writes.length;
      const r = await load(engine, seeds);
      expect(r.errors.map((e) => e.field)).toEqual(['n']);
      if (i === 0) {
        expect(r.errors[0].message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' data[1] ('upsert') of package 'com.y.addon' was NOT loaded");
        expect(r.errors[0].message).toContain("record #0 of 'probe_obj' data[0] ('upsert') of package 'com.x.base', ahead of this one in this load");
      }
      counts.push(writes.length - before);
    }
    expect(counts).toEqual([1, 0, 0]);
    expect(store.probe_obj[0].n).toBe(10);
  });

  it('a package and an unstamped dataset are two sources too', async () => {
    const { perBoot } = await bootThrice(
      [ds(undefined, 'upsert', [{ name: 'e', n: 10 }])],
      [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])],
    );
    expect(perBoot[0].errorsB[0].message).toContain('in a dataset no package is stamped on');
  });

  it('a masked column clashing across packages is refused by its name alone, never a value', async () => {
    const { perBoot } = await bootThrice(
      [ds('com.x.base', 'upsert', [{ name: 'e', api_key: 'sk-first-secret' }])],
      [ds('com.y.addon', 'upsert', [{ name: 'e', api_key: 'sk-second-secret' }])],
    );
    expect(perBoot.map((p) => p.errorsB.map((e) => e.field))).toEqual([['api_key'], ['api_key'], ['api_key']]);
    const [error] = perBoot[0].errorsB;
    expect(error.message).toContain("'api_key' (a masked column: two different values, not shown)");
    expect(error.message).not.toContain('sk-first-secret');
    expect(error.message).not.toContain('sk-second-secret');
    expect(error.attemptedValue).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('secret-');
  });

  it('a masked column blanked by the later package is told apart too (no value printed)', async () => {
    const { perBoot } = await bootThrice(
      [ds('com.x.base', 'upsert', [{ name: 'e', api_key: 'sk-first-secret' }])],
      [ds('com.y.addon', 'upsert', [{ name: 'e', api_key: null }])],
    );
    expect(perBoot[0].errorsB.map((e) => e.field)).toEqual(['api_key']);
    expect(JSON.stringify(perBoot[0].errorsB)).not.toContain('sk-first-secret');
  });

  it('CONTROL: a masked column inside one package is left as #41986 left it (not compared)', async () => {
    const { engine } = createEngine();
    const r = await load(engine, [
      ds('com.x.base', 'upsert', [{ name: 'e', api_key: 'sk-1' }]),
      ds('com.x.base', 'upsert', [{ name: 'e', api_key: 'sk-2' }]),
    ]);
    expect(r.errors).toEqual([]);
  });

  it.each([
    ['disjoint columns', { name: 'e', n: 10 }, { name: 'e', m: 5 }, 'upsert', 'upsert'],
    ['the same value', { name: 'e', n: 10 }, { name: 'e', n: 10 }, 'upsert', 'upsert'],
    ["an 'ignore' side ahead", { name: 'e', n: 10 }, { name: 'e', n: 20 }, 'ignore', 'update'],
    ["an 'ignore' side later", { name: 'e', n: 10 }, { name: 'e', n: 20 }, 'upsert', 'ignore'],
    ['two spellings of one time', { name: 'e', at: '09:00' }, { name: 'e', at: '09:00:00' }, 'upsert', 'upsert'],
    ['a reference by two spellings', { name: 'e', account: 'Acme' }, { name: 'e', account: 'Acme Corp' }, 'upsert', 'upsert'],
  ])('CONTROL across packages, it settles: %s', async (_label, ra, rb, ma, mb) => {
    const { perBoot } = await bootThrice(
      [ds('com.x.base', ma, [ra])],
      [ds('com.y.addon', mb, [rb])],
      { probe_ref: [{ id: 'r1', name: 'Acme' }, { id: 'r2', name: 'Acme Corp' }] },
    );
    expect(perBoot.map((p) => p.errorsB)).toEqual([[], [], []]);
  });

  it("CONTROL (hotcrm's shape): an `ignore` row of one package and an `update` of another column of it", async () => {
    const { perBoot, rows } = await bootThrice(
      [ds('crm.sales', 'ignore', [{ name: 'Acme Annual Renewal', n: 10, note: 'from A' }])],
      [ds('crm.revenue', 'update', [{ name: 'Acme Annual Renewal', m: 7 }])],
    );
    expect(perBoot.map((p) => [...p.errorsA, ...p.errorsB])).toEqual([[], [], []]);
    expect(perBoot.map((p) => p.writes)).toEqual([2, 0, 0]);
    expect(rows[0]).toMatchObject({ n: 10, m: 7, note: 'from A' });
  });

  it('a dataset ahead scoped to another environment or locale is not judged', async () => {
    const { engine } = createEngine(landed({ n: 10 }));
    const later = [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])];
    const envApart = await load(engine, later, [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }], { env: ['dev'] })], { env: 'prod' });
    expect(envApart.errors).toEqual([]);
    const localeApart = await load(engine, later, [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }], { locale: ['de-DE'] })], { locale: 'fr-FR' });
    expect(localeApart.errors).toEqual([]);
    const localeMeets = await load(createEngine(landed({ n: 10 })).engine, later, [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }], { locale: ['fr-FR'] })], { locale: 'fr-FR' });
    expect(localeMeets.errors.map((e) => e.field)).toEqual(['n']);
  });

  it('a record ahead keyed by an expression is not read (its own load judges it)', async () => {
    const { engine } = createEngine();
    const r = await load(engine, [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])], [
      ds('com.x.base', 'upsert', [{ name: { $expr: 'e' }, n: 10 }]),
    ]);
    expect(r.errors).toEqual([]);
  });

  it('a dry run reads no rows, so no record ahead holds its key there (the real load reports the clash)', async () => {
    const { engine, writes } = createEngine(landed({ n: 10 }));
    const r = await load(engine, [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])], [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])], { dryRun: true });
    expect(r.errors).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('loadStored carries `ahead` through to the load', async () => {
    const { engine } = createEngine(landed({ n: 10 }));
    const r = await new SeedLoaderService(engine, createMetadata(), createLogger()).loadStored({
      seeds: [ds('com.y.addon', 'upsert', [{ name: 'e', n: 20 }])],
      config: { multiPass: true },
      ahead: [ds('com.x.base', 'upsert', [{ name: 'e', n: 10 }])],
    });
    expect(r.errors.map((e) => e.field)).toEqual(['n']);
  });
});

describe('[#42086] seedDatasetsAhead: what the environment loads ahead of a load', () => {
  const a1 = ds('com.a', 'upsert', []);
  const a2 = ds('com.a', 'upsert', []);
  const b1 = ds('com.b', 'upsert', []);
  const c1 = ds('com.c', 'upsert', []);
  const list = [a1, a2, b1, c1];

  it('by reference: the entries before the load\'s first own entry, less its own', () => {
    expect(seedDatasetsAhead(list, [b1])).toEqual([a1, a2]);
    expect(seedDatasetsAhead(list, [a1, a2])).toEqual([]);
    expect(seedDatasetsAhead(list, [c1])).toEqual([a1, a2, b1]);
  });

  it('the whole list (the replay) has nothing ahead', () => {
    expect(seedDatasetsAhead(list, list)).toEqual([]);
  });

  it('by the install door\'s owner index when the load holds copies', () => {
    const owned = [...list];
    Object.defineProperty(owned, Symbol.for('objectstack.seed-datasets.owners'), {
      value: new Map([['com.b', [b1]]]), enumerable: false,
    });
    expect(seedDatasetsAhead(owned, [{ ...b1, _packageId: undefined }], 'com.b')).toEqual([a1, a2]);
  });

  it("by the load's `_packageId` on a list entry when the load holds a published copy", () => {
    expect(seedDatasetsAhead(list, [ds('com.b', 'upsert', [])])).toEqual([a1, a2]);
  });

  it('a package on no entry arrives last: every other source is ahead, never its own', () => {
    expect(seedDatasetsAhead(list, [ds('com.new', 'upsert', [])])).toEqual(list);
    expect(seedDatasetsAhead(undefined, [b1])).toEqual([]);
  });
});

describe('[#42086] draft publish judges a published seed against the packages ahead of it', () => {
  /** The publish door: `applySeedBodies` over a kernel registry that holds (or not) the shared list. */
  async function publish(registry: Map<string, unknown>, body: unknown, initial: Record<string, any[]> = {}) {
    const { engine, store, writes } = createEngine(initial);
    const metadata = createMetadata();
    const protocol = new ObjectStackProtocolImplementation(engine, () => registry as Map<string, any>) as any;
    protocol.getMetaItem = async ({ name }: { name: string }) => ({ item: await metadata.getObject(name) });
    const receipts = [];
    for (let i = 0; i < 3; i++) receipts.push(await protocol.applySeedBodies([structuredClone(body)]));
    return { receipts, store, writes };
  }
  // A published seed carries no caller organization (ADR-0131 D12): the record names its owner.
  const base = ds('com.x.base', 'upsert', [{ name: 'e', n: 10, organization_id: 'org-1' }]);
  const addon = ds('com.y.addon', 'upsert', [{ name: 'e', n: 20, organization_id: 'org-1' }]);
  const stored = { probe_obj: [{ id: 'r1', name: 'e', n: 10, organization_id: 'org-1' }] };

  it("a package's publish is refused where a package ahead on the list writes the key differently; its row keeps the earlier value", async () => {
    const { receipts, store, writes } = await publish(new Map([['seed-datasets', [base]]]), addon, stored);
    expect(receipts.map((r) => r.success)).toEqual([false, false, false]);
    expect(receipts[0].errors[0].message).toContain("of package 'com.y.addon' was NOT loaded");
    expect(receipts[0].errors[0].message).toContain("in package 'com.x.base', which this environment loads ahead of this load");
    expect(writes).toEqual([]);
    expect(store.probe_obj[0].n).toBe(10);
  });

  it('a republish of the package ahead is not judged against the later one (its slot is earlier)', async () => {
    const { receipts } = await publish(new Map([['seed-datasets', [base, addon]]]), ds('com.x.base', 'upsert', [{ name: 'e', n: 11, organization_id: 'org-1' }]), stored);
    expect(receipts[0].errors ?? []).toEqual([]);
  });

  it('CONTROL: a kernel with no shared list writes the published value (nothing ahead)', async () => {
    const { receipts, store } = await publish(new Map(), addon, stored);
    expect(receipts[0]).toMatchObject({ success: true });
    expect(store.probe_obj[0].n).toBe(20);
  });
});
