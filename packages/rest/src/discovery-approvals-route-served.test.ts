// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38849, ADR-0076 D12] `routes.approvals` is advertised exactly when the
// approvals doors serve.
//
// The defect: the spec declared `routes.approvals` and no producer filled it,
// so a client had no way to learn that a deployment runs no approvals
// service. The Console's list lock read (`POST {base}/approvals/records/
// :object/locks`) went out on the first row selection and the browser logged
// the designed 501 as a failed-resource error on every page load.
//
// WHAT THIS FILE ASSERTS, and why it is shaped this way.
//
//  * It is DRIVEN, not unit-called: `createRestApiPlugin(config).start(ctx)`
//    composes the real plugin over a recording host, as production does, and
//    both answers come out of the real handlers — the discovery document from
//    `GET {base}/discovery`, the door's answer from `POST {base}/approvals/
//    records/:object/locks`.
//  * The protocol is a REAL `getDiscovery()` producer built over the SAME
//    service map the context serves (`MetadataProtocolPlugin` builds it over
//    `ctx.getServices()`), so "registered" for the producer and "resolved" for
//    the door are read off one kernel, as on a live boot.
//  * Each arm asserts AGREEMENT between the two halves — advertised iff the
//    door does not answer 501 — beside the literal, so a producer that
//    advertised unconditionally (or never) reds one arm or the other.
//  * The value is the MOUNTED base: an `apiPath` boot and a scoped request
//    each read their own base back, never the `/api/v1` convention.

import { describe, it, expect, vi } from 'vitest';
// Paid at collection: handlers this boot reaches load it lazily, and a clocked
// case must not pay that load (`check:test-source-alias`).
import '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { createRestApiPlugin } from './rest-api-plugin.js';
import { RestServer } from './rest-server.js';

type Handler = (req: any, res: any) => any;

/** A host server whose registrations land in a real handler table. */
function createRecordingServer() {
  const table = new Map<string, Handler>();
  const on = (method: string) => vi.fn((path: string, handler: Handler) => {
    table.set(`${method} ${path}`, handler);
  });
  return {
    table,
    get: on('GET'), post: on('POST'), put: on('PUT'), delete: on('DELETE'), patch: on('PATCH'),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

/** Match a concrete URL against the table's `:param` patterns. */
function resolveRoute(table: Map<string, Handler>, method: string, url: string) {
  const urlSegs = url.split('/');
  for (const [key, handler] of table) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const patSegs = pattern.split('/');
    if (patSegs.length !== urlSegs.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < patSegs.length; i++) {
      if (patSegs[i].startsWith(':')) params[patSegs[i].slice(1)] = urlSegs[i];
      else if (patSegs[i] !== urlSegs[i]) { ok = false; break; }
    }
    if (ok) return { handler, params };
  }
  return undefined;
}

/** An approvals occupant that answers the page form of the lock door. */
const approvalsService = {
  getRecordLocks: vi.fn(async (_object: string, ids: string[]) => ids.map(() => ({ locked: false }))),
};

/**
 * Boot the REST plugin as production does over one kernel's services, with or
 * without an `approvals` occupant, and hand back a caller for its routes.
 */
async function bootRest(apiConfig: Record<string, unknown>, withApprovals: boolean) {
  const server = createRecordingServer();
  const services = new Map<string, unknown>([['http.server', server]]);
  if (withApprovals) services.set('approvals', approvalsService);
  const engine: any = { registry: { getObject: () => undefined, getRegisteredTypes: () => [] } };
  services.set('protocol', new ObjectStackProtocolImplementation(engine, () => services as Map<string, any>));
  const ctx = {
    registerService: vi.fn(),
    getService: vi.fn((name: string) => {
      if (services.has(name)) return services.get(name);
      throw new Error(`Service '${name}' not found`);
    }),
    getServices: vi.fn(() => new Map(services)),
    hook: vi.fn(),
    trigger: vi.fn().mockResolvedValue(undefined),
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    getKernel: vi.fn(),
  };
  await createRestApiPlugin(apiConfig as any).start!(ctx as any);

  const call = async (method: string, url: string, body: unknown = {}) => {
    const entry = resolveRoute(server.table, method, url);
    expect(entry, `${method} ${url} must be mounted for this pin to mean anything`).toBeDefined();
    let status = 200;
    let payload: any;
    const res: any = {
      status: (s: number) => { status = s; return res; },
      json: (b: any) => { payload = b; },
      header: () => res,
      send: () => {},
    };
    await entry!.handler(
      { params: entry!.params, query: {}, body, headers: { host: 'example.test' }, method, path: url },
      res,
    );
    return { status, payload };
  };
  const discovery = async (base: string) => {
    const { payload } = await call('GET', `${base}/discovery`);
    expect(payload, 'the discovery handler answered nothing').toBeDefined();
    return payload?.data ?? payload;
  };
  // The door refuses an anonymous caller before it looks for the service, so
  // it is asked as a signed-in one: the reader whose list this is about.
  const locksStatus = async (base: string) => {
    const signedIn = vi.spyOn(RestServer.prototype as any, 'resolveExecCtx').mockResolvedValue({ userId: 'u_list_reader' });
    try {
      return (await call('POST', `${base}/approvals/records/account/locks`, { recordIds: ['r1'] })).status;
    } finally {
      signedIn.mockRestore();
    }
  };
  return { discovery, locksStatus };
}

/** The plugin's REST config, with the server's own `api` block (auth off: the doors' answer is the subject). */
const cfg = (api: Record<string, unknown> = {}) => ({ api: { api: { requireAuth: false, ...api } } });

describe('[#38849] routes.approvals — advertised exactly when the approvals doors serve', () => {
  it('no approvals service: the key is absent, and the lock door answers 501', async () => {
    const rest = await bootRest(cfg(), false);
    const doc = await rest.discovery('/api/v1');
    expect(doc.routes).toBeDefined();
    expect('approvals' in doc.routes).toBe(false);
    expect(await rest.locksStatus('/api/v1')).toBe(501);
  });

  it('an approvals service registered: the key is the mounted base, and the lock door serves', async () => {
    const rest = await bootRest(cfg(), true);
    const doc = await rest.discovery('/api/v1');
    expect(doc.routes.approvals).toBe('/api/v1/approvals');
    expect(await rest.locksStatus('/api/v1')).toBe(200);
  });

  it('agreement: advertised iff the door does not answer 501, in both arms', async () => {
    for (const withApprovals of [false, true]) {
      const rest = await bootRest(cfg(), withApprovals);
      const advertised = typeof (await rest.discovery('/api/v1')).routes.approvals === 'string';
      const served = (await rest.locksStatus('/api/v1')) !== 501;
      expect(advertised, `withApprovals=${withApprovals}`).toBe(served);
    }
  });

  it('a moved apiPath advertises the base the doors are mounted on, not the /api/v1 convention', async () => {
    const rest = await bootRest(cfg({ apiPath: '/backend/api/v9' }), true);
    const doc = await rest.discovery('/backend/api/v9');
    expect(doc.routes.approvals).toBe('/backend/api/v9/approvals');
    expect(await rest.locksStatus('/backend/api/v9')).toBe(200);
  });

  it('a scoped request reads its own environment base back', async () => {
    const rest = await bootRest(
      cfg({ enableProjectScoping: true, projectResolution: 'optional' }),
      true,
    );
    const doc = await rest.discovery('/api/v1/environments/env-a');
    expect(doc.routes.approvals).toBe('/api/v1/environments/env-a/approvals');
  });
});
