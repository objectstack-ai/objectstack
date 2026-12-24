// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44677] A required address with no filled part is refused at the doors that
 * write records: create, update, and an import that maps cells to the parts of
 * the address. Real routes over a real engine and sqlite in memory; each door
 * also takes an address with one filled part.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'delivery_44677';
const DELIVERY = {
  name: OBJECT, label: 'Delivery', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    ship_to: { name: 'ship_to', type: 'address' as const, label: 'Ship to', required: true },
  },
};
const MAPPING = {
  name: 'delivery_44677_import', label: 'Deliveries', sourceFormat: 'csv', targetObject: OBJECT,
  fieldMapping: [
    { source: 'ID', target: 'id', transform: 'none' },
    { source: 'Street', target: 'ship_to.street', transform: 'none' },
    { source: 'City', target: 'ship_to.city', transform: 'none' },
  ],
  mode: 'insert',
};
const NO_FILLED_PART: Array<[string, Record<string, unknown>]> = [
  ['{}', {}],
  ['blank parts', { street: '', city: '', state: '', postalCode: '', country: '' }],
  ['parts of spaces', { street: '  ' }],
];

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

let engine: any;
let rest: any;

async function call(method: string, path: string, params: Record<string, string>, body: unknown) {
  const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
  expect(route, `${method} ${path}`).toBeDefined();
  const res = makeRes();
  await route.handler({ params: { object: OBJECT, ...params }, body } as any, res);
  return res;
}
const create = (body: unknown) => call('POST', '/api/v1/data/:object', {}, body);
const update = (id: string, body: unknown) => call('PATCH', '/api/v1/data/:object/:id', { id }, body);
const importCsv = (csv: string, dryRun: boolean) =>
  call('POST', '/api/v1/data/:object/import', {}, { format: 'csv', csv, mappingName: MAPPING.name, dryRun });
const stored = (id: string) => engine.findOne(OBJECT, { where: { id } });

function expectRequiredRefusal(res: any) {
  expect(res._status).toBe(400);
  expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED', object: OBJECT });
  expect(res._json.fields).toHaveLength(1);
  expect(res._json.fields[0]).toMatchObject({ field: 'ship_to', code: 'required' });
}

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  engine.registry.registerObject(DELIVERY as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  if (!engine.registry.getObject(SysMetadataObject.name)) engine.registry.registerObject(SysMetadataObject as any);
  engine.registry.registerItem('mapping', MAPPING as any, 'name');
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any);
  rest.resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
});
afterAll(async () => { await engine?.destroy(); });

describe('[#44677] a required address with no filled part', () => {
  it.each(NO_FILLED_PART)('create refuses %s and stores nothing', async (_label, ship_to) => {
    expectRequiredRefusal(await create({ id: 'refused', ship_to }));
    expect(await stored('refused')).toBeNull();
  });

  it.each(NO_FILLED_PART)('update refuses %s and keeps the stored address', async (label, ship_to) => {
    const id = `kept ${label}`;
    expect((await create({ id, ship_to: { street: '', city: 'Oslo' } }))._status).toBe(201);
    expectRequiredRefusal(await update(id, { ship_to }));
    expect((await stored(id)).ship_to).toEqual({ street: '', city: 'Oslo' });
  });

  it.each([['the dry run', true], ['the import', false]])('%s refuses only the row whose address cells are blank', async (_label, dryRun) => {
    const res = await importCsv('ID,Street,City\ni1,1 Main St,\ni2,, ', dryRun);
    expect(res._json).toMatchObject({ total: 2, ok: 1, errors: 1 });
    expect(res._json.results.find((r: any) => r.row === 2)).toMatchObject({ ok: false, field: 'ship_to' });
    expect((await stored('i1'))?.ship_to).toEqual(dryRun ? undefined : { street: '1 Main St' });
    expect(await stored('i2')).toBeNull();
  });
});
