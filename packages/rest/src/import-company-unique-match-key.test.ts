// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44091, ADR-0120, note of 2026-12-27 under D1] `unique: 'company'` does not
 * identify one record: each company may hold the value once. An update or upsert
 * import whose key is such a field, or exactly such an index, therefore finds the
 * record of the row's own company, on the dry run and the commit alike; a file of
 * one company never rewrites the record of another. A key that names the company,
 * or anything else beside the number, matches by what it names, and so does every
 * key where the scope is a wider one.
 *
 * Which company a row gets is `packages/qa/dogfood/test/import-match-in-company-44091.dogfood.test.ts`.
 *
 * Through the real `POST /data/:object/import` route over better-sqlite3.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const CO = 'owning_company_id';
const text = (name: string, extra: object = {}) => ({ name, type: 'text' as const, label: name, ...extra });

/** What an import cell needs of a business unit: a name to find it by. */
const UNIT = {
  name: 'sys_business_unit', label: 'Business Unit', systemFields: false,
  fields: { id: text('id', { primaryKey: true }), name: text('name') },
};

const bill = (unique: unknown, indexes?: unknown[]) => ({
  name: 'bill_44085', label: 'Bill', tenancy: { enabled: false },
  fields: {
    code: text('code', unique === undefined ? {} : { unique }),
    series: text('series'),
    title: text('title'),
  },
  ...(indexes ? { indexes } : {}),
});

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(object: ReturnType<typeof bill>) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [UNIT, object]) engine.registry.registerObject(o as any);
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
  // Two companies' bills, stored below the engine: which company a create gets is not this test's subject.
  for (const [id, company, code] of [['a1', 'co_a', 'B-1'], ['b2', 'co_b', 'B-2']]) {
    await driver.create(object.name, { id, [CO]: company, code, series: 'S', title: 'old' });
  }
  await driver.create(UNIT.name, { id: 'co_a', name: 'North' });
  await driver.create(UNIT.name, { id: 'co_b', name: 'South' });
  const importInto = async (body: Record<string, unknown>) => {
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route.handler({ params: { object: object.name }, body: { format: 'json', ...body } } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const titles = async () =>
    Object.fromEntries((await engine.find(object.name, {})).map((r: any) => [r.id, r.title]));
  const store = (id: string, company: string | null, code: string) =>
    driver.create(object.name, { id, [CO]: company, code, title: 'more' });
  return { importInto, titles, store };
}

const rows = [{ code: 'B-1', series: 'S', title: 'new' }];

describe("an import by a key that is unique: 'company'", () => {
  it.each([
    ['a field', bill('company'), ['code']],
    ['an index', bill(undefined, [{ fields: ['series', 'code'], unique: 'company' }]), ['code', 'series']],
    ['one of ordered key sets', bill('company'), [['title'], ['code']]],
  ])('%s: a row finds the record of its own company, on the dry run and the commit', async (_, object, matchFields) => {
    const { importInto, titles } = await boot(object);
    const own = [CO, 'code', 'series', ...(Array.isArray(matchFields[0]) ? [] : ['title'])];
    const file = [
      { [CO]: 'North', code: 'B-1', series: 'S', title: 'new' },
      // B-1 is North's and B-2 South's: no record of the row's company, and none without a company.
      { [CO]: 'South', code: 'B-1', series: 'S', title: 'new' },
      { code: 'B-2', series: 'S', title: 'new' },
    ].map((row) => Object.fromEntries(Object.entries(row).filter(([f]) => own.includes(f))));
    for (const dryRun of [true, false]) {
      const res = await importInto({ writeMode: 'update', matchFields, dryRun, rows: file });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.results.map((r: any) => r.action)).toEqual(['updated', 'skipped', 'skipped']);
    }
    expect(await titles()).toEqual({ a1: own.includes('title') ? 'new' : 'old', b2: 'old' });
  });

  it('a key that names the company too updates the record of that company, and leaves the other one', async () => {
    const { importInto, titles } = await boot(bill('company'));
    const res = await importInto({
      writeMode: 'update', matchFields: [CO, 'code'],
      rows: [{ [CO]: 'North', code: 'B-1', title: 'new' }, { [CO]: 'North', code: 'B-2', title: 'new' }],
    });
    expect(res.status).toBe(200);
    expect(await titles()).toEqual({ a1: 'new', b2: 'old' });
  });

  it.each([
    ['the organization scope', bill('organization'), ['code']],
    ['no scope', bill(undefined), ['code']],
    ['a wider index on the same field', bill('company', [{ fields: ['code'], unique: 'organization' }]), ['code']],
    ['another field beside the number', bill('company'), ['code', 'series']],
  ])('%s is taken as before', async (_, object, matchFields) => {
    const { importInto, titles } = await boot(object);
    const res = await importInto({ writeMode: 'update', matchFields, rows });
    expect(res.status).toBe(200);
    expect(await titles()).toEqual({ a1: 'new', b2: 'old' });
  });

  it('the table these imports meet: each company holds a number once, and so do the records without a company', async () => {
    const { store } = await boot(bill('company'));
    await store('b1', 'co_b', 'B-1');
    await store('n1', null, 'B-1');
    for (const company of ['co_a', 'co_b', null]) {
      await expect(store(`again_${company}`, company, 'B-1')).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT_UNIQUE' });
    }
  });

  it('an insert import matches nothing', async () => {
    const { importInto, titles } = await boot(bill('company'));
    const res = await importInto({ writeMode: 'insert', rows: [{ code: 'B-3', title: 'new' }] });
    expect(res.status).toBe(200);
    expect(Object.keys(await titles())).toHaveLength(3);
  });
});
