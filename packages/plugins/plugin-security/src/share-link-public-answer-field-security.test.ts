// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A public share link's answer honours field-level security.
 *
 * `maskingRule` declares itself for every non-system caller unless the field's
 * `requiredPermissions` are all held, and a permission set that marks a field
 * non-readable deletes it outright. The holder of a share link is a
 * non-system caller, so the record a link serves carries every masked field
 * masked, and no field its minter could not read, whatever the link's own
 * `redactFields` names; `redactFields` only narrows further.
 *
 * What is real here: the security plugin's read middleware (the one masking
 * channel) and the sharing plugin's share-link service and route family.
 * What is a double: storage, an in-memory table set every read passes through
 * that middleware to reach, exactly as an engine read does.
 *
 * Fixtures are synthetic.
 */

import { describe, it, expect, vi } from 'vitest';
import type { PermissionSet } from '@objectstack/spec/security';
import {
  assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, type EngineFindOneQueryInput,
} from '@objectstack/metadata-core';
import { ShareLinkService, registerShareLinkRoutes } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from './security-plugin.js';

const BASE = '/api/v1/share-links';
const OBJECT = 'contact';
const RECORD = 'r1';
const OWNER = 'u_owner';
const TOKEN = 'tok_synthetic_public_answer_01';

const SCHEMA = {
  name: OBJECT,
  publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
  fields: {
    id: { name: 'id', type: 'text' },
    name: { name: 'name', type: 'text', label: 'Name' },
    // A rule with no unmask gate: masked for every non-system caller.
    bank: { name: 'bank', type: 'text', label: 'Bank', maskingRule: 'bank_account' },
    // A field the owner's permission set marks non-readable.
    salary: { name: 'salary', type: 'text', label: 'Salary' },
  },
};

const ROW = { id: RECORD, name: 'SYNTH-NAME', bank: '6222021234567891234', salary: 'SYNTH-SALARY-01', owner_id: OWNER };

/** The owner's set: reads the object, holds no unmask capability, may not read `salary`. */
const OWNER_SET: PermissionSet = {
  name: 'pub_owner',
  objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
  fields: { [`${OBJECT}.salary`]: { readable: false, editable: false } },
} as any;

const OWNER_CONTEXT = { userId: OWNER, positions: [], permissions: ['pub_owner'] };

function matches(row: any, where: Record<string, any> | undefined): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((w) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
    if (v && typeof v === 'object' && '$in' in v) return (v as any).$in.includes(row[k]);
    return row[k] === v;
  });
}

async function bootSecurity() {
  let middleware: ((opCtx: any, next: () => Promise<void>) => Promise<void>) | undefined;
  const ql: any = {
    registerMiddleware: (mw: any) => { if (!middleware) middleware = mw; },
    getSchema: (name: string) => (name === OBJECT ? SCHEMA : undefined),
    findOne: async (object: string, query?: EngineFindOneQueryInput) => { assertEngineFindOnePredicate(object, query); return null; },
    find: async () => [],
  };
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: ql,
    metadata: {
      get: async (_type: string, name: string) => (name === OBJECT ? SCHEMA : undefined),
      list: async (type: string) => (type === 'permission' || type === 'permissions' ? [OWNER_SET] : []),
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (n: string) => { if (!(n in services)) throw new Error(`service not registered: ${n}`); return services[n]; },
  };
  // No baseline and no fallback: a caller holds exactly the sets its context names.
  const plugin = new SecurityPlugin({ defaultPermissionSets: [], fallbackPermissionSet: null });
  await plugin.init(ctx);
  await plugin.start(ctx);
  if (!middleware) throw new Error('SecurityPlugin registered no middleware');
  return middleware;
}

/** Storage whose every read passes the security middleware first, as an engine read does. */
function makeEngine(
  middleware: (opCtx: any, next: () => Promise<void>) => Promise<void>,
  tables: Record<string, any[]>,
) {
  return {
    async find(object: string, opts: any) {
      const opCtx: any = {
        object,
        operation: 'find',
        ast: { where: opts?.where, fields: opts?.fields, limit: opts?.limit },
        options: {},
        context: opts?.context ?? {},
      };
      await middleware(opCtx, async () => {
        const rows = (tables[object] ?? []).filter((r) => matches(r, opCtx.ast?.where));
        const fields: string[] | undefined = opCtx.ast?.fields;
        opCtx.result = rows.map((r) =>
          fields ? Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r });
      });
      return opCtx.result;
    },
    async insert(object: string, row: any) {
      (tables[object] ??= []).push(row);
      return row;
    },
    async update(object: string, data: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const rows = tables[object] ?? [];
      if (dispatch.kind === 'by-id') {
        const i = rows.findIndex((r) => r.id === dispatch.id);
        if (i >= 0) rows[i] = { ...rows[i], ...data };
        return data;
      }
      const matched = rows.filter((r) => matches(r, options?.where));
      for (const r of matched) Object.assign(r, data);
      return matched.length;
    },
    async delete(object: string, options?: any) {
      const dispatch = assertEngineDeleteDispatch(options);
      const rows = tables[object] ?? [];
      if (dispatch.kind === 'by-id') {
        const before = rows.length;
        tables[object] = rows.filter((r) => r.id !== dispatch.id);
        return tables[object].length < before;
      }
      const matched = rows.filter((r) => matches(r, options?.where));
      tables[object] = rows.filter((r) => !matched.includes(r));
      return matched.length;
    },
    getSchema(object: string) {
      return object === OBJECT ? SCHEMA : { name: object };
    },
  };
}

class MockHttp {
  routes = new Map<string, any>();
  private add(method: string, path: string, handler: any) { this.routes.set(`${method} ${path}`, handler); }
  get(path: string, h: any) { this.add('GET', path, h); return this as any; }
  post(path: string, h: any) { this.add('POST', path, h); return this as any; }
  put(path: string, h: any) { this.add('PUT', path, h); return this as any; }
  delete(path: string, h: any) { this.add('DELETE', path, h); return this as any; }
  patch(path: string, h: any) { this.add('PATCH', path, h); return this as any; }
  use() { return this as any; }
  listen() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  getInstance() { return null; }
}

async function harness(link: { redactFields?: string[] } = {}) {
  const middleware = await bootSecurity();
  const tables: Record<string, any[]> = {
    [OBJECT]: [{ ...ROW }],
    sys_share_link: [{
      id: 'shl_synthetic_01',
      token: TOKEN,
      object_name: OBJECT,
      record_id: RECORD,
      permission: 'view',
      audience: 'link_only',
      expires_at: null,
      email_allowlist: null,
      password_hash: null,
      redact_fields: link.redactFields ?? null,
      label: null,
      revoked_at: null,
      created_by: OWNER,
      created_at: new Date().toISOString(),
      last_used_at: null,
      use_count: 0,
    }],
  };
  const engine = makeEngine(middleware, tables);
  const service = new ShareLinkService({ engine: engine as any });
  const http = new MockHttp();
  registerShareLinkRoutes(http as any, service, engine as any, { basePath: BASE });

  /** An anonymous holder redeems the token. */
  const resolve = async (): Promise<{ status: number; body: any }> => {
    const handler = http.routes.get(`GET ${BASE}/:token/resolve`);
    if (!handler) throw new Error('resolve route was not mounted');
    const captured: { status: number; body: any } = { status: 200, body: undefined };
    const res: any = {
      json: (data: any) => { captured.body = data; },
      send: () => undefined,
      status: (code: number) => { captured.status = code; return res; },
      header: () => res,
    };
    await handler({ params: { token: TOKEN }, query: {}, headers: {}, method: 'GET', path: `${BASE}/${TOKEN}/resolve` }, res);
    return captured;
  };
  return { engine, resolve };
}

describe('a public share link answers with field-level security applied', () => {
  it('control: the owner reading the record directly sees the masked field masked and no unreadable field', async () => {
    const { engine } = await harness();
    const rows = await engine.find(OBJECT, { where: { id: RECORD }, limit: 1, context: { ...OWNER_CONTEXT } });
    expect(rows[0].bank).toBe('***************1234');
    expect('salary' in rows[0]).toBe(false);
    expect(rows[0].name).toBe('SYNTH-NAME');
  });

  it('a masked field is masked in the public answer when the link does not redact it', async () => {
    const { resolve } = await harness();
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body.data.record.name).toBe('SYNTH-NAME');
    expect(res.body.data.record.bank).toBe('***************1234');
  });

  it('a field the link owner cannot read is not served in the public answer', async () => {
    const { resolve } = await harness();
    const res = await resolve();
    expect(res.status).toBe(200);
    expect('salary' in res.body.data.record).toBe(false);
  });

  it('the link\'s redactFields still narrow the answer further', async () => {
    const { resolve } = await harness({ redactFields: ['name'] });
    const res = await resolve();
    expect(res.status).toBe(200);
    expect('name' in res.body.data.record).toBe(false);
    expect(res.body.data.record.bank).toBe('***************1234');
  });
});
