// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47113] The dry run of an import refuses the rows the import refuses for a
 * unique key, with the same code, field and sentence. Through the real
 * `POST /data/:object/import` route over better-sqlite3.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const text = (name: string, label: string, extra: object = {}) => ({ name, type: 'text' as const, label, ...extra });

const PRICE = {
  name: 'price_47113', label: 'Price', tenancy: { enabled: false },
  fields: {
    code: text('code', 'Code', { unique: 'global' }),
    product: text('product', 'Product'), region: text('region', 'Region'), year: text('year', 'Year'),
    amount: { name: 'amount', type: 'number' as const, label: 'Amount' },
  },
  indexes: [{ fields: ['product', 'region', 'year'], unique: 'global' }],
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot() {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(PRICE as any);
  await engine.syncSchemas();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import') as any;
  const importInto = async (rows: object[], dryRun: boolean) => {
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route.handler({ params: { object: PRICE.name }, body: { format: 'json', rows, dryRun }, headers: {}, query: {} } as any, res);
    return res._json;
  };
  const stored = async () => (await engine.find(PRICE.name, { context: { isSystem: true, positions: [], permissions: [] } })).length;
  await engine.insert(PRICE.name, [1, 2, 3, 4].map((n) => ({ code: `C${n}`, product: `P${n}`, region: 'North', year: '2026' })), { context: { isSystem: true, positions: [], permissions: [] } });
  return { importInto, stored };
}

const refusals = (answer: any) => answer.results.filter((r: any) => !r.ok).map(({ row, code, field, error }: any) => ({ row, code, field, error }));

describe('[#47113] the dry run of an import and a unique index', () => {
  it('four of five rows are stored already: the dry run refuses them as the import does', async () => {
    const { importInto, stored } = await boot();
    const rows = [1, 2, 3, 4, 5].map((n) => ({ code: `N${n}`, product: `P${n}`, region: 'North', year: '2026', amount: 10 }));
    const dry = await importInto(rows, true);
    expect(dry).toMatchObject({ total: 5, ok: 1, errors: 4 });
    expect(await stored()).toBe(4);
    const real = await importInto(rows, false);
    expect(real).toMatchObject({ total: 5, ok: 1, errors: 4 });
    expect(refusals(dry)).toEqual(refusals(real));
    expect(refusals(dry)[0]).toMatchObject({ row: 1, code: 'UNIQUE_VIOLATION' });
  });

  it('a unique field, and two rows of the file with one value', async () => {
    const { importInto } = await boot();
    const rows = [{ code: 'C1' }, { code: 'X' }, { code: 'X' }, { amount: 1 }, { amount: 2 }];
    const dry = await importInto(rows, true);
    const real = await importInto(rows, false);
    const told = (answer: any) => refusals(answer).map(({ row, code, field }: any) => [row, code, field]);
    expect(told(dry)).toEqual([[1, 'UNIQUE_VIOLATION', 'code'], [3, 'UNIQUE_VIOLATION', 'code']]);
    expect(told(real)).toEqual(told(dry));
    expect(refusals(dry)[0].error).toBe(refusals(real)[0].error);
  });
});

/** The databases of the cases below: each words the refusal of its unique index in its own way. CI sets both addresses. */
const CELLS: ReadonlyArray<[string, Record<string, unknown> | null]> = [
  ['sqlite', { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }],
  ['live postgres', process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null],
  ['live mysql', process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null],
];
const CO = 'owning_company_id';
const SYSTEM = { context: { isSystem: true, positions: [], permissions: [] } };

for (const [cell, config] of CELLS) {
  describe.skipIf(!config)(`[#47218, #47219] the dry run and the import refuse the same row, naming the same field: ${cell}`, () => {
    const live: Array<{ engine: ObjectQL; drop: () => Promise<void> }> = [];
    afterEach(async () => {
      for (const { engine, drop } of live.splice(0)) { await drop(); await engine.destroy(); }
    });

    async function bootBills(unique: { field?: unknown; indexes?: unknown[] }) {
      // Long enough for the driver to cut the name of an index over two fields.
      const name = 'rest_bill_47219';
      const engine = new ObjectQL();
      const driver = new SqlDriver(config as any);
      engine.registerDriver(driver, true);
      await engine.init();
      const drop = async () => { await (driver as any).knex.schema.dropTableIfExists(name); };
      await drop();
      live.push({ engine, drop });
      engine.registry.registerObject({
        name, label: 'Bill',
        fields: {
          code: text('code', 'Code', { maxLength: 40, ...(unique.field === undefined ? {} : { unique: unique.field }) }),
          series: text('series', 'Series', { maxLength: 40 }),
          title: text('title', 'Title', { maxLength: 40 }),
          follows: { name: 'follows', type: 'lookup' as const, label: 'Follows', reference: name },
        },
        ...(unique.indexes ? { indexes: unique.indexes } : {}),
      } as any);
      for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any);
      await installDefaultOrganization(engine as any);
      const protocol = new ObjectStackProtocolImplementation(engine as any);
      const noop = () => {};
      const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
      const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
      (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', tenantId: DEFAULT_ORGANIZATION_ID });
      rest.registerRoutes();
      const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import') as any;
      await engine.insert(name, [{ id: 'bill_1', code: 'C1', series: 'S', title: 'one' }, { id: 'bill_2', code: 'C2', series: 'S', title: 'two' }], SYSTEM as any);
      const importInto = async (body: object) => {
        const res: any = {
          write: () => true, end: noop, header: () => res,
          status: (code: number) => { res._status = code; return res; },
          json: (json: any) => { res._json = json; return res; },
        };
        await route.handler({ params: { object: name }, body: { format: 'json', ...body }, headers: {}, query: {} } as any, res);
        return res._json;
      };
      /** The dry run, then the import, of one file. */
      return async (body: object) => [await importInto({ ...body, dryRun: true }), await importInto({ ...body, dryRun: false })];
    }

    it.each<[string, { field?: unknown; indexes?: unknown[] }, string | undefined]>([
      ['a field that is unique in its company', { field: 'company' }, 'code'],
      ['an index of one field', { indexes: [{ fields: ['code'], unique: 'company' }] }, 'code'],
      ['an index the author named', { indexes: [{ name: 'bill_code_once', fields: ['code'], unique: 'company' }] }, 'code'],
      ['an index that lists the company', { indexes: [{ fields: ['code', CO], unique: 'company' }] }, 'code'],
      ['an index of two fields', { indexes: [{ fields: ['series', 'code'], unique: 'company' }] }, undefined],
    ])('a taken value of %s', async (_, unique, field) => {
      const run = await bootBills(unique);
      const [dry, real] = await run({ rows: [{ code: 'C1', series: 'S' }, { code: 'N', series: 'S' }] });
      expect(refusals(dry)).toEqual([expect.objectContaining({ row: 1, code: 'UNIQUE_VIOLATION', field })]);
      expect(refusals(real)).toEqual(refusals(dry));
    });

    /** Row 1 creates a record with Z, the last row updates a stored one to Z. */
    const bothWantZ = (...between: object[]) => ({
      writeMode: 'upsert', matchFields: ['title'], rows: [{ title: 'new', code: 'Z' }, ...between],
    });
    it.each<[string, object[], string[]]>([
      // The import writes the record of row 1 to look for the name once more, so the update comes second.
      ['after a row whose name finds nothing', [{ title: 'other', code: 'Y', follows: 'nobody' }, { title: 'one', code: 'Z' }], ['created', 'reference_not_found', 'UNIQUE_VIOLATION']],
      ['in a row that names a record by its number', [{ title: 'one', code: 'Z', follows: 'C2' }], ['created', 'UNIQUE_VIOLATION']],
      // Nothing is looked for twice, so the import writes the update first, as before.
      ['in a row that names a record by its id', [{ title: 'one', code: 'Z', follows: 'bill_2' }], ['UNIQUE_VIOLATION', 'updated']],
      ['with no name between them', [{ title: 'one', code: 'Z' }], ['UNIQUE_VIOLATION', 'updated']],
    ])('a create and a later update want one value, %s', async (_, between, answers) => {
      const run = await bootBills({ field: 'company' });
      const [dry, real] = await run(bothWantZ(...between));
      const said = (answer: any) => answer.results.map((r: any) => r.code ?? r.action);
      expect(said(real)).toEqual(answers);
      expect(said(dry)).toEqual(answers);
    });
  });
}
