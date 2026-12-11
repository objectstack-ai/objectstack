// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A public share link serves no more than its owner may read, shaped for an
 * anonymous reader.
 *
 * The token admits the row; it confers no field access of its own. So the
 * record a link serves is:
 *
 *  1. capped to the fields the link's owner may read, judged when the link is
 *     redeemed;
 *  2. shaped as for a non-system reader who holds no permission set and no
 *     capability: every field with a `maskingRule` masked, every field gated by
 *     `requiredPermissions` withheld, whatever the owner holds — the owner's
 *     own unmask capability never passes to the holder;
 *  3. narrowed further by the link's own `redactFields`.
 *
 * Step 1 holds for every owner who is found: an owner who may not read the
 * object may read none of its fields, so the link serves no field of the
 * record (it still answers). The owner is judged in the organization the link
 * belongs to, so one who holds no grant there is served no field, whatever
 * they hold in another organization. A link whose owner cannot be found (no
 * `created_by`, or a user who no longer exists) still serves, in shape 2
 * alone. The conversation
 * messages a link to a conversation exposes are served in the same shape, on
 * their own object.
 *
 * What is real here: the security plugin (its read middleware, the one masking
 * channel, and its registered `security` service, which the answer is shaped
 * through), the owner's resolution (`resolveUserSecurityContext`, the resolver
 * every request resolves through, over a bound security catalog), and the
 * sharing plugin's share-link service and route family. What is a double:
 * storage, an in-memory table set every read passes through that middleware to
 * reach, exactly as an engine read does.
 *
 * Fixtures are synthetic.
 */

import { describe, it, expect, vi } from 'vitest';
import type { PermissionSet } from '@objectstack/spec/security';
import {
  assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, type EngineFindOneQueryInput,
} from '@objectstack/metadata-core';
import { ShareLinkService, registerShareLinkRoutes } from '@objectstack/plugin-sharing';
import { resolveUserSecurityContext } from '@objectstack/core';
import { SecurityPlugin } from './security-plugin.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const BASE = '/api/v1/share-links';
const OBJECT = 'contact';
const RECORD = 'r1';
const OWNER = 'u_owner';
const ORG = 'org_synthetic_01';
/** An organization other than the link's, where the owner may hold their grants instead. */
const OTHER_ORG = 'org_synthetic_02';
const TOKEN = 'tok_synthetic_public_answer_01';
const CONVERSATION = 'conv_1';

const SCHEMAS: Record<string, any> = {
  [OBJECT]: {
    name: OBJECT,
    publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      // A rule with no unmask gate: masked for every non-system caller.
      bank: { name: 'bank', type: 'text', label: 'Bank', maskingRule: 'bank_account' },
      // A rule whose unmask gate the owner holds: the owner reads it whole.
      phone: { name: 'phone', type: 'text', label: 'Phone', maskingRule: 'phone', requiredPermissions: ['unmask_phone'] },
      // A capability-gated field the owner holds the capability for.
      ssn: { name: 'ssn', type: 'text', label: 'SSN', requiredPermissions: ['view_ssn'] },
      // A field the owner's permission set marks non-readable.
      salary: { name: 'salary', type: 'text', label: 'Salary' },
    },
  },
  ai_conversations: {
    name: 'ai_conversations',
    publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
    fields: { id: { name: 'id', type: 'text' }, title: { name: 'title', type: 'text' } },
  },
  ai_messages: {
    name: 'ai_messages',
    fields: {
      id: { name: 'id', type: 'text' },
      conversation_id: { name: 'conversation_id', type: 'text' },
      content: { name: 'content', type: 'text' },
      // A message field with a rule: masked in the public messages answer.
      contact_phone: { name: 'contact_phone', type: 'text', maskingRule: 'phone' },
    },
  },
};

const ROW = {
  id: RECORD,
  name: 'SYNTH-NAME',
  bank: '6222021234567891234',
  phone: '13812345678',
  ssn: 'SYNTH-SSN-01',
  salary: 'SYNTH-SALARY-01',
  owner_id: OWNER,
};

/** The owner's set: reads the object, holds both field capabilities, may not read `salary`. */
const OWNER_SET: PermissionSet = {
  name: 'pub_owner',
  systemPermissions: ['unmask_phone', 'view_ssn'],
  objects: {
    [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    ai_conversations: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    ai_messages: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
  },
  fields: { [`${OBJECT}.salary`]: { readable: false, editable: false } },
} as any;

/** The same owner after losing read on the shared object. */
const OWNER_SET_NO_READ: PermissionSet = {
  ...(OWNER_SET as any),
  objects: { [OBJECT]: { allowRead: false, allowCreate: false, allowEdit: false, allowDelete: false } },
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

async function bootSecurity(ownerSet: PermissionSet) {
  let middleware: ((opCtx: any, next: () => Promise<void>) => Promise<void>) | undefined;
  let security: any;
  const ql: any = {
    registerMiddleware: (mw: any) => { if (!middleware) middleware = mw; },
    getSchema: (name: string) => SCHEMAS[name],
    findOne: async (object: string, query?: EngineFindOneQueryInput) => { assertEngineFindOnePredicate(object, query); return null; },
    find: async () => [],
  };
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: ql,
    metadata: {
      get: async (_type: string, name: string) => SCHEMAS[name],
      list: async (type: string) => (type === 'permission' || type === 'permissions' ? [ownerSet] : []),
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn((name: string, svc: unknown) => { if (name === 'security') security = svc; }),
    getService: (n: string) => { if (!(n in services)) throw new Error(`service not registered: ${n}`); return services[n]; },
  };
  // No baseline and no fallback: a caller holds exactly the sets its context names.
  const plugin = new SecurityPlugin({ defaultPermissionSets: [], fallbackPermissionSet: null });
  await plugin.init(ctx);
  await plugin.start(ctx);
  if (!middleware) throw new Error('SecurityPlugin registered no middleware');
  if (!security) throw new Error('SecurityPlugin registered no security service');
  return { middleware, security };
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
      return SCHEMAS[object] ?? { name: object };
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

interface HarnessOptions {
  redactFields?: string[];
  /** The link's owner; `null` mints a link that names none. */
  createdBy?: string | null;
  /** The set the owner holds when the link is redeemed. */
  ownerSet?: PermissionSet;
  /** The shared object (`contact`, or a conversation for the messages route). */
  object?: string;
  record?: string;
  /** The organization the owner's membership and grant are held in; the link's own by default. */
  ownerGrantOrganization?: string;
  /** `false` seeds the owner's grant row with no membership beside it. */
  ownerMember?: boolean;
  /** The organization the link carries; `null` stores a link that carries none. */
  linkOrganization?: string | null;
}

async function harness(opts: HarnessOptions = {}) {
  const ownerSet = opts.ownerSet ?? OWNER_SET;
  const grantOrg = opts.ownerGrantOrganization ?? ORG;
  const { middleware, security } = await bootSecurity(ownerSet);
  const tables: Record<string, any[]> = {
    [OBJECT]: [{ ...ROW }],
    ai_conversations: [{ id: CONVERSATION, title: 'SYNTH-TITLE', owner_id: OWNER }],
    ai_messages: [
      { id: 'm1', conversation_id: CONVERSATION, content: 'SYNTH-CONTENT', contact_phone: '13987654321', created_at: '2026-01-01T00:00:00.000Z' },
    ],
    // The owner, resolved by the resolver every request resolves through: a
    // member of the link's organization (or of `ownerGrantOrganization`),
    // granted the owner's set there.
    sys_user: [{ id: OWNER, email: 'owner@synthetic.test' }],
    sys_member: opts.ownerMember === false ? [] : [{ id: 'mem_1', user_id: OWNER, organization_id: grantOrg, role: 'member' }],
    sys_user_permission_set: [{ id: 'ups_1', user_id: OWNER, permission_set: ownerSet.name, organization_id: grantOrg }],
    sys_share_link: [{
      id: 'shl_synthetic_01',
      token: TOKEN,
      object_name: opts.object ?? OBJECT,
      record_id: opts.record ?? RECORD,
      permission: 'view',
      audience: 'link_only',
      expires_at: null,
      email_allowlist: null,
      password_hash: null,
      redact_fields: opts.redactFields ?? null,
      label: null,
      revoked_at: null,
      created_by: opts.createdBy === undefined ? OWNER : opts.createdBy,
      ...(opts.linkOrganization === null ? {} : { organization_id: opts.linkOrganization ?? ORG }),
      created_at: new Date().toISOString(),
      last_used_at: null,
      use_count: 0,
    }],
  };
  const engine = bindTestSecurityCatalog(makeEngine(middleware, tables), { permissions: [ownerSet as any] });
  const service = new ShareLinkService({ engine: engine as any });
  const http = new MockHttp();
  registerShareLinkRoutes(http as any, service, engine as any, { basePath: BASE, security: () => security });

  /** An anonymous holder redeems the token on `route`. */
  const call = async (route: 'resolve' | 'messages'): Promise<{ status: number; body: any }> => {
    const handler = http.routes.get(`GET ${BASE}/:token/${route}`);
    if (!handler) throw new Error(`${route} route was not mounted`);
    const captured: { status: number; body: any } = { status: 200, body: undefined };
    const res: any = {
      json: (data: any) => { captured.body = data; },
      send: () => undefined,
      status: (code: number) => { captured.status = code; return res; },
      header: () => res,
    };
    await handler({ params: { token: TOKEN }, query: {}, headers: {}, method: 'GET', path: `${BASE}/${TOKEN}/${route}` }, res);
    return captured;
  };
  return { engine, resolve: () => call('resolve'), messages: () => call('messages') };
}

describe('a public share link answers with field-level security applied', () => {
  it('control: the owner reading the record directly sees the gated fields whole, the masked field masked, and no unreadable field', async () => {
    const { engine } = await harness();
    const rows = await engine.find(OBJECT, { where: { id: RECORD }, limit: 1, context: { ...OWNER_CONTEXT } });
    expect(rows[0].bank).toBe('***************1234');
    expect(rows[0].phone).toBe('13812345678');
    expect(rows[0].ssn).toBe('SYNTH-SSN-01');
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
    expect('salary' in res.body.data.fields).toBe(false);
  });

  it('the owner\'s unmask and field capabilities do not pass to the holder', async () => {
    const { resolve } = await harness();
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body.data.record.phone).toBe('138****5678');
    expect('ssn' in res.body.data.record).toBe(false);
  });

  it('the link\'s redactFields still narrow the answer further', async () => {
    const { resolve } = await harness({ redactFields: ['name'] });
    const res = await resolve();
    expect(res.status).toBe(200);
    expect('name' in res.body.data.record).toBe(false);
    expect(res.body.data.record.bank).toBe('***************1234');
    expect('salary' in res.body.data.record).toBe(false);
  });

  it('a link that names no owner still serves, in the anonymous-reader shape alone', async () => {
    const { resolve } = await harness({ createdBy: null });
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body.data.record.name).toBe('SYNTH-NAME');
    expect(res.body.data.record.bank).toBe('***************1234');
    expect(res.body.data.record.phone).toBe('138****5678');
    expect('ssn' in res.body.data.record).toBe(false);
    // No owner to cap to: the field no grant narrows is served.
    expect(res.body.data.record.salary).toBe('SYNTH-SALARY-01');
  });

  it('a link whose owner is found but lost read on the object still answers, and serves no field of the record', async () => {
    const { resolve } = await harness({ ownerSet: OWNER_SET_NO_READ });
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner is judged in the link\'s organization: one found holding no grant there is served no field, whatever they hold elsewhere', async () => {
    const { engine, resolve } = await harness({ ownerGrantOrganization: OTHER_ORG });
    // Control: resolved in the organization their grant is held in, the owner reads the record.
    const ownCtx = await resolveUserSecurityContext(engine, OWNER, { tenantId: OTHER_ORG });
    const rows = await engine.find(OBJECT, { where: { id: RECORD }, limit: 1, context: ownCtx });
    expect(rows[0]?.name).toBe('SYNTH-NAME');
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner cap applies the membership rule: an owner with grants in the link\'s organization but no current membership there is served no field', async () => {
    // Control: the same grant rows with the membership beside them serve the record's fields.
    const member = await (await harness()).resolve();
    expect(member.status).toBe(200);
    expect(member.body.data.record.name).toBe('SYNTH-NAME');
    expect(member.body.data.record.bank).toBe('***************1234');
    const res = await (await harness({ ownerMember: false })).resolve();
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner cap applies the membership rule to the messages a conversation link exposes', async () => {
    const res = await (await harness({ object: 'ai_conversations', record: CONVERSATION, ownerMember: false })).messages();
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual({});
  });

  it('a link that carries no organization judges its owner with no organization: organization-scoped grants do not count', async () => {
    const res = await (await harness({ linkOrganization: null })).resolve();
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('a link whose owner no longer exists still serves, in the anonymous-reader shape alone', async () => {
    const { resolve } = await harness({ createdBy: 'u_gone' });
    const res = await resolve();
    expect(res.status).toBe(200);
    expect(res.body.data.record.name).toBe('SYNTH-NAME');
    expect(res.body.data.record.bank).toBe('***************1234');
    expect(res.body.data.record.phone).toBe('138****5678');
    expect('ssn' in res.body.data.record).toBe(false);
    expect(res.body.data.record.salary).toBe('SYNTH-SALARY-01');
  });

  it('the messages a conversation link exposes are served in the same shape', async () => {
    const { messages } = await harness({ object: 'ai_conversations', record: CONVERSATION });
    const res = await messages();
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('SYNTH-CONTENT');
    expect(res.body.data[0].contact_phone).toBe('139****4321');
  });
});
