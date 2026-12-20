// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { SeedLoaderService } from './seed-loader.js';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';

/**
 * [#41938] A seed record that repeats the key of an earlier record of the
 * same dataset.
 *
 * Measured on `origin/main` before this file (card steps 1–6 on a booted
 * showcase, and here): a dataset `[{ name: 'e', n: 10 }, { name: 'e', n: 20 }]`
 * loaded `inserted: 2` with `success: true` (two rows for one key), and every
 * replay wrote `updated: 1`, the one row the key finds flipping between the
 * two records' values.
 *
 * Pinned: the first record of a key loads and each later one is refused with
 * one error naming both record indexes, the key and its value; one row per
 * key; an unchanged replay writes nothing; composite keys and `update` mode
 * alike; a dry run reports the refusal too. `ignore` (the default) never
 * writes a matched row, so it is left as it was: two stable rows. Controls: distinct keys load as
 * before; rows an earlier load already duplicated settle after one replay.
 *
 * Harness: a faithful engine whose `find` filters `where` (as
 * `seed-loader-replay.test.ts`), with a log of every write.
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

const dataset = (records: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  object: 'probe_obj',
  externalId: 'name',
  mode: 'upsert',
  env: ['prod', 'dev', 'test'],
  records,
  ...extra,
});

const load = (engine: IDataEngine, seeds: any[], config: Record<string, unknown> = {}, logger = createLogger()) =>
  new SeedLoaderService(engine, createMetadata(), logger).load({ seeds, config: { ...CONFIG, ...config } });

describe('[#41938] a seed record that repeats a key of its dataset', () => {
  it('loads the first record of the key, refuses the later one by both indexes, and writes one row', async () => {
    const { engine, store } = createEngine();
    const logger = createLogger();
    const result = await load(engine, [dataset([{ name: 'e', n: 10 }, { name: 'e', n: 20 }])], {}, logger);

    expect(store.probe_obj.filter((r) => r.name === 'e')).toHaveLength(1);
    expect(store.probe_obj[0].n).toBe(10);
    expect(result.success).toBe(false);
    expect(result.summary.totalInserted).toBe(1);
    expect(result.summary.totalErrored).toBe(1);
    expect(result.errors).toHaveLength(1);
    const [error] = result.errors;
    expect(error.recordIndex).toBe(1);
    expect(error.field).toBe('name');
    expect(error.targetField).toBe('(externalId)');
    expect(error.attemptedValue).toBe('e');
    expect(error.message.split(':')[0]).toBe("Seed record #1 of 'probe_obj' was NOT loaded");
    expect(error.message).toContain('repeats the key of record #0 (name = "e")');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('writes nothing on an unchanged replay (the row no longer flips between the two values)', async () => {
    const { engine, store, writes } = createEngine();
    const seeds = [dataset([{ name: 'e', n: 10 }, { name: 'e', n: 20 }])];
    await load(engine, seeds);
    const afterFirst = writes.length;

    for (let replay = 0; replay < 3; replay++) {
      const result = await load(engine, seeds);
      expect(result.summary.totalInserted).toBe(0);
      expect(result.summary.totalUpdated).toBe(0);
      expect(result.summary.totalErrored).toBe(1);
    }
    expect(writes.slice(afterFirst)).toEqual([]);
    expect(store.probe_obj).toHaveLength(1);
    expect(store.probe_obj[0].n).toBe(10);
  });

  it('reports every later repeat against the first record of its key, and logs once per dataset', async () => {
    const { engine, store } = createEngine();
    const logger = createLogger();
    const result = await load(engine, [dataset([
      { name: 'a', n: 1 }, { name: 'b', n: 2 }, { name: 'a', n: 3 }, { name: 'b', n: 4 }, { name: 'a', n: 5 },
    ])], {}, logger);

    expect(store.probe_obj.map((r) => `${r.name}=${r.n}`).sort()).toEqual(['a=1', 'b=2']);
    expect(result.errors.map((e) => [e.recordIndex, e.message.match(/key of record #(\d+)/)?.[1]])).toEqual([
      [2, '0'], [3, '1'], [4, '0'],
    ]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('judges a composite key on every component, and refuses in `update` mode too', async () => {
    const { engine, store } = createEngine({
      probe_obj: [{ id: 'row-1', name: 'x', sku: 'c1', n: 0 }],
    });
    const composite = await load(engine, [dataset(
      [{ name: 'y', sku: 'c1', n: 1 }, { name: 'y', sku: 'c2', n: 2 }, { name: 'y', sku: 'c1', n: 3 }],
      { externalId: ['name', 'sku'] },
    )]);
    expect(composite.errors.map((e) => e.recordIndex)).toEqual([2]);
    expect(composite.errors[0].field).toBe('name, sku');
    expect(composite.errors[0].message).toContain('(name = "y", sku = "c1")');
    expect(store.probe_obj.filter((r) => r.name === 'y')).toHaveLength(2);

    const update = await load(engine, [dataset([{ name: 'x', n: 7 }, { name: 'x', n: 8 }], { mode: 'update' })]);
    expect(update.errors.map((e) => e.recordIndex)).toEqual([1]);
    expect(store.probe_obj.find((r) => r.id === 'row-1')!.n).toBe(7);
  });

  it('leaves `ignore` (the default mode) as it was: both records land as two stable rows, and replays write nothing', async () => {
    const { engine, store, writes } = createEngine();
    const seeds = [dataset([{ name: 'e', n: 10 }, { name: 'e', n: 20 }], { mode: 'ignore' })];
    const first = await load(engine, seeds);
    expect(first.success).toBe(true);
    expect(first.errors).toEqual([]);
    expect(first.summary.totalInserted).toBe(2);
    expect(store.probe_obj.map((r) => r.n).sort()).toEqual([10, 20]);
    const afterFirst = writes.length;

    for (let replay = 0; replay < 2; replay++) {
      const result = await load(engine, seeds);
      expect(result.success).toBe(true);
      expect(result.errors).toEqual([]);
    }
    expect(writes.slice(afterFirst)).toEqual([]);
    expect(store.probe_obj.map((r) => r.n).sort()).toEqual([10, 20]);
  });

  it('reports the refusal on a dry run, which writes nothing', async () => {
    const { engine, writes } = createEngine();
    const result = await load(engine, [dataset([{ name: 'e', n: 10 }, { name: 'e', n: 20 }])], { dryRun: true });
    expect(result.errors.map((e) => e.recordIndex)).toEqual([1]);
    expect(writes).toEqual([]);
  });

  it('control: records with distinct keys load as before, and a key differing only by value type is one key', async () => {
    const { engine, store } = createEngine();
    const distinct = await load(engine, [dataset([{ name: 'e', n: 10 }, { name: 'f', n: 20 }])]);
    expect(distinct.success).toBe(true);
    expect(distinct.summary.totalInserted).toBe(2);
    expect(store.probe_obj).toHaveLength(2);

    // A key column stores one type, so `1` and `'1'` name the same row.
    const typed = await load(createEngine().engine, [dataset([{ name: 1, n: 1 }, { name: '1', n: 2 }])]);
    expect(typed.errors.map((e) => e.recordIndex)).toEqual([1]);
  });

  it('rows an earlier load already duplicated settle after one replay and gain no third row', async () => {
    const { engine, store, writes } = createEngine({
      probe_obj: [{ id: 'dup-1', name: 'e', n: 10 }, { id: 'dup-2', name: 'e', n: 20 }],
    });
    const seeds = [dataset([{ name: 'e', n: 10 }, { name: 'e', n: 20 }])];
    await load(engine, seeds);
    const settled = writes.length;
    await load(engine, seeds);
    await load(engine, seeds);
    expect(writes.slice(settled)).toEqual([]);
    expect(writes.filter((w) => w.startsWith('insert'))).toEqual([]);
    expect(store.probe_obj).toHaveLength(2);
  });
});

/**
 * [#41986] Two `upsert` / `update` datasets of one object, from one package,
 * in one load, that name one key and set a column both name to values the row
 * cannot hold at once.
 *
 * Measured on `origin/main` before this file (card step 1, and the matrix
 * below): the load reads an object's rows once per dataset, so each of the two
 * datasets found the row and wrote it, and every load wrote it twice (2/2/2
 * writes over three loads), the later dataset's value winning, with no error.
 *
 * Pinned: the later record is refused with one error naming both datasets
 * (`data[n]`, their position in the load's list, and mode), both record
 * indexes, the key and its value, and the clashing column; the earlier record
 * loads; an unchanged replay writes nothing. "Differs" is the replay's own
 * compare, so every control below gives the two records DIFFERENT authored
 * values that settle (or that the load does not judge), and each goes red when
 * its exemption is deleted. A record holds its key only once it wrote or
 * matched its row. Datasets of two packages are never judged together, and
 * their row is still rewritten on every load (pinned, with the other pairs that
 * are never compared and do not settle: N6).
 *
 * Harness: this file's, above.
 */

const crossDataset = (mode: string, records: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  object: 'probe_obj',
  externalId: 'name',
  mode,
  env: ['prod', 'dev', 'test'],
  records,
  ...extra,
});

/** Three loads of `seeds` over one store: the writes and errors of each, and the rows after. */
async function loadThrice(seeds: any[], initial: Record<string, any[]> = {}, config: Record<string, unknown> = {}) {
  const { engine, store, writes } = createEngine(initial);
  const perLoad: Array<{ writes: number; errors: any[] }> = [];
  for (let i = 0; i < 3; i++) {
    const before = writes.length;
    const result = await load(engine, seeds, config);
    perLoad.push({ writes: writes.length - before, errors: result.errors });
  }
  return { perLoad, rows: store.probe_obj ?? [] };
}

const REF_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('[#41986] two writing datasets of one object that set one key differently', () => {
  it('A: upsert n=10 / upsert n=20 refuses the later record, naming both datasets, and the row settles', async () => {
    const logger = createLogger();
    const { engine, store, writes } = createEngine();
    const seeds = [crossDataset('upsert', [{ name: 'e', n: 10 }]), crossDataset('upsert', [{ name: 'e', n: 20 }])];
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
    expect(error.message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' data[1] ('upsert') was NOT loaded");
    expect(error.message).toContain('(name = "e")');
    expect(error.message).toContain("record #0 of 'probe_obj' data[0] ('upsert')");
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
      crossDataset('upsert', [{ name: 'e', n: 10 }]),
      crossDataset('update', [{ name: 'e', n: 20 }]),
    ]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    for (const { errors } of perLoad) {
      expect(errors).toHaveLength(1);
      expect(errors[0].message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' data[1] ('update') was NOT loaded");
      expect(errors[0].message).toContain("record #0 of 'probe_obj' data[0] ('upsert')");
      expect(errors[0].field).toBe('n');
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(10);
  });

  it("N7: a non-text column carrying `referenceVia` is compared, as the pointer pass reads only `text`", async () => {
    const { perLoad } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', rank: 1 }]),
      crossDataset('upsert', [{ name: 'e', rank: 2 }]),
    ]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    expect(perLoad.map((l) => l.errors.map((e: { field: string }) => e.field))).toEqual([['rank'], ['rank'], ['rank']]);
  });

  it('judges the later record only: other records of the refused dataset load, and a dry run reports it', async () => {
    const { engine, store } = createEngine();
    const seeds = [
      crossDataset('upsert', [{ name: 'e', n: 10 }]),
      crossDataset('upsert', [{ name: 'f', n: 1 }, { name: 'e', n: 20 }]),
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

  it('S1: a composite key listed in another field order is one key', async () => {
    const { perLoad, rows } = await loadThrice([
      crossDataset('upsert', [{ name: 'y', sku: 'c1', n: 1 }], { externalId: ['name', 'sku'] }),
      crossDataset('upsert', [{ name: 'y', sku: 'c1', n: 2 }], { externalId: ['sku', 'name'] }),
    ]);
    expect(perLoad.map((l) => l.errors.map((e) => [e.message.split(':')[0], e.field]))).toEqual(Array(3).fill([
      ["Seed record #0 of 'probe_obj' data[1] ('upsert') was NOT loaded", 'n'],
    ]));
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(1);
  });

  it('S3: an earlier `update` that finds no row holds no key, so the later `upsert` lands', async () => {
    const { perLoad, rows } = await loadThrice([
      crossDataset('update', [{ name: 'e', n: 10 }]),
      crossDataset('upsert', [{ name: 'e', n: 20 }]),
    ]);
    // Load 1: the update finds no row and the upsert inserts n=20. From load 2
    // the update matches that row and writes n=10, and the upsert is refused.
    expect(perLoad[0].errors).toEqual([]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 1, 0]);
    expect(perLoad.slice(1).map((l) => l.errors.map((e) => e.message.split(':')[0]))).toEqual(Array(2).fill([
      "Seed record #0 of 'probe_obj' data[1] ('upsert') was NOT loaded",
    ]));
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(10);
  });

  it('S3: an earlier record dropped for an unresolvable reference holds no key', async () => {
    // Single pass: a reference that resolves to nothing drops its record (no pass 2 to defer it to).
    const { perLoad, rows } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', n: 10, account: 'nobody' }]),
      crossDataset('upsert', [{ name: 'e', n: 20 }]),
    ], {}, { multiPass: false });
    for (const { errors } of perLoad) {
      expect(errors.some((e) => e.message.includes('was NOT loaded: its key'))).toBe(false);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].n).toBe(20);
  });

  it('N4: an earlier record whose own write throws holds no key, so the later record lands', async () => {
    const { engine, store, writes } = createEngine();
    // The earlier record's insert, and from load 2 its update, throw; every other write goes through.
    const failing = (data: any) => (Array.isArray(data) ? data : [data]).some((row) => row?.note === 'boom');
    const insert = engine.insert.bind(engine);
    const update = engine.update.bind(engine);
    (engine as any).insert = vi.fn(async (objectName: string, data: any, ...rest: any[]) => {
      if (failing(data)) throw new Error('write refused');
      return (insert as any)(objectName, data, ...rest);
    });
    (engine as any).update = vi.fn(async (objectName: string, data: any, ...rest: any[]) => {
      if (failing(data)) throw new Error('write refused');
      return (update as any)(objectName, data, ...rest);
    });
    const seeds = [
      crossDataset('upsert', [{ name: 'e', n: 10, note: 'boom' }]),
      crossDataset('upsert', [{ name: 'e', n: 20 }]),
    ];
    const perLoad: Array<{ writes: number; refusals: number; errored: number }> = [];
    for (let i = 0; i < 3; i++) {
      const before = writes.length;
      const result = await load(engine, seeds);
      perLoad.push({
        writes: writes.length - before,
        refusals: result.errors.filter((e) => e.message.includes('was NOT loaded: its key')).length,
        errored: result.summary.totalErrored,
      });
    }
    expect(perLoad.map((l) => l.refusals)).toEqual([0, 0, 0]);
    expect(perLoad.map((l) => l.errored)).toEqual([1, 1, 1]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    expect(store.probe_obj).toHaveLength(1);
    expect(store.probe_obj[0].n).toBe(20);
  });

  it('N5: a dry run reads no rows, so it does not report a pair whose earlier record is an `update`; the real load does', async () => {
    const seeds = [crossDataset('update', [{ name: 'e', n: 10 }]), crossDataset('upsert', [{ name: 'e', n: 20 }])];
    const { engine } = createEngine({ probe_obj: [{ id: 'row-e', name: 'e', n: 20 }] });
    const dry = await load(engine, seeds, { dryRun: true });
    const real = await load(engine, seeds);
    const refusals = (errors: any[]) => errors.filter((e) => e.message.includes('was NOT loaded: its key')).length;
    expect({ dry: refusals(dry.errors), real: refusals(real.errors) }).toEqual({ dry: 0, real: 1 });
  });

  it('S5: a masked column is neither compared nor printed, in the text or as the attempted value', async () => {
    const { perLoad } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', api_key: 'sk-first-credential', n: 10 }]),
      crossDataset('upsert', [{ name: 'e', api_key: 'sk-later-credential', n: 20 }]),
    ]);
    const [error] = perLoad[0].errors;
    expect(perLoad[0].errors).toHaveLength(1);
    expect(error.field).toBe('n');
    expect(error.attemptedValue).toBe(20);
    expect(error.message).not.toContain('api_key');
    expect(error.message).not.toContain('sk-first-credential');
    expect(error.message).not.toContain('sk-later-credential');
  });

  // Controls: shapes that settle, or that the load does not judge, stay unrefused.
  // Every pair below gives the two records DIFFERENT authored values for the column.
  const settling: Array<[string, any[], number[] | undefined]> = [
    ['B: upsert n / upsert m (columns not both named)',
      [crossDataset('upsert', [{ name: 'e', n: 10 }]), crossDataset('upsert', [{ name: 'e', m: 5 }])], [2, 0, 0]],
    ['C: upsert n=10 / upsert n=10 (equal values)',
      [crossDataset('upsert', [{ name: 'e', n: 10 }]), crossDataset('upsert', [{ name: 'e', n: 10 }])], [1, 0, 0]],
    ['D: ignore n=10 / update n=20',
      [crossDataset('ignore', [{ name: 'e', n: 10 }]), crossDataset('update', [{ name: 'e', n: 20 }])], [2, 0, 0]],
    ['E: ignore n=10 / update m=5',
      [crossDataset('ignore', [{ name: 'e', n: 10 }]), crossDataset('update', [{ name: 'e', m: 5 }])], [2, 0, 0]],
    ['G: ignore n=10 / upsert n=20',
      [crossDataset('ignore', [{ name: 'e', n: 10 }]), crossDataset('upsert', [{ name: 'e', n: 20 }])], [2, 0, 0]],
    ['H: upsert n=10 / ignore n=20',
      [crossDataset('upsert', [{ name: 'e', n: 10 }]), crossDataset('ignore', [{ name: 'e', n: 20 }])], [1, 0, 0]],
    ["M1: a time column spelled '09:15' and '09:15:00' (one stored value)",
      [crossDataset('upsert', [{ name: 'e', at: '09:15' }]), crossDataset('upsert', [{ name: 'e', at: '09:15:00' }])], [1, 0, 0]],
    ["M1: a datetime column spelled '2026-03-01' and '2026-03-01T00:00:00Z' (one stored value)",
      [crossDataset('upsert', [{ name: 'e', when: '2026-03-01' }]),
        crossDataset('upsert', [{ name: 'e', when: '2026-03-01T00:00:00Z' }])], [1, 0, 0]],
    ['M1: a roll-up (summary) column, which a seed never writes',
      [crossDataset('upsert', [{ name: 'e', total: 1 }]), crossDataset('upsert', [{ name: 'e', total: 2 }])], [1, 0, 0]],
    // Never compared (S5), so not refused, and still rewritten on every load (N6).
    ['M1: a column the read path masks (secret), set to two values',
      [crossDataset('upsert', [{ name: 'e', api_key: 'sk-one' }]), crossDataset('upsert', [{ name: 'e', api_key: 'sk-two' }])],
      [2, 2, 2]],
    ['N6: a masked column set in one dataset and blanked in the other',
      [crossDataset('upsert', [{ name: 'e', api_key: 'sk-one' }]), crossDataset('upsert', [{ name: 'e', api_key: null }])],
      [2, 2, 2]],
    ['M1: `id` on a dataset keyed on another field',
      [crossDataset('upsert', [{ name: 'e', id: 'row-a', n: 10 }]), crossDataset('update', [{ name: 'e', id: 'row-b', n: 10 }])],
      [1, 0, 0]],
    ['M1: a reference authored by natural key and by id (one row)',
      [crossDataset('upsert', [{ name: 'e', account: 'acme' }]), crossDataset('upsert', [{ name: 'e', account: REF_ID }])],
      [1, 0, 0]],
    // Never compared, so not refused, and still rewritten on every load (N6).
    ['N6: a reference column naming two different targets',
      [crossDataset('upsert', [{ name: 'e', account: 'acme' }]), crossDataset('upsert', [{ name: 'e', account: 'beta' }])],
      [2, 2, 2]],
    ['S8: a pointer column (`referenceVia`) authored by natural key and by id (one row)',
      [crossDataset('upsert', [{ name: 'e', target_object: 'probe_ref', target_id: 'acme' }]),
        crossDataset('upsert', [{ name: 'e', target_object: 'probe_ref', target_id: REF_ID }])], [1, 0, 0]],
    // Never compared, so not refused, and still rewritten on every load (N7).
    ['N7: a pointer column naming two different targets',
      [crossDataset('upsert', [{ name: 'e', target_object: 'probe_ref', target_id: 'acme' }]),
        crossDataset('upsert', [{ name: 'e', target_object: 'probe_ref', target_id: 'beta' }])], [2, 2, 2]],
    ['N4: a number column blank as whitespace and as null (the write door stores both as null)',
      [crossDataset('upsert', [{ name: 'e', n: null }]), crossDataset('upsert', [{ name: 'e', n: '  ' }])], [1, 0, 0]],
    // Left alone by design; under a load that names no locale both load, and the row is rewritten on every load.
    ['S2: locale scopes that share no tag (under a load that names no locale, both load)',
      [crossDataset('upsert', [{ name: 'e', n: 10 }], { locale: ['en'] }),
        crossDataset('upsert', [{ name: 'e', n: 20 }], { locale: ['zh-CN'] })], [2, 2, 2]],
    ['a column written on create only is not compared',
      [crossDataset('upsert', [{ name: 'e', n: 10 }], { columns: { n: { applyOn: 'create' } } }),
        crossDataset('upsert', [{ name: 'e', n: 20 }])], [2, 0, 0]],
  ];
  for (const [label, seeds, expected] of settling) {
    it(`${label} is not refused`, async () => {
      const { perLoad } = await loadThrice(seeds, { probe_ref: [{ id: REF_ID, name: 'acme' }, { id: 'ref-beta', name: 'beta' }] });
      expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
      if (expected) expect(perLoad.map((l) => l.writes)).toEqual(expected);
    });
  }

  it('S2: env lists that share no environment are not judged, also where the load cannot resolve one', async () => {
    vi.stubEnv('NODE_ENV', '');
    try {
      const { perLoad } = await loadThrice([
        crossDataset('upsert', [{ name: 'e', n: 10 }], { env: ['dev'] }),
        crossDataset('upsert', [{ name: 'e', n: 20 }], { env: ['prod'] }),
      ]);
      expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('control: values of two types, or an expression, are not compared (a refusal needs two literals of one type)', async () => {
    const { perLoad } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', note: 'x', n: 10 }]),
      // `note` resolves to 'y' (it differs once computed), but as authored it is an expression.
      crossDataset('upsert', [{ name: 'e', note: { dialect: 'cel', source: "'y'" }, n: '10' }]),
    ]);
    expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
  });

  it('S4, since #42086: datasets of two packages in one load are judged too; the earlier keeps its value', async () => {
    const { perLoad, rows } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', n: 10 }], { _packageId: 'com.example.base' }),
      crossDataset('upsert', [{ name: 'e', n: 20 }], { _packageId: 'com.example.addon' }),
    ]);
    expect(perLoad.map((l) => l.errors.map((e) => e.field))).toEqual([['n'], ['n'], ['n']]);
    expect(perLoad.map((l) => l.writes)).toEqual([1, 0, 0]);
    expect(rows[0].n).toBe(10);
  });

  it('S4: datasets of one package (one `_packageId`) are judged', async () => {
    const { perLoad } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', n: 10 }], { _packageId: 'com.example.base' }),
      crossDataset('upsert', [{ name: 'e', n: 20 }], { _packageId: 'com.example.base' }),
    ]);
    expect(perLoad.map((l) => l.errors.map((e) => e.field))).toEqual([['n'], ['n'], ['n']]);
  });

  it("S4 control (hotcrm's shape): an `ignore` dataset of one package and an `update` of one column from another", async () => {
    // Package A ships the row create-only; package B fills one column of it.
    const packageA = [crossDataset('ignore', [{ name: 'Acme Annual Renewal', n: 10, note: 'from A' }], { _packageId: 'crm.sales' })];
    const packageB = [crossDataset('update', [{ name: 'Acme Annual Renewal', m: 7 }], { _packageId: 'crm.revenue' })];
    const { perLoad, rows } = await loadThrice([...packageA, ...packageB]);
    expect(perLoad.map((l) => l.errors)).toEqual([[], [], []]);
    expect(perLoad.map((l) => l.writes)).toEqual([2, 0, 0]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ n: 10, m: 7, note: 'from A' });
  });

  it('a third dataset is judged against every earlier writing dataset of the key', async () => {
    const { perLoad, rows } = await loadThrice([
      crossDataset('upsert', [{ name: 'e', n: 10 }]),
      crossDataset('upsert', [{ name: 'e', m: 5 }]),
      crossDataset('update', [{ name: 'e', m: 6 }]),
    ]);
    expect(perLoad.map((l) => l.writes)).toEqual([2, 0, 0]);
    expect(perLoad[0].errors).toHaveLength(1);
    expect(perLoad[0].errors[0].message.split(':')[0]).toBe("Seed record #0 of 'probe_obj' data[2] ('update') was NOT loaded");
    expect(perLoad[0].errors[0].message).toContain("record #0 of 'probe_obj' data[1] ('upsert')");
    expect(rows[0]).toMatchObject({ n: 10, m: 5 });
  });
});
