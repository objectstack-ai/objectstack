// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A public share link serves no more than its owner may read, shaped for an
 * anonymous reader — ONE table, BOTH mounts.
 *
 * The public share-link routes have two mounts: plugin-sharing's
 * `registerShareLinkRoutes` (the standalone server's) and this package's
 * dispatcher twin `handleShareLinksRequest` (cloud's per-environment kernels).
 * Both read the link's field shape and apply it through the one helper
 * (`readShareLinkFieldShape`, `@objectstack/types`):
 *
 *  - capped to the fields the link's owner may read, resolved when the link
 *    is redeemed;
 *  - shaped as for a non-system reader holding no permission set and no
 *    capability: a `maskingRule` field masked, a `requiredPermissions` field
 *    withheld, whatever the owner holds;
 *  - the link's `redactFields` narrow further;
 *  - the cap holds for every owner who is found: one who lost read on the
 *    object may read no field, so the link answers with no field of the record;
 *  - the owner is judged in the organization the link belongs to: one who
 *    holds no grant there is served no field, whatever they hold elsewhere;
 *  - a link whose owner cannot be found (none named, or a user who no longer
 *    exists) still serves, in the anonymous-reader shape alone;
 *  - on the dispatcher twin, a security service lookup that fails serves no
 *    field, while a service nothing registered leaves the declarations' shape;
 *  - the messages a conversation link exposes are served in the same shape;
 *  - a quantity carries its unit by name (ADR-0158), read off its unit field
 *    only while the link shares that field, and an organization's own unit is
 *    named only where the link's owner may read the units.
 *
 * What is real here: the security plugin (its read middleware and its
 * registered `security` service), the owner's resolution through the
 * resolver every request resolves through (over a bound security catalog),
 * the share-link service, and both mounts' production entries. What is a
 * double: storage, an in-memory table set every read passes through that
 * middleware to reach, as an engine read does.
 *
 * Fixtures are synthetic.
 */

import { describe, it, expect, vi } from 'vitest';
import type { PermissionSet } from '@objectstack/spec/security';
import { SHARE_LINK_SERVICE } from '@objectstack/spec/contracts';
import {
  assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, type EngineFindOneQueryInput,
} from '@objectstack/metadata-core';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ShareLinkService, registerShareLinkRoutes } from '@objectstack/plugin-sharing';
import { apiErrorResponse } from '../error-envelope.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { bindTestSecurityCatalog } from '../security/security-catalog.testkit.js';
import { handleShareLinksRequest } from './share-links.js';

const BASE = '/api/v1/share-links';
const OBJECT = 'shape_contact';
const RECORD = 'r1';
const OWNER = 'u_owner';
const ORG = 'org_synthetic_01';
/** An organization other than the link's, where the owner may hold their grants instead. */
const OTHER_ORG = 'org_synthetic_02';
const TOKEN = 'tok_synthetic_shape_answer_01';
const CONVERSATION = 'conv_1';
const ORDER = 'shape_order';

const SCHEMAS: Record<string, any> = {
  [OBJECT]: {
    name: OBJECT,
    publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      bank: { name: 'bank', type: 'text', label: 'Bank', maskingRule: 'bank_account' },
      phone: { name: 'phone', type: 'text', label: 'Phone', maskingRule: 'phone', requiredPermissions: ['unmask_phone'] },
      ssn: { name: 'ssn', type: 'text', label: 'SSN', requiredPermissions: ['view_ssn'] },
      salary: { name: 'salary', type: 'text', label: 'Salary' },
    },
  },
  ai_conversations: {
    name: 'ai_conversations',
    publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
    fields: { id: { name: 'id', type: 'text' }, title: { name: 'title', type: 'text' } },
  },
  [ORDER]: {
    name: ORDER,
    publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] },
    fields: {
      id: { name: 'id', type: 'text' },
      weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
      quantity: { name: 'quantity', type: 'number', label: 'Quantity', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
      unit_code: { name: 'unit_code', type: 'text', label: 'Unit' },
      lines: { name: 'lines', type: 'number', label: 'Lines' },
    },
  },
  sys_unit: {
    name: 'sys_unit',
    fields: {
      id: { name: 'id', type: 'text' },
      code: { name: 'code', type: 'text' },
      label: { name: 'label', type: 'text' },
      retired: { name: 'retired', type: 'boolean' },
      organization_id: { name: 'organization_id', type: 'text' },
    },
  },
  ai_messages: {
    name: 'ai_messages',
    fields: {
      id: { name: 'id', type: 'text' },
      conversation_id: { name: 'conversation_id', type: 'text' },
      content: { name: 'content', type: 'text' },
      contact_phone: { name: 'contact_phone', type: 'text', maskingRule: 'phone' },
    },
  },
};

const ROW = {
  id: RECORD, name: 'SYNTH-NAME', bank: '6222021234567891234', phone: '13812345678',
  ssn: 'SYNTH-SSN-01', salary: 'SYNTH-SALARY-01', owner_id: OWNER,
};

/** The owner's set: reads the objects, holds both field capabilities, may not read `salary`. */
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

/**
 * A baseline set — what every found user holds outside any organization (the
 * deployment's default set): reads the objects, holds no field capability.
 */
const BASELINE_SET: PermissionSet = {
  name: 'pub_baseline',
  objects: {
    [OBJECT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    ai_conversations: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    ai_messages: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
} as any;

/** An owner who reads the order and the organization's units, as every member does. */
const ORDER_SET: PermissionSet = {
  name: 'pub_order_owner',
  objects: {
    [ORDER]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    sys_unit: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
} as any;

/** The organization's own units, and another organization's unit of the same code. */
const UNITS = [
  { id: 'unit_1', code: 'BOX_12', label: '十二件箱', retired: false, organization_id: ORG },
  { id: 'unit_2', code: 'CRATE_9', label: '旧木箱', retired: true, organization_id: ORG },
  { id: 'unit_3', code: 'BOX_12', label: 'SYNTH-OTHER-ORG-BOX', retired: false, organization_id: OTHER_ORG },
];

/** The deployment's i18n service, holding the platform's Chinese name of one standard unit. */
const UNIT_I18N = {
  getDefaultLocale: () => 'en',
  t: (key: string, locale: string) => (locale === 'zh-CN' && key === 'messages.standardUnitKGM' ? '千克' : key),
};

type Mount = 'plugin route' | 'dispatcher twin';
const MOUNTS: readonly Mount[] = ['plugin route', 'dispatcher twin'];

function matches(row: any, where: Record<string, any> | undefined): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((w) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
    if (v && typeof v === 'object' && '$in' in v) return (v as any).$in.includes(row[k]);
    return row[k] === v;
  });
}

async function bootSecurity(ownerSet: PermissionSet, baseline?: PermissionSet) {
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
  const plugin = new SecurityPlugin({
    defaultPermissionSets: baseline ? [baseline] : [],
    fallbackPermissionSet: baseline ? baseline.name : null,
  });
  await plugin.init(ctx);
  await plugin.start(ctx);
  if (!middleware || !security) throw new Error('SecurityPlugin registered no middleware or no security service');
  return { middleware, security };
}

function makeEngine(middleware: (opCtx: any, next: () => Promise<void>) => Promise<void>, tables: Record<string, any[]>) {
  return {
    async find(object: string, opts: any) {
      const opCtx: any = {
        object, operation: 'find', ast: { where: opts?.where, fields: opts?.fields, limit: opts?.limit }, options: {}, context: opts?.context ?? {},
      };
      await middleware(opCtx, async () => {
        const rows = (tables[object] ?? []).filter((r) => matches(r, opCtx.ast?.where));
        const fields: string[] | undefined = opCtx.ast?.fields;
        opCtx.result = rows.map((r) => (fields ? Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
      });
      return opCtx.result;
    },
    async insert(object: string, row: any) { (tables[object] ??= []).push(row); return row; },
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
    getSchema(object: string) { return SCHEMAS[object] ?? { name: object }; },
  };
}

class RouteRecorder {
  readonly routes = new Map<string, any>();
  get(path: string, h: any) { this.routes.set(`GET ${path}`, h); }
  post(path: string, h: any) { this.routes.set(`POST ${path}`, h); }
  put(path: string, h: any) { this.routes.set(`PUT ${path}`, h); }
  delete(path: string, h: any) { this.routes.set(`DELETE ${path}`, h); }
  patch(path: string, h: any) { this.routes.set(`PATCH ${path}`, h); }
  use() { /* none */ }
  async listen() { /* never listens */ }
}

interface Link {
  createdBy?: string | null; ownerSet?: PermissionSet; redactFields?: string[]; object?: string; record?: string;
  /** The organization the owner's membership and grant are held in; the link's own by default. */
  ownerGrantOrganization?: string;
  /** `false` seeds the owner's grant row with no membership beside it. */
  ownerMember?: boolean;
  /** The organization the owner's membership is held in, when not the grant's. */
  ownerMemberOrganization?: string;
  /** `false` seeds no grant row for the owner: what they read comes from `baseline` alone. */
  ownerGrant?: boolean;
  /** A baseline set every found user holds, outside any organization. */
  baseline?: PermissionSet;
  /** The organization the link carries; `null` stores a link that carries none. */
  linkOrganization?: string | null;
  /** Dispatcher twin only: how the `security` lookup answers. */
  securityLookup?: 'served' | 'never-registered' | 'fails';
  /** The unit code the shared order holds. */
  unitCode?: string;
  /** The request's `Accept-Language`. */
  acceptLanguage?: string;
}

async function harness(mount: Mount, link: Link = {}) {
  const ownerSet = link.ownerSet ?? OWNER_SET;
  const { middleware, security } = await bootSecurity(ownerSet, link.baseline);
  const tables: Record<string, any[]> = {
    [OBJECT]: [{ ...ROW }],
    [ORDER]: [{
      id: RECORD, weight: 18.5, quantity: 4, unit_code: link.unitCode ?? 'BOX_12', lines: 3, owner_id: OWNER, organization_id: ORG,
    }],
    sys_unit: UNITS.map((unit) => ({ ...unit })),
    ai_conversations: [{ id: CONVERSATION, title: 'SYNTH-TITLE', owner_id: OWNER }],
    ai_messages: [{ id: 'm1', conversation_id: CONVERSATION, content: 'SYNTH-CONTENT', contact_phone: '13987654321', created_at: '2026-01-01T00:00:00.000Z' }],
    sys_user: [{ id: OWNER, email: 'owner@synthetic.test' }],
    sys_member: link.ownerMember === false ? [] : [{
      id: 'mem_1', user_id: OWNER, organization_id: link.ownerMemberOrganization ?? link.ownerGrantOrganization ?? ORG, role: 'member',
    }],
    sys_user_permission_set: link.ownerGrant === false ? []
      : [{ id: 'ups_1', user_id: OWNER, permission_set: ownerSet.name, organization_id: link.ownerGrantOrganization ?? ORG }],
    sys_share_link: [{
      id: 'shl_synthetic_01', token: TOKEN, object_name: link.object ?? OBJECT, record_id: link.record ?? RECORD,
      permission: 'view', audience: 'link_only', expires_at: null, email_allowlist: null, password_hash: null,
      redact_fields: link.redactFields ?? null, label: null, revoked_at: null,
      created_by: link.createdBy === undefined ? OWNER : link.createdBy,
      ...(link.linkOrganization === null ? {} : { organization_id: link.linkOrganization ?? ORG }),
      created_at: new Date().toISOString(), last_used_at: null, use_count: 0,
    }],
  };
  const engine = bindTestSecurityCatalog(makeEngine(middleware, tables), { permissions: [ownerSet as any] });
  const svc = new ShareLinkService({ engine: engine as any });
  const headers = link.acceptLanguage ? { 'accept-language': link.acceptLanguage } : {};

  return async (route: 'resolve' | 'messages'): Promise<{ status: number; body: any }> => {
    if (mount === 'dispatcher twin') {
      const lookup = link.securityLookup ?? 'served';
      const deps: any = {
        resolveService: async (_c: any, name: string) =>
          name === SHARE_LINK_SERVICE ? svc : name === 'objectql' ? engine : name === 'i18n' ? UNIT_I18N
            : name === 'security' && lookup === 'served' ? security : undefined,
        resolveServiceOrLoud: async (_c: any, name: string) => {
          if (name === 'security' && lookup === 'fails') throw new Error('security factory failed');
          return undefined;
        },
        getRequestKernelService: async (_c: any, name: string) => (name === 'objectql' ? engine : undefined),
        success: (data: any) => ({ status: 200, body: { success: true, data } }),
        error: (message: string, httpStatus = 500, details?: any) => apiErrorResponse({ message, httpStatus, details }),
        routeNotFound: (r: string) => apiErrorResponse({ message: `Route not found: ${r}`, httpStatus: 404 }),
        errorFromThrown: (e: any) => apiErrorResponse({ message: String(e?.message ?? e), httpStatus: 500 }),
      };
      const res = await handleShareLinksRequest(deps as DomainHandlerDeps, `/${TOKEN}/${route}`, 'GET', undefined, {}, {
        executionContext: {}, request: { headers },
      } as unknown as HttpProtocolContext);
      if (!res.handled || !res.response) throw new Error(`the dispatcher twin did not handle ${route}`);
      const r = res.response as { status: number; body: any };
      return { status: r.status, body: r.body };
    }
    const http = new RouteRecorder();
    registerShareLinkRoutes(http as any, svc, engine as any, { basePath: BASE, security: () => security, i18n: () => UNIT_I18N });
    const handler = http.routes.get(`GET ${BASE}/:token/${route}`);
    if (!handler) throw new Error(`${route} route was not mounted`);
    const captured = { status: 200, body: undefined as any };
    const res: any = {
      json: (data: any) => { captured.body = data; },
      send: () => undefined,
      status: (code: number) => { captured.status = code; return res; },
      header: () => res,
    };
    await handler({ params: { token: TOKEN }, query: {}, headers, method: 'GET', path: `${BASE}/${TOKEN}/${route}` }, res);
    return captured;
  };
}

describe.each(MOUNTS)('%s: a public share link serves no more than its owner may read, shaped for an anonymous reader', (mount) => {
  it('masks a masked field, withholds a field the owner cannot read, and passes on none of the owner\'s capabilities', async () => {
    const res = await (await harness(mount))('resolve');
    expect(res.status).toBe(200);
    const record = res.body.data.record;
    expect(record.name).toBe('SYNTH-NAME');
    expect(record.bank).toBe('***************1234');
    expect(record.phone).toBe('138****5678');
    expect('ssn' in record).toBe(false);
    expect('salary' in record).toBe(false);
    expect('salary' in res.body.data.fields).toBe(false);
  });

  it('the link\'s redactFields still narrow the answer further', async () => {
    const res = await (await harness(mount, { redactFields: ['name'] }))('resolve');
    expect(res.status).toBe(200);
    expect('name' in res.body.data.record).toBe(false);
    expect(res.body.data.record.bank).toBe('***************1234');
  });

  it('a link that names no owner still serves, in the anonymous-reader shape alone', async () => {
    const res = await (await harness(mount, { createdBy: null }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record.bank).toBe('***************1234');
    expect('ssn' in res.body.data.record).toBe(false);
    expect(res.body.data.record.salary).toBe('SYNTH-SALARY-01');
  });

  it('a link whose owner is found but lost read on the object still answers, and serves no field of the record', async () => {
    const res = await (await harness(mount, { ownerSet: OWNER_SET_NO_READ }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner is judged in the link\'s organization: one found holding no grant there is served no field, whatever they hold elsewhere', async () => {
    const res = await (await harness(mount, { ownerGrantOrganization: OTHER_ORG }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner cap applies the membership rule: an owner with grants in the link\'s organization but no current membership there is served no field', async () => {
    // Control: the same grant rows with the membership beside them serve the record's fields.
    const member = await (await harness(mount))('resolve');
    expect(member.status).toBe(200);
    expect(member.body.data.record.name).toBe('SYNTH-NAME');
    expect(member.body.data.record.bank).toBe('***************1234');
    const res = await (await harness(mount, { ownerMember: false }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('the owner cap applies the membership rule to the messages a conversation link exposes', async () => {
    const res = await (await harness(mount, { object: 'ai_conversations', record: CONVERSATION, ownerMember: false }))('messages');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual({});
  });

  it('a link that carries no organization judges its owner with no organization: organization-scoped grants do not count', async () => {
    const res = await (await harness(mount, { linkOrganization: null }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('a link whose owner is no longer a member of its organization serves no field, whatever the baseline set reads', async () => {
    // Control: the owner reads the object only through the baseline set, and
    // with a membership in the link's organization is served its fields.
    const member = await (await harness(mount, { baseline: BASELINE_SET, ownerGrant: false }))('resolve');
    expect(member.status).toBe(200);
    expect(member.body.data.record.name).toBe('SYNTH-NAME');
    expect(member.body.data.record.bank).toBe('***************1234');
    const res = await (await harness(mount, { baseline: BASELINE_SET, ownerGrant: false, ownerMember: false }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('a link whose owner is no longer a member of its organization serves no field of the messages, whatever the baseline set reads', async () => {
    const conversation = { object: 'ai_conversations', record: CONVERSATION, baseline: BASELINE_SET, ownerGrant: false };
    const member = await (await harness(mount, conversation))('messages');
    expect(member.status).toBe(200);
    expect(member.body.data[0].content).toBe('SYNTH-CONTENT');
    const res = await (await harness(mount, { ...conversation, ownerMember: false }))('messages');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual({});
  });

  it('a link whose owner is a member elsewhere, granted in the link\'s organization, serves no field, whatever the baseline set reads', async () => {
    const res = await (await harness(mount, { baseline: BASELINE_SET, ownerMemberOrganization: OTHER_ORG }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('a link that carries no organization serves what its owner reads with none: the baseline set\'s fields', async () => {
    const res = await (await harness(mount, { baseline: BASELINE_SET, ownerGrant: false, ownerMember: false, linkOrganization: null }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record.name).toBe('SYNTH-NAME');
    expect(res.body.data.record.bank).toBe('***************1234');
  });

  it('a link whose owner no longer exists still serves, in the anonymous-reader shape alone', async () => {
    const res = await (await harness(mount, { createdBy: 'u_gone' }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record.phone).toBe('138****5678');
    expect('ssn' in res.body.data.record).toBe(false);
    expect(res.body.data.record.salary).toBe('SYNTH-SALARY-01');
  });

  it('the messages a conversation link exposes are served in the same shape', async () => {
    const res = await (await harness(mount, { object: 'ai_conversations', record: CONVERSATION }))('messages');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('SYNTH-CONTENT');
    expect(res.body.data[0].contact_phone).toBe('139****4321');
  });
});

describe('dispatcher twin: the security service lookup', () => {
  it('a lookup that fails serves no field of the record', async () => {
    const res = await (await harness('dispatcher twin', { securityLookup: 'fails' }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({});
    expect(res.body.data.fields).toEqual({});
  });

  it('a lookup that fails serves no field of the messages', async () => {
    const res = await (await harness('dispatcher twin', { object: 'ai_conversations', record: CONVERSATION, securityLookup: 'fails' }))('messages');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{}]);
  });

  it('a service nothing registered leaves the declarations\' shape', async () => {
    const res = await (await harness('dispatcher twin', { securityLookup: 'never-registered' }))('resolve');
    expect(res.status).toBe(200);
    expect(res.body.data.record.bank).toBe('***************1234');
    expect('ssn' in res.body.data.record).toBe(false);
    expect(res.body.data.record.salary).toBe('SYNTH-SALARY-01');
  });
});

describe.each(MOUNTS)('%s: a shared quantity carries the unit it is in', (mount) => {
  const order = async (link: Link = {}) => {
    const res = await (await harness(mount, { object: ORDER, ownerSet: ORDER_SET, ...link }))('resolve');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data as { record: Record<string, unknown>; fields: Record<string, any> };
  };

  it('a fixed unit by the platform\'s name for it, in the request\'s language', async () => {
    expect((await order({ acceptLanguage: 'zh-CN,zh;q=0.9' })).fields.weight.unit).toEqual({ code: 'KGM', label: '千克' });
    expect((await order()).fields.weight.unit).toEqual({ code: 'KGM', label: 'kilogram' });
  });

  it('a unit in a field by the name the record\'s own organization gave it, on the quantity and on the field', async () => {
    const { record, fields } = await order();
    expect(record).toMatchObject({ quantity: 4, unit_code: 'BOX_12' });
    expect(fields.quantity).toEqual({ label: 'Quantity', type: 'number', unit: { code: 'BOX_12', label: '十二件箱' } });
    expect(fields.unit_code).toEqual({ label: 'Unit', type: 'text', unit: { code: 'BOX_12', label: '十二件箱' } });
    expect(fields.lines, 'a plain number names no unit').toEqual({ label: 'Lines', type: 'number' });
  });

  it.each([
    ['the link redacts it', { redactFields: ['unit_code'] }],
    ['the owner may not read it', {
      ownerSet: { ...(ORDER_SET as any), fields: { [`${ORDER}.unit_code`]: { readable: false, editable: false } } } as PermissionSet,
    }],
  ] as Array<[string, Link]>)('a unit field the link does not share is not read for the quantity: %s', async (_why, link) => {
    const { record, fields } = await order(link);
    expect(record.quantity).toBe(4);
    expect(fields.quantity).toEqual({ label: 'Quantity', type: 'number' });
    expect(JSON.stringify({ record, fields })).not.toMatch(/BOX_12|十二件箱|unit_code/);
  });

  it('a unit with no name to show keeps its bare code: a retired one, and one the owner may not read', async () => {
    expect((await order({ unitCode: 'CRATE_9' })).fields.quantity.unit).toEqual({ code: 'CRATE_9' });
    const { sys_unit: _units, ...objects } = (ORDER_SET as any).objects;
    const blind = await order({ ownerSet: { ...(ORDER_SET as any), objects } as PermissionSet });
    expect(blind.fields.quantity.unit).toEqual({ code: 'BOX_12' });
    expect((await order({ createdBy: null })).fields.quantity.unit, 'no owner to read as').toEqual({ code: 'BOX_12' });
  });
});
