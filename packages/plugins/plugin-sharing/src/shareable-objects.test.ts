// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30209 row 5 B] The objects a sharing rule can take effect on, and the door
 * that serves them, `GET /api/v1/sharing/shareable-objects`.
 *
 * Real `ObjectQL` + `SqlDriver` (better-sqlite3 `:memory:`) holding the object
 * shapes the save-time refusal distinguishes, with the real `SharingService`
 * and `SharingRuleService`, and the save doors' guard bound — so "listed" is
 * compared with what a save actually does, not with a restatement of it.
 *
 *  - the list holds exactly the objects the save doors admit a rule on;
 *    every object it leaves out is one `defineRule` refuses with
 *    `SHARING_NOT_ENABLED` (the one-verdict pin);
 *  - business objects come before platform objects, each group by label;
 *  - the platform's credential and session objects (as their packages declare
 *    them) are not listed, and a rule on any of them is refused at save;
 *  - the sharing-rule surface's admission decides who may ask;
 *  - the door: anonymous, a held sign-in and a query parameter are refused by
 *    envelope before the list is read; a member without the admin surface is
 *    refused `PERMISSION_DENIED` through the real resolver and the real
 *    service; an administrator resolved the same way is served the list;
 *  - the labels and their order are the request's language: translated where a
 *    translation exists, as declared where none does, and the answer says it
 *    varies by language.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindSecurityCatalogReader, createMemoryI18n, currentCredentialUseClient, hashApiKey, type SecurityCatalogReader } from '@objectstack/core';
import { SysSecret } from '@objectstack/platform-objects';
import {
  SysAccount, SysApiKey, SysJwks, SysOauthAccessToken, SysOauthApplication, SysOauthConsent, SysSession,
  SysTwoFactor, SysVerification,
} from '@objectstack/platform-objects/identity';
import { ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ShareLinkLabelI18n, ShareLinkLabelProtocol } from '@objectstack/types';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { bindRuleObjectEnforcementGuard } from './rule-hooks.js';
import { listShareableObjects, ShareableObjectsUnavailableError, SharingRulesNotRunningError } from './shareable-objects.js';
import { SHAREABLE_OBJECTS_ROUTE, registerShareableObjectsRoutes } from './shareable-objects-routes.js';
import { SHARING_HTTP_DOORS_SERVICE, SharingServicePlugin, type SharingHttpDoors } from './sharing-plugin.js';
import { recordUnitFormMessages } from './translations/record-unit-form.js';
import { SHARING_ROUTE_LEDGER } from './sharing-route-ledger.js';

const ORG = 'org_30209';

const ADMIN = {
  userId: 'usr_admin', organizationId: ORG, tenantId: ORG,
  positions: [], permissions: [], systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;
const LEGACY_ADMIN = { ...ADMIN, systemPermissions: ['manage_platform_settings'] } as unknown as ExecutionContext;
const MEMBER = { ...ADMIN, userId: 'usr_member', systemPermissions: [] } as unknown as ExecutionContext;
/** Holds the org-scoped capability but resolved no organization (ADR-0111 D6 / #8158). */
const ORGLESS_ADMIN = {
  userId: 'usr_orgless', positions: [], permissions: [], systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;

const text = (name: string) => ({ type: 'text', name, label: name });
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

/** Every object the boot registers, by the verdict the save doors give a rule on it. */
const ADMITTED = {
  /** private model + owner: the ordinary enforced business object. */
  deal: 'os30209_deal',
  /** a second business object, to pin the label order (label "Account" < "Deal"). */
  account: 'os30209_account',
  /** public model WITH an owner column: admitted (its external members are still granted). */
  notice: 'os30209_notice',
  /** a platform object under enforcement: listed, after the business objects. */
  sysCase: 'sys_os30209_case',
} as const;
const REFUSED = {
  /** the `sys_session` shape: no owner, no model. */
  session: 'os30209_session',
  /** a platform object that bypasses record sharing (plugin default bypass list). */
  sysUser: 'sys_user',
  /** a detail under its master. */
  line: 'os30209_line',
  /** the sharing-rule store itself: `isSystem` with no model (public) and no owner. */
  rule: 'sys_sharing_rule',
} as const;

const RULE_FIELDS = Object.fromEntries(
  ['organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json', 'recipient_type',
    'recipient_id', 'access_level', 'managed_by', 'created_at', 'updated_at'].map((f) => [f, text(f)]),
);

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.disconnect().catch(() => undefined);
  vi.restoreAllMocks();
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL({ logger: silent });
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'single');
  const recordFields = { id: { ...text('id'), primary: true }, stage: text('stage'), organization_id: text('organization_id') };
  const owned = { ...recordFields, owner_id: text('owner_id') };
  ql.registerObject({ name: ADMITTED.deal, label: 'Deal', sharingModel: 'private', fields: owned } as never);
  ql.registerObject({ name: ADMITTED.account, label: 'Account', sharingModel: 'read', fields: owned } as never);
  ql.registerObject({ name: ADMITTED.notice, label: 'Notice', sharingModel: 'public_read_write', fields: owned } as never);
  ql.registerObject({ name: ADMITTED.sysCase, label: 'Case', isSystem: true, sharingModel: 'private', fields: owned } as never);
  ql.registerObject({ name: REFUSED.session, label: 'Session', ownership: 'none', fields: recordFields } as never);
  ql.registerObject({ name: REFUSED.sysUser, label: 'User', isSystem: true, sharingModel: 'private', fields: owned } as never);
  ql.registerObject({
    name: REFUSED.line, label: 'Line', sharingModel: 'controlled_by_parent', fields: owned,
  } as never);
  ql.registerObject({
    name: REFUSED.rule, label: 'Sharing Rule', isSystem: true,
    fields: { id: { ...text('id'), primary: true }, ...RULE_FIELDS, active: { type: 'boolean', name: 'active', label: 'Active' } },
  } as never);
  await driver.initObjects([REFUSED.rule].map((name) => ({ name, fields: (ql as any).getSchema(name).fields }) as never));
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  bindRuleObjectEnforcementGuard(ql as never, sharing);
  return { ql, rules, sharing };
}

/** A deployment that serves no rule with the business unit on the record. */
const NOT_SERVED = { served: false, choice: () => ({ fields: [] }) };
const NOT_SERVED_TEXT = recordUnitFormMessages.en.recordUnitNotServed;

const names = (list: Array<{ name: string }>) => list.map((o) => o.name);

describe('[#30209] the objects a sharing rule can take effect on — the list', () => {
  it('lists the admitted objects, business first and each group by label, and none of the refused ones', async () => {
    const { rules } = await boot();
    const listed = rules.listShareableObjects(ADMIN).objects;
    expect(listed).toEqual([
      { name: ADMITTED.account, label: 'Account', system: false },
      { name: ADMITTED.deal, label: 'Deal', system: false },
      { name: ADMITTED.notice, label: 'Notice', system: false },
      { name: ADMITTED.sysCase, label: 'Case', system: true },
    ]);
    for (const refused of Object.values(REFUSED)) expect(names(listed)).not.toContain(refused);
  });

  it('one verdict: every object left out is one defineRule refuses with SHARING_NOT_ENABLED, every listed one it does not', async () => {
    const { ql, rules } = await boot();
    const listed = new Set(names(rules.listShareableObjects(ADMIN).objects));
    const registered = Object.keys((ql as any).getConfigs());
    expect(registered.length).toBeGreaterThanOrEqual(8);
    for (const object of registered) {
      const err = await rules.defineRule({
        name: `r_${object}`, label: object, object, recipientType: 'position', recipientId: 'sales_rep',
        criteria: { stage: 'won' },
      } as never, ADMIN).then(() => undefined, (x: unknown) => x as Error & { code?: string; status?: number });
      const refusedForObject = err?.code === 'SHARING_NOT_ENABLED' && err?.status === 422;
      expect(refusedForObject, `${object}: listed=${listed.has(object)} defineRule=${err?.message ?? 'saved'}`)
        .toBe(!listed.has(object));
    }
  });

  it('a platform object is one the registry marks isSystem or one named sys_', () => {
    const configs = {
      zeta: { name: 'zeta', label: 'Zeta' },
      sys_alpha: { name: 'sys_alpha', label: 'Alpha' },
      flagged: { name: 'flagged', label: 'Beta', isSystem: true },
      bare: { name: 'bare' },
    };
    expect(listShareableObjects({ getConfigs: () => configs }, () => null, NOT_SERVED).objects).toEqual([
      { name: 'bare', label: 'bare', system: false },
      { name: 'zeta', label: 'Zeta', system: false },
      { name: 'sys_alpha', label: 'Alpha', system: true },
      { name: 'flagged', label: 'Beta', system: true },
    ]);
  });

  it('an engine that cannot enumerate its objects is told so, never answered with an empty list', () => {
    expect(() => listShareableObjects({}, () => null, NOT_SERVED)).toThrow(ShareableObjectsUnavailableError);
  });
});

describe('[#30209] objects holding credentials and sessions are not listed, and a rule on them is refused', () => {
  /** The platform's credential and session objects, as their packages declare them. */
  const CREDENTIAL_OBJECTS = [
    SysSession, SysAccount, SysVerification, SysApiKey, SysTwoFactor,
    SysOauthApplication, SysOauthAccessToken, SysOauthConsent, SysJwks, SysSecret,
  ];

  it('none of them is listed, and defineRule refuses each with SHARING_NOT_ENABLED 422', async () => {
    const { ql, rules } = await boot();
    for (const def of CREDENTIAL_OBJECTS) ql.registerObject(def as never);
    const credentialNames = CREDENTIAL_OBJECTS.map((d) => (d as { name: string }).name);
    expect(credentialNames).toEqual(expect.arrayContaining(['sys_session', 'sys_account', 'sys_api_key', 'sys_secret']));
    for (const name of credentialNames) expect((ql as any).getSchema(name), `${name} registered`).toBeTruthy();

    const listed = names(rules.listShareableObjects(ADMIN).objects);
    expect(listed.filter((n) => credentialNames.includes(n))).toEqual([]);
    // CONTROL: the same list still serves the enforced objects beside them.
    expect(listed).toContain(ADMITTED.deal);

    for (const object of credentialNames) {
      const err = await rules.defineRule({
        name: `r_${object}`, label: object, object, recipientType: 'position', recipientId: 'sales_rep',
        criteria: { id: 'x' },
      } as never, ADMIN).then(() => undefined, (x: unknown) => x as Error & { code?: string; status?: number });
      expect([err?.code, err?.status], `${object}: ${err?.message ?? 'saved'}`).toEqual(['SHARING_NOT_ENABLED', 422]);
    }
  });
});

describe('[#30209] the list is admitted as the sharing-rule surface admits', () => {
  it('a member without manage_sharing is refused PERMISSION_DENIED', async () => {
    const { rules } = await boot();
    expect(() => rules.listShareableObjects(MEMBER)).toThrow(/^PERMISSION_DENIED: .*manage_sharing/);
  });

  it('a manage_sharing holder with no organization resolved is refused PERMISSION_DENIED', async () => {
    const { rules } = await boot();
    expect(() => rules.listShareableObjects(ORGLESS_ADMIN)).toThrow(/^PERMISSION_DENIED: .*active organization/);
  });

  it('CONTROL: the legacy manage_platform_settings gate is admitted, as on every verb of the surface', async () => {
    const { rules } = await boot();
    expect(names(rules.listShareableObjects(LEGACY_ADMIN).objects)).toContain(ADMITTED.deal);
  });
});

// ── the door ────────────────────────────────────────────────────────────────

/** The sessions the fake auth service knows, by bearer token. */
const SESSIONS: Record<string, { userId: string; authGate?: { code: string; message: string } }> = {
  admin: { userId: 'usr_admin' },
  member: { userId: 'usr_member' },
  held: { userId: 'usr_admin', authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } },
};

/** The one permission set this rig's catalog serves: it confers the sharing-rule admin capability. */
const SHARING_ADMIN_SET = 'os30209_sharing_admin';

function catalogServing(): SecurityCatalogReader {
  const entry = { type: 'permission', name: SHARING_ADMIN_SET, definition: { name: SHARING_ADMIN_SET, systemPermissions: ['manage_sharing'] }, source: 'registry' };
  return {
    async resolve(type: string, name: string) {
      return type === 'permission' && name === SHARING_ADMIN_SET ? entry : undefined;
    },
    async list(type: string) {
      return type === 'permission' ? [entry] : [];
    },
  } as unknown as SecurityCatalogReader;
}

/**
 * The grant store the platform resolver reads the caller's grants from: the
 * administrator holds {@link SHARING_ADMIN_SET} in {@link ORG}, the member
 * holds nothing; both are members of {@link ORG}.
 */
function grantStore() {
  const rows: Record<string, Array<Record<string, unknown>>> = {
    sys_user_permission_set: [{ id: 'ups_admin', user_id: 'usr_admin', permission_set: SHARING_ADMIN_SET, organization_id: ORG }],
    sys_member: [
      { id: 'm_admin', user_id: 'usr_admin', organization_id: ORG, role: 'member' },
      { id: 'm_member', user_id: 'usr_member', organization_id: ORG, role: 'member' },
    ],
  };
  const matches = (row: Record<string, unknown>, where: unknown): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where as Record<string, unknown>).every(([k, v]) => {
      if (k === '$and' && Array.isArray(v)) return v.every((w) => matches(row, w));
      if (k === '$or' && Array.isArray(v)) return v.some((w) => matches(row, w));
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const op = v as Record<string, unknown>;
        if ('$in' in op && Array.isArray(op.$in)) return op.$in.includes(row[k]);
        if ('$eq' in op) return row[k] === op.$eq;
        return true;
      }
      return row[k] === v;
    });
  };
  const store = {
    find: async (object: string, opts?: { where?: unknown; filter?: unknown; limit?: number }) => {
      const matched = (rows[object] ?? []).filter((r) => matches(r, opts?.where ?? opts?.filter));
      return typeof opts?.limit === 'number' ? matched.slice(0, opts.limit) : matched;
    },
    findOne: async (object: string, opts?: { where?: unknown; filter?: unknown }) =>
      (rows[object] ?? []).find((r) => matches(r, opts?.where ?? opts?.filter)) ?? null,
  };
  bindSecurityCatalogReader(store, catalogServing());
  return store;
}

type DoorHandler = (req: unknown, res: unknown) => Promise<void>;

/** An `IHttpServer` that keeps what is registered on it, by `VERB path`. */
function routeCollector() {
  const handlers = new Map<string, DoorHandler>();
  const add = (verb: string) => vi.fn((path: string, handler: DoorHandler) => { handlers.set(`${verb} ${path}`, handler); });
  const http = {
    get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), use: vi.fn(),
  };
  return { http, handlers };
}

/** An auth service that signs in the bearers {@link SESSIONS} names. */
function sessionAuth() {
  return {
    api: {
      getSession: vi.fn(async (input: { headers: Headers }) => {
        const bearer = input.headers.get('authorization')?.replace(/^Bearer /, '');
        const s = bearer ? SESSIONS[bearer] : undefined;
        if (!s) return null;
        return {
          user: { id: s.userId, email: `${s.userId}@example.test`, ...(s.authGate ? { authGate: s.authGate } : {}) },
          session: { id: `ses_${bearer}`, userId: s.userId, activeOrganizationId: ORG },
        };
      }),
    },
  };
}

function door(
  list: SharingRuleService['listShareableObjects'],
  services: { i18n?: ShareLinkLabelI18n; protocol?: ShareLinkLabelProtocol } = {},
) {
  const { http, handlers } = routeCollector();
  const auth = sessionAuth();
  const listSpy = vi.fn(list);
  const store = grantStore();
  registerShareableObjectsRoutes(http as never, {
    getEngine: () => store,
    getAuth: () => auth as never,
    tenancy: undefined,
    getI18n: () => services.i18n,
    getProtocol: () => services.protocol,
    listShareableObjects: listSpy,
  });
  return { call: doorCaller(handlers), listSpy };
}

/** Calls the door registered in `handlers`, checking every answer is the platform envelope. */
function doorCaller(handlers: ReadonlyMap<string, DoorHandler>) {
  return async function call(opts: { bearer?: string; query?: Record<string, string>; language?: string } = {}) {
    const handler = handlers.get(`GET ${SHAREABLE_OBJECTS_ROUTE}`);
    if (!handler) throw new Error('the door mounted no GET handler at its route');
    const answer: { status: number; body: any; headers: Record<string, unknown> } = { status: 0, body: undefined, headers: {} };
    const res = {
      status: (code: number) => { answer.status = code; return res; },
      json: (body: unknown) => { answer.body = body; },
      header: (name: string, value: unknown) => { answer.headers[name] = value; return res; },
      send: () => undefined,
    };
    await handler(
      {
        params: {},
        query: opts.query ?? {},
        headers: {
          ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}),
          ...(opts.language ? { 'accept-language': opts.language } : {}),
        },
        method: 'GET',
        path: SHAREABLE_OBJECTS_ROUTE,
      },
      res,
    );
    expect(envelopeViolations(answer.body), JSON.stringify(answer.body)).toEqual([]);
    return answer;
  };
}

/** The refusal envelope's `code` and `status`, after checking the error parses as the declared `ApiError`. */
function envelope(answer: { status: number; body: any }): [unknown, number] {
  expect(answer.body?.success).toBe(false);
  expect(ApiErrorSchema.safeParse(answer.body.error).success, JSON.stringify(answer.body.error)).toBe(true);
  return [answer.body.error.code, answer.status];
}

describe('[#30209] the shareable-objects door — mounted', () => {
  it('registers exactly one route: GET /api/v1/sharing/shareable-objects', () => {
    const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn() };
    registerShareableObjectsRoutes(http as never, {} as never);
    expect(http.get.mock.calls.map((c) => c[0])).toEqual(['/api/v1/sharing/shareable-objects']);
    for (const verb of ['post', 'put', 'patch', 'delete', 'use'] as const) expect(http[verb]).not.toHaveBeenCalled();
  });
});

describe('[#30209] the shareable-objects door — answers', () => {
  it('serves an administrator the list, through the platform resolver and the real service', async () => {
    const { rules } = await boot();
    const d = door((context) => rules.listShareableObjects(context));
    const answer = await d.call({ bearer: 'admin' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.success).toBe(true);
    expect(names(answer.body.data.objects)).toEqual([ADMITTED.account, ADMITTED.deal, ADMITTED.notice, ADMITTED.sysCase]);
    // The context the service received is the resolved administrator, organization included.
    const [context] = d.listSpy.mock.calls[0]!;
    expect(context.userId).toBe('usr_admin');
    expect(context.tenantId).toBe(ORG);
    expect(context.systemPermissions).toContain('manage_sharing');
  });

  it('refuses a member without the sharing-rule admin surface 403 PERMISSION_DENIED, and lists nothing', async () => {
    const { rules } = await boot();
    const d = door((context) => rules.listShareableObjects(context));
    const answer = await d.call({ bearer: 'member' });
    expect(envelope(answer)).toEqual(['PERMISSION_DENIED', 403]);
    expect(answer.body.error.message).toMatch(/manage_sharing/);
    expect(answer.body.data).toBeUndefined();
  });

  it('refuses an anonymous caller 401 UNAUTHENTICATED before the list is read', async () => {
    const d = door(() => { throw new Error('must not be read'); });
    expect(envelope(await d.call())).toEqual(['UNAUTHENTICATED', 401]);
    expect(d.listSpy).not.toHaveBeenCalled();
  });

  it('refuses a held sign-in 403 with the policy code before the list is read', async () => {
    const d = door(() => { throw new Error('must not be read'); });
    expect(envelope(await d.call({ bearer: 'held' }))).toEqual(['PASSWORD_EXPIRED', 403]);
    expect(d.listSpy).not.toHaveBeenCalled();
  });

  it('refuses a query parameter 400 VALIDATION_ERROR naming it, never ignoring it', async () => {
    const d = door(() => { throw new Error('must not be read'); });
    const answer = await d.call({ bearer: 'admin', query: { object: 'os30209_deal' } });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(answer.body.error.message).toContain("'object'");
    expect(d.listSpy).not.toHaveBeenCalled();
  });

  it('answers 501 NOT_IMPLEMENTED when no sharing-rule service runs, never an empty list', async () => {
    const d = door(() => { throw new SharingRulesNotRunningError(); });
    const answer = await d.call({ bearer: 'admin' });
    expect(envelope(answer)).toEqual(['NOT_IMPLEMENTED', 501]);
    expect(answer.body.data).toBeUndefined();
  });

  it('answers a list that cannot be read 500 INTERNAL_ERROR, never an empty list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const d = door(() => { throw new ShareableObjectsUnavailableError(); });
    const answer = await d.call({ bearer: 'admin' });
    expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
    expect(answer.body.data).toBeUndefined();
  });
});

/** [#31898] A data engine that knows one API key, and records the client facts its use stamp runs with. */
function keyEngine31898(key: string, owner: string, stamps: unknown[]) {
  const keyHash = hashApiKey(key);
  return {
    find: async (object: string, q: any = {}) =>
      object === 'sys_api_key' && q?.where?.key === keyHash
        ? [{ id: 'key_31898', key: keyHash, user_id: owner, revoked: false, scopes: '[]', expires_at: '2999-01-01T00:00:00Z' }]
        : object === 'sys_user' && (q?.where?.id === owner || q?.where?.id?.$in?.includes?.(owner))
          ? [{ id: owner }]
          : [],
    findOne: async () => null,
    update: async () => {
      stamps.push(currentCredentialUseClient() ?? null);
      return {};
    },
  };
}

/** [#31898] The auth service's trust rule, recording what each door handed it. */
function trustRule31898(handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }>) {
  return (transport: { headers?: Record<string, unknown>; remoteAddress?: string }) => {
    handed.push(transport);
    return '203.0.113.7';
  };
}

const REQUEST_31898 = {
  headers: { 'user-agent': 'ci-agent/3.1', 'x-forwarded-for': '198.51.100.9' },
  remoteAddress: '10.0.0.5',
};

/**
 * [#31898] The door hands where the request came from to the key's use stamp:
 * the transport's peer and the headers go to the auth service's trust rule, and
 * the address it establishes is what the `credential_use` row records, with the
 * user agent. The door reads no forwarded header itself.
 */
describe('[#31898] the shareable-objects door hands its client facts to the key\'s use stamp', () => {
  it('the stamp runs with the address the trust rule established from the peer, and the user agent', async () => {
    const stamps: unknown[] = [];
    const handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }> = [];
    const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const http = {
      get: (path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(path, handler),
      post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn(),
    };
    const KEY_31898 = 'osk_shareable_objects_31898';
    registerShareableObjectsRoutes(http as never, {
      getEngine: () => keyEngine31898(KEY_31898, 'u_key_31898', stamps),
      getAuth: () => ({ api: { getSession: async () => null }, resolveClientAddress: trustRule31898(handed) }) as never,
      tenancy: undefined,
      getI18n: () => undefined,
      getProtocol: () => undefined,
      listShareableObjects: () => ({ objects: [], recordUnits: { served: true } }),
    });
    const res = { status: () => res, json: () => undefined, header: () => res, send: () => undefined };
    await handlers.get(SHAREABLE_OBJECTS_ROUTE)!(
      {
        params: {},
        query: {},
        headers: { ...REQUEST_31898.headers, 'x-api-key': KEY_31898 },
        remoteAddress: REQUEST_31898.remoteAddress,
        method: 'GET',
        path: SHAREABLE_OBJECTS_ROUTE,
      },
      res,
    );
    expect(handed).toHaveLength(1);
    expect(handed[0].remoteAddress).toBe('10.0.0.5');
    expect(handed[0].headers?.['x-forwarded-for'], 'handed over raw: the auth service decides whether it counts').toBe('198.51.100.9');
    expect(stamps).toEqual([{ ipAddress: '203.0.113.7', userAgent: 'ci-agent/3.1' }]);
  });
});

describe('[#45262] the labels are read in the request\'s language', () => {
  /** What the door answered before it read a language: the declared labels, in English order. */
  const DECLARED = [
    { name: ADMITTED.account, label: 'Account', system: false },
    { name: ADMITTED.deal, label: 'Deal', system: false },
    { name: ADMITTED.notice, label: 'Notice', system: false },
    { name: ADMITTED.sysCase, label: 'Case', system: true },
  ];

  /** A deployment that translates every listed object but the notice into Simplified Chinese. */
  function i18nWithChinese(): ShareLinkLabelI18n {
    const i18n = createMemoryI18n();
    i18n.loadTranslations('en', { objects: { [ADMITTED.account]: { label: 'Account' }, [ADMITTED.deal]: { label: 'Deal' } } });
    i18n.loadTranslations('zh-CN', {
      objects: { [ADMITTED.account]: { label: '客户' }, [ADMITTED.deal]: { label: '订单' }, [ADMITTED.sysCase]: { label: '工单' } },
    });
    return i18n as ShareLinkLabelI18n;
  }

  it('Simplified Chinese: every translated object by its translation, the rest as declared, ordered by the label listed', async () => {
    const { rules } = await boot();
    const d = door((context, request) => rules.listShareableObjects(context, request), { i18n: i18nWithChinese() });
    const answer = await d.call({ bearer: 'admin', language: 'zh-CN,zh;q=0.9,en;q=0.8' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    // Pinyin order: 订单 (dingdan) before 客户 (kehu), the reverse of the English order.
    const business = answer.body.data.objects.filter((o: { system: boolean }) => !o.system);
    expect(business.filter((o: { name: string }) => o.name !== ADMITTED.notice)).toEqual([
      { name: ADMITTED.deal, label: '订单', system: false },
      { name: ADMITTED.account, label: '客户', system: false },
    ]);
    expect(business).toContainEqual({ name: ADMITTED.notice, label: 'Notice', system: false });
    expect(answer.body.data.objects.at(-1)).toEqual({ name: ADMITTED.sysCase, label: '工单', system: true });
    expect(answer.headers.Vary).toEqual(['Accept-Language']);
  });

  it('English: the answer is the declared one, with translations loaded and without', async () => {
    const { rules } = await boot();
    for (const services of [{ i18n: i18nWithChinese() }, {}]) {
      const d = door((context, request) => rules.listShareableObjects(context, request), services);
      for (const language of ['en-US,en;q=0.9', 'en', undefined]) {
        const answer = await d.call({ bearer: 'admin', language });
        expect(answer.body, String(language)).toEqual({ success: true, data: { objects: DECLARED, recordUnits: { served: false, because: NOT_SERVED_TEXT } } });
      }
    }
  });

  it('a renamed object keeps its rename: the packaged translation named the old label', async () => {
    const { rules } = await boot();
    const protocol = { getPackagedObjectBase: (name: string) => (name === ADMITTED.deal ? { name, label: 'Opportunity' } : undefined) };
    const d = door((context, request) => rules.listShareableObjects(context, request), { i18n: i18nWithChinese(), protocol });
    const answer = await d.call({ bearer: 'admin', language: 'zh-CN' });
    const labels = Object.fromEntries(answer.body.data.objects.map((o: { name: string; label: string }) => [o.name, o.label]));
    expect(labels[ADMITTED.deal]).toBe('Deal');
    expect(labels[ADMITTED.account]).toBe('客户');
  });

  it('a language tag that is none, and an i18n service that throws, still answer the list', async () => {
    const { rules } = await boot();
    const list: SharingRuleService['listShareableObjects'] = (context, request) => rules.listShareableObjects(context, request);
    const malformed = await door(list, { i18n: i18nWithChinese() }).call({ bearer: 'admin', language: 'not_a_tag!' });
    expect(malformed.body.data.objects).toEqual(DECLARED);
    const broken = { getLocales: () => { throw new Error('i18n exploded'); }, getDefaultLocale: () => { throw new Error('i18n exploded'); } };
    expect((await door(list, { i18n: broken }).call({ bearer: 'admin' })).body.data.objects).toEqual(DECLARED);
  });
});

/**
 * [#44727] A kernel with no HTTP server of its own (a hosted environment
 * kernel: its host owns the socket) hands the door to that host through
 * `SHARING_HTTP_DOORS_SERVICE`. Before, the plugin warned once and mounted
 * nothing, so the console's object picker listed objects no rule can take
 * effect on.
 */
describe('[#44727] SHARING_HTTP_DOORS_SERVICE hands the door to a host that owns the socket', () => {
  /** A plugin context with only what `init` and the door read, and the `kernel:ready` hooks kept. */
  function pluginContext(services: Record<string, unknown> = {}) {
    const registry = new Map<string, unknown>(Object.entries({ manifest: { register: () => undefined }, ...services }));
    const warnings: string[] = [];
    const ctx = {
      logger: { ...silent, warn: (message: string) => { warnings.push(message); } },
      registerService: (name: string, service: unknown) => { registry.set(name, service); },
      getService: (name: string) => {
        if (!registry.has(name)) throw new Error(`service '${name}' not found`);
        return registry.get(name);
      },
      getKernel: () => undefined,
      hook: () => undefined,
    };
    return { ctx: ctx as never, registry, warnings };
  }

  it('is registered at init, and mounts exactly the ledgered routes on the server it is given', async () => {
    const { ctx, registry } = pluginContext();
    await new SharingServicePlugin().init(ctx);
    const { http, handlers } = routeCollector();
    (registry.get(SHARING_HTTP_DOORS_SERVICE) as SharingHttpDoors).mount(http as never);
    expect([...handlers.keys()].sort()).toEqual(SHARING_ROUTE_LEDGER.map((e) => e.route).sort());
  });

  it("the mounted door answers from the registering kernel's own services", async () => {
    const { rules } = await boot();
    // [#45262] The kernel's i18n service and metadata protocol, read per request.
    const chineseAccount = createMemoryI18n();
    chineseAccount.loadTranslations('zh-CN', { objects: { [ADMITTED.account]: { label: '客户' }, [ADMITTED.deal]: { label: '机会' } } });
    const { ctx, registry } = pluginContext({
      auth: sessionAuth(), objectql: grantStore(), i18n: chineseAccount,
      protocol: { getPackagedObjectBase: (name: string) => (name === ADMITTED.deal ? { name, label: 'Opportunity' } : undefined) },
    });
    const plugin = new SharingServicePlugin();
    await plugin.init(ctx);
    const { http, handlers } = routeCollector();
    (registry.get(SHARING_HTTP_DOORS_SERVICE) as SharingHttpDoors).mount(http as never);
    const call = doorCaller(handlers);

    expect(envelope(await call())).toEqual(['UNAUTHENTICATED', 401]);
    // The host mounts before this kernel's rule service runs: named, never an empty list.
    expect(envelope(await call({ bearer: 'admin' }))).toEqual(['NOT_IMPLEMENTED', 501]);

    // The rule service `kernel:ready` constructs is read per request.
    (plugin as unknown as { ruleService: SharingRuleService }).ruleService = rules;
    const answer = await call({ bearer: 'admin' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(names(answer.body.data.objects)).toEqual([ADMITTED.account, ADMITTED.deal, ADMITTED.notice, ADMITTED.sysCase]);
    const chinese = await call({ bearer: 'admin', language: 'zh-CN' });
    const labels = Object.fromEntries(chinese.body.data.objects.map((o: { name: string; label: string }) => [o.name, o.label]));
    expect(labels[ADMITTED.account], 'translated by the i18n service').toBe('客户');
    expect(labels[ADMITTED.deal], 'a rename the protocol reports is kept').toBe('Deal');
    expect(envelope(await call({ bearer: 'member' }))).toEqual(['PERMISSION_DENIED', 403]);
  });

  it('a kernel with no HTTP server says which service its host mounts the door through', () => {
    const { ctx, warnings } = pluginContext();
    const mount = (new SharingServicePlugin() as unknown as { mountShareableObjectsRoute(ctx: never): void });
    mount.mountShareableObjectsRoute(ctx);
    expect(warnings).toEqual([expect.stringContaining(SHARING_HTTP_DOORS_SERVICE)]);
  });

  it('a kernel with its own HTTP server still mounts the door on it, and says nothing about a host', () => {
    const { http, handlers } = routeCollector();
    const { ctx, warnings } = pluginContext({ 'http.server': http });
    const mount = (new SharingServicePlugin() as unknown as { mountShareableObjectsRoute(ctx: never): void });
    mount.mountShareableObjectsRoute(ctx);
    expect([...handlers.keys()]).toEqual([`GET ${SHAREABLE_OBJECTS_ROUTE}`]);
    expect(warnings).toEqual([]);
  });
});
