// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The NUL character (U+0000) in a text field, through the REST write doors on
 * SQLite, which stored it until the record validator refused it. PostgreSQL text
 * cannot hold one. A row stored before stays readable, and editable in its other
 * fields; an import fails the row that carries the character and goes on.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';

const OBJ = {
  name: 'nul_rest', label: 'NUL', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
    note: { name: 'note', label: 'Note', type: 'textarea' as const },
  },
};
const HELD = 'sec\u0000ret';

describe('the NUL character in a text field, over REST on SQLite', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  let call: (method: string, path: string, params: Record<string, string>, body: unknown) => Promise<{ status: number; body: any }>;
  const byId = { object: 'nul_rest', id: 'old' };
  const row = (id: string) => (driver as any).knex('nul_rest').where({ id }).first();

  beforeEach(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(OBJ as any);
    await engine.syncSchemas();
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    call = async (method, path, params, body) => {
      const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
      expect(route, `${method} ${path}`).toBeDefined();
      const res: any = { write: () => true, end: noop, header: () => res, status: (code: number) => { res._status = code; return res; }, json: (body: any) => { res._json = body; return res; } };
      await route!.handler({ params, body, query: {}, headers: {} } as any, res);
      return { status: res._status ?? 200, body: res._json };
    };
    // Stored past the engine, as a write before this rule left it.
    await (driver as any).knex('nul_rest').insert({ id: 'old', title: HELD, note: 'before' });
  });
  afterEach(async () => { await engine.destroy(); });

  it('a create and an update are refused 400 with the field named and the value not repeated', async () => {
    for (const refused of [
      await call('POST', '/api/v1/data/:object', { object: 'nul_rest' }, { id: 'new', title: HELD }),
      await call('PATCH', '/api/v1/data/:object/:id', byId, { note: HELD }),
    ]) {
      expect(refused.status).toBe(400);
      const said = JSON.stringify(refused.body);
      expect(said).toContain('VALIDATION_FAILED');
      expect(said).toContain('invalid_format');
      expect(said).toContain('NUL character (U+0000)');
      expect(said).not.toContain('sec');
    }
    expect(await row('new')).toBeUndefined();
    expect((await row('old')).note).toBe('before');
  });

  it('a row that holds one already is read, and its other fields are edited', async () => {
    const read = await call('GET', '/api/v1/data/:object/:id', byId, undefined);
    expect((read.body.record ?? read.body).title).toBe(HELD);
    expect((await call('PATCH', '/api/v1/data/:object/:id', byId, { note: 'after' })).status).toBe(200);
    expect(await row('old')).toMatchObject({ title: HELD, note: 'after' });
  });

  it('an import fails the row that carries it, says why, and writes the others', async () => {
    const { status, body } = await call('POST', '/api/v1/data/:object/import', { object: 'nul_rest' }, {
      format: 'json', rows: [{ id: 'a', title: 'one' }, { id: 'b', title: HELD }, { id: 'c', title: 'three' }],
    });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ total: 3, created: 2, errors: 1 });
    const [failed] = body.results.filter((r: any) => !r.ok);
    expect(failed).toMatchObject({ row: 2, field: 'title' });
    expect(failed.error).toContain('NUL character (U+0000)');
    expect(failed.error).not.toContain('sec');
    expect([await row('a'), await row('b'), await row('c')].map((r) => r?.title)).toEqual(['one', undefined, 'three']);
  });
});
