// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { SeedLoaderService } from './seed-loader.js';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';

/**
 * [#41986] Two `upsert` / `update` datasets of one object in one load that
 * name one key and set a column both name to different values.
 *
 * Measured on `origin/main` before this file (card step 1, and the matrix
 * below): the load reads an object's rows once per dataset, so each of the two
 * datasets found the row and wrote it, and every load wrote it twice (2/2/2
 * writes over three loads), the later dataset's value winning, with no error.
 *
 * Pinned: the later record is refused with one error naming both datasets
 * (their ordinal among the object's datasets in the load, and mode), both
 * record indexes, the key and its value, and the clashing column; the earlier
 * record loads; an unchanged replay writes nothing. Shapes that settle stay
 * unrefused and settle: disjoint columns, equal values, any `ignore` side,
 * locale scopes that share no tag, an expression value, a create-only column,
 * and hotcrm's shape (an `ignore` dataset and an `update` dataset of one
 * column only, from two packages).
 *
 * Harness: the one `seed-loader-repeated-key-41938.test.ts` uses.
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
      fields: { name: { type: 'text' }, sku: { type: 'text' }, n: { type: 'number' }, m: { type: 'number' }, note: { type: 'text' } },
    },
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

const dataset = (mode: string, records: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  object: 'probe_obj',
  externalId: 'name',
  mode,
  env: ['prod', 'dev', 'test'],
  records,
  ...extra,
});

const load = (engine: IDataEngine, seeds: any[], config: Record<string, unknown> = {}, logger = createLogger()) =>
  new SeedLoaderService(engine, createMetadata(), logger).load({ seeds, config: { ...CONFIG, ...config } });

/** Three loads of `seeds` over one store: the writes and errors of each, and the rows after. */
async function loadThrice(seeds: any[]) {
  const { engine, store, writes } = createEngine();
  const perLoad: Array<{ writes: number; errors: any[] }> = [];
  for (let i = 0; i < 3; i++) {
    const before = writes.length;
    const result = await load(engine, seeds);
    perLoad.push({ writes: writes.length - before, errors: result.errors });
  }
  return { perLoad, rows: store.probe_obj ?? [] };
}

describe('[#41986] two writing datasets of one object that set one key differently', () => {
  it('A: upsert n=10 / upsert n=20 refuses the later record, naming both datasets, and the row settles', async () => {
    const logger = createLogger();
    const { engine, store, writes } = createEngine();
    const seeds = [dataset('upsert', [{ name: 'e', n: 10 }]), dataset('upsert', [{ name: 'e', n: 20 }])];
    const result = await load(engine, seeds, {}, logger);

    expect(result.success).toBe(false);
    expect(result.summary.totalInserted).toBe(1);
    expect(result.summary.totalUpdated).toBe(0);
    expect(result.summary.totalErrored).toBe(1);
    expect(result.errors).toHaveLength(1);
    const [error] = result.errors;
    expect(error.sourceObject).toBe('probe_obj');
    expect(error.recordIndex).toBe(0);
    expect(error.field).toBe('n');
    expect(error.targetField).toBe('(externalId)');
    expect(error.attemptedValue).toBe(20);
    expect(error.message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' dataset #2 ('upsert') was NOT loaded");
    expect(error.message).toContain('(name = "e")');
    expect(error.message).toContain("record #0 of 'probe_obj' dataset #1 ('upsert')");
    expect(error.message).toContain("'n' (20 here, 10 there)");
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(store.probe_obj).toHaveLength(1);
    expect(store.probe_obj[0].n).toBe(10);

    const afterFirst = writes.length;
    for (let replay = 0; replay < 2; replay++) {
      const again = await load(engine, seeds);
      expect(again.summary.totalErrored).toBe(1);
      expect(again.summary.totalUpdated).toBe(0);
    }
    expect(writes.slice(afterFirst)).toEqual([]);
    expect(store.probe_obj[0].n).toBe(10);
  });

  it('F: upsert n=10 / update n=20 refuses the later record, and an unchanged replay writes nothing', async () => {
    const { perLoad, rows } = await loadThrice([
      dataset('upsert', [{ name: 'e', n: 10 }]),
      dataset('update', [{ name: 'e', n: 20 }]),
    ]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    for (const { errors } of perLoad) {
      expect(errors).toHaveLength(1);
      expect(errors[0].message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' dataset #2 ('update') was NOT loaded");
      expect(errors[0].message).toContain("record #0 of 'probe_obj' dataset #1 ('upsert')");
      expect(errors[0].field).toBe('n');
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(10);
  });

  it('judges the later record only: other records of the refused dataset load, and a dry run reports it', async () => {
    const { engine, store } = createEngine();
    const seeds = [
      dataset('upsert', [{ name: 'e', n: 10 }]),
      dataset('upsert', [{ name: 'f', n: 1 }, { name: 'e', n: 20 }]),
    ];
    const dry = await load(engine, seeds, { dryRun: true });
    expect(dry.errors).toHaveLength(1);
    expect(dry.errors[0].recordIndex).toBe(1);
    expect(store.probe_obj ?? []).toHaveLength(0);

    const result = await load(engine, seeds);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].recordIndex).toBe(1);
    expect(store.probe_obj.map((r) => [r.name, r.n]).sort()).toEqual([['e', 10], ['f', 1]]);
  });

  // Controls: every shape that settles stays unrefused and settles after load 0.
  const settling: Array<[string, any[], number[]]> = [
    ['B: upsert n / upsert m (columns not both named)',
      [dataset('upsert', [{ name: 'e', n: 10 }]), dataset('upsert', [{ name: 'e', m: 5 }])], [2, 0, 0]],
    ['C: upsert n=10 / upsert n=10 (equal values)',
      [dataset('upsert', [{ name: 'e', n: 10 }]), dataset('upsert', [{ name: 'e', n: 10 }])], [1, 0, 0]],
    ['D: ignore n=10 / update n=20',
      [dataset('ignore', [{ name: 'e', n: 10 }]), dataset('update', [{ name: 'e', n: 20 }])], [2, 0, 0]],
    ['E: ignore n=10 / update m=5',
      [dataset('ignore', [{ name: 'e', n: 10 }]), dataset('update', [{ name: 'e', m: 5 }])], [2, 0, 0]],
    ['G: ignore n=10 / upsert n=20',
      [dataset('ignore', [{ name: 'e', n: 10 }]), dataset('upsert', [{ name: 'e', n: 20 }])], [2, 0, 0]],
    ['H: upsert n=10 / ignore n=20',
      [dataset('upsert', [{ name: 'e', n: 10 }]), dataset('ignore', [{ name: 'e', n: 20 }])], [1, 0, 0]],
    ["control: locale scopes that share no tag (only one loads under a load that names a locale)",
      [dataset('upsert', [{ name: 'e', n: 10 }], { locale: ['en'] }),
        dataset('upsert', [{ name: 'e', n: 10 }], { locale: ['zh-CN'] })], [1, 0, 0]],
    ['control: a column written on create only is not compared',
      [dataset('upsert', [{ name: 'e', n: 10 }], { columns: { n: { applyOn: 'create' } } }),
        dataset('upsert', [{ name: 'e', n: 10 }])], [1, 0, 0]],
  ];
  for (const [label, seeds, expected] of settling) {
    it(`${label} is not refused and settles`, async () => {
      const { perLoad } = await loadThrice(seeds);
      expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
      expect(perLoad.map((l) => l.writes)).toEqual(expected);
    });
  }

  it('control: values of two types, or an expression, are not compared (a refusal needs two literals of one type)', async () => {
    const { perLoad } = await loadThrice([
      dataset('upsert', [{ name: 'e', note: 'x', n: 10 }]),
      // `note` resolves to 'y' (it differs once computed), but as authored it is an expression.
      dataset('upsert', [{ name: 'e', note: { dialect: 'cel', source: "'y'" }, n: '10' }]),
    ]);
    expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
  });

  it("control (hotcrm's shape): an `ignore` dataset of one package and an `update` of one column from another", async () => {
    // Package A ships the row create-only; package B fills one column of it.
    const packageA = [dataset('ignore', [{ name: 'Acme Annual Renewal', n: 10, note: 'from A' }])];
    const packageB = [dataset('update', [{ name: 'Acme Annual Renewal', m: 7 }])];
    const { perLoad, rows } = await loadThrice([...packageA, ...packageB]);
    expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
    expect(perLoad.map((l) => l.writes)).toEqual([2, 0, 0]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ n: 10, m: 7, note: 'from A' });
  });

  it('a third dataset is judged against every earlier writing dataset of the key', async () => {
    const { perLoad, rows } = await loadThrice([
      dataset('upsert', [{ name: 'e', n: 10 }]),
      dataset('upsert', [{ name: 'e', m: 5 }]),
      dataset('update', [{ name: 'e', m: 6 }]),
    ]);
    expect(perLoad.map((l) => l.writes)).toEqual([2, 0, 0]);
    expect(perLoad[0].errors).toHaveLength(1);
    expect(perLoad[0].errors[0].message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' dataset #3 ('update') was NOT loaded");
    expect(perLoad[0].errors[0].message).toContain("record #0 of 'probe_obj' dataset #2 ('upsert')");
    expect(rows[0]).toMatchObject({ n: 10, m: 5 });
  });
});
