// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { SeedLoaderService } from './seed-loader.js';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

/**
 * [#39798] A seed record whose insert collides with an existing row on a
 * unique column other than the dataset's `externalId`.
 *
 * The case: a marketplace app seeded its products in English, was uninstalled
 * (its rows stay), and is installed again with Chinese sample data. Each
 * Chinese product carries a new `name` (the key) and the SAME `sku` (unique).
 * The key match finds no row, the insert hits the SKU constraint, and every
 * line item naming that product then failed to resolve.
 *
 * Pinned: under `upsert` / `ignore` the colliding record is left on the row
 * that holds its unique value — counted as skipped, no error — and this load's
 * references to it resolve to that row; the row is not written to, by pass 1
 * or pass 2. A refusal that names no single column, and an `update` dataset,
 * keep the refusal.
 */

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

/** The store's own words for a unique violation, as the engine envelopes them. */
function duplicate(object: string, column: string | undefined) {
  const cause = Object.assign(
    new Error(column ? `UNIQUE constraint failed: ${object}.${column}` : `UNIQUE constraint failed: index 'idx_${object}_unique'`),
    { code: 'SQLITE_CONSTRAINT_UNIQUE' },
  );
  return Object.assign(new Error('A record with this value already exists'), {
    name: 'DuplicateRecordError',
    code: 'DUPLICATE_RECORD',
    status: 409,
    ...(column ? { field: column } : {}),
    cause,
  });
}

function createEngine(uniqueColumns: Record<string, string>, opts: { nameColumn?: boolean } = {}) {
  const store: Record<string, any[]> = {};
  let idCounter = 0;
  const insertOne = (objectName: string, data: any) => {
    const rows = (store[objectName] ??= []);
    const column = uniqueColumns[objectName];
    if (column && data[column] !== undefined && rows.some((r) => r[column] === data[column])) {
      throw duplicate(objectName, opts.nameColumn === false ? undefined : column);
    }
    const record = { id: `gen-${++idCounter}`, ...data };
    rows.push(record);
    return record;
  };
  const engine = {
    find: vi.fn(async (objectName: string, query?: any) => {
      let records = store[objectName] || [];
      if (query?.where) {
        // Plain equality only: a combinator it does not implement is refused.
        records = records.filter((r) =>
          Object.entries(query.where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
        );
      }
      if (typeof query?.limit === 'number') records = records.slice(0, query.limit);
      return records;
    }),
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => { assertEngineFindOnePredicate(object, query); return null; }),
    insert: vi.fn(async (objectName: string, data: any) => {
      if (!Array.isArray(data)) return insertOne(objectName, data);
      // All-or-nothing, as a driver's multi-row insert is.
      const column = uniqueColumns[objectName];
      const held = new Set((store[objectName] ?? []).map((r) => r[column]));
      const inBatch = new Set<unknown>();
      for (const d of data) {
        if (column && (held.has(d[column]) || inBatch.has(d[column]))) throw duplicate(objectName, column);
        if (column) inBatch.add(d[column]);
      }
      return data.map((d) => insertOne(objectName, d));
    }),
    update: vi.fn(async (_o: string, data: any, options?: any) => {
      assertEngineUpdateDispatch(data, options);
      return data;
    }),
    delete: vi.fn(async (_objectName: string, options?: any) => {
      assertEngineDeleteDispatch(options);
      return { deleted: 1 };
    }),
    count: vi.fn(async (objectName: string) => (store[objectName] || []).length),
    aggregate: vi.fn(async () => []),
  } as unknown as IDataEngine;
  return { engine, store };
}

function createMetadata(): IMetadataService {
  const objects: Record<string, any> = {
    product: { name: 'product', fields: { name: { type: 'text' }, sku: { type: 'text', unique: true } } },
    line_item: {
      name: 'line_item',
      fields: { name: { type: 'text' }, product: { type: 'lookup', reference: 'product' } },
    },
  };
  return {
    getObject: vi.fn(async (name: string) => objects[name]),
    listObjects: vi.fn(async () => Object.values(objects)),
    register: vi.fn(async () => {}),
    get: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
    unregister: vi.fn(async () => {}),
    exists: vi.fn(async () => false),
    listNames: vi.fn(async () => []),
  } as unknown as IMetadataService;
}

const CONFIG = { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false } as any;

/** The second (Chinese) load: a new key, the English row's SKU, and a child naming it. */
function chineseSeeds(mode: 'upsert' | 'ignore' | 'update') {
  return [
    {
      object: 'product',
      externalId: 'name',
      mode,
      records: [{ name: '笔记本电脑', sku: 'SKU-1' }, { name: '显示器', sku: 'SKU-2' }],
    },
    { object: 'line_item', externalId: 'name', mode: 'upsert', records: [{ name: '明细 1', product: '笔记本电脑' }] },
  ];
}

async function reinstall(mode: 'upsert' | 'ignore' | 'update', opts: { nameColumn?: boolean } = {}) {
  const { engine, store } = createEngine({ product: 'sku' }, opts);
  // What the earlier, English install left behind.
  store.product = [{ id: 'en-laptop', name: 'Laptop', sku: 'SKU-1' }];
  const logger = createLogger();
  const result = await new SeedLoaderService(engine, createMetadata(), logger).load({ seeds: chineseSeeds(mode), config: CONFIG } as any);
  return { result, store, logger, engine };
}

const datasetOf = (result: any, object: string) => result.results.find((r: any) => r.object === object);

describe('a seed record colliding on another unique column lands on the row that holds it (#39798)', () => {
  it.each(['upsert', 'ignore'] as const)('%s: counts it skipped, reports no error, and resolves references to that row', async (mode) => {
    const { result, store, logger } = await reinstall(mode);

    expect(result.errors).toEqual([]);
    const product = datasetOf(result, 'product');
    expect(product.inserted).toBe(1); // 显示器 / SKU-2 is new
    expect(product.skipped).toBe(1);
    expect(product.errored).toBe(0);
    expect(product.landedIds).toEqual(['en-laptop', expect.any(String)]);
    expect(product.insertedIds).not.toContain('en-laptop');

    // The English row is left exactly as it was, and no second SKU-1 exists.
    expect(store.product.filter((r) => r.sku === 'SKU-1')).toEqual([{ id: 'en-laptop', name: 'Laptop', sku: 'SKU-1' }]);
    // The child names the Chinese key and links to the row that is there.
    expect(store.line_item).toEqual([expect.objectContaining({ name: '明细 1', product: 'en-laptop' })]);

    const said = logger.info.mock.calls.map((c: any[]) => String(c[0])).filter((m) => m.includes('unique `sku`'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('1 product seed record(s) were not inserted');
  });

  it('keeps the refusal when the store names no single column (an index name)', async () => {
    const { result, store } = await reinstall('upsert', { nameColumn: false });

    expect(datasetOf(result, 'product').errored).toBe(1);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(store.product.filter((r) => r.sku === 'SKU-1')).toHaveLength(1);
  });

  it('keeps the refusal for two records of this load that share a unique value: only an earlier row is matched', async () => {
    const { engine, store } = createEngine({ product: 'sku' });
    const seeds = [{
      object: 'product',
      externalId: 'name',
      mode: 'ignore',
      records: [{ name: 'first', sku: 'SKU-9' }, { name: 'second', sku: 'SKU-9' }],
    }];
    const result = await new SeedLoaderService(engine, createMetadata(), createLogger()).load({ seeds, config: CONFIG } as any);

    const product = datasetOf(result, 'product');
    expect(product.inserted).toBe(1);
    expect(product.skipped).toBe(0);
    expect(product.errored).toBe(1);
    expect(store.product).toHaveLength(1);
  });

  it('leaves an update dataset alone: it never inserts, so it never collides', async () => {
    const { result, engine } = await reinstall('update');

    const product = datasetOf(result, 'product');
    expect(product.inserted).toBe(0);
    expect(product.landedIds).toEqual([]);
    expect((engine.insert as any).mock.calls.filter((c: any[]) => c[0] === 'product')).toEqual([]);
  });
});
