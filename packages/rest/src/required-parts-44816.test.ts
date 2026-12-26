// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `requiredParts` at the doors that write records: create, update, an import
 * that maps cells to the parts of the address, and the anonymous public form.
 * Real routes over a real engine and sqlite in memory. `ship_to` is required
 * and `bill_to` is not; both list the same parts.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PARTS = ['street', 'city'];
const OBJECT = 'delivery_44816';
const DELIVERY = {
  name: OBJECT, label: 'Delivery', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    note: { name: 'note', type: 'text' as const },
    ship_to: { name: 'ship_to', type: 'address' as const, label: 'Ship to', required: true, requiredParts: PARTS },
    bill_to: { name: 'bill_to', type: 'address' as const, label: 'Bill to', requiredParts: PARTS },
  },
};
const FORM = {
  name: 'delivery_44816_form', object: OBJECT, type: 'simple',
  sections: [{ name: 'main', fields: [{ field: 'ship_to' }, { field: 'bill_to' }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/delivery-44816' },
};
const MAPPING = {
  name: 'delivery_44816_import', label: 'Deliveries', sourceFormat: 'csv', targetObject: OBJECT,
  fieldMapping: [
    { source: 'ID', target: 'id', transform: 'none' },
    { source: 'Street', target: 'ship_to.street', transform: 'none' },
    { source: 'City', target: 'ship_to.city', transform: 'none' },
    { source: 'Bill Street', target: 'bill_to.street', transform: 'none' },
    { source: 'Bill City', target: 'bill_to.city', transform: 'none' },
  ],
  mode: 'insert',
};
const FULL = { street: '1 Main St', city: 'Oslo' };
/** Each lacks the city, and nothing else a listed part asks for. */
const CITY_MISSING: Array<[string, Record<string, unknown>]> = [
  ['the city absent', { street: '1 Main St' }],
  ['the city blank', { street: '1 Main St', city: ' ' }],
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
let driver: any;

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
const submitForm = (body: unknown) => call('POST', '/api/v1/forms/:slug/submit', { slug: 'delivery-44816' }, body);
const stored = (id: string) => engine.findOne(OBJECT, { where: { id } });

function expectCityRefusal(res: any, field: string, label: string) {
  expect(res._status).toBe(400);
  expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED' });
  expect(res._json.fields).toEqual([
    expect.objectContaining({ field, code: 'required', message: `${label} must include City`, constraint: { missingParts: ['city'] } }),
  ]);
}

beforeAll(async () => {
  engine = new ObjectQL();
  driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  });
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(DELIVERY as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  if (!engine.registry.getObject(SysMetadataObject.name)) engine.registry.registerObject(SysMetadataObject as any);
  engine.registry.registerItem('mapping', MAPPING as any, 'name');
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol: any = new ObjectStackProtocolImplementation(engine);
  const readItems = protocol.getMetaItems.bind(protocol);
  protocol.getMetaItems = async (request: any) =>
    request?.type === 'form' ? [FORM] : request?.type === 'view' ? [] : request?.type === 'object' ? [DELIVERY] : readItems(request);
  protocol.getMetaItemsPerPackage = async (request: any) => (request?.type === 'form' ? [FORM] : []);
  protocol.getUnreadableFormBodies = async () => [];
  protocol.getViewItemsWithStoredForms = async () => [];
  rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  rest.resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
});
afterAll(async () => { await engine?.destroy(); });

describe.each([['ship_to', 'Ship to'], ['bill_to', 'Bill to']])('an address with a listed part missing, in %s', (field, label) => {
  const record = (address: unknown) => ({ ship_to: FULL, [field]: address });

  it.each(CITY_MISSING)('create refuses %s, names it, and stores nothing', async (_label, address) => {
    expectCityRefusal(await create({ id: 'refused', ...record(address) }), field, label);
    expect(await stored('refused')).toBeNull();
  });

  it.each(CITY_MISSING)('update refuses %s and keeps the stored address', async (what, address) => {
    const id = `${field} ${what}`;
    expect((await create({ id, ...record(FULL) }))._status).toBe(201);
    expectCityRefusal(await update(id, { [field]: address }), field, label);
    expect((await stored(id))[field]).toEqual(FULL);
  });

  it.each(CITY_MISSING)('the public form refuses %s', async (_label, address) => {
    const rows = async () => (await engine.find(OBJECT, {})).length;
    const before = await rows();
    expectCityRefusal(await submitForm(record(address)), field, label);
    expect(await rows()).toBe(before);
    expect((await submitForm(record(FULL)))._status).toBe(201);
  });
});

describe('an import', () => {
  it.each([['the dry run', true], ['the import', false]])('%s refuses only the rows that fill an address in part', async (_label, dryRun) => {
    const res = await importCsv([
      'ID,Street,City,Bill Street,Bill City',
      'i1,1 Main St,Oslo,,',
      'i2,1 Main St,,,',
      'i3,1 Main St,Oslo,2 Side St,',
    ].join('\n'), dryRun);
    expect(res._json).toMatchObject({ total: 3, ok: 1, errors: 2 });
    const row = (n: number) => res._json.results.find((r: any) => r.row === n);
    expect(row(2)).toMatchObject({ ok: false, field: 'ship_to', error: expect.stringContaining('must include City') });
    expect(row(3)).toMatchObject({ ok: false, field: 'bill_to', error: expect.stringContaining('must include City') });
    expect((await stored('i1'))?.ship_to).toEqual(dryRun ? undefined : FULL);
    expect([await stored('i2'), await stored('i3')]).toEqual([null, null]);
  });
});

describe('an address with nothing filled in', () => {
  it.each([['null', null], ['{}', {}], ['blank parts', { street: '', city: '' }]])('%s is accepted where the field is not required', async (what, bill_to) => {
    expect((await create({ id: `empty ${what}`, ship_to: FULL, bill_to }))._status).toBe(201);
  });
});

describe('a record stored before its address had to carry the part', () => {
  it('takes an update that leaves the address out, and refuses one that sends the same address', async () => {
    const old = { street: '1 Main St' };
    // Below the engine's rules, as the row was written before they existed.
    await driver.create(OBJECT, { id: 'old', ship_to: old });
    expect((await update('old', { note: 'called' }))._json).not.toHaveProperty('code');
    expect(await stored('old')).toMatchObject({ note: 'called', ship_to: old });
    expectCityRefusal(await update('old', { ship_to: old }), 'ship_to', 'Ship to');
  });
});
