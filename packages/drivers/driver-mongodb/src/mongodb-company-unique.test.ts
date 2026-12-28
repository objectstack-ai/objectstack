// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `unique: 'company'` on MongoDB (ADR-0120 D1 and D4, the notes of 2026-12-27).
//
// Two suites, as in `mongodb-unique-null-distinct.test.ts`: the DDL and the log
// lines against a fake `Db` that keeps an index catalog, on every lane, and the
// same rules against a real server, opt-in
// (`OS_TEST_MONGODB_MEMORY_SERVER_ENABLED=1`, #5517). Only the second proves
// that MongoDB folds the records without a company into one group.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { syncCollectionSchema } from './mongodb-schema.js';
import { MongoDBDriver } from './mongodb-driver.js';
import { createTestMongod } from './test-mongod.js';

const CO = 'owning_company_id';
const COMPANY = 'idx_owning_company_id_code_unique';
const LISTED = 'idx_code_unique';

const invoice = (scope: unknown, indexes?: unknown[], company = true): any => ({
  name: 'invoice',
  fields: {
    ...(company ? { [CO]: { type: 'text' } } : {}),
    code: { type: 'text', ...(scope === undefined ? {} : { unique: scope }) },
  },
  ...(indexes ? { indexes } : {}),
});
const named = (unique: unknown) => invoice(undefined, [{ name: 'uq_invoice_code', fields: ['code'], unique }]);
const listing = (unique: unknown) => invoice(undefined, [{ fields: [CO, 'code'], unique }]);

const logs = () => {
  const lines = { warn: [] as string[], error: [] as string[] };
  return { lines, logger: { warn: (m: string) => void lines.warn.push(m), error: (m: string) => void lines.error.push(m) } as any };
};

/**
 * A `Db` whose index catalog behaves as the server's does for this driver: an
 * equal index is a no-op, another definition under a taken name answers 86, and
 * `fail` names the indexes whose build the server refuses.
 */
function fakeDb(fail: Record<string, { code: number; message: string }> = {}) {
  const catalog = new Map<string, any>([['_id_', { name: '_id_', key: { _id: 1 } }]]);
  const ops: string[] = [];
  const db = {
    listCollections: () => ({ toArray: async () => [{ name: 'invoice' }] }),
    createCollection: async () => {},
    collection: () => ({
      createIndex: async (key: Record<string, unknown>, options: any) => {
        const next = { key, ...options };
        const now = catalog.get(options.name);
        if (now && JSON.stringify(sorted(now)) === JSON.stringify(sorted(next))) return;
        if (now) throw Object.assign(new Error('same name, another index'), { code: 86, codeName: 'IndexKeySpecsConflict' });
        const refusal = fail[options.name];
        if (refusal) throw Object.assign(new Error(refusal.message), { code: refusal.code });
        ops.push(`create ${options.name}`);
        catalog.set(options.name, next);
      },
      indexes: async () => [...catalog.values()],
      dropIndex: async (name: string) => {
        ops.push(`drop ${name}`);
        catalog.delete(name);
      },
    }),
  } as unknown as Db;
  return { db, catalog, ops };
}
/** An index document with its options in one order; the key keeps its own, which is part of its meaning. */
const sorted = (i: Record<string, unknown>) => Object.entries(i).sort(([a], [b]) => (a < b ? -1 : 1));

const uniques = (catalog: Map<string, any>) =>
  Object.fromEntries([...catalog.values()].filter((i) => i.unique && i.name !== 'idx_id_unique').map((i) => [i.name, [Object.keys(i.key), Object.keys(i.partialFilterExpression ?? {})]]));

describe("unique: 'company' index DDL (fake Db, runs on every lane)", () => {
  const sync = async (f: ReturnType<typeof fakeDb>, schema: any) => {
    const { lines, logger } = logs();
    await syncCollectionSchema(f.db, 'invoice', schema, { logger } as any);
    return lines;
  };

  it.each([
    ['a field', invoice('company')],
    ['a declared index', invoice(undefined, [{ fields: ['code'], unique: 'company' }])],
    ['a declared index listing the company', listing('company')],
  ])('%s: the company is a key part, and is not in the filter that exempts empty values', async (_, schema) => {
    const f = fakeDb();
    const lines = await sync(f, schema);
    expect(uniques(f.catalog)).toEqual({ [COMPANY]: [[CO, 'code'], ['code']] });
    expect(lines).toEqual({ warn: [], error: [] });
    const before = f.ops.length;
    await sync(f, schema);
    expect(f.ops).toHaveLength(before); // a second start changes nothing
  });

  it.each([true, 'organization', 'global'])('%s builds the index it built before, and nothing else', async (unique) => {
    for (const schema of [invoice(unique), invoice(undefined, [{ fields: ['code'], unique }])]) {
      const f = fakeDb();
      const lines = await sync(f, schema);
      expect(uniques(f.catalog)).toEqual({ [LISTED]: [['code'], ['code']] });
      const before = [...f.ops];
      await sync(f, schema);
      expect(f.ops).toEqual(before);
      expect(lines).toEqual({ warn: [], error: [] });
    }
  });

  it.each([true, 'organization', 'global'])('%s to company: the new index first, then the old one goes, with one line', async (from) => {
    const f = fakeDb();
    await sync(f, invoice(from));
    f.ops.length = 0;
    const lines = await sync(f, invoice('company'));
    expect(f.ops).toEqual([`create ${COMPANY}`, `drop ${LISTED}`]);
    expect(lines.error).toEqual([]);
    expect(lines.warn).toHaveLength(1);
    expect(lines.warn[0]).toMatch(/retired unique index 'idx_code_unique'.*one holder per company/);
  });

  it('an unnamed unique that gets a name in the same edit: the old index goes both ways', async () => {
    const f = fakeDb();
    await sync(f, invoice(undefined, [{ fields: ['code'], unique: 'global' }]));
    f.ops.length = 0;
    const lines = await sync(f, named('company'));
    expect(f.ops).toEqual(['create uq_invoice_code', `drop ${LISTED}`]);
    expect(lines.warn).toHaveLength(1);

    const back = fakeDb();
    await sync(back, invoice('company'));
    back.ops.length = 0;
    const said = await sync(back, named('global'));
    expect(back.ops).toEqual(['create uq_invoice_code', `drop ${COMPANY}`]);
    expect(said.warn).toHaveLength(1);
  });

  it('a wider unique under a name an author gave is not dropped, and a line says it still refuses', async () => {
    const f = fakeDb();
    await sync(f, named('organization'));
    f.ops.length = 0;
    for (const _start of [1, 2]) {
      const lines = await sync(f, invoice('company'));
      expect(lines.error).toEqual([]);
      expect(lines.warn).toHaveLength(1);
      expect(lines.warn[0]).toMatch(/unique index 'uq_invoice_code' on \(code\) is no longer declared and still refuses a value two companies share/);
      expect(lines.warn[0]).toContain('db.invoice.dropIndex("uq_invoice_code")');
    }
    expect(f.ops).not.toContain('drop uq_invoice_code');
  });

  it('stored duplicates: the old index stays, and the error line says so and how to find them', async () => {
    const f = fakeDb({ [COMPANY]: { code: 11000, message: 'E11000 duplicate key error' } });
    await sync(f, invoice(true));
    f.ops.length = 0;
    const lines = await sync(f, invoice('company'));
    expect(f.ops).toEqual([]);
    expect(uniques(f.catalog)).toEqual({ [LISTED]: [['code'], ['code']] });
    expect(lines.error).toHaveLength(1);
    expect(lines.error[0]).toMatch(/NOT built, so one holder per company is NOT enforced\. Existing documents violate it/);
    expect(lines.error[0]).toMatch(/db\.invoice\.aggregate\(/);
    expect(lines.error[0]).toMatch(/an earlier scope of this declaration built stays in place/);
  });

  it('any other refusal is said too, and does not stop the start', async () => {
    const f = fakeDb({ [COMPANY]: { code: 13, message: 'not authorized' } });
    const lines = await sync(f, invoice('company'));
    expect(lines.error[0]).toMatch(/NOT enforced.*Fix the cause the server gave/);
  });

  it('back to the wider scope: the wider index first, then the company one goes', async () => {
    const f = fakeDb();
    await sync(f, invoice('company'));
    f.ops.length = 0;
    const lines = await sync(f, invoice(true));
    expect(f.ops).toEqual([`create ${LISTED}`, `drop ${COMPANY}`]);
    expect(lines.warn[0]).toMatch(/retired unique-per-company index/);
  });

  it('back to the wider scope over records of two companies: refused as any declared unique, and the company index stays', async () => {
    const f = fakeDb({ [LISTED]: { code: 11000, message: 'E11000 duplicate key error' } });
    await sync(f, invoice('company'));
    await expect(sync(f, invoice(true))).rejects.toMatchObject({ code: 11000 });
    expect(uniques(f.catalog)).toEqual({ [COMPANY]: [[CO, 'code'], ['code']] });
  });

  it.each([
    ['an index the author named', named, 'uq_invoice_code'],
    ['an index that lists the company column', listing, COMPANY],
  ])('%s keeps its name, so neither direction drops it, and each says what is enforced', async (_, schema, name) => {
    const there = fakeDb();
    await sync(there, schema('organization'));
    const old = uniques(there.catalog);
    there.ops.length = 0;
    expect((await sync(there, schema('company'))).error.join()).toMatch(/NOT enforced.*it is what is enforced until it is gone.*dropIndex/s);
    expect(there.ops).toEqual([]);
    expect(uniques(there.catalog)).toEqual(old);

    const back = fakeDb();
    await sync(back, schema('company'));
    back.ops.length = 0;
    expect((await sync(back, schema('organization'))).error.join()).toMatch(
      new RegExp(`'${name}' .*was NOT built: an earlier declaration's unique-per-company index.*is what is enforced`),
    );
    expect(back.ops).toEqual([]);
  });

  it('without a company column nothing is built in its place, and the log says so', async () => {
    const f = fakeDb();
    const lines = await sync(f, invoice('company', undefined, false));
    expect(uniques(f.catalog)).toEqual({});
    expect(lines.error[0]).toMatch(/NOT enforced\. The object has no 'owning_company_id' column/);
  });
});

// ---------------------------------------------------------------------------
// Against a real mongod (opt-in, #5517)
// ---------------------------------------------------------------------------

const sharedMongod: MongoMemoryServer | undefined = await createTestMongod("MongoDB unique: 'company'");

describe("an object that declares unique: 'company' is not served on MongoDB until a real server has run the index", () => {
  const driver = () => new MongoDBDriver({ url: 'mongodb://127.0.0.1:1/none' } as any);

  it.each([
    ['a field', invoice('company'), 'invoice (code)'],
    ['a declared index', invoice(undefined, [{ fields: ['year', 'code'], unique: 'company' }]), 'invoice (year, code)'],
  ])('%s: its sync is refused before the database is asked, on both doors', async (_, schema, named) => {
    for (const run of [
      () => driver().syncSchema('invoice', schema),
      () => driver().syncSchemasBatch([{ object: 'invoice', schema }]),
    ]) {
      await expect(run()).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining(named) });
    }
  });

  /** The platform started over the driver and a stand-in database: `asked` holds every collection it opened. */
  const start = async (packages: any[], options: { skipSchemaSync?: boolean } = {}) => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const mongo = driver();
    const asked: string[] = [];
    const db = {
      listCollections: () => ({ toArray: async () => [] }),
      createCollection: async (name: string) => void asked.push(name),
      collection: (name: string) => (asked.push(name), {
        createIndex: async () => {},
        indexes: async () => [],
        insertOne: async () => ({ acknowledged: true }),
        findOne: async () => null,
        find: () => ({ toArray: async () => [] }),
      }),
    };
    vi.spyOn(mongo, 'connect').mockImplementation(async () => void ((mongo as any).db = db));
    vi.spyOn(mongo, 'disconnect').mockResolvedValue(undefined);
    const said = [vi.spyOn((kernel as any).logger, 'error'), vi.spyOn((mongo as any).logger, 'error').mockImplementation(() => {})];
    await kernel.use({ name: 'mongo', type: 'driver', version: '1.0.0', init: async (ctx: any) => ctx.registerService('driver.mongo', mongo) } as any);
    await kernel.use({
      name: 'apps', type: 'app', version: '1.0.0',
      init: async (ctx: any) => packages.forEach((p) => ctx.registerService(`app.${p.id}`, { version: '1.0.0', ...p })),
    } as any);
    await kernel.use(new ObjectQLPlugin(options));
    await kernel.bootstrap();
    /** The error lines of the start, each with the text of the error it carries. */
    const errors = () => said.flatMap((spy) => spy.mock.calls.map(([message, error]: any[]) => `${message} ${error?.message ?? ''}`));
    return { kernel, mongo, asked, errors, engine: kernel.getService<ObjectQL>('objectql') };
  };
  const system = { context: { isSystem: true, positions: [], permissions: [] } };
  const refusal = { code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining('invoice (code)') };
  const plain = (unique: unknown) => ({ ...invoice(unique, undefined, false), label: 'Invoice' });
  const receipt = { name: 'receipt', label: 'Receipt', fields: { code: { type: 'text', unique: 'organization' } } };

  it.each([
    ['a start that syncs', {}],
    ['a start without a schema sync', { skipSchemaSync: true }],
  ])('%s names the object at error and goes on: each read and write of it is refused, the object beside it is served', async (_, options) => {
    const { kernel, mongo, asked, errors, engine } = await start([{ id: 'com.test.t', name: 't', namespace: 't', objects: [plain('company'), receipt] }], options);
    try {
      expect(errors()).toContainEqual(expect.stringContaining("unique: 'company' is not supported on MongoDB yet: invoice (code)"));
      for (const run of [
        () => engine.insert('invoice', { code: 'INV-0001' }, system),
        () => engine.insert('invoice', [{ code: 'INV-0001' }, { code: 'INV-0002' }], system),
        () => engine.find('invoice', system),
        () => mongo.find('invoice', { limit: 0 }),
        () => mongo.findOne('invoice', { limit: 0 }),
        () => engine.update('invoice', { id: 'i1', code: 'INV-0001' }, system),
        () => engine.delete('invoice', { where: { id: 'i1' }, ...system }),
      ]) await expect(run()).rejects.toMatchObject(refusal);
      expect(asked).not.toContain('invoice'); // no collection, no index, no record
      expect(await engine.insert('receipt', { code: 'R-1' }, system)).toMatchObject({ code: 'R-1' });

      // The install door goes through the engine's own sync, which logs and goes on as well.
      await engine.syncSchemas();
      await expect(engine.find('invoice', system)).rejects.toMatchObject(refusal);

      // Declared with a scope this driver enforces, it is served again.
      await mongo.syncSchema('invoice', invoice('organization'));
      expect(await engine.insert('invoice', { code: 'INV-0001' }, system)).toMatchObject({ code: 'INV-0001' });
    } finally {
      await kernel.shutdown();
    }
  });

  it('an extension that declares it takes the object it extends out of service, its package enabled or not', async () => {
    const { kernel, engine } = await start([
      { id: 'com.test.t', name: 't', namespace: 't', objects: [plain(undefined), receipt] },
      { id: 'com.test.more', name: 'more', namespace: 'more', objectExtensions: [{ extend: 'invoice', indexes: [{ fields: ['code'], unique: 'company' }] }] },
    ]);
    try {
      await expect(engine.find('invoice', system)).rejects.toMatchObject(refusal);
      (engine as any).registry.disablePackage('com.test.more');
      await engine.syncSchemas();
      await expect(engine.find('invoice', system)).rejects.toMatchObject(refusal);
      expect(await engine.insert('receipt', { code: 'R-1' }, system)).toMatchObject({ code: 'R-1' });
    } finally {
      await kernel.shutdown();
    }
  });

  it('is kept when another refusal of the same sync comes first', async () => {
    const mongo = driver();
    await expect(mongo.syncSchema('invoice', { ...plain('company'), tenancy: { enabled: true } })).rejects.toThrow();
    await expect(mongo.find('invoice', {})).rejects.toMatchObject(refusal);
  });
});

describe.skipIf(!sharedMongod)("unique: 'company' against a real mongod", () => {
  const mongod = sharedMongod as MongoMemoryServer;
  let driver: MongoDBDriver;

  beforeAll(async () => {
    driver = new MongoDBDriver({ url: mongod.getUri(), database: 'company_unique' });
    await driver.connect();
  }, 90_000);
  afterAll(async () => {
    if (driver) await driver.disconnect();
    if (mongod) await mongod.stop();
  });
  beforeEach(async () => {
    const db = driver.getDb();
    for (const col of await db.listCollections().toArray()) await db.dropCollection(col.name);
  });

  const sync = async (schema: any) => {
    const { lines, logger } = logs();
    await syncCollectionSchema(driver.getDb(), 'invoice', schema, { logger } as any);
    return lines;
  };
  const uniqueNames = async () =>
    (await driver.getDb().collection('invoice').indexes()).filter((i) => i.unique && i.name !== 'idx_id_unique').map((i) => i.name).sort();
  const accepted = async (company: string | null, code: string | null) =>
    expect(await driver.create('invoice', { [CO]: company, code })).toBeTruthy();
  const refused = async (company: string | null, code: string) =>
    await expect(driver.create('invoice', { [CO]: company, code })).rejects.toMatchObject({ code: 11000 });

  it.each([
    ['a field', invoice('company')],
    ['a declared index', invoice(undefined, [{ fields: ['code'], unique: 'company' }])],
    ['a declared index listing the company', listing('company')],
  ])('%s: one holder per company, one among the records without a company', async (_, schema) => {
    expect((await sync(schema)).error).toEqual([]);
    await accepted('bu_north', 'INV-001');
    await accepted('bu_south', 'INV-001');
    await refused('bu_north', 'INV-001');
    await accepted('bu_south_branch', 'INV-001');
    await accepted(null, 'INV-001');
    await refused(null, 'INV-001');
    await expect(driver.create('invoice', { code: 'INV-001' })).rejects.toMatchObject({ code: 11000 }); // missing is empty
    await accepted('bu_north', null);
    await accepted('bu_north', null);
  });

  it.each([true, 'organization', 'global'])('%s to company over stored records, and back', async (scope) => {
    await sync(invoice(scope));
    await accepted('bu_north', 'INV-001');
    await refused('bu_south', 'INV-001');
    const there = await sync(invoice('company'));
    expect([there.error, await uniqueNames()]).toEqual([[], [COMPANY]]);
    await accepted('bu_south', 'INV-001');
    await expect(sync(invoice(scope))).rejects.toMatchObject({ code: 11000 });
    expect(await uniqueNames()).toEqual([COMPANY]);
    await driver.getDb().collection('invoice').deleteOne({ [CO]: 'bu_south' });
    await sync(invoice(scope));
    expect(await uniqueNames()).toEqual([LISTED]);
  });

  it('stored duplicates: nothing is dropped, the line says so, and its query finds them', async () => {
    await sync(invoice(undefined));
    await accepted(null, 'INV-001');
    await accepted(null, 'INV-001');
    const { error } = await sync(invoice('company'));
    expect(await uniqueNames()).toEqual([]);
    expect(error[0]).toMatch(/NOT enforced\. Existing documents violate it/);
    const pipeline = JSON.parse(/aggregate\((\[.*\])\)/.exec(error[0]!)![1]!);
    const groups = await driver.getDb().collection('invoice').aggregate(pipeline).toArray();
    expect(groups).toEqual([{ _id: { [CO]: null, code: 'INV-001' }, documents: 2 }]);
  });

  it.each([
    ['an index the author named', named],
    ['an index that lists the company column', listing],
  ])('%s: neither direction drops it, and each says what is enforced', async (_, schema) => {
    await sync(schema('organization'));
    expect((await sync(schema('company'))).error.join()).toMatch(/NOT enforced/);
    const col = driver.getDb().collection('invoice');
    for (const n of await uniqueNames()) await col.dropIndex(n as string);
    expect((await sync(schema('company'))).error).toEqual([]);
    expect((await sync(schema('organization'))).error.join()).toMatch(/is what is enforced/);
  });
});
