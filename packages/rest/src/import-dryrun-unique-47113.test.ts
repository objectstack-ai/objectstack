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
