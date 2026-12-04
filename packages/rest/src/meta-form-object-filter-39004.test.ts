// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET /api/v1/meta/form?object=X` — the `object` filter on the form list.
 *
 * Since protocol 19 (ADR-0159 D2) an object's forms are `form` items named
 * `OBJECT.KEY` and bound by `object`. The list chain applied `?object=` to
 * `view` alone, so the form list answered every form with `200`, which a
 * caller cannot tell from a filter that matched: a client listing ONE object's
 * forms read every object's.
 *
 * Pinned at the door, over the REAL protocol on a real `ObjectQL` engine and
 * SQL store (the harness of `stored-forms-switch-37112.test.ts`): two objects,
 * each with a form and a list view.
 *  - another object's forms are absent from `?object=A`;
 *  - an object no form names answers an empty list, as the view list does;
 *  - controls: `?object=` on `view` is unchanged, and the form list with no
 *    filter still lists every form.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
} from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const A = 'mfo_alpha';
const B = 'mfo_beta';

const objectOf = (name: string) => ({
  name,
  label: name,
  fields: {
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    email: { name: 'email', type: 'text' as const, label: 'Email' },
  },
});
const formOf = (object: string, key: string) => ({
  name: `${object}.${key}`, object, label: `${object} ${key}`, type: 'simple',
  sections: [{ fields: ['name', 'email'] }],
});
/** A view container whose one list view is served as `OBJECT.KEY`. */
const viewOf = (object: string, key: string) => ({
  object,
  listViews: { [key]: { type: 'grid', columns: ['name'], data: { provider: 'object', object } } },
});

function mockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    header: () => res,
    setHeader: () => res,
    send: (b: unknown) => { res._json = b; return res; },
    write: () => true,
    end: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (b: unknown) => { res._json = b; return res; },
  };
  return res;
}

const engines: ObjectQL[] = [];

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({
    id: 'com.example.formfilter39004', name: 'formfilter39004', version: '1.0.0', namespace: 'mfo',
    objects: [objectOf(A), objectOf(B)],
    forms: [formOf(A, 'contact'), formOf(A, 'signup'), formOf(B, 'contact')],
    views: [viewOf(A, 'all'), viewOf(B, 'all')],
  } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const rest: any = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  // The metadata list answers a resolved caller; a Studio user's context, the
  // established stub of this package's `/meta` list pins.
  rest.resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: ['studio.access'] });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type')!;
  return async (type: string, query: Record<string, unknown> = {}) => {
    const res = makeRes();
    await route.handler({ method: 'GET', params: { type }, query, body: {}, headers: {} } as any, res);
    const body = res._json;
    const items: any[] = Array.isArray(body) ? body : (body?.items ?? []);
    return { status: res._status ?? 200, body, names: items.map((it) => it?.name).sort() };
  };
}

describe('GET /meta/form?object= — the object filter on the form list', () => {
  const savedWritable = process.env.OS_METADATA_WRITABLE;
  let list: Awaited<ReturnType<typeof boot>>;
  beforeAll(async () => {
    delete process.env.OS_METADATA_WRITABLE;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
    list = await boot();
  });
  beforeEach(() => {
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
  });
  afterAll(async () => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  it("answers only the named object's forms; another object's are absent", async () => {
    const a = await list('form', { object: A });
    expect(a.status).toBe(200);
    expect(a.names).toEqual([`${A}.contact`, `${A}.signup`]);
    expect(a.names).not.toContain(`${B}.contact`);

    const b = await list('form', { object: B });
    expect(b.status).toBe(200);
    expect(b.names).toEqual([`${B}.contact`]);
  });

  it('an object no form names answers an empty list, as the view list does', async () => {
    const form = await list('form', { object: 'mfo_no_such_object' });
    const view = await list('view', { object: 'mfo_no_such_object' });
    expect([form.status, form.names, form.body?.error]).toEqual([200, [], undefined]);
    expect([view.status, view.names, view.body?.error]).toEqual([200, [], undefined]);
  });

  it('control: the form list with no filter still lists every form', async () => {
    const all = await list('form');
    expect(all.status).toBe(200);
    expect(all.names).toEqual([`${A}.contact`, `${A}.signup`, `${B}.contact`]);
  });

  it('control: `?object=` on the view list is unchanged', async () => {
    const a = await list('view', { object: A });
    expect(a.status).toBe(200);
    expect(a.names).toEqual([`${A}.all`]);
    expect((await list('view')).names).toEqual([`${A}.all`, `${B}.all`]);
  });
});
