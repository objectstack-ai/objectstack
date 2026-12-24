// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44677] A required address with no filled part is refused at the doors that
 * write records: create, update, an import that maps cells to the parts of
 * the address, and the anonymous public form. Real routes over a real engine
 * and sqlite in memory; each door also takes an address with one filled part.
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
    bill_to: { name: 'bill_to', type: 'address' as const, label: 'Bill to' },
  },
};
/** The form requires `bill_to`; the object does not, so only the form's door can refuse it. */
const FORM = {
  name: 'delivery_44677_form', object: OBJECT, type: 'simple',
  sections: [{ name: 'main', fields: [{ field: 'ship_to' }, { field: 'bill_to', required: true }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/delivery-44677' },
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
const submitForm = (body: unknown) => call('POST', '/api/v1/forms/:slug/submit', { slug: 'delivery-44677' }, body);
const stored = (id: string) => engine.findOne(OBJECT, { where: { id } });

function expectRequiredRefusal(res: any, field = 'ship_to') {
  expect(res._status).toBe(400);
  expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED' });
  expect(res._json.fields).toHaveLength(1);
  expect(res._json.fields[0]).toMatchObject({ field, code: 'required' });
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

  it.each(NO_FILLED_PART)('the public form refuses %s in a field only the form requires', async (_label, bill_to) => {
    const rows = async () => (await engine.find(OBJECT, {})).length;
    const before = await rows();
    const ship_to = { city: 'Oslo' };
    expectRequiredRefusal(await submitForm({ ship_to, bill_to }), 'bill_to');
    expect(await rows()).toBe(before);
    const accepted = await submitForm({ ship_to, bill_to: { country: 'NO' } });
    expect(accepted._status).toBe(201);
    expect((await stored(accepted._json.id)).bill_to).toEqual({ country: 'NO' });
  });

  it.each([['the dry run', true], ['the import', false]])('%s refuses only the row whose address cells are blank', async (_label, dryRun) => {
    const res = await importCsv('ID,Street,City\ni1,1 Main St,\ni2,, ', dryRun);
    expect(res._json).toMatchObject({ total: 2, ok: 1, errors: 1 });
    expect(res._json.results.find((r: any) => r.row === 2)).toMatchObject({ ok: false, field: 'ship_to' });
    expect((await stored('i1'))?.ship_to).toEqual(dryRun ? undefined : { street: '1 Main St' });
    expect(await stored('i2')).toBeNull();
  });
});
