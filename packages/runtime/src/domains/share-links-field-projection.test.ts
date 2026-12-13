// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26991] A share link's resolve answer carries the display projection of
 * exactly the fields it returns — ONE table, BOTH mounts.
 *
 * `GET /share-links/:token/resolve` has two mounts: plugin-sharing's
 * `registerShareLinkRoutes` (the standalone server's) and this package's
 * dispatcher twin `handleShareLinksRequest` (cloud's per-environment kernels).
 * Its visitor is anonymous by design, and `GET /meta/object/NAME` refuses an
 * anonymous caller, so the answer itself is the only place the shared-record
 * page can read a field's authored label, type, picklist option labels and
 * the currency and lookup display bits from. Both mounts build the answer
 * through the one `buildShareLinkResolveAnswer` (`@objectstack/types`).
 *
 * ## What it pins
 *
 * - `fields` lists exactly the served record's keys that are fields of the
 *   shared object — no other field of that object, and nothing the record
 *   does not carry.
 * - A redacted field is absent from BOTH `record` and `fields`; with no
 *   redaction, the same field is present in both (the control).
 * - A field the record read never returns (`internal: true`) is absent from
 *   both.
 * - A lookup's value is the stored id (the record read expands nothing), and
 *   its projection names the target object and the authored display field.
 * - Both mounts answer the same `data`, byte for byte.
 * - [#33552] `link.object_label` is the object's label in the request's
 *   locale (`Accept-Language`, through the request's i18n service), the
 *   declared one when the bundle has no entry; a field the object declares
 *   hidden — authored, or an injected column marked so at its source —
 *   reports `hidden: true`, and no other field carries the flag.
 * - [#33552] A renamed object (a code extension's rename folded into the served
 *   schema) keeps its rename under a request whose bundle translates the
 *   packaged label — the packaged base read through the request's metadata
 *   protocol, as the meta door reads it.
 *
 * ## What is real here
 *
 * Both mounts' production entries over ONE `ObjectQL` on
 * `@objectstack/driver-sql` + better-sqlite3 and ONE `ShareLinkService`, the
 * harness `share-links-refusal-order.test.ts` uses.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { SHARE_LINK_SERVICE } from '@objectstack/spec/contracts';
import type { IHttpServer, IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { ShareLinkService, SysShareLink, registerShareLinkRoutes } from '@objectstack/plugin-sharing';
import { apiErrorResponse } from '../error-envelope.js';
import { HttpDispatcher } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { handleShareLinksRequest } from './share-links.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';

const OBJECT = 'projection_deal';
const TARGET_OBJECT = 'projection_account';
const RECORD = 'deal_1';
const ACCOUNT = 'acct_1';

const DEAL = {
  name: OBJECT,
  label: 'Projection Deal',
  publicSharing: { enabled: true, allowedAudiences: ['public'], allowedPermissions: ['view'] },
  fields: {
    id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
    title: { name: 'title', label: 'Deal Name', type: 'text' },
    stage: {
      name: 'stage',
      label: 'Pipeline Stage',
      type: 'select',
      options: [
        { value: 'open', label: 'Open Deal', color: '#2563eb' },
        { value: 'won', label: 'Closed Won' },
      ],
    },
    amount: { name: 'amount', label: 'Deal Value', type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
    account: { name: 'account', label: 'Customer', type: 'lookup', reference: TARGET_OBJECT, displayField: 'company' },
    margin_note: { name: 'margin_note', label: 'Margin Note', type: 'text' },
    // [#33552] Declared hidden: served, and reported hidden.
    risk_score: { name: 'risk_score', label: 'Risk Score', type: 'number', hidden: true },
    // The record read never returns an `internal` column.
    internal_ref: { name: 'internal_ref', label: 'Internal Ref', type: 'text', internal: true },
  },
};

/** [#33552] A packaged object a code extension renames. */
const LEAD_OBJECT = 'projection_lead';
const LEAD_RECORD = 'lead_1';
const LEAD = {
  name: LEAD_OBJECT,
  label: 'Projection Lead',
  publicSharing: { enabled: true, allowedAudiences: ['public'], allowedPermissions: ['view'] },
  fields: {
    id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' },
  },
};
const LEAD_RENAME = { name: LEAD_OBJECT, label: 'Prospect' };

const ACCOUNTS = {
  name: TARGET_OBJECT,
  label: 'Projection Account',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
    company: { name: 'company', label: 'Company', type: 'text' },
  },
};

type Mount = 'plugin route' | 'dispatcher twin';
type LinkKey = 'redacted' | 'unredacted' | 'renamed';
type Answer = { status: number; body: any };

const MOUNTS: readonly Mount[] = ['plugin route', 'dispatcher twin'];

/** [#33552] The request's i18n service: a zh-CN entry for the shared object's label, none in en. */
const I18N = {
  getLocales: () => ['en', 'zh-CN'],
  getTranslations: (locale: string) =>
    locale === 'zh-CN' ? { objects: { [OBJECT]: { label: '投影商机' }, [LEAD_OBJECT]: { label: '投影线索' } } } : {},
  getDefaultLocale: () => 'en',
};

const realErrorFromThrown = (() => {
  const dispatcher: any = new HttpDispatcher({ context: { getService: () => null } } as any);
  return (e: any, fallbackStatus?: number) => dispatcher.errorFromThrown(e, fallbackStatus);
})();

function makeDeps(engine: any, svc: any, protocol: any): DomainHandlerDeps {
  const deps: any = {
    resolveService: async (_c: any, name: string) =>
      name === SHARE_LINK_SERVICE ? svc
        : name === 'objectql' ? engine
        : name === 'i18n' ? I18N
        : name === 'protocol' ? protocol
        : undefined,
    // The classified lookup the door asks on a miss: nothing registered.
    resolveServiceOrLoud: async () => undefined,
    getRequestKernelService: async (_c: any, name: string) => (name === 'objectql' ? engine : undefined),
    success: (data: any, meta?: any) => ({ status: 200, body: { success: true, data, ...(meta ? { meta } : {}) } }),
    error: (message: string, httpStatus = 500, details?: any) => apiErrorResponse({ message, httpStatus, details }),
    routeNotFound: (route: string) => apiErrorResponse({ message: `Route not found: ${route}`, httpStatus: 404 }),
    errorFromThrown: realErrorFromThrown,
  };
  return deps as DomainHandlerDeps;
}

/** The smallest `IHttpServer` that keeps the handlers a registrar mounts. */
class RouteRecorder implements IHttpServer {
  readonly routes = new Map<string, RouteHandler>();
  get(path: string, handler: RouteHandler) { this.routes.set(`GET ${path}`, handler); }
  post(path: string, handler: RouteHandler) { this.routes.set(`POST ${path}`, handler); }
  put(path: string, handler: RouteHandler) { this.routes.set(`PUT ${path}`, handler); }
  delete(path: string, handler: RouteHandler) { this.routes.set(`DELETE ${path}`, handler); }
  patch(path: string, handler: RouteHandler) { this.routes.set(`PATCH ${path}`, handler); }
  use() { /* no middleware is mounted by the registrar under test */ }
  async listen() { /* never listens: handlers are driven in-process */ }
}

let engine: ObjectQL;
const tokens = {} as Record<LinkKey, string>;
let open: (mount: Mount, link: LinkKey, headers?: Record<string, string>) => Promise<Answer>;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any,
    true,
  );
  await engine.init();
  for (const o of [SysShareLink, DEAL, ACCOUNTS, LEAD]) engine.registry.registerObject(o as any, '@objectstack/runtime-test');
  engine.registry.registerObject(LEAD_RENAME as any, '@objectstack/runtime-test-extension', undefined, 'extend');
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const system = { context: { isSystem: true } } as any;
  await engine.insert(TARGET_OBJECT, { id: ACCOUNT, company: 'Acme' }, system);
  await engine.insert(
    OBJECT,
    { id: RECORD, title: 'Big deal', stage: 'open', amount: 1250.5, account: ACCOUNT, margin_note: 'thin', internal_ref: 'X-1', risk_score: 3 },
    system,
  );
  await engine.insert(LEAD_OBJECT, { id: LEAD_RECORD, title: 'Warm lead' }, system);
  const protocol = new ObjectStackProtocolImplementation(engine as any);

  const svc = new ShareLinkService({ engine: engine as any });
  const creator = { isSystem: true, userId: 'usr_creator' } as any;
  tokens.redacted = (await svc.createLink({ object: OBJECT, recordId: RECORD, audience: 'public', redactFields: ['margin_note'] }, creator)).token;
  tokens.unredacted = (await svc.createLink({ object: OBJECT, recordId: RECORD, audience: 'public' }, creator)).token;
  tokens.renamed = (await svc.createLink({ object: LEAD_OBJECT, recordId: LEAD_RECORD, audience: 'public' }, creator)).token;

  const http = new RouteRecorder();
  registerShareLinkRoutes(http, svc, engine as any, {
    contextFromRequest: () => ({}),
    i18n: () => I18N,
    protocol: () => protocol,
  });
  const pluginResolve = http.routes.get('GET /api/v1/share-links/:token/resolve');
  if (!pluginResolve) throw new Error('registerShareLinkRoutes mounted no resolve route');
  const deps = makeDeps(engine, svc, protocol);

  open = async (mount, link, headers = {}) => {
    const token = tokens[link];
    if (mount === 'dispatcher twin') {
      const res = await handleShareLinksRequest(deps, `/${token}/resolve`, 'GET', undefined, {}, {
        executionContext: {},
        request: { headers },
      } as unknown as HttpProtocolContext);
      if (!res.handled || !res.response) throw new Error('the dispatcher twin did not handle resolve');
      const r = res.response as { status: number; body: any };
      return { status: r.status, body: r.body };
    }
    const captured: Answer = { status: 200, body: undefined };
    const res: IHttpResponse = {
      json: (data: any) => { captured.body = data; },
      send: () => { /* the share-link routes answer JSON only */ },
      status: (code: number) => { captured.status = code; return res; },
      header: () => res,
    };
    const req: IHttpRequest = {
      params: { token },
      query: {},
      body: undefined,
      headers,
      method: 'GET',
      path: `/api/v1/share-links/${token}/resolve`,
    };
    await pluginResolve(req, res);
    return captured;
  };
}, 60_000);

afterAll(async () => {
  try {
    await engine?.destroy();
  } catch {
    /* noop */
  }
});

async function served(mount: Mount, link: LinkKey, headers?: Record<string, string>) {
  const answer = await open(mount, link, headers);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect(answer.body?.success).toBe(true);
  return answer.body.data as {
    record: Record<string, unknown>;
    fields: Record<string, any>;
    redactFields: string[];
    link: Record<string, unknown>;
  };
}

describe.each(MOUNTS)('[#26991] share-link resolve field projection — the %s', (mount) => {
  it('projects exactly the served record keys that are fields of the shared object', async () => {
    const data = await served(mount, 'redacted');
    expect(data.fields, 'the answer carries a field projection').toBeTypeOf('object');
    const declared = new Set(Object.keys(engine.getSchema(OBJECT)?.fields ?? {}));
    const expected = Object.keys(data.record).filter((k) => declared.has(k)).sort();
    expect(Object.keys(data.fields).sort()).toEqual(expected);
    for (const name of ['id', 'title', 'stage', 'amount', 'account']) expect(expected).toContain(name);
  });

  it('a redacted field is absent from both the record and the projection', async () => {
    const data = await served(mount, 'redacted');
    expect(data.redactFields).toEqual(['margin_note']);
    expect(data.record).not.toHaveProperty('margin_note');
    expect(data.fields).not.toHaveProperty('margin_note');
  });

  it('control: with no redaction the same field is present in both', async () => {
    const data = await served(mount, 'unredacted');
    expect(data.redactFields).toEqual([]);
    expect(data.record.margin_note).toBe('thin');
    expect(data.fields.margin_note).toEqual({ label: 'Margin Note', type: 'text' });
  });

  it('a field the record read never returns (internal) is absent from both', async () => {
    const data = await served(mount, 'unredacted');
    expect(data.record).not.toHaveProperty('internal_ref');
    expect(data.fields).not.toHaveProperty('internal_ref');
  });

  it('serves the authored label, type, option labels, currency and lookup display bits', async () => {
    const data = await served(mount, 'redacted');
    expect(data.fields.title).toEqual({ label: 'Deal Name', type: 'text' });
    expect(data.fields.stage).toEqual({
      label: 'Pipeline Stage',
      type: 'select',
      options: [
        { value: 'open', label: 'Open Deal', color: '#2563eb' },
        { value: 'won', label: 'Closed Won' },
      ],
    });
    expect(data.fields.amount).toEqual({
      label: 'Deal Value',
      type: 'currency',
      currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
    });
    // The record read expands nothing: a lookup's value is the stored id, and
    // the projection names where a display name would come from.
    expect(data.record.account).toBe(ACCOUNT);
    expect(data.fields.account).toEqual({
      label: 'Customer',
      type: 'lookup',
      reference: TARGET_OBJECT,
      displayField: 'company',
    });
  });
});

describe('[#26991] both mounts answer one resolve shape', () => {
  it.each(['redacted', 'unredacted'] as const)('%s link: the plugin route and the dispatcher twin serve equal data', async (link) => {
    const plugin = await served('plugin route', link);
    const twin = await served('dispatcher twin', link);
    expect(twin).toEqual(plugin);
  });
});

describe.each(MOUNTS)('[#33552] the object label and the hidden flag — the %s', (mount) => {
  it('link.object_label is the object label in the request locale', async () => {
    const data = await served(mount, 'unredacted', { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' });
    expect(data.link.object_label).toBe('投影商机');
  });

  it('a locale the bundle has no entry for serves the declared label', async () => {
    expect((await served(mount, 'unredacted', { 'accept-language': 'en-US' })).link.object_label).toBe('Projection Deal');
    expect((await served(mount, 'unredacted')).link.object_label).toBe('Projection Deal');
  });

  it('a field the object declares hidden reports hidden, and a shown field carries no flag', async () => {
    const data = await served(mount, 'unredacted');
    expect(data.record.risk_score).toBe(3);
    expect(data.fields.risk_score).toEqual({ label: 'Risk Score', type: 'number', hidden: true });
    expect(data.fields.title).not.toHaveProperty('hidden');
    // The injected ownership-queue column is marked hidden at its source.
    expect(data.record).toHaveProperty('queue');
    expect(data.fields.queue?.hidden).toBe(true);
  });
});

describe.each(MOUNTS)('[#33552] a renamed object keeps its rename — the %s', (mount) => {
  it('the served label is the rename, though the bundle translates the packaged label', async () => {
    expect(engine.getSchema(LEAD_OBJECT)?.label, 'the extension renames the served schema').toBe('Prospect');
    const data = await served(mount, 'renamed', { 'accept-language': 'zh-CN' });
    expect(data.link.object_label).toBe('Prospect');
  });

  it('control: the object whose label is the packaged one is translated', async () => {
    expect((await served(mount, 'unredacted', { 'accept-language': 'zh-CN' })).link.object_label).toBe('投影商机');
  });
});

describe('[#33552] both mounts answer one localized shape', () => {
  it('the plugin route and the dispatcher twin serve equal data under a zh-CN request', async () => {
    const headers = { 'accept-language': 'zh-CN' };
    expect(await served('dispatcher twin', 'unredacted', headers)).toEqual(await served('plugin route', 'unredacted', headers));
  });
});
