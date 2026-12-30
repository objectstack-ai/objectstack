// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42846] A colour that is not a hex colour, and a vector whose length is not
 * the field's declared `dimensions`, are refused at every door that writes a
 * record, with a sentence that names the field and the right form. Only a value
 * being written is judged: a row that already stores one still reads, and still
 * takes an edit of another field. Real routes over a real engine and sqlite.
 *
 * `email` stands beside the two in the doors that write a STORED value again
 * (clone, undo of an import), so this file says the two types follow it there.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysImportJob } from '@objectstack/platform-objects/audit';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'swatch_42846';
const SWATCH = {
  name: OBJECT, label: 'Swatch', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    contact: { name: 'contact', type: 'email' as const, label: 'Contact' },
    brand: { name: 'brand', type: 'color' as const, label: 'Brand colour' },
    embedding: { name: 'embedding', type: 'vector' as const, label: 'Embedding', dimensions: 3 },
    loose: { name: 'loose', type: 'vector' as const, label: 'Loose' },
  },
};

const BRAND = { field: 'brand', code: 'invalid_format', label: 'Brand colour', message: 'Brand colour must be a hex color such as #ff0000 (#rgb, #rgba, #rrggbb or #rrggbbaa)' };
const embedding = (actual: number) => ({
  field: 'embedding', code: 'invalid_shape', label: 'Embedding', constraint: { dimensions: 3, actual },
  message: `Embedding must be a list of 3 numbers (got ${actual})`,
});

function makeRes() {
  const res: any = {
    _status: 200,
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

let engine: any;
let driver: SqlDriver;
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
const clone = (id: string, overrides: unknown) => call('POST', '/api/v1/data/:object/:id/clone', { id }, { overrides });
const batch = (operation: string, records: unknown[]) =>
  call('POST', '/api/v1/data/:object/batch', {}, { operation, records, options: { atomic: false, continueOnError: true } });
const importCsv = (csv: string) => call('POST', '/api/v1/data/:object/import', {}, { format: 'csv', csv });
const stored = (id: string) => engine.findOne(OBJECT, { where: { id } });
/** A row as a release before the rule stored it: past the write door, by the driver. */
const storeAsBefore = (row: Record<string, unknown>) => driver.create(OBJECT, row);

function expectRefusal(res: any, field: Record<string, unknown>) {
  expect(res._status).toBe(400);
  expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED' });
  expect(res._json.fields).toEqual([field]);
}

beforeAll(async () => {
  engine = new ObjectQL();
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SWATCH, SysImportJob]) engine.registry.registerObject(o as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol: any = new ObjectStackProtocolImplementation(engine);
  const readItems = protocol.getMetaItems.bind(protocol);
  protocol.getMetaItems = async (request: any) => (request?.type === 'object' ? [SWATCH] : readItems(request));
  rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  rest.resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
});
beforeEach(async () => { await driver.deleteMany(OBJECT, {} as any); });
afterAll(async () => { await engine?.destroy(); });

describe('[#42846] a colour and a vector length at the write doors', () => {
  it.each([
    ['a word', { brand: 'notacolor' }, BRAND],
    ['a colour name', { brand: 'red' }, BRAND],
    ['two hex digits', { brand: '#12' }, BRAND],
    ['spaces around', { brand: ' #ff0000 ' }, BRAND],
    ['a short vector', { embedding: [0.1, 0.2] }, embedding(2)],
    ['a long vector', { embedding: [1, 2, 3, 4] }, embedding(4)],
    ['an empty vector', { embedding: [] }, embedding(0)],
  ])('create and update refuse %s and keep what is stored', async (_label, bad, refusal) => {
    expectRefusal(await create({ id: 'new', ...bad }), refusal);
    expect(await stored('new')).toBeNull();
    const good = { id: 'kept', brand: '#0af', embedding: [1, 2, 3] };
    expect((await create(good))._status).toBe(201);
    expectRefusal(await update('kept', bad), refusal);
    expect(await stored('kept')).toMatchObject(good);
  });

  it('takes every hex form as written, a vector of the declared length, one with no declared length, and an empty value', async () => {
    for (const brand of ['#0af', '#0afc', '#00AAff', '#00aaffCC', '', null]) {
      const res = await create({ id: `ok ${brand}`, brand, embedding: [0.1, 0.2, 0.3], loose: [1] });
      expect(res._status, String(brand)).toBe(201);
      expect(await stored(`ok ${brand}`)).toMatchObject({ brand, embedding: [0.1, 0.2, 0.3], loose: [1] });
    }
    expect((await update('ok #0af', { embedding: null, brand: null }))._status).toBe(200);
  });

  it('a batch and an import refuse the bad row and write the good one', async () => {
    const res = await batch('create', [{ data: { id: 'b1', brand: '#fff' } }, { data: { id: 'b2', brand: 'red' } }, { data: { id: 'b3', embedding: [1] } }]);
    expect(res._json).toMatchObject({ succeeded: 1, failed: 2 });
    expect(JSON.stringify(res._json)).toContain(BRAND.message);
    expect(JSON.stringify(res._json)).toContain(embedding(1).message);
    const imported = await importCsv('id,brand\ni1,#fff\ni2,red');
    expect(imported._json).toMatchObject({ total: 2, ok: 1, errors: 1 });
    expect(imported._json.results.find((r: any) => r.row === 2)).toMatchObject({ ok: false, field: 'brand', error: BRAND.message });
    expect([await stored('b2'), await stored('b3'), await stored('i2')]).toEqual([null, null, null]);
  });
});

describe('[#42846] a bad value stored before the rule', () => {
  const OLD = { id: 'old', name: 'Before', contact: 'nobody', brand: 'notacolor', embedding: [1, 2] };
  beforeEach(async () => { await storeAsBefore({ ...OLD }); });

  it('is read as it stands, and an edit of another field saves', async () => {
    expect(await stored('old')).toMatchObject(OLD);
    expect((await update('old', { name: 'After' }))._status).toBe(200);
    expect(await stored('old')).toMatchObject({ ...OLD, name: 'After' });
    expectRefusal(await update('old', { brand: 'notacolor' }), BRAND);
  });

  it('a clone is a create, so it asks for a good value, as a stored bad e-mail does', async () => {
    const good = { contact: 'a@example.com', brand: '#fff', embedding: [1, 2, 3] };
    for (const field of ['contact', 'brand', 'embedding'] as const) {
      const res = await clone('old', { id: `copy ${field}`, ...good, [field]: OLD[field] });
      expect(res._status, field).toBe(400);
      expect(res._json.fields.map((f: any) => f.field), field).toEqual([field]);
    }
    expect((await clone('old', { id: 'copy', ...good }))._status).toBe(201);
    expect(await stored('copy')).toMatchObject({ name: 'Before', ...good });
  });

  it('the undo of an import puts a value back by a write, so a row whose stored value was bad stays as imported and is named, as with a bad e-mail', async () => {
    const good = { contact: 'a@example.com', brand: '#ffffff', embedding: [1, 2, 3] };
    const fields = ['contact', 'brand', 'embedding'] as const;
    for (const field of fields) await storeAsBefore({ id: `undo ${field}`, name: 'Before', ...good, [field]: OLD[field] });
    const started = await call('POST', '/api/v1/data/:object/import/jobs', {}, {
      format: 'json', writeMode: 'update', matchFields: ['id'],
      // The last row's import writes its name only, so the undo writes no bad value.
      rows: [...fields.map((field) => ({ id: `undo ${field}`, name: 'After', [field]: good[field] })), { id: 'old', name: 'After' }],
    });
    const { jobId } = started._json;
    await vi.waitFor(async () => {
      expect((await call('GET', '/api/v1/data/import/jobs/:jobId', { jobId }, undefined))._json).toMatchObject({ status: 'succeeded', updated: 4 });
    });

    const undone = await call('POST', '/api/v1/data/import/jobs/:jobId/undo', { jobId }, undefined);
    expect(undone._json).toMatchObject({ success: false, restored: 1, failed: 3 });
    expect(undone._json.failures).toEqual(fields.map((field) => ({
      id: `undo ${field}`, action: 'restore', code: 'VALIDATION_FAILED', error: expect.any(String),
    })));
    expect(undone._json.failures[1].error).toContain(BRAND.message);
    expect(undone._json.failures[2].error).toContain(embedding(2).message);
    for (const field of fields) expect(await stored(`undo ${field}`), field).toMatchObject({ name: 'After', ...good });
    expect(await stored('old')).toMatchObject(OLD);
  });
});
