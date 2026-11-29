// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38316] A `/data` write refusal that carries a `userMessage` says it varies
 * by `Accept-Language`, as the `/data` reads already did (#37828) and as the
 * runtime dispatcher's answer to the same refusal does.
 *
 * Read on the base (`d89d3e23`): the create, update and delete catches in
 * `crud-routes.ts`, and the `POST /data/:object/query` catch beside them, sent
 * the mapped body with no `Vary`; only the two `GET` catches added it. A shared
 * cache in front of those routes could then hand one caller's sentence, in its
 * language, to a caller asking in another.
 *
 * The door is the real route and the real mapper. The protocol is the one line
 * that matters: the write throws what a hook refusal with its own `userMessage`
 * throws (a declared status and code, and the sentence on `userMessage`, which
 * `declaredUserMessage` in `@objectstack/types` carries onto the body), so each
 * case reads the route's exit and nothing else. The rule is
 * `answerVariesByLanguage`'s, also in `@objectstack/types`.
 */

import { describe, it, expect } from 'vitest';
import { LOCALIZED_ANSWER_VARY } from '@objectstack/types';
import { RestServer } from './rest-server';
// Paid at collection, not inside a case's window: `rest-server.ts` reaches it
// through a dynamic import (`pnpm check:test-source-alias`).
import '@objectstack/objectql';

const OBJECT = 'booking_38316';
const ID = 'r_38316';
const CTX = { userId: 'usr_38316_member', positions: [], permissions: [], posture: 'MEMBER', locale: 'fr-FR' };
const SENTENCE = 'Ce créneau est déjà réservé.';

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeHeaderRes() {
  const res: any = {
    _headers: [] as Array<[string, string | string[]]>,
    write: () => true, end: () => {},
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

/** route label · method · path · the protocol call it makes · the request. */
const ROUTES = [
  ['create', 'POST', '/api/v1/data/:object', 'createData', { params: { object: OBJECT }, query: {}, headers: {}, body: { title: 'x' } }],
  ['update', 'PATCH', '/api/v1/data/:object/:id', 'updateData', { params: { object: OBJECT, id: ID }, query: {}, headers: {}, body: { title: 'y' } }],
  ['delete', 'DELETE', '/api/v1/data/:object/:id', 'deleteData', { params: { object: OBJECT, id: ID }, query: {}, headers: {} }],
  ['query', 'POST', '/api/v1/data/:object/query', 'findData', { params: { object: OBJECT }, query: {}, headers: {}, body: {} }],
] as const;

async function answer(method: string, path: string, call: string, req: unknown, thrown: () => Error) {
  const calls: string[] = [];
  const protocol = { [call]: async () => { calls.push(call); throw thrown(); } };
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => CTX;
  (rest as any).enforceApiAccess = async () => false;
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
  expect(route, `${method} ${path}`).toBeDefined();
  const res = makeHeaderRes();
  await route!.handler(req as any, res);
  // The refusal came from the protocol call, not from a gate in front of it.
  expect(calls).toEqual([call]);
  return res;
}

describe('[#38316] /data write and query refusals say they vary by Accept-Language', () => {
  it.each(ROUTES)(
    '%s: the refusal keeps its status, code and userMessage, and Vary names Accept-Language in the append form',
    async (_label, method, path, call, req) => {
      const res = await answer(method, path, call, req, refusalWithSentence);
      expect(res._status, JSON.stringify(res._json)).toBe(409);
      expect(res._json.code).toBe('RESOURCE_CONFLICT');
      expect(res._json.userMessage).toBe(SENTENCE);
      // The multi-value form the hosts append, never a set that would drop CORS's `Origin`.
      expect(varyHeaders(res)).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
    },
  );

  it.each(ROUTES)('CONTROL %s: a refusal with no userMessage gets no Vary from this door', async (_label, method, path, call, req) => {
    const res = await answer(method, path, call, req, refusalWithoutSentence);
    expect(res._status, JSON.stringify(res._json)).toBe(409);
    expect(res._json.code).toBe('RESOURCE_CONFLICT');
    expect(res._json.userMessage).toBeUndefined();
    expect(varyHeaders(res)).toEqual([]);
  });
});
