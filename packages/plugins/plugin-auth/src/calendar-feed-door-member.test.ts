// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39920] AuthPlugin serves the calendar subscription doors on its
 * `calendar-feeds` slot, for a kernel with no `http.server` (the runtime
 * dispatcher's `/calendar-feeds` domain forwards there), with the same answers
 * the self-hosted mount gives.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { PluginContext } from '@objectstack/core';
import type { ICalendarFeedDoorsService } from '@objectstack/spec/contracts';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { AuthPlugin } from './auth-plugin';
import { CALENDAR_FEED_RATE_LIMIT } from './calendar-feed-rate-limit';
import { CALENDAR_FEED_OBJECT, generateCalendarFeedToken, registerCalendarFeedRoutes, type CalendarFeedRoutesDeps } from './calendar-feed-routes';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const ORIGIN = 'http://localhost:3000';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function compose(services: Record<string, unknown> = {}) {
  const engine = createMemoryEngine();
  const ctx = {
    registerService: vi.fn(),
    getService: vi.fn((name: string) => {
      if (name === 'data') return engine;
      if (name === 'manifest') return { register: vi.fn() };
      return services[name];
    }),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  } as unknown as PluginContext;
  const plugin = new AuthPlugin({ secret: SECRET, baseUrl: ORIGIN, registerRoutes: false } as never);
  await plugin.init(ctx);
  const calls = (ctx.registerService as ReturnType<typeof vi.fn>).mock.calls;
  const slot = calls.find(([name]) => name === 'calendar-feeds')?.[1] as ICalendarFeedDoorsService | undefined;
  return { plugin, ctx, slot, calls, engine };
}

const request = (path: string, method: string, body?: unknown) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function snapshot(res: Response) {
  return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
}

describe('[#39920] AuthPlugin serves the calendar subscription doors on its calendar-feeds slot', () => {
  it('init() registers the slot with handleCalendarFeedDoor, once, under registerRoutes: false', async () => {
    const { slot, calls } = await compose();
    expect(typeof slot?.handleCalendarFeedDoor).toBe('function');
    expect(calls.map(([name]) => name).filter((name) => name === 'calendar-feeds')).toHaveLength(1);
  });

  it('the member answers what the self-hosted mount answers, byte for byte', async () => {
    const { plugin, ctx, slot } = await compose();
    const server = new HonoHttpServer(0);
    const deps = (plugin as unknown as { calendarFeedDoorDeps(c: PluginContext): CalendarFeedRoutesDeps }).calendarFeedDoorDeps(ctx);
    registerCalendarFeedRoutes(server, deps);
    const cases: Array<[string, string, unknown?]> = [
      ['/api/v1/calendar-feeds', 'POST', { object: 'task', view: 'calendar' }],
      ['/api/v1/calendar-feeds/f_1/reset', 'POST'],
      ['/api/v1/calendar-feeds/f_1', 'DELETE'],
      ['/api/v1/calendar-feeds/osc_not-a-token/calendar.ics', 'GET'],
    ];
    for (const [path, method, body] of cases) {
      const viaMember = await snapshot(await slot!.handleCalendarFeedDoor!(request(path, method, body)));
      const viaMount = await snapshot(await server.getRawApp().fetch(request(path, method, body)));
      expect(viaMember, `${method} ${path}`).toEqual(viaMount);
      expect(viaMember.status, `${method} ${path}`).toBe(method === 'GET' ? 404 : 401);
    }
  });

  it('one link has one budget over both faces: 429 on each once it is spent', async () => {
    const { plugin, ctx, slot, engine } = await compose();
    const server = new HonoHttpServer(0);
    const deps = (plugin as unknown as { calendarFeedDoorDeps(c: PluginContext): CalendarFeedRoutesDeps }).calendarFeedDoorDeps(ctx);
    registerCalendarFeedRoutes(server, deps);
    // A link whose owner is gone: held, so it is counted, and answered the 404.
    const token = generateCalendarFeedToken();
    await engine.insert(CALENDAR_FEED_OBJECT, { user_id: 'u_gone', organization_id: 'org_1', token_hash: token.hash });
    const path = `/api/v1/calendar-feeds/${token.raw}/calendar.ics`;
    const faces = {
      member: async () => slot!.handleCalendarFeedDoor!(request(path, 'GET')),
      mount: async () => server.getRawApp().fetch(request(path, 'GET')),
    };
    for (let i = 0; i < CALENDAR_FEED_RATE_LIMIT.max; i++) {
      expect((await faces[i % 2 ? 'member' : 'mount']()).status, `read ${i + 1}`).toBe(404);
    }
    for (const [face, read] of Object.entries(faces)) {
      const res = await read();
      expect(res.status, face).toBe(429);
      expect((await res.json())?.error?.code, face).toBe('RATE_LIMIT_EXCEEDED');
      expect(Number(res.headers.get('retry-after')), face).toBeGreaterThan(0);
      expect(res.headers.get('cache-control'), face).toBe('no-store');
    }
  });

  /**
   * [#43337] Which service answers a link's view, on both faces: the
   * `protocol` service wherever the kernel has one, whatever the metadata
   * service holds. The judgements themselves are driven on the real services in
   * `calendar-feed.integration.test.ts`.
   */
  describe('a link\'s package view is read from the protocol service', () => {
    const view = (label: string, extra: Record<string, unknown> = {}) => ({
      name: 'task.plan', object: 'task', viewKind: 'list', label,
      config: { type: 'calendar', label, data: { provider: 'object', object: 'task' }, columns: ['name'], calendar: { startDateField: 'due' }, ...extra },
    });
    const holding = (item: unknown) => ({ getMetaItem: async (ref: { type: string }) => ({ item: ref.type === 'view' ? item : undefined }) });
    const metadataHolding = (item: unknown) => ({ get: async (type: string) => (type === 'view' ? item : undefined) });

    /** What a link of a signed-up owner answers on each face, with `services` in the kernel. */
    async function read(services: Record<string, unknown>) {
      const { plugin, ctx, slot, engine } = await compose(services);
      await engine.insert('sys_user', { id: 'u_1', email: 'u1@example.com' });
      await engine.insert('sys_member', { user_id: 'u_1', organization_id: 'org_1', role: 'member' });
      const token = generateCalendarFeedToken();
      await engine.insert(CALENDAR_FEED_OBJECT, {
        user_id: 'u_1', organization_id: 'org_1', object_name: 'task', view_source: 'package', view_name: 'plan', token_hash: token.hash,
      });
      const server = new HonoHttpServer(0);
      registerCalendarFeedRoutes(server, (plugin as unknown as { calendarFeedDoorDeps(c: PluginContext): CalendarFeedRoutesDeps }).calendarFeedDoorDeps(ctx));
      const path = `/api/v1/calendar-feeds/${token.raw}/calendar.ics`;
      const answers = [await slot!.handleCalendarFeedDoor!(request(path, 'GET')), await server.getRawApp().fetch(request(path, 'GET'))];
      const [member, mount] = await Promise.all(answers.map(async (res) => ({ status: res.status, name: /X-WR-CALNAME:([^\r\n]*)/.exec(await res.text())?.[1] })));
      expect(member).toEqual(mount);
      return member;
    }

    it('its item is served, and the metadata service\'s copy is not', async () => {
      expect(await read({ protocol: holding(view('Installed')), metadata: metadataHolding(view('Booted')) })).toEqual({ status: 200, name: 'Installed' });
    });

    it('it serves no such view: 404, though the metadata service still holds one', async () => {
      expect((await read({ protocol: holding(undefined), metadata: metadataHolding(view('Booted')) })).status).toBe(404);
    });

    it.each([
      ['the name is ambiguous', { status: 409, code: 'RESOURCE_CONFLICT' }, 404],
      ['the store could not be read', { status: 503, code: 'SERVICE_UNAVAILABLE' }, 500],
    ])('its read rejects (%s): no calendar, never the metadata service\'s view', async (_name, error, status) => {
      const protocol = { getMetaItem: async () => { throw Object.assign(new Error('refused'), error); } };
      expect(await read({ protocol, metadata: metadataHolding(view('Booted')) })).toEqual({ status, name: undefined });
    });

    it('the owner does not hold the audience it states: 404', async () => {
      expect((await read({ protocol: holding(view('Installed', { requiredPermissions: ['managers'] })) })).status).toBe(404);
      expect((await read({ protocol: holding({ ...view('Installed'), requiredPermissions: ['managers'] }) })).status).toBe(404);
    });

    it('CONTROL: a kernel with no protocol service reads the metadata service', async () => {
      expect(await read({ metadata: metadataHolding(view('Booted')) })).toEqual({ status: 200, name: 'Booted' });
    });
  });

  it('a method or path that is not a door: 404 ENDPOINT_NOT_FOUND', async () => {
    const { slot } = await compose();
    for (const r of [request('/api/v1/calendar-feeds/f_1', 'GET'), request('/api/v1/calendar-feeds', 'GET'), request('/api/v1/calendar-feeds/f_1/other', 'POST')]) {
      const res = await slot!.handleCalendarFeedDoor!(r);
      expect(res.status, `${r.method} ${new URL(r.url).pathname}`).toBe(404);
      expect((await res.json())?.error?.code).toBe('ENDPOINT_NOT_FOUND');
    }
  });
});

describe('the calendar link is built under the kernel public origin, never the request headers', () => {
  const ENV_NAMES = ['OS_AUTH_URL', 'BETTER_AUTH_URL', 'OS_BASE_URL'] as const;
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
    for (const name of ENV_NAMES) delete process.env[name];
  });
  afterEach(() => {
    for (const name of ENV_NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  /** A context whose registry keeps what is registered, as a kernel does. */
  async function originDeps(options: Record<string, unknown>) {
    const engine = createMemoryEngine();
    const services = new Map<string, unknown>();
    const ctx = {
      registerService: vi.fn((name: string, service: unknown) => { services.set(name, service); }),
      getService: vi.fn((name: string) => {
        if (name === 'data') return engine;
        if (name === 'manifest') return { register: vi.fn() };
        if (!services.has(name)) throw new Error(`Service '${name}' not found`);
        return services.get(name);
      }),
      getServices: vi.fn(() => services),
      hook: vi.fn(),
      trigger: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const plugin = new AuthPlugin({ secret: SECRET, registerRoutes: false, ...options } as never);
    await plugin.init(ctx);
    return (plugin as unknown as { calendarFeedDoorDeps(c: PluginContext): CalendarFeedRoutesDeps }).calendarFeedDoorDeps(ctx);
  }

  it('a configured baseUrl is the origin, and it outranks the environment', async () => {
    process.env.OS_AUTH_URL = 'https://env.example';
    const deps = await originDeps({ baseUrl: 'https://crm.example/' });
    expect(deps.getPublicOrigin()).toBe('https://crm.example');
  });

  it('a host-defaulted baseUrl registers nothing: the origin is the resolver\'s, from the environment', async () => {
    process.env.OS_AUTH_URL = 'https://env.example';
    const deps = await originDeps({ baseUrl: 'http://localhost:3000', baseUrlDefaulted: true });
    expect(deps.getPublicOrigin()).toBe('https://env.example');
  });

  it('a loopback baseUrl and nothing else configured: no origin, so the link is the path alone', async () => {
    const deps = await originDeps({ baseUrl: 'http://localhost:3000' });
    expect(deps.getPublicOrigin()).toBeUndefined();
  });
});
