// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The anonymous form doors (`GET {basePath}/forms/:slug`,
// `POST {basePath}/forms/:slug/submit`) carry a per-form, per-client-address
// limit, built in and always on (`public-form-rate-limit.ts` holds the rule and
// the numbers). Driven through the real `RestServer` routes; the protocol and
// the auth service's client-address rule are stand-ins.
//
// Pinned, by rule:
//   - over the limit a door answers 429 with `Retry-After`, on each door;
//   - a refused (invalid) submission spends the budget an accepted one does;
//   - the counter is per form: exhausting one form leaves another open;
//   - the counter is per client address, as the auth service's trust rule
//     establishes it: forwarded headers count only where that rule believes
//     them, and behind a trusted proxy each forwarded client counts on its own.

import { describe, it, expect, vi } from 'vitest';
import { RestServer } from './rest-server';
import { PUBLIC_FORM_RATE_LIMIT } from './public-form-rate-limit';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD
// rather than inside a clocked `it()` body (`scripts/check-test-source-alias.mjs`).
import { projectedFormsOf } from '@objectstack/spec/ui';
import '@objectstack/objectql';

const MAX = PUBLIC_FORM_RATE_LIMIT.max;

function mockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

function mockRes() {
  const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  res.header = vi.fn((name: string, value: string) => { res.headers[name] = value; return res; });
  res.end = vi.fn(() => res);
  return res;
}

/** An open public form at `/forms/<slug>` collecting a form-required `subject`. */
function formView(slug: string) {
  return {
    name: `${slug.replace(/-/g, '_')}_form`,
    object: 'ticket',
    viewKind: 'form',
    config: {
      data: { object: 'ticket' },
      sections: [{ fields: [{ field: 'subject', required: true }] }],
      sharing: { enabled: true, allowAnonymous: true, publicLink: `/forms/${slug}` },
    },
  };
}

const ticketObject = {
  name: 'ticket',
  label: 'Ticket',
  fields: { subject: { type: 'text', label: 'Subject' } },
};

/**
 * A stand-in for the auth service's client-address trust rule
 * (`IAuthService.resolveClientAddress`): with `trustProxy`, the leftmost
 * `X-Forwarded-For` entry; otherwise the transport's peer address.
 */
function authServiceWith(trustProxy: boolean) {
  return {
    resolveClientAddress: ({ headers, remoteAddress }: { headers: Record<string, string | string[]>; remoteAddress?: string }) => {
      if (trustProxy) {
        const xff = headers['x-forwarded-for'];
        const first = String(Array.isArray(xff) ? xff[0] : xff ?? '').split(',')[0]?.trim();
        if (first) return first;
      }
      return remoteAddress;
    },
  };
}

function buildServer(opts: { trustProxy?: boolean } = {}) {
  const views = [formView('alpha'), formView('beta')];
  const createData = vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} });
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async ({ type }: { type: string }) => {
      if (type === 'form') return projectedFormsOf(views);
      if (type === 'view') return views;
      if (type === 'object') return [ticketObject];
      return [];
    }),
    createData,
  };
  const authService = authServiceWith(opts.trustProxy === true);
  const rest = new RestServer(
    mockServer() as any,
    protocol,
    { api: { requireAuth: false } } as any,
    undefined, // kernelManager
    undefined, // envRegistry
    undefined, // defaultEnvironmentIdProvider
    async () => authService, // authServiceProvider — the single-kernel wiring
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const find = (method: string, suffix: string) =>
    rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix))!;
  const resolveRoute = find('GET', '/forms/:slug');
  const submitRoute = find('POST', '/forms/:slug/submit');
  const call = async (route: any, slug: string, peer: string, extra: { body?: any; headers?: any } = {}) => {
    const res = mockRes();
    await route.handler(
      { params: { slug }, body: extra.body, headers: extra.headers ?? {}, remoteAddress: peer } as any,
      res,
    );
    return res;
  };
  return {
    createData,
    resolve: (slug: string, peer: string, headers?: any) => call(resolveRoute, slug, peer, { headers }),
    submit: (slug: string, peer: string, body: any, headers?: any) => call(submitRoute, slug, peer, { body, headers }),
  };
}

/** The refusal envelope a door answers over the limit. */
function expectRefusedOverLimit(res: any) {
  expect(res.statusCode).toBe(429);
  expect(res.body?.code).toBe('RATE_LIMIT_EXCEEDED');
  const retryAfter = Number(res.headers['Retry-After']);
  expect(Number.isInteger(retryAfter)).toBe(true);
  expect(retryAfter).toBeGreaterThanOrEqual(1);
  expect(retryAfter).toBeLessThanOrEqual(PUBLIC_FORM_RATE_LIMIT.window);
}

describe('anonymous form doors — per-form, per-address limit', () => {
  it('the resolve door answers 429 with Retry-After past the limit', async () => {
    const s = buildServer();
    for (let i = 0; i < MAX; i++) expect((await s.resolve('alpha', '203.0.113.1')).statusCode).toBe(200);
    expectRefusedOverLimit(await s.resolve('alpha', '203.0.113.1'));
  });

  it('the submit door answers 429 with Retry-After past the limit, and writes nothing', async () => {
    const s = buildServer();
    for (let i = 0; i < MAX; i++) expect((await s.submit('alpha', '203.0.113.1', { subject: `s${i}` })).statusCode).toBe(201);
    expect(s.createData).toHaveBeenCalledTimes(MAX);
    expectRefusedOverLimit(await s.submit('alpha', '203.0.113.1', { subject: 'one more' }));
    expect(s.createData).toHaveBeenCalledTimes(MAX);
  });

  it('a refused submission spends the budget an accepted one does', async () => {
    const s = buildServer();
    for (let i = 0; i < MAX; i++) expect((await s.submit('alpha', '203.0.113.1', {})).statusCode).toBe(400);
    expectRefusedOverLimit(await s.submit('alpha', '203.0.113.1', { subject: 'valid now' }));
    expect(s.createData).not.toHaveBeenCalled();
  });

  it('the counter is per form: exhausting one form leaves another open', async () => {
    const s = buildServer();
    for (let i = 0; i < MAX; i++) await s.submit('alpha', '203.0.113.1', { subject: `s${i}` });
    expectRefusedOverLimit(await s.submit('alpha', '203.0.113.1', { subject: 'x' }));
    expect((await s.submit('beta', '203.0.113.1', { subject: 'x' })).statusCode).toBe(201);
  });

  it('the counter is per client address: another address on the same form is admitted', async () => {
    const s = buildServer();
    for (let i = 0; i < MAX; i++) await s.submit('alpha', '203.0.113.1', { subject: `s${i}` });
    expectRefusedOverLimit(await s.submit('alpha', '203.0.113.1', { subject: 'x' }));
    expect((await s.submit('alpha', '203.0.113.2', { subject: 'x' })).statusCode).toBe(201);
  });

  it('forwarded headers count only where the trust rule believes them', async () => {
    const s = buildServer({ trustProxy: false });
    for (let i = 0; i < MAX; i++) {
      await s.submit('alpha', '203.0.113.1', { subject: `s${i}` }, { 'x-forwarded-for': `198.51.100.${i}` });
    }
    const res = await s.submit('alpha', '203.0.113.1', { subject: 'x' }, { 'x-forwarded-for': '198.51.100.200' });
    expectRefusedOverLimit(res);
  });

  it('behind a trusted proxy, each forwarded client counts on its own', async () => {
    const s = buildServer({ trustProxy: true });
    const proxy = '10.0.0.1';
    for (let i = 0; i < MAX; i++) {
      await s.submit('alpha', proxy, { subject: `s${i}` }, { 'x-forwarded-for': '198.51.100.7' });
    }
    expectRefusedOverLimit(await s.submit('alpha', proxy, { subject: 'x' }, { 'x-forwarded-for': '198.51.100.7' }));
    expect((await s.submit('alpha', proxy, { subject: 'x' }, { 'x-forwarded-for': '198.51.100.8' })).statusCode).toBe(201);
  });
});
