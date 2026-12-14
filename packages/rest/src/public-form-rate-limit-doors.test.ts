// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The anonymous form doors (`GET {basePath}/forms/:slug`,
// `POST {basePath}/forms/:slug/submit`) carry a per-form, per-client-address
// limit, built in and always on (`public-form-rate-limit.ts` holds the rule and
// the numbers). Driven through the real `RestServer` routes; the protocol and
// the auth service's client-address rule are stand-ins.
//
// Pinned, by rule:
//   - over the limit a door answers 429 with `Retry-After`, on each door, in
//     the platform's error envelope with `details.retryAfterSeconds`;
//   - a refused (invalid) submission spends the budget an accepted one does;
//   - the counter is per form: exhausting one form leaves another open;
//   - the counter is per client address, as the auth service's trust rule
//     establishes it: forwarded headers count only where that rule believes
//     them, and behind a trusted proxy each forwarded client counts on its own;
//   - the budget is the server's: one per form and address whatever mount or
//     environment spelling reaches the form;
//   - a slug that names no open form spends nothing;
//   - an address the server cannot establish counts under one shared key, and
//     the server says so once;
//   - a request counted under its transport peer while it carries a forwarded
//     header the trust rule did not believe is said once, naming
//     `server.trustProxy`;
//   - under a kernel manager the environment's kernel answers the address and
//     holds the counters (its `cache` service), each environment on its own.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RestServer } from './rest-server';
import { PUBLIC_FORM_CACHE_KEY_PREFIX, PUBLIC_FORM_RATE_LIMIT } from './public-form-rate-limit';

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
 * (`IAuthService.resolveClientAddress`) under the trusted-network form,
 * `{ networks: [PROXY] }`: a peer that is the declared proxy has its
 * `X-Forwarded-For` read from the right, and the first entry that is not a
 * declared proxy is the client; any other peer, or no declared proxy, is
 * judged by the transport's peer address.
 */
const PROXY = '10.0.0.1';
function authServiceWith(trustProxy: boolean) {
  const proxies = trustProxy ? new Set([PROXY]) : new Set<string>();
  return {
    resolveClientAddress: ({ headers, remoteAddress }: { headers: Record<string, string | string[]>; remoteAddress?: string }) => {
      if (remoteAddress && proxies.has(remoteAddress)) {
        const xff = headers['x-forwarded-for'];
        const hops = String(Array.isArray(xff) ? xff.join(',') : xff ?? '')
          .split(',').map((hop) => hop.trim()).filter(Boolean);
        const client = hops.reverse().find((hop) => !proxies.has(hop));
        if (client) return client;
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

/**
 * The refusal a door answers over the limit: status 429, the platform's error
 * envelope with code `RATE_LIMIT_EXCEEDED`, and `Retry-After` in the same whole
 * seconds as `details.retryAfterSeconds`.
 */
function expectRefusedOverLimit(res: any) {
  expect(res.statusCode).toBe(429);
  expect(res.body?.success).toBe(false);
  expect(res.body?.error?.code).toBe('RATE_LIMIT_EXCEEDED');
  expect(res.body?.error?.httpStatus).toBe(429);
  expect(typeof res.body?.error?.message).toBe('string');
  const retryAfter = Number(res.headers['Retry-After']);
  expect(Number.isInteger(retryAfter)).toBe(true);
  expect(retryAfter).toBeGreaterThanOrEqual(1);
  expect(retryAfter).toBeLessThanOrEqual(PUBLIC_FORM_RATE_LIMIT.window);
  expect(res.body?.error?.details).toEqual({ retryAfterSeconds: retryAfter });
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
    const proxy = PROXY;
    for (let i = 0; i < MAX; i++) {
      await s.submit('alpha', proxy, { subject: `s${i}` }, { 'x-forwarded-for': '198.51.100.7' });
    }
    expectRefusedOverLimit(await s.submit('alpha', proxy, { subject: 'x' }, { 'x-forwarded-for': '198.51.100.7' }));
    expect((await s.submit('alpha', proxy, { subject: 'x' }, { 'x-forwarded-for': '198.51.100.8' })).statusCode).toBe(201);
  });
});

/** Reproduces the registry's own "never registered" rejection. */
const serviceNotRegisteredError = (name: string): Error => Object.assign(new Error(`Service '${name}' not found`), {
  __objectstackServiceNotRegistered: true, code: 'SERVICE_NOT_REGISTERED', serviceName: name,
});

/** The form doors' routes on a server, by mount. */
function doorsOf(rest: RestServer) {
  const routes = rest.getRoutes();
  const pick = (method: string, suffix: string, scoped: boolean) => routes.find((r) => r.method === method
    && r.path.endsWith(suffix) && r.path.includes('/environments/:environmentId') === scoped);
  return {
    resolve: pick('GET', '/forms/:slug', false),
    scopedResolve: pick('GET', '/forms/:slug', true),
  };
}

async function callDoor(route: any, req: { slug: string; environmentId?: string; peer?: string; body?: any; headers?: any }) {
  const res = mockRes();
  await route.handler({
    params: { slug: req.slug, ...(req.environmentId !== undefined ? { environmentId: req.environmentId } : {}) },
    body: req.body,
    headers: req.headers ?? {},
    ...(req.peer ? { remoteAddress: req.peer } : {}),
  } as any, res);
  return res;
}

/** A protocol serving the open forms `alpha` and `beta`, or none. */
function formProtocol(serves = true) {
  const views = serves ? [formView('alpha'), formView('beta')] : [];
  return {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async ({ type }: { type: string }) => {
      if (type === 'form') return projectedFormsOf(views);
      if (type === 'view') return views;
      if (type === 'object') return serves ? [ticketObject] : [];
      return [];
    }),
    createData: vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} }),
  } as any;
}

/** The notices the doors' budget said, by id (the meta's `notice`). */
function noticesSaid(warn: ReturnType<typeof vi.spyOn>): string[] {
  return warn.mock.calls.map((call: unknown[]) => (call[1] as { notice?: string } | undefined)?.notice)
    .filter((n: unknown): n is string => typeof n === 'string');
}

describe('anonymous form doors — one budget per form and address on the server', () => {
  function scopedServer() {
    const rest = new RestServer(
      mockServer() as any,
      formProtocol(),
      { api: { requireAuth: false, enableProjectScoping: true, projectResolution: 'optional' } } as any,
      undefined, undefined, undefined,
      async () => authServiceWith(false),
    );
    (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    return doorsOf(rest);
  }

  it('every environment spelling that reaches the form reaches the same budget', async () => {
    const doors = scopedServer();
    for (let i = 0; i < MAX; i++) {
      const res = await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: `spelling-${i}`, peer: '203.0.113.1' });
      expect(res.statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'one-more', peer: '203.0.113.1' }));
  });

  it('the unscoped and the scoped mount share one budget', async () => {
    const doors = scopedServer();
    for (let i = 0; i < MAX; i++) {
      const res = i % 2 === 0
        ? await callDoor(doors.resolve, { slug: 'alpha', peer: '203.0.113.1' })
        : await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: '203.0.113.1' });
      expect(res.statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.resolve, { slug: 'alpha', peer: '203.0.113.1' }));
    expectRefusedOverLimit(await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: '203.0.113.1' }));
  });

  it('a slug that names no open form does not spend the budget', async () => {
    const doors = scopedServer();
    for (let i = 0; i < MAX * 2; i++) {
      expect((await callDoor(doors.resolve, { slug: 'no-such-form', peer: '203.0.113.1' })).statusCode).toBe(404);
    }
    for (let i = 0; i < MAX; i++) {
      expect((await callDoor(doors.resolve, { slug: 'alpha', peer: '203.0.113.1' })).statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.resolve, { slug: 'alpha', peer: '203.0.113.1' }));
  });
});

describe('anonymous form doors — an address the server cannot establish', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('OS_REST_LOG', 'warn');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
  });

  it('callers share one budget per form and door, and the server says so once', async () => {
    // No auth service is wired, so the trust rule establishes no address.
    const rest = new RestServer(mockServer() as any, formProtocol(), { api: { requireAuth: false } } as any);
    rest.registerRoutes();
    const doors = doorsOf(rest);
    for (let i = 0; i < MAX; i++) {
      expect((await callDoor(doors.resolve, { slug: 'alpha', peer: `203.0.113.${i + 1}` })).statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.resolve, { slug: 'alpha', peer: '198.51.100.99' }));
    // Another form keeps its own shared budget.
    expect((await callDoor(doors.resolve, { slug: 'beta', peer: '198.51.100.99' })).statusCode).toBe(200);
    expect(noticesSaid(warn).filter((n) => n === 'unestablished')).toHaveLength(1);
  });
});

describe('anonymous form doors — a forwarded header the trust rule did not believe', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('OS_REST_LOG', 'warn');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
  });

  const said = () => noticesSaid(warn).filter((n) => n === 'forwarded-unbelieved');

  it('is said once, naming server.trustProxy, when the peer address is counted while a forwarded header rode along', async () => {
    const s = buildServer({ trustProxy: false });
    await s.resolve('alpha', '10.0.0.1', { 'x-forwarded-for': '198.51.100.7' });
    await s.submit('alpha', '10.0.0.1', { subject: 'x' }, { forwarded: 'for=198.51.100.8' });
    await s.resolve('beta', '10.0.0.2', { 'x-forwarded-for': '198.51.100.9' });
    expect(said()).toHaveLength(1);
    const call = warn.mock.calls.find((c: unknown[]) => (c[1] as { notice?: string } | undefined)?.notice === 'forwarded-unbelieved');
    expect(String(call?.[0])).toContain('server.trustProxy');
  });

  it('is not said where the rule believed the header, nor where no forwarded header was sent', async () => {
    const trusted = buildServer({ trustProxy: true });
    await trusted.resolve('alpha', PROXY, { 'x-forwarded-for': '198.51.100.7' });
    const direct = buildServer({ trustProxy: false });
    await direct.resolve('alpha', '203.0.113.1');
    expect(said()).toHaveLength(0);
  });
});

describe('anonymous form doors — under a kernel manager', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('OS_REST_LOG', 'warn');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
  });

  /** A cache double that answers the stored value back. */
  function cacheDouble() {
    const entries = new Map<string, unknown>();
    return {
      entries,
      get: async (key: string) => entries.get(key),
      set: async (key: string, value: unknown) => { entries.set(key, value); },
    };
  }

  function kernelServer(opts: { authFails?: boolean } = {}) {
    const kernels = new Map<string, { cache: ReturnType<typeof cacheDouble>; protocol: any }>();
    const kernelManager = {
      getOrCreate: vi.fn(async (environmentId: string) => {
        if (!kernels.has(environmentId)) kernels.set(environmentId, { cache: cacheDouble(), protocol: formProtocol() });
        const k = kernels.get(environmentId)!;
        return {
          getServiceAsync: async (name: string): Promise<any> => {
            if (name === 'protocol') return k.protocol;
            if (name === 'cache') return k.cache;
            if (name === 'auth') {
              if (opts.authFails) throw new Error('auth service failed to start');
              return authServiceWith(true);
            }
            throw serviceNotRegisteredError(name);
          },
        };
      }),
    };
    // The server's own protocol serves no form: a door that read it would answer 404.
    const rest = new RestServer(
      mockServer() as any,
      formProtocol(false),
      { api: { requireAuth: false, enableProjectScoping: true, projectResolution: 'optional' } } as any,
      kernelManager as any,
    );
    rest.registerRoutes();
    return { doors: doorsOf(rest), kernels };
  }

  it('the environment kernel answers the address and holds the counters, each environment on its own', async () => {
    const { doors, kernels } = kernelServer();
    const proxy = PROXY;
    const forwarded = (client: string) => ({ 'x-forwarded-for': client });
    for (let i = 0; i < MAX; i++) {
      const res = await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: proxy, headers: forwarded('198.51.100.7') });
      expect(res.statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: proxy, headers: forwarded('198.51.100.7') }));
    // The kernel's trust rule names the forwarded client: another one is admitted.
    expect((await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: proxy, headers: forwarded('198.51.100.8') })).statusCode).toBe(200);
    // Another environment is another budget.
    expect((await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_b', peer: proxy, headers: forwarded('198.51.100.7') })).statusCode).toBe(200);
    // Counted in the environment's own cache service.
    const keys = [...kernels.get('env_a')!.cache.entries.keys()];
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k.startsWith(PUBLIC_FORM_CACHE_KEY_PREFIX))).toBe(true);
    expect(noticesSaid(warn)).not.toContain('per-process');
  });

  it('an auth service that fails is said once, and its callers count under the one shared key', async () => {
    const { doors } = kernelServer({ authFails: true });
    for (let i = 0; i < MAX; i++) {
      const res = await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: `203.0.113.${i + 1}` });
      expect(res.statusCode).toBe(200);
    }
    expectRefusedOverLimit(await callDoor(doors.scopedResolve, { slug: 'alpha', environmentId: 'env_a', peer: '198.51.100.99' }));
    const said = noticesSaid(warn);
    expect(said.filter((n) => n === 'lookup:auth')).toHaveLength(1);
    expect(said.filter((n) => n === 'unestablished')).toHaveLength(1);
  });
});
