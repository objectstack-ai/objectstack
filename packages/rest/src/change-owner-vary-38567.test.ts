// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38567] Change Owner re-sends the `/data` door's classified answer through
 * `sendError` (`@objectstack/types`), not through `handleRouteError`, so the
 * `Vary` #38542 put on that exit never reached it. `sendError`'s envelope write
 * now asks `answerVariesByLanguage` of the body it writes; this pins it through
 * the real route handler: the missing record's localized `404 RECORD_NOT_FOUND`
 * says `Vary: Accept-Language`, and a refusal with no `userMessage` does not.
 */

import { describe, it, expect, vi } from 'vitest';
import { LOCALIZED_ANSWER_VARY } from '@objectstack/types';
import { recordNotFoundError } from '@objectstack/core';
import { OWNER_FIELD_DEF } from '@objectstack/spec/data';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
// The first load of the engine is paid at collection, not inside a test's clock.
import '@objectstack/objectql';
import { RestServer } from './rest-server';

const PATH = '/api/v1/data/:object/:id/change-owner';
const CALLER = { userId: 'u_manager', tenantId: 'org_1', locale: 'fr-FR' };
const SCHEMAS = { lead: { name: 'lead', label: 'Lead', sharingModel: 'private', fields: { owner_id: OWNER_FIELD_DEF } } };

function engineOf(refusal?: () => unknown) {
  const rows = [{ id: 'l1', owner_id: 'u_a' }];
  const users = [{ id: 'u_next', banned: false }];
  const tableOf = (o: string) => (o === 'sys_user' ? users : rows);
  return {
    getSchema: (name: string) => (SCHEMAS as any)[name],
    registry: { isObjectPackageDisabled: () => false },
    getConfigs: () => SCHEMAS,
    count: async (o: string) => tableOf(o).length,
    find: async (o: string, q: any) => {
      const matched = tableOf(o).filter((r: any) => Object.entries(q.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake engine: the ${k} combinator is not implemented`);
        return r[k] === v;
      }));
      return typeof q?.limit === 'number' ? matched.slice(0, q.limit) : matched;
    },
    update: vi.fn(async (o: string, data: any, opts: any) => {
      assertEngineUpdateDispatch(data, opts);
      if (refusal) throw refusal();
      throw recordNotFoundError(o, String(opts.where.id), opts.context);
    }),
  };
}

function handlerOf(engine: unknown) {
  const noop = () => {};
  const rest = new RestServer(
    { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} } as any,
    { getDiscovery: async () => ({ version: 'v0', routes: { data: '', metadata: '' } }), getMetaTypes: async () => [], getMetaItems: async () => [] } as any,
    { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    async () => engine,
  );
  (rest as any).resolveExecCtx = async () => CALLER;
  (rest as any).kernelServiceProvider = async () => undefined;
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === PATH);
  expect(route, PATH).toBeDefined();
  return route!.handler;
}

function headerRes() {
  const res: any = {
    headers: [] as Array<[string, string | string[]]>,
    header: (name: string, value: string | string[]) => { res.headers.push([name, value]); return res; },
    status: (code: number) => { res.statusCode = code; return res; },
    json: (body: any) => { res.body = body; return res; },
    end: () => res,
  };
  return res;
}

const vary = (res: any) => res.headers.filter(([name]: [string]) => name.toLowerCase() === 'vary');
const req = (id: string) => ({ method: 'POST', params: { object: 'lead', id }, headers: {}, query: {}, body: { ownerId: 'u_next' } }) as any;

describe('[#38567] POST /data/:object/:id/change-owner says when its refusal varies by language', () => {
  it('a missing record: the localized 404 RECORD_NOT_FOUND carries Vary: Accept-Language, once', async () => {
    const engine = engineOf();
    const res = headerRes();
    await handlerOf(engine)(req('l9'), res);
    expect(engine.update).toHaveBeenCalledTimes(1);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(404);
    expect(res.body.error.code).toBe('RECORD_NOT_FOUND');
    expect(res.body.error.userMessage).toEqual(expect.any(String));
    // The multi-value form the hosts append, never a set that would drop CORS's `Origin`.
    expect(vary(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: a refusal with no userMessage gets no Vary', async () => {
    const denied = () => Object.assign(new Error('Access denied'), { name: 'PermissionDeniedError', code: 'PERMISSION_DENIED', status: 403 });
    const res = headerRes();
    await handlerOf(engineOf(denied))(req('l1'), res);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.code).toBe('PERMISSION_DENIED');
    expect(res.body.error.userMessage).toBeUndefined();
    expect(vary(res)).toEqual([]);
  });
});
