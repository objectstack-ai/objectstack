// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { SeedLoaderService } from './seed-loader.js';

/**
 * [#44126] `SeedLoaderServiceOptions.ownerUserId`: the rows a load creates
 * belong to the person its caller names, written with the insert.
 *
 * What the engine does with the mark is pinned beside it
 * (`packages/objectql/src/seed-owner-fill.test.ts`). Here: which writes carry
 * the mark, that a row refused with the owner on it is inserted without one,
 * and what `insertsWithoutOwner` names. Both halves together, the refusals
 * included, are in the second describe of that file.
 */

type Row = Record<string, any>;

const FILL = Symbol.for('objectstack.objectql.seedOwnerFill');
const REFUSED = Symbol.for('objectstack.objectql.seedOwnerRefused');
/** What the engine says on a refusal it knows left no row (`markSeedOwnerRefusal`). */
const unstored = (error: Error): Error => Object.defineProperty(error, REFUSED, { value: true });
const OBJECTS: Record<string, any> = {
  deal: { name: 'deal', fields: { name: { type: 'text' }, owner_id: { type: 'lookup' }, created_by: { type: 'lookup' }, organization_id: { type: 'text' } } },
  region: { name: 'region', fields: { name: { type: 'text' }, parent: { type: 'lookup', reference: 'region' }, owner_id: { type: 'lookup' }, created_by: { type: 'lookup' } } },
};

/** An engine that writes the marked owner as the real one does; `refuse` answers the refusal of one row, or nothing. */
function createEngine(refuse: (row: Row, owner: string | undefined) => Error | undefined = () => undefined, opts: { batch?: boolean } = {}) {
  const store: Record<string, Row[]> = { deal: [], region: [] };
  const inserts: Array<{ object: string; name: string; fill: any; context: any }> = [];
  const updates: Array<{ object: string; data: Row; marked: boolean }> = [];
  let id = 0;
  const insertOne = (object: string, data: Row, options: any): Row => {
    const fill = options?.[FILL];
    inserts.push({ object, name: data.name, fill, context: options?.context });
    const row: Row = { id: `gen-${++id}`, ...data };
    if (fill && !(fill.organizationId && row.organization_id !== fill.organizationId)) {
      row.owner_id ??= fill.userId;
      row.created_by ??= fill.userId;
    }
    const refusal = refuse(row, fill?.userId);
    if (refusal) throw refusal;
    store[object]!.push(row);
    return row;
  };
  const engine: any = {
    getSchema: (object: string) => OBJECTS[object],
    find: vi.fn(async (object: string, query?: any) => (store[object] ?? []).filter((r) => Object.entries(query?.where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`engine double: unsupported combinator ${k}`);
      return v && typeof v === 'object' ? (v as any).$in?.includes(r[k]) : (r[k] ?? null) === (v ?? null);
    }))),
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => { assertEngineFindOnePredicate(object, query); return null; }),
    insert: vi.fn(async (object: string, data: any, options?: any) =>
      Array.isArray(data) ? data.map((d) => insertOne(object, d, options)) : insertOne(object, data, options)),
    update: vi.fn(async (object: string, data: Row, options?: any) => {
      assertEngineUpdateDispatch(data, options);
      updates.push({ object, data, marked: !!options?.[FILL] });
      const row = store[object]!.find((r) => r.id === data.id);
      return row ? Object.assign(row, data) : null;
    }),
    delete: vi.fn(async (_o: string, options?: any) => { assertEngineDeleteDispatch(options); return { deleted: 1 }; }),
    count: vi.fn(async (object: string) => (store[object] ?? []).length),
    aggregate: vi.fn(async () => []),
  };
  if (opts.batch !== false) {
    engine.insertMany = vi.fn(async (object: string, rows: Row[], options?: any) => rows.map((r, index) => {
      try { return { index, ok: true, record: insertOne(object, r, options) }; } catch (error) { return { index, ok: false, error }; }
    }));
  }
  return { engine: engine as IDataEngine, store, inserts, updates };
}

const metadata = {
  getObject: async (name: string) => OBJECTS[name],
  listObjects: async () => Object.values(OBJECTS),
  register: async () => {}, get: async () => undefined, list: async () => [], unregister: async () => {}, exists: async () => false, listNames: async () => [],
} as unknown as IMetadataService;

const CONFIG = { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false };
const deals = (...records: Row[]) => [{ object: 'deal', externalId: 'name', mode: 'upsert', records }];

function loaderOver(engine: IDataEngine, options?: Record<string, unknown>) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const loader = new SeedLoaderService(engine, metadata, logger, options as any);
  return { logger, loader, load: (seeds: any[], config: Row = {}) => loader.load({ seeds, config: { ...CONFIG, ...config } } as any) };
}

const refusesOwner = (name: string) => (row: Row, owner: string | undefined) =>
  row.name === name && owner ? unstored(Object.assign(new Error('This record takes no owner.'), { code: 'VALIDATION_FAILED' })) : undefined;

describe('[#44126] a seed load with an owner', () => {
  it('the rows it creates carry the owner from the insert, and none is left over', async () => {
    const e = createEngine();
    const { load, loader } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });

    const result = await load(deals({ name: 'A' }, { name: 'B', owner_id: 'usr_author' }));

    expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
    expect(e.store.deal.map((r) => [r.name, r.owner_id, r.created_by])).toEqual([['A', 'usr_installer', 'usr_installer'], ['B', 'usr_author', 'usr_installer']]);
    expect(e.updates).toEqual([]);
    expect(loader.insertsWithoutOwner()).toEqual([]);
  });

  it('NEGATIVE: with no owner named, no write carries one, whatever the seed records say', async () => {
    for (const options of [undefined, {}, { ownerUserId: undefined }, { ownerUserId: '' }]) {
      const e = createEngine();
      const { load, loader } = loaderOver(e.engine, options);
      await load(deals({ name: 'A', ownerUserId: 'usr_x', [FILL.description!]: { userId: 'usr_x' } }), { ownerUserId: 'usr_x' });
      expect(e.inserts.map((i) => i.fill)).toEqual([undefined]);
      expect(loader.insertsWithoutOwner()).toEqual([]);
    }
  });

  it('NEGATIVE: a row the load matched keeps the owner it had, and its update carries no person', async () => {
    const e = createEngine();
    e.store.deal.push({ id: 'old', name: 'A', owner_id: null, created_by: null, kind: 'was' });
    const { load, loader } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });

    const result = await load(deals({ name: 'A', kind: 'is' }));

    expect(result.summary).toMatchObject({ totalInserted: 0, totalUpdated: 1 });
    expect(e.store.deal).toEqual([expect.objectContaining({ id: 'old', kind: 'is', owner_id: null, created_by: null })]);
    expect(e.updates.every((u) => !('owner_id' in u.data) && !('created_by' in u.data))).toBe(true);
    expect(loader.insertsWithoutOwner()).toEqual([]);
  });

  it('the organization the load is pinned to goes with the owner; a row of another one is left, and named', async () => {
    const e = createEngine();
    const { load, loader } = loaderOver(e.engine, { ownerUserId: 'usr_founder' });

    await load(deals({ name: 'A' }, { name: 'B', organization_id: 'org_b' }), { organizationId: 'org_a' });

    const rows = Object.fromEntries(e.store.deal.map((r) => [r.name, r]));
    expect(e.inserts.map((i) => i.fill)).toEqual(e.inserts.map(() => ({ userId: 'usr_founder', organizationId: 'org_a' })));
    expect(rows.A).toMatchObject({ organization_id: 'org_a', owner_id: 'usr_founder', created_by: 'usr_founder' });
    expect(rows.B?.owner_id).toBeUndefined();
    expect(loader.insertsWithoutOwner()).toEqual([{ object: 'deal', insertedIds: [rows.B!.id] }]);
  });

  it.each([['the batch path', true], ['an engine without insertMany', false]])(
    'a row refused with the owner on it is inserted without one, once, and named — %s', async (_n, batch) => {
      const e = createEngine(refusesOwner('R'), { batch });
      const { load, loader, logger } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });

      const result = await load(deals({ name: 'A' }, { name: 'R' }, { name: 'C' }));

      const refused = e.store.deal.filter((r) => r.name === 'R');
      expect(refused).toHaveLength(1);
      expect(refused[0].owner_id).toBeUndefined();
      expect(result.summary).toMatchObject({ totalInserted: 3, totalErrored: 0 });
      expect(result.results[0]!.insertedIds).toHaveLength(3);
      // [#44379] Without `insertMany` the array insert keeps A and throws at R: A stays once, and its hooks are said not to have run.
      expect(e.store.deal.map((r) => r.name)).toEqual(['A', 'C', 'R']);
      expect(logger.error.mock.calls.map((c) => c[0])).toEqual(batch ? [] : [expect.stringContaining('1 deal row(s) were stored by a batch insert that failed')]);
      expect(loader.insertsWithoutOwner()).toEqual([{ object: 'deal', insertedIds: [refused[0].id] }]);
      expect(e.store.deal.filter((r) => r.name !== 'R').every((r) => r.owner_id === 'usr_installer')).toBe(true);
    });

  it('the row by row path of an object that refers to itself retries the same way', async () => {
    const e = createEngine(refusesOwner('Child'));
    const { load, loader } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });

    const result = await load([{ object: 'region', externalId: 'name', mode: 'upsert', records: [{ name: 'Root' }, { name: 'Child', parent: 'Root' }] }]);

    const rows = Object.fromEntries(e.store.region.map((r) => [r.name, r]));
    expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
    expect(rows.Root).toMatchObject({ owner_id: 'usr_installer' });
    expect(rows.Child).toMatchObject({ parent: rows.Root!.id });
    expect(loader.insertsWithoutOwner()).toEqual([{ object: 'region', insertedIds: [rows.Child!.id] }]);
  });

  it('a row refused either way is one error, with the refusal it gives without the owner', async () => {
    const e = createEngine((row, owner) => (row.name === 'R' ? unstored(new Error(owner ? 'refused with an owner' : 'Name is not allowed')) : undefined));
    const { load, logger } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });

    const result = await load(deals({ name: 'R' }));

    expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 1 });
    expect(result.errors).toHaveLength(1);
    expect(logger.error.mock.calls.map((c) => (c[1] as Error).message)).toEqual(['Name is not allowed']);
    expect(e.inserts).toHaveLength(2);
  });

  it.each([['the batch path', 'deal'], ['an object that refers to itself', 'region']])(
    'NEGATIVE: a refusal the engine does not say left no row is not tried again, whatever its code — %s', async (_n, object) => {
      const e = createEngine((row) => (row.name === 'R' ? Object.assign(new Error('Thrown by a hook.'), { code: 'VALIDATION_FAILED' }) : undefined));
      const result = await loaderOver(e.engine, { ownerUserId: 'usr_installer' }).load([{ object, externalId: 'name', mode: 'upsert', records: [{ name: 'R' }] }]);
      expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 1 });
      expect(e.inserts).toHaveLength(1);
    });

  it('NEGATIVE: no second insert for a record that names both columns, nor after a lost connection', async () => {
    const named = createEngine((row) => (row.name === 'R' ? unstored(new Error('Name is not allowed')) : undefined));
    await loaderOver(named.engine, { ownerUserId: 'usr_installer' }).load(deals({ name: 'R', owner_id: 'usr_a', created_by: 'usr_a' }));
    expect(named.inserts).toHaveLength(1);

    // The row may have been stored before the connection went: a second insert could store it twice.
    const lost = createEngine((row) => (row.name === 'R' ? Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) : undefined));
    await loaderOver(lost.engine, { ownerUserId: 'usr_installer' }).load(deals({ name: 'R' }));
    expect(lost.inserts.filter((i) => !i.fill)).toEqual([]);
  });

  it('a load that is cut off leaves no created row without its owner, and the next one adds the rest', async () => {
    let writes = 0;
    const e = createEngine((_row, owner) => (owner && ++writes > 2 && writes < 40 ? Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) : undefined));
    const first = await loaderOver(e.engine, { ownerUserId: 'usr_installer' }).load(deals({ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }));
    expect(first.summary.totalInserted).toBe(2);
    expect(e.store.deal.map((r) => r.owner_id)).toEqual(['usr_installer', 'usr_installer']);

    writes = 100;
    await loaderOver(e.engine, { ownerUserId: 'usr_second' }).load(deals({ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }));
    expect(e.store.deal.map((r) => [r.name, r.owner_id])).toEqual([['A', 'usr_installer'], ['B', 'usr_installer'], ['C', 'usr_second'], ['D', 'usr_second']]);
  });

  it('each load answers for itself', async () => {
    const e = createEngine(refusesOwner('R'));
    const { load, loader } = loaderOver(e.engine, { ownerUserId: 'usr_installer' });
    await load(deals({ name: 'R' }));
    expect(loader.insertsWithoutOwner()).toHaveLength(1);
    await load(deals({ name: 'B' }));
    expect(loader.insertsWithoutOwner()).toEqual([]);
  });
});
