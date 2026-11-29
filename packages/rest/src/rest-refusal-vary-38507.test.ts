// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38507] Four `@objectstack/rest` catches outside `crud-routes.ts` that answer
 * a `mapDataError` body say it varies by `Accept-Language` when the body
 * carries a `userMessage`, as the `/data` routes do (#37828, #38316).
 *
 * Read on the base (`0af813f3`): each sent `res.status(mapped.status).json(
 * mapped.body)` with no `Vary`, so a shared cache in front of the route could
 * hand one caller's sentence, in its language, to a caller asking in another.
 * The rule is `answerVariesByLanguage`'s (`@objectstack/types`).
 *
 * Each case drives the real route through the real mapper, and the refusal is
 * one the route can really answer:
 *  - `GET /data/:object/:id/field-access` and `POST /data/:object/:id/page`:
 *    the no-row answer, `recordNotFoundError` (`@objectstack/core`), whose
 *    `userMessage` is rendered in the caller's language;
 *  - `GET /search`: a `beforeFind` hook's refusal with its own `userMessage`,
 *    thrown by a real ObjectQL engine one call under the real protocol's
 *    `searchAll`, which relays it as thrown;
 *  - `POST /forms/:slug/submit`: a hook refusal with its own `userMessage` on
 *    the create.
 * Each CONTROL is the same refusal with no `userMessage`, which gets no `Vary`.
 *
 * The fifth site the card names, the API-key credential refusal in
 * `rest-server.ts`, is left unchanged: `apiKeyManagementCredentialRefusal`
 * (`@objectstack/core`) sets no `userMessage`, so its body never carries one;
 * the last case pins that reading.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { LOCALIZED_ANSWER_VARY, mapDataError } from '@objectstack/types';
import { apiKeyManagementCredentialRefusal, recordNotFoundError } from '@objectstack/core';
import { projectedFormsOf } from '@objectstack/spec/ui';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'ticket_38507';
const ID = 'r_38507';
const CTX = { userId: 'usr_38507_member', positions: [], permissions: [], posture: 'MEMBER', locale: 'fr-FR' };
const SENTENCE = 'Ce créneau est déjà réservé.';

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeHeaderRes() {
  const res: any = {
    _headers: [] as Array<[string, string | string[]]>,
    write: () => true, end: () => {}, send: () => res,
    header: (name: string, value: string | string[]) => { res._headers.push([name, value]); return res; },
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

const varyHeaders = (res: any) => res._headers.filter(([name]: [string]) => name.toLowerCase() === 'vary');

/** What a hook refusal declaring its own sentence throws. */
const refusalWithSentence = () =>
  Object.assign(new Error('The slot is already booked.'), { status: 409, code: 'RESOURCE_CONFLICT', userMessage: SENTENCE });
/** The same refusal with no sentence for the end user. */
const refusalWithoutSentence = () =>
  Object.assign(new Error('The slot is already booked.'), { status: 409, code: 'RESOURCE_CONFLICT' });

function routeOf(rest: RestServer, method: string, path: string) {
  const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
  expect(route, `${method} ${path}`).toBeDefined();
  return route!;
}

/** A server over a stub protocol, past the auth and exposure gates. */
function stubServer(protocol: Record<string, unknown>, extra: (rest: any) => void = () => {}) {
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => CTX;
  (rest as any).enforceApiAccess = async () => false;
  extra(rest);
  rest.registerRoutes();
  return rest;
}

describe('[#38507] GET /data/:object/:id/field-access', () => {
  const PATH = '/api/v1/data/:object/:id/field-access';
  const req = { params: { object: OBJECT, id: ID }, query: {}, headers: {} };

  it('the row gone after the read: the localized 404 RECORD_NOT_FOUND says Vary: Accept-Language', async () => {
    const reads: string[] = [];
    const rest = stubServer(
      { getData: async () => { reads.push('getData'); return { object: OBJECT, id: ID, record: { id: ID } }; } },
      (r) => { r.resolveSecurityService = async () => ({ getRecordFieldAccess: async () => { reads.push('fieldAccess'); return null; } }); },
    );
    const res = makeHeaderRes();
    await routeOf(rest, 'GET', PATH).handler(req as any, res);
    expect(reads).toEqual(['getData', 'fieldAccess']);
    expect(res._status, JSON.stringify(res._json)).toBe(404);
    expect(res._json.code).toBe('RECORD_NOT_FOUND');
    expect(res._json.userMessage).toEqual(expect.any(String));
    // The multi-value form the hosts append, never a set that would drop CORS's `Origin`.
    expect(varyHeaders(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: a read refusal with no userMessage gets no Vary from this door', async () => {
    const rest = stubServer({ getData: async () => { throw refusalWithoutSentence(); } });
    const res = makeHeaderRes();
    await routeOf(rest, 'GET', PATH).handler(req as any, res);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.userMessage).toBeUndefined();
    expect(varyHeaders(res)).toEqual([]);
  });
});

describe('[#38507] POST /data/:object/:id/page', () => {
  const PATH = '/api/v1/data/:object/:id/page';
  const req = { params: { object: OBJECT, id: ID }, query: {}, headers: {}, body: {} };

  it('no such row: the localized 404 RECORD_NOT_FOUND says Vary: Accept-Language', async () => {
    const reads: string[] = [];
    const rest = stubServer({ getData: async () => { reads.push('getData'); throw recordNotFoundError(OBJECT, ID, CTX as any); } });
    const res = makeHeaderRes();
    await routeOf(rest, 'POST', PATH).handler(req as any, res);
    expect(reads).toEqual(['getData']);
    expect(res._status, JSON.stringify(res._json)).toBe(404);
    expect(res._json.code).toBe('RECORD_NOT_FOUND');
    expect(res._json.userMessage).toEqual(expect.any(String));
    expect(varyHeaders(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: a read refusal with no userMessage gets no Vary from this door', async () => {
    const rest = stubServer({ getData: async () => { throw refusalWithoutSentence(); } });
    const res = makeHeaderRes();
    await routeOf(rest, 'POST', PATH).handler(req as any, res);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.userMessage).toBeUndefined();
    expect(varyHeaders(res)).toEqual([]);
  });
});

describe('[#38507] GET /search — a real engine under the real protocol', () => {
  let engine: ObjectQL;
  let thrown: () => Error = refusalWithSentence;
  const hookCalls = { n: 0 };
  let search: () => Promise<any>;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT, label: 'Ticket 38507', fields: { name: { name: 'name', type: 'text' } },
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await engine.insert(OBJECT, { id: ID, name: 'QQ38507 row' } as any);
    // Registered after the seed, so only the search's read meets it.
    engine.registerHook('beforeFind', () => { hookCalls.n += 1; throw thrown(); }, { object: OBJECT });

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => CTX;
    rest.registerRoutes();
    const route = routeOf(rest, 'GET', '/api/v1/search');
    search = async () => {
      const res = makeHeaderRes();
      await route.handler({ params: {}, query: { q: 'QQ38507', objects: OBJECT }, headers: {} } as any, res);
      return res;
    };
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('a beforeFind refusal with its own userMessage is relayed with Vary: Accept-Language', async () => {
    thrown = refusalWithSentence;
    const before = hookCalls.n;
    const res = await search();
    expect(hookCalls.n).toBeGreaterThan(before);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.code).toBe('RESOURCE_CONFLICT');
    expect(res._json.userMessage).toBe(SENTENCE);
    expect(varyHeaders(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: the same refusal with no userMessage gets no Vary from this door', async () => {
    thrown = refusalWithoutSentence;
    const res = await search();
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.userMessage).toBeUndefined();
    expect(varyHeaders(res)).toEqual([]);
  });
});

describe('[#38507] POST /forms/:slug/submit', () => {
  const SLUG = 'contact-38507';
  const formView = {
    name: 'contact', object: 'inquiry', viewKind: 'form', _diagnostics: { valid: true },
    config: {
      data: { object: 'inquiry' },
      sections: [{ fields: ['name'] }],
      sharing: { enabled: true, allowAnonymous: true, publicLink: `/forms/${SLUG}` },
    },
  };
  const inquiry = { name: 'inquiry', label: 'Inquiry', fields: { name: { type: 'text', label: 'Name' } } };

  async function submit(thrown: () => Error) {
    const calls: string[] = [];
    const protocol: any = {
      getDiscovery: async () => ({ version: 'v0', routes: { data: '', metadata: '' } }),
      getMetaTypes: async () => [],
      getMetaItems: async (r: { type: string }) => {
        if (r.type === 'view') return [formView];
        if (r.type === 'form') return projectedFormsOf([formView] as any);
        if (r.type === 'object') return [inquiry];
        return [];
      },
      getMetaItem: async ({ type, name }: any) => ({ type, name, item: formView }),
      createData: async () => { calls.push('createData'); throw thrown(); },
    };
    const single = async () => ({ posture: 'single', requestedPosture: 'single', defaultOrgId: async () => 'org_38507' });
    const rest = new RestServer(
      createMockServer() as any, protocol, { api: { requireAuth: false } } as any,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      single as any,
    );
    rest.registerRoutes();
    const res = makeHeaderRes();
    await routeOf(rest, 'POST', '/api/v1/forms/:slug/submit')
      .handler({ params: { slug: SLUG }, query: {}, headers: {}, body: { name: 'x' } } as any, res);
    // The refusal came from the create, not from a gate in front of it.
    expect(calls).toEqual(['createData']);
    return res;
  }

  it('a hook refusal with its own userMessage says Vary: Accept-Language', async () => {
    const res = await submit(refusalWithSentence);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.code).toBe('RESOURCE_CONFLICT');
    expect(res._json.userMessage).toBe(SENTENCE);
    expect(varyHeaders(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: the same refusal with no userMessage gets no Vary from this door', async () => {
    const res = await submit(refusalWithoutSentence);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.userMessage).toBeUndefined();
    expect(varyHeaders(res)).toEqual([]);
  });
});

describe('[#38507] the API-key credential refusal cannot vary', () => {
  it('its mapped body carries no userMessage, so the unchanged exit owes no Vary', () => {
    const refusal = apiKeyManagementCredentialRefusal({ object: 'sys_api_key', operation: 'update', credential: 'api_key' });
    expect(refusal, 'the refusal this gate sends').toBeDefined();
    const mapped = mapDataError(refusal, 'sys_api_key');
    expect([mapped.status, mapped.body.code]).toEqual([403, 'PERMISSION_DENIED']);
    expect(mapped.body.userMessage).toBeUndefined();
  });
});
