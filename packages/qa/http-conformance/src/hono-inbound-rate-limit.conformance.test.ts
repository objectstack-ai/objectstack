// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A budget handed to `createHonoApp` is applied on that door.
 *
 * ## The rule
 *
 * `createHonoApp({ rateLimit: { budget, trustProxy } })` installs the main
 * server's inbound limiter (`server.security.rateLimit`, `docs/HARDENING.md`
 * § Rate limiting) on the app it builds: a caller over budget is answered
 * `429 RATE_LIMIT_EXCEEDED` with `Retry-After`, before every route the app
 * registers, after CORS. A budget given only to the dispatcher plugin meters
 * that kernel's own `http.server`, never this door, and the dispatcher's
 * warning names the adapter option as the remedy.
 *
 * ## Why this lives HERE
 *
 * `packages/adapters/hono` aliases `@objectstack/runtime` to a stub for its
 * whole suite; the limiter and the dispatcher plugin are runtime code. Here
 * `@objectstack/hono` is this checkout's adapter SOURCE and
 * `@objectstack/runtime` the real package, as in the sibling
 * `hono-*.conformance.test.ts` files.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { createDispatcherPlugin } from '@objectstack/runtime';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { createHonoApp, type ObjectStackHonoOptions } from '@objectstack/hono';

const PREFIX = '/api/v1';
const MAX_REQUESTS = 2;
const BUDGET = { enabled: true, windowMs: 60_000, maxRequests: MAX_REQUESTS };
/** A caller as `@hono/node-server` reports the socket peer. */
const peer = (address: string) => ({ incoming: { socket: { remoteAddress: address } } });
const PEER = peer('203.0.113.7');
const NO_PEER_WARNING = 'cannot identify anonymous callers';

/**
 * A stand-in `http.server`: every route registration is accepted and
 * ignored, and `use()` calls are recorded so the harness can prove the
 * dispatcher's limiter was armed on that door.
 */
function recordingHttpServer() {
    const used: unknown[] = [];
    const server = new Proxy({} as Record<string, unknown>, {
        get(_target, prop) {
            if (prop === 'use') return (mw: unknown) => { used.push(mw); };
            if (prop === 'then') return undefined;
            return () => undefined;
        },
    });
    return { server, used };
}

interface BootOptions {
    /** Register a stand-in `http.server` beside the adapter. */
    httpServer?: boolean;
    /** Budget handed to the dispatcher plugin. */
    dispatcherBudget?: boolean;
    /** Options for `createHonoApp`, beside `kernel` and `prefix`. */
    app?: Partial<ObjectStackHonoOptions>;
    /** Extra services registered on the kernel before boot. */
    services?: Record<string, unknown>;
}

async function boot(opts: BootOptions) {
    const warnings: string[] = [];
    const kernel = new LiteKernel();
    const recorder = recordingHttpServer();
    kernel.use({
        name: 'test.services',
        version: '1.0.0',
        init: (c: any) => {
            if (opts.httpServer) c.registerService('http.server', recorder.server);
            for (const [name, svc] of Object.entries(opts.services ?? {})) c.registerService(name, svc);
        },
    } as any);
    kernel.use(createDispatcherPlugin({
        prefix: PREFIX,
        ...(opts.dispatcherBudget ? { rateLimit: { budget: BUDGET, trustProxy: false } } : {}),
    }));
    const kernelLogger = (kernel as any).logger;
    vi.spyOn(kernelLogger, 'warn').mockImplementation((m: unknown) => { warnings.push(String(m)); });
    await kernel.bootstrap();

    const app = createHonoApp({ kernel: kernel as any, prefix: PREFIX, cors: false, ...opts.app });
    const send = async (
        path = '/discovery',
        init: RequestInit = { method: 'GET' },
        env: unknown = PEER,
    ) => {
        const res = await app.request(`http://localhost${PREFIX}${path}`, init, env as never);
        return {
            status: res.status,
            retryAfter: res.headers.get('retry-after'),
            headers: res.headers,
            body: res.status === 429 ? await res.json() : undefined,
        };
    };
    return { send, used: recorder.used, warnings, kernel };
}

const ARMED = { rateLimit: { budget: BUDGET } } as const;

afterEach(() => { vi.restoreAllMocks(); });

describe.each([
    ['a kernel with no http.server (the hosted-door shape)', false],
    ['a kernel that also serves an http.server', true],
])('createHonoApp over %s', (_label, httpServer) => {
    it('a budget handed to createHonoApp: the request over budget is answered 429 RATE_LIMIT_EXCEEDED with Retry-After', async () => {
        const { send } = await boot({ httpServer, app: ARMED });
        for (let i = 0; i < MAX_REQUESTS; i += 1) {
            const answer = await send();
            expect(answer.status).not.toBe(429);
            expect(answer.status).toBeLessThan(500);
        }
        const over = await send();
        expect(over.status).toBe(429);
        expect(Number(over.retryAfter)).toBeGreaterThan(0);
        expect(over.body).toMatchObject({ success: false, error: { code: 'RATE_LIMIT_EXCEEDED' } });
    });

    it('this app applies only the budget handed to it', async () => {
        const { send, used, warnings } = await boot({ httpServer, dispatcherBudget: true });
        for (let i = 0; i < MAX_REQUESTS + 2; i += 1) {
            const answer = await send();
            expect(answer.status).not.toBe(429);
            expect(answer.status).toBeLessThan(500);
        }
        if (httpServer) {
            // Armed on the kernel's own http.server — that door, not this one.
            expect(used.length).toBeGreaterThan(0);
        } else {
            // The warning names this adapter's option as the remedy.
            const warning = warnings.find((w) => w.includes('no `http.server`'));
            expect(warning).toContain('createHonoApp({ kernel, rateLimit: { budget, trustProxy } })');
        }
    });
});

describe('createHonoApp({ rateLimit }) — the lane', () => {
    it('installs nothing for a budget that is not enabled', async () => {
        const { send } = await boot({ app: { rateLimit: { budget: { ...BUDGET, enabled: false } } } });
        for (let i = 0; i < MAX_REQUESTS + 2; i += 1) expect((await send()).status).not.toBe(429);
    });

    it('never meters OPTIONS', async () => {
        const { send } = await boot({ app: ARMED });
        for (let i = 0; i < MAX_REQUESTS + 2; i += 1) {
            expect((await send('/discovery', { method: 'OPTIONS' })).status).not.toBe(429);
        }
        // The budget is still whole after the OPTIONS requests, and the limiter is armed:
        // exactly MAX_REQUESTS GETs pass and the next one is answered 429.
        for (let i = 0; i < MAX_REQUESTS; i += 1) expect((await send()).status).not.toBe(429);
        expect((await send()).status).toBe(429);
    });

    it('answers its 429 after CORS, so the answer carries the CORS headers', async () => {
        const origin = 'https://app.example.com';
        const { send } = await boot({ app: { ...ARMED, cors: { origin: [origin] } } });
        const init = { method: 'GET', headers: { Origin: origin } };
        for (let i = 0; i < MAX_REQUESTS; i += 1) await send('/discovery', init);
        const over = await send('/discovery', init);
        expect(over.status).toBe(429);
        expect(over.headers.get('access-control-allow-origin')).toBe(origin);
    });

    it('meters the /auth/* mount', async () => {
        const { send } = await boot({ app: ARMED });
        for (let i = 0; i < MAX_REQUESTS; i += 1) expect((await send('/auth/get-session')).status).not.toBe(429);
        expect((await send('/auth/get-session')).status).toBe(429);
    });

    it('keys two transport peers into two buckets', async () => {
        const { send } = await boot({ app: ARMED });
        for (let i = 0; i < MAX_REQUESTS; i += 1) await send('/discovery', { method: 'GET' }, peer('203.0.113.7'));
        expect((await send('/discovery', { method: 'GET' }, peer('203.0.113.7'))).status).toBe(429);
        expect((await send('/discovery', { method: 'GET' }, peer('198.51.100.9'))).status).not.toBe(429);
    });

    it('keys by the host-supplied transportPeerAddress reader', async () => {
        const { send } = await boot({
            app: { ...ARMED, transportPeerAddress: (c) => c.req.header('x-test-peer') },
        });
        // The socket peer is the same on every request; the reader's answer keys the bucket.
        const as = (address: string) => ({ method: 'GET', headers: { 'x-test-peer': address } });
        for (let i = 0; i < MAX_REQUESTS; i += 1) await send('/discovery', as('192.0.2.1'));
        expect((await send('/discovery', as('192.0.2.1'))).status).toBe(429);
        expect((await send('/discovery', as('192.0.2.2'))).status).not.toBe(429);
    });

    it('with no peer, every anonymous caller shares one bucket and the app warns once, naming transportPeerAddress', async () => {
        const { send, warnings } = await boot({ app: ARMED });
        // No env: the runtime reports no peer. Forwarded headers are not believed without trustProxy.
        const as = (address: string) => ({ method: 'GET', headers: { 'x-forwarded-for': address } });
        for (let i = 0; i < MAX_REQUESTS; i += 1) {
            expect((await send('/discovery', as(`192.0.2.${i + 10}`), {})).status).not.toBe(429);
        }
        expect((await send('/discovery', as('192.0.2.99'), {})).status).toBe(429);
        const noPeer = warnings.filter((w) => w.includes(NO_PEER_WARNING));
        expect(noPeer).toHaveLength(1);
        expect(noPeer[0]).toContain('transportPeerAddress');
    });

    it('keys a signed-in caller by principal, not by peer', async () => {
        const auth = {
            api: {
                getSession: async ({ headers }: { headers: Headers }) => {
                    const user = headers.get('x-test-user');
                    return user ? { user: { id: user }, session: { userId: user } } : null;
                },
            },
        };
        const { send } = await boot({ app: ARMED, services: { auth } });
        const as = (user: string) => ({ method: 'GET', headers: { 'x-test-user': user } });
        for (let i = 0; i < MAX_REQUESTS; i += 1) await send('/discovery', as('user_a'));
        expect((await send('/discovery', as('user_a'))).status).toBe(429);
        // Same peer, another principal: its own bucket.
        expect((await send('/discovery', as('user_b'))).status).not.toBe(429);
    });

    it.each([
        ['a budget of 0 requests', { budget: { ...BUDGET, maxRequests: 0 } }, /maxRequests must be greater than 0/],
        ['a window of 0 ms', { budget: { ...BUDGET, windowMs: 0 } }, /windowMs must be greater than 0/],
        ['no budget', {}, /rateLimit\.budget` is required/],
        ['a value that is not an object', 'on', /must be an object/],
        ['a trusted-network form with no networks', { budget: BUDGET, trustProxy: { networks: [] } }, /`networks` must be a non-empty list/],
        [
            'a trusted-network form with no networks beside a budget that is not armed',
            { budget: { ...BUDGET, enabled: false }, trustProxy: { networks: [] } },
            /`networks` must be a non-empty list/,
        ],
        ['a bare `true` trust', { budget: BUDGET, trustProxy: true }, /\[server\.trustProxy\] `true` is refused/],
        [
            'a bare `true` trust beside a budget that is not armed',
            { budget: { ...BUDGET, enabled: false }, trustProxy: true },
            /\[server\.trustProxy\] `true` is refused/,
        ],
    ])('refuses to create the app with %s', (_label, rateLimit, message) => {
        const kernel = new LiteKernel();
        expect(() => createHonoApp({ kernel: kernel as any, prefix: PREFIX, cors: false, rateLimit: rateLimit as any }))
            .toThrow(message);
    });
});

/**
 * MEASUREMENT, not a rule: the shape where a host mounts the adapter app as a
 * sub-app on the kernel's own `http.server` (HonoHttpServer) AND hands both
 * the dispatcher plugin and `createHonoApp` a budget. Each request then
 * passes two limiters. The rows pin what that costs, so a change to it is
 * seen: with the per-process fallback the two limiters count in two stores
 * (the budget holds); with a kernel `cache` they count in ONE store under one
 * key, so every request is charged twice.
 */
describe('measurement: the adapter app mounted under a metered http.server, budget on both', () => {
    async function bootMounted(withCache: boolean) {
        const kernel = new LiteKernel();
        const server = new HonoHttpServer(0);
        server.installMiddlewareSeam();
        const store = new Map<string, unknown>();
        kernel.use({
            name: 'test.services',
            version: '1.0.0',
            init: (c: any) => {
                c.registerService('http.server', server);
                if (withCache) {
                    c.registerService('cache', {
                        get: async (k: string) => store.get(k),
                        set: async (k: string, v: unknown) => { store.set(k, v); },
                    });
                }
            },
        } as any);
        kernel.use(createDispatcherPlugin({ prefix: PREFIX, rateLimit: { budget: BUDGET, trustProxy: false } }));
        vi.spyOn((kernel as any).logger, 'warn').mockImplementation(() => {});
        vi.spyOn((kernel as any).logger, 'info').mockImplementation(() => {});
        await kernel.bootstrap();
        const app = createHonoApp({ kernel: kernel as any, prefix: '/edge/v1', cors: false, ...ARMED });
        const raw = server.getRawApp() as unknown as { route(path: string, sub: unknown): void; request: typeof app.request };
        raw.route('/', app);
        /** The 1-based index of the first request answered 429, or 0 if none within `limit`. */
        return async (limit: number) => {
            for (let i = 1; i <= limit; i += 1) {
                const res = await raw.request('http://localhost/edge/v1/discovery', { method: 'GET' }, PEER as never);
                expect(res.status).toBeLessThan(500);
                if (res.status === 429) return i;
            }
            return 0;
        };
    }

    it('per-process fallback: the first 429 is request 3 (the budget holds)', async () => {
        const firstRefused = await bootMounted(false);
        expect(await firstRefused(5)).toBe(MAX_REQUESTS + 1);
    });

    it('a kernel cache: the first 429 is request 2 (each request is charged twice)', async () => {
        const firstRefused = await bootMounted(true);
        expect(await firstRefused(5)).toBe(2);
    });
});
