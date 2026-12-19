// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41937] The `{object}` expansion of `GET {basePath}/openapi.json` documents
 * only the data operations the object's API-exposure gate serves.
 *
 * The data routes refuse an object's operation at request time —
 * `enable.apiEnabled: false` with 404 `OBJECT_API_DISABLED`, an operation
 * outside the effective `enable.apiMethods` with 405
 * `OBJECT_API_METHOD_NOT_ALLOWED` — and the document used to expand every
 * templated operation for every object regardless, so a client generated from
 * it called doors the server refuses.
 *
 * The reconciliation case at the bottom is the standing version of the live
 * sweep: on a real `RestServer` with its whole route table mounted, every
 * templated `/data/{object}…` operation is driven through its OWN handler for a
 * matrix of `enable` blocks, and "documented" must equal "the handler's gate
 * did not refuse" — in both directions, so the table the document reads
 * (`OBJECT_DATA_ROUTE_API_GATES`) can neither keep a refused operation nor drop
 * a served one.
 */

import { describe, it, expect, vi } from 'vitest';
// The reconciliation case drives handlers whose source loads objectql lazily;
// pay that load during collection, not inside a case's clocked window.
import '@objectstack/objectql';
import { RestServer } from './rest-server';
import { OBJECT_DATA_ROUTE_API_GATES } from './discovery-routes';
import { toTemplatePath } from './openapi-builtin-paths';

const ENABLES: Record<string, unknown> = {
  open_obj: undefined,
  hidden_obj: { apiEnabled: false },
  get_only: { apiMethods: ['get'] },
  list_only: { apiMethods: ['list'] },
  writer: { apiMethods: ['get', 'create', 'update'] },
  bulk_creator: { apiMethods: ['list', 'bulk', 'create'] },
  deny_all: { apiMethods: [] },
};

const OBJECTS = Object.entries(ENABLES).map(([name, enable]) =>
  enable === undefined ? { name } : { name, enable },
);

function makeServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn(), close: vi.fn(),
  } as any;
}

/**
 * A protocol that answers the object list (both faces) and the by-name read
 * from {@link OBJECTS}, and carries the bulk methods so the per-object bulk
 * routes mount. Every other protocol call is absent: a handler that gets past
 * its exposure gate fails later, which is all the reconciliation needs to see.
 */
function makeProtocol(objects: unknown[] = OBJECTS) {
  const list = async ({ type }: { type: string }) => ({ type, items: type === 'object' ? objects : [] });
  return {
    getMetaItems: vi.fn(list),
    getMetaItemsForExecution: vi.fn(list),
    getMetaItem: vi.fn(async ({ type, name }: { type: string; name: string }) =>
      ({ type, name, item: type === 'object' ? (objects as any[]).find((o) => o.name === name) : undefined })),
    batchData: vi.fn(), createManyData: vi.fn(), updateManyData: vi.fn(), deleteManyData: vi.fn(),
  } as any;
}

function makeRest(protocol = makeProtocol()) {
  const rest = new RestServer(makeServer(), protocol, { api: { requireAuth: false, version: 'v1' } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'u_docs_reader' });
  (rest as any).resolveProtocol = async () => protocol;
  rest.registerRoutes();
  return rest;
}

function makeRes() {
  const out: { status: number; body: any } = { status: 200, body: undefined };
  const res: any = {
    status: (c: number) => { out.status = c; return res; },
    json: (b: any) => { out.body = b; return res; },
    send: (b: any) => { out.body = b; return res; },
    setHeader: () => res, header: () => res, set: () => res, type: () => res,
    write: () => true, end: () => res, flushHeaders: () => {},
    headersSent: false,
  };
  return { res, out };
}

async function serveOpenApi(rest: RestServer) {
  const entry = (rest as any).routeManager.get('GET', '/api/v1/openapi.json');
  const { res, out } = makeRes();
  await entry.handler({ headers: { host: 'example.test' }, params: {}, path: '/api/v1/openapi.json' }, res);
  expect(out.status).toBe(200);
  return out.body;
}

const DATA = '/api/v1/data';
const METHODS = ['get', 'put', 'post', 'delete', 'patch'];

function documentedOps(doc: any, object: string): Set<string> {
  const ops = new Set<string>();
  for (const [p, item] of Object.entries<any>(doc.paths)) {
    if (!p.startsWith(`${DATA}/${object}`)) continue;
    const rest = p.slice(`${DATA}/${object}`.length);
    if (rest !== '' && !rest.startsWith('/')) continue;
    for (const m of Object.keys(item)) if (METHODS.includes(m)) ops.add(`${m.toUpperCase()} ${rest}`);
  }
  return ops;
}

describe('GET /api/v1/openapi.json — `{object}` expansion follows the API-exposure gate (#41937)', () => {
  it('documents every templated operation for an object that declares no `enable` block', async () => {
    const doc = await serveOpenApi(makeRest());
    const open = documentedOps(doc, 'open_obj');
    for (const [p, item] of Object.entries<any>(doc.paths)) {
      if (!p.startsWith(`${DATA}/{object}`)) continue;
      const suffix = p.slice(`${DATA}/{object}`.length);
      for (const m of Object.keys(item)) {
        if (METHODS.includes(m)) expect(open, `${m} ${p}`).toContain(`${m.toUpperCase()} ${suffix}`);
      }
    }
    expect(doc.paths[`${DATA}/{object}`]['x-template']).toBe(true);
  });

  it('a narrowed `apiMethods` lists only the operations the gate serves', async () => {
    const doc = await serveOpenApi(makeRest());
    // `['get']`: the collection path serves neither list nor create, so it is
    // not emitted at all; the record path carries GET alone.
    expect(doc.paths[`${DATA}/get_only`]).toBeUndefined();
    expect(Object.keys(doc.paths[`${DATA}/get_only/{id}`])).toEqual(['get']);
    expect(doc.paths[`${DATA}/get_only/{id}/field-access`]?.get).toBeDefined();
    expect(doc.paths[`${DATA}/get_only/export`]).toBeUndefined();
    expect(doc.paths[`${DATA}/get_only/query`]).toBeUndefined();
    expect(doc.paths[`${DATA}/get_only/recycle-bin`]).toBeUndefined();
    // `['list']` derives export but not create.
    expect(Object.keys(doc.paths[`${DATA}/list_only`])).toEqual(['get']);
    expect(doc.paths[`${DATA}/list_only/export`]?.get).toBeDefined();
    // bulk ∧ child: createMany is served, updateMany and deleteMany are not.
    expect(doc.paths[`${DATA}/bulk_creator/createMany`]?.post).toBeDefined();
    expect(doc.paths[`${DATA}/bulk_creator/updateMany`]).toBeUndefined();
    expect(doc.paths[`${DATA}/bulk_creator/deleteMany`]).toBeUndefined();
    expect(doc.paths[`${DATA}/bulk_creator/batch`]?.post).toBeDefined();
    expect(doc.paths[`${DATA}/writer/batch`]).toBeUndefined();
  });

  it('an `apiEnabled: false` object has no exposure-gated data path', async () => {
    const doc = await serveOpenApi(makeRest());
    const left = [...documentedOps(doc, 'hidden_obj')];
    for (const op of left) {
      const suffix = op.slice(op.indexOf(' ') + 1);
      expect(OBJECT_DATA_ROUTE_API_GATES[op], `${op} is exposure-gated yet documented`).toBeUndefined();
      // What is left asks no exposure question (the record-sharing routes).
      expect(suffix).toMatch(/\/shares(\/|$)/);
    }
    expect(doc.paths[`${DATA}/hidden_obj`]).toBeUndefined();
    expect(doc.paths[`${DATA}/hidden_obj/{id}`]).toBeUndefined();
    expect(documentedOps(doc, 'deny_all')).toEqual(documentedOps(doc, 'hidden_obj'));
  });

  it('documents every operation when the gate cannot read the object list (it fails open too)', async () => {
    const protocol = makeProtocol();
    protocol.getMetaItemsForExecution = vi.fn(async () => { throw new Error('metadata store down'); });
    const doc = await serveOpenApi(makeRest(protocol));
    expect(documentedOps(doc, 'hidden_obj')).toEqual(documentedOps(doc, 'open_obj'));
  });

  it('reconciliation: an operation is documented exactly when its own handler\'s gate serves it', async () => {
    const protocol = makeProtocol();
    const rest = makeRest(protocol);
    const doc = await serveOpenApi(rest);

    const gateCalls: unknown[] = [];
    const realGate = (rest as any).enforceApiAccess.bind(rest);
    (rest as any).enforceApiAccess = async (...a: unknown[]) => {
      gateCalls.push(a[4]);
      return realGate(...a);
    };

    const handlers = new Map<string, any>();
    for (const r of rest.getRoutes()) handlers.set(`${r.method} ${toTemplatePath(r.path)}`, r.handler);

    // A body per gate refinement: the batch route reads `bulkChild` from the
    // body, the import routes their `writeMode`.
    const bodies = [
      undefined,
      ...['create', 'update', 'upsert', 'delete'].map((operation) => ({ operation, records: [] })),
      ...['insert', 'update', 'upsert'].map((writeMode) => ({ writeMode, rows: [{ name: 'x' }] })),
    ];

    const mismatches: string[] = [];
    let gated = 0;
    for (const [template, item] of Object.entries<any>(doc.paths)) {
      if (!template.startsWith(`${DATA}/{object}`)) continue;
      const suffix = template.slice(`${DATA}/{object}`.length);
      for (const method of Object.keys(item).filter((m) => METHODS.includes(m))) {
        const key = `${method.toUpperCase()} ${suffix}`;
        const handler = handlers.get(`${method.toUpperCase()} ${template}`);
        expect(handler, `no mounted handler for ${method} ${template}`).toBeDefined();
        for (const object of Object.keys(ENABLES)) {
          let served = false;
          let reached = false;
          for (const body of bodies) {
            gateCalls.length = 0;
            const { res, out } = makeRes();
            const req = {
              method: method.toUpperCase(),
              headers: { host: 'example.test' },
              params: { object, id: 'r1', entryId: 'e1', shareId: 's1' },
              query: {},
              body,
              path: `${DATA}/${object}${suffix}`,
            };
            try { await handler(req, res); } catch { /* past the gate */ }
            if (gateCalls.length === 0) continue;
            reached = true;
            const code = out.body?.code ?? out.body?.error?.code;
            const refused = code === 'OBJECT_API_DISABLED' || code === 'OBJECT_API_METHOD_NOT_ALLOWED';
            if (!refused) served = true;
          }
          // A route that never asks the gate serves every object.
          if (!reached) served = true;
          // A route the document treats as ungated must not ask the gate,
          // and a gated one must reach it — otherwise the table is wrong.
          if (reached !== (key in OBJECT_DATA_ROUTE_API_GATES)) {
            mismatches.push(`${key} on ${object}: gate ${reached ? 'reached' : 'not reached'}, table ${key in OBJECT_DATA_ROUTE_API_GATES ? 'has' : 'lacks'} the row`);
          }
          if (reached) gated += 1;
          const documented = documentedOps(doc, object).has(key);
          if (documented !== served) {
            mismatches.push(`${key} on ${object}: documented=${documented}, served=${served}`);
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
    // The matrix really exercised the gate (a harness that never reaches it
    // would agree with any table).
    expect(gated).toBeGreaterThan(Object.keys(OBJECT_DATA_ROUTE_API_GATES).length * 4);
  });
});
