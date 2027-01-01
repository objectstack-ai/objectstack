// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { LiteKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import {
    InMemoryMetricsRegistry,
    OBSERVABILITY_METRICS_SERVICE,
    RUNTIME_METRICS,
} from '@objectstack/observability';
import { RouteManager } from '@objectstack/rest';
import type { IHttpServer } from '@objectstack/spec/contracts';

// Paid at collection, never inside a clocked case.
import '@objectstack/metadata';
import { createDispatcherPlugin } from './dispatcher-plugin.js';

/**
 * Coverage pin for #9650 — which inbound HTTP surfaces does
 * `http_requests_total` actually observe?
 *
 * The card exists because the counter had exactly one emitter, a `Proxy` the
 * runtime dispatcher built over its OWN `IHttpServer` handle, so it saw only
 * the routes the dispatcher itself registered. Auth (mounted through
 * `getRawApp()`) and the REST data API (mounted through `RouteManager`) — the
 * two highest-traffic inbound surfaces — were outside it, and the operator
 * guidance in the docs points at exactly that counter.
 *
 * Ruled 2026-08-18: emit it from the TRANSPORT instead, as a raw-app
 * middleware installed at the end of `HonoServerPlugin.init()` beside
 * `installMiddlewareSeam()` — the one layer every inbound request converges
 * on, whatever registered the handler. Route label is the PATTERN
 * (`/api/v1/data/:id`), never the concrete path.
 *
 * §1 asserts the fix: all three surfaces counted. §2 and §3 keep the
 * MEASUREMENTS that disqualified the other candidate seams, so the ruling's
 * evidence stays executable rather than becoming a claim in a comment. §4
 * pins the transport seam's own edges (label shape, refused requests,
 * resolution chain, and the #9833 double count — retired by #9835, whose
 * `toBe(1)` now pins the retirement). §5 pins the `IHttpServer.afterResponse`
 * contract seam (#9835) on the same booted composition: the ruled successor
 * that makes the observation point transport-agnostic instead of Hono-only.
 * §6 pins the duration histogram over the same seam (#9834) — the p95 half of
 * the same operator guidance, which #9835 left behind.
 *
 * ## Why the composition is shaped this way
 *
 * Plugin registration order mirrors the SHIPPED one in
 * `packages/cli/src/commands/serve.ts`: HonoServerPlugin (:1759) → auth
 * (:2185) → rest (:2548) → dispatcher (:2566). The dispatcher is registered
 * LAST, and the kernel runs `init()` for every plugin before any `start()`
 * (`LiteKernel.bootstrap`, Phase 1 / Phase 2), while every route in the
 * platform is mounted in some plugin's `start()`. That ordering is the whole
 * subject here, so it is reproduced rather than assumed.
 *
 * The two consumer mounts are MODELLED rather than booted whole — the
 * precedent set by `auth-unknown-subpath.hono.integration.test.ts`, so
 * `packages/runtime`'s test-time dependency set does not grow a better-auth
 * stack or a full REST protocol. Each model is pinned to the production line
 * it mirrors:
 *
 *  - auth  → `rawApp.all(`${basePath}/*`)` after `getRawApp()`,
 *    `packages/plugins/plugin-auth/src/auth-plugin.ts:1622`.
 *  - REST  → the REAL `RouteManager` from `@objectstack/rest`, which is the
 *    class every REST data-API route is mounted through
 *    (`rest-server.ts:834` constructs it; `route-manager.ts:191-213` calls
 *    `server.get/post/put/delete/patch`). Modelling the mount would have been
 *    weaker: this is the production registrar itself.
 *
 * ## What the fix had to invert
 *
 * The two §1 assertions used to be spelled "does NOT count" — this card's
 * acceptance criterion in executable form. BOTH flip together here: a change
 * that flipped one and left the other would reproduce the defect one surface
 * over, which is the thing this card exists about. The positive control (the
 * dispatcher's own route IS counted) stays, because without it a "now
 * counted" result is indistinguishable from a metrics injection that simply
 * counts everything, exactly as a "not counted" result was indistinguishable
 * from a broken one.
 */

const AUTH_BASE = '/api/v1/auth';
const AUTH_PROBE = `${AUTH_BASE}/sign-in/email`;
const REST_PROBE = '/api/v1/data/probe';
/**
 * A PARAMETERIZED REST route. Requesting `/api/v1/data/abc123` must be
 * labelled with this pattern — one series for the mount — and never with the
 * concrete path, which would mint one series per record id and make the
 * counter unusable for the alerting the docs prescribe.
 */
const REST_PARAM_ROUTE = '/api/v1/data/:id';
const DISPATCHER_PROBE = '/.well-known/objectstack';

const HTTP_REQUESTS_TOTAL = RUNTIME_METRICS.httpRequestsTotal;

/** Mirrors `AuthPlugin.registerAuthRoutes` — a raw-Hono wildcard mount. */
function authLikePlugin(): Plugin {
    return {
        name: 'com.objectstack.test.auth-like',
        version: '1.0.0',
        init: async () => {},
        start: async (ctx: PluginContext) => {
            const httpServer = ctx.getService<IHttpServer>('http.server');
            const rawApp = (httpServer as unknown as { getRawApp(): any }).getRawApp();
            rawApp.all(`${AUTH_BASE}/*`, async (c: any) =>
                c.json({ ok: true, surface: 'auth' }, 200),
            );
        },
    };
}

/** Mirrors `RestApiPlugin.start` — resolves `http.server` itself, mounts via RouteManager. */
function restLikePlugin(): Plugin {
    return {
        name: 'com.objectstack.test.rest-like',
        version: '1.0.0',
        init: async () => {},
        start: async (ctx: PluginContext) => {
            // `rest-api-plugin.ts:122,129` — the plugin resolves the service
            // itself rather than being handed a handle.
            const server = ctx.getService<IHttpServer>('http.server');
            const manager = new RouteManager(server);
            manager.register({
                method: 'GET',
                path: REST_PROBE,
                handler: (async (_req: any, res: any) => {
                    res.json({ ok: true, surface: 'rest' });
                }) as any,
            });
            // Registered AFTER the literal, so Hono's first-registration-wins
            // still sends `/api/v1/data/probe` to the case above.
            manager.register({
                method: 'GET',
                path: REST_PARAM_ROUTE,
                handler: (async (_req: any, res: any) => {
                    res.json({ ok: true, surface: 'rest-param' });
                }) as any,
            });
        },
    };
}

async function bootMeasurementKernel(
    metrics: InMemoryMetricsRegistry,
    requestIds: { generateRequestId?: () => string; requestIdHeader?: string } = {},
) {
    const kernel = new LiteKernel();
    // Shipped serve.ts order — dispatcher LAST.
    //
    // The transport is handed the SAME registry as the dispatcher, which is
    // what a host that wires observability once does. That sharing is also
    // what makes the double count in §4 visible rather than theoretical.
    kernel.use(new HonoServerPlugin({ port: 0, cors: false, observability: { metrics } }));
    kernel.use(authLikePlugin());
    kernel.use(restLikePlugin());
    kernel.use(
        createDispatcherPlugin({
            prefix: '/api/v1',
            securityHeaders: false,
            observability: { metrics, ...requestIds },
        } as any),
    );
    await kernel.bootstrap();
    const httpServer = kernel.getService<IHttpServer>('http.server');
    return { kernel, baseUrl: `http://127.0.0.1:${httpServer.getPort!()}` };
}

describe('#9650 §1 — inbound coverage of http_requests_total', () => {
    let kernel: LiteKernel;
    let baseUrl: string;
    const metrics = new InMemoryMetricsRegistry();

    beforeAll(async () => {
        ({ kernel, baseUrl } = await bootMeasurementKernel(metrics));
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
    }, 30_000);

    afterAll(async () => {
        if (kernel) {
            await Promise.race([
                kernel.shutdown(),
                new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
            ]);
        }
    }, 30_000);

    // Positive control. If this is 0 the harness is wrong, not the repo —
    // every "not counted" below would then be measuring a broken injection
    // rather than the defect. (Since #9835 the emitter behind this row is the
    // transport seam, not the dispatcher's per-route proxy — see §5.)
    it('CONTROL: counts the dispatcher\'s own route (the local instrumented proxy works)', () => {
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: DISPATCHER_PROBE })).toBeGreaterThan(0);
    });

    // ⭐ The card's acceptance criterion. These two used to read "does NOT
    // count" and they flip TOGETHER — a seam that reaches one mount and not
    // the other reproduces this card one surface over, which is precisely the
    // defect. The label is the wildcard PATTERN the plugin registered, never
    // the concrete `/api/v1/auth/sign-in/email` that was requested.
    it('counts the auth wildcard mounted through getRawApp(), labelled by PATTERN', () => {
        const seen = metrics.samples
            .filter((s) => s.name === HTTP_REQUESTS_TOTAL)
            .map((s) => s.labels.route);
        expect(seen).toContain(`${AUTH_BASE}/*`);
        expect(seen).not.toContain(AUTH_PROBE);
        expect(
            metrics.totalCounter(HTTP_REQUESTS_TOTAL, {
                method: 'POST',
                route: `${AUTH_BASE}/*`,
                status: '200',
            }),
        ).toBeGreaterThan(0);
    });

    it('counts the REST data route mounted through RouteManager', () => {
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: REST_PROBE })).toBeGreaterThan(0);
        expect(
            metrics.totalCounter(HTTP_REQUESTS_TOTAL, {
                method: 'GET',
                route: REST_PROBE,
                status: '200',
            }),
        ).toBeGreaterThan(0);
    });

    it('both consumer surfaces answer 200 — they are live, and now counted', async () => {
        const auth = await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        const rest = await fetch(`${baseUrl}${REST_PROBE}`);
        expect(auth.status).toBe(200);
        expect(rest.status).toBe(200);
    });
});

describe('#9650 §2 — SEAM A: registering the instrumented proxy back as `http.server`', () => {
    it('MEASURED: `getRawApp` passes through the dispatcher proxy UNWRAPPED', () => {
        const rawApp = { marker: 'the real hono app' };
        const target = {
            get() {}, post() {}, delete() {},
            getRawApp() { return rawApp; },
        };
        // The proxy shape built at dispatcher-plugin.ts:700-721.
        const proxy: any = new Proxy(target, {
            get(t, prop, receiver) {
                if (prop === 'get' || prop === 'post' || prop === 'delete') {
                    const original = (t as any)[prop];
                    if (typeof original !== 'function') return original;
                    return (route: string, handler: any) => original.call(t, route, handler);
                }
                return Reflect.get(t, prop, receiver);
            },
        });
        // Structural, and independent of any ordering: a consumer that mounts
        // through getRawApp() reaches the same untouched Hono app whether it
        // holds the proxy or the raw adapter.
        expect(proxy.getRawApp()).toBe(rawApp);
    });

    // Evidence for the #9650 ruling, kept as it was measured: it builds its own
    // copy of the Proxy as the dispatcher had it then. That Proxy no longer
    // looks like this — since #24025 it wraps all five verbs, pinned on the
    // real plugin in `dispatcher-observability-every-verb.test.ts` — so the
    // title is in the past tense, and nothing here describes today's code.
    it('MEASURED (the Proxy as #9650 found it): trapping only get/post/delete let put and patch pass through', () => {
        const calls: string[] = [];
        const target: any = {
            get: (r: string) => calls.push(`get:${r}`),
            post: (r: string) => calls.push(`post:${r}`),
            delete: (r: string) => calls.push(`delete:${r}`),
            put: (r: string) => calls.push(`put:${r}`),
            patch: (r: string) => calls.push(`patch:${r}`),
        };
        const wrapped: string[] = [];
        const proxy: any = new Proxy(target, {
            get(t, prop, receiver) {
                if (prop === 'get' || prop === 'post' || prop === 'delete') {
                    const original = (t as any)[prop];
                    if (typeof original !== 'function') return original;
                    return (route: string, handler: any) => {
                        wrapped.push(`${String(prop)}:${route}`);
                        return original.call(t, route, handler);
                    };
                }
                return Reflect.get(t, prop, receiver);
            },
        });
        proxy.get('/g', () => {});
        proxy.put('/p', () => {});
        proxy.patch('/q', () => {});
        expect(wrapped).toEqual(['get:/g']);
        // REST mounts PUT and PATCH through RouteManager (route-manager.ts:201-209),
        // so even a favourably-ordered proxy registration leaves them uncounted.
        expect(calls).toContain('put:/p');
        expect(calls).toContain('patch:/q');
    });

    it('MEASURED: `registerService` REFUSES a second `http.server`; the seam needs `replaceService`', async () => {
        const kernel = new LiteKernel();
        let registerError: string | undefined;
        kernel.use({
            name: 'com.objectstack.test.provider',
            version: '1.0.0',
            providesServices: ['http.server'],
            init: async (ctx: PluginContext) => { ctx.registerService('http.server', {} as unknown as IHttpServer); },
        } as Plugin);
        kernel.use({
            name: 'com.objectstack.test.reregistrar',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx: PluginContext) => {
                try {
                    ctx.registerService('http.server', {} as unknown as IHttpServer);
                } catch (err: any) {
                    registerError = String(err?.message ?? err);
                }
            },
        } as Plugin);
        await kernel.bootstrap();
        await kernel.shutdown();

        // Not a detail: "register the proxy back as the service" cannot be
        // spelled with registerService at all (kernel-base.ts:79-81).
        expect(registerError).toContain("already registered");
    });

    it('MEASURED: a consumer that resolved `http.server` in an EARLIER start() keeps the raw handle', async () => {
        const resolved: string[] = [];
        // Stand-ins for the adapter and the instrumented wrapper. Which one a
        // consumer holds is decided by IDENTITY, not by a marker property —
        // `http.server` has a real contract (core-service-contracts.ts:155),
        // so the lookups below are typed to it rather than erased.
        const raw = {} as unknown as IHttpServer;
        const kernel = new LiteKernel();
        kernel.use({
            name: 'com.objectstack.test.provider',
            version: '1.0.0',
            providesServices: ['http.server'],
            init: async (ctx: PluginContext) => { ctx.registerService('http.server', raw); },
        } as Plugin);
        kernel.use({
            name: 'com.objectstack.test.early-consumer',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx: PluginContext) => {
                resolved.push(ctx.getService<IHttpServer>('http.server') === raw ? 'raw' : 'proxy');
            },
        } as Plugin);
        kernel.use({
            name: 'com.objectstack.test.late-registrar',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx: PluginContext) => {
                // A Proxy is never `===` its target, which is the whole point:
                // the consumers below can tell which handle they were given
                // without the stub carrying a marker member.
                const proxy = new Proxy(raw, {}) as IHttpServer;
                ctx.replaceService('http.server', proxy);
            },
        } as Plugin);
        kernel.use({
            name: 'com.objectstack.test.late-consumer',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx: PluginContext) => {
                resolved.push(ctx.getService<IHttpServer>('http.server') === raw ? 'raw' : 'proxy');
            },
        } as Plugin);
        await kernel.bootstrap();
        await kernel.shutdown();

        // Ruling ②'s condition, measured: seam A's correctness is a function of
        // Phase-2 position. In the shipped composition REST (serve.ts:2548)
        // starts BEFORE the dispatcher (serve.ts:2566), i.e. it is the 'raw'
        // row here — the unfavourable one.
        expect(resolved).toEqual(['raw', 'proxy']);
    });
});

describe('#9650 §3 — SEAM B/C: a raw-app Hono middleware, and when it is installed', () => {
    /**
     * Seam B — installed during the dispatcher's `start()`, i.e. AFTER the
     * plugins that mount auth and REST have already run their own `start()`.
     * Measured on the REAL booted app, not a synthetic Hono instance.
     */
    it('MEASURED: a middleware installed AFTER the routes does not observe them (seam B)', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const rawApp = (httpServer as unknown as { getRawApp(): any }).getRawApp();

        const seen: string[] = [];
        // Registered now = after every plugin's start() mounted its routes.
        rawApp.use('*', async (c: any, next: any) => {
            await next();
            seen.push(c.req.path);
        });
        // A route mounted after the middleware, as the positive control.
        rawApp.get('/late-probe', (c: any) => c.json({ ok: true }));

        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}/late-probe`);
        await kernel.shutdown();

        // Hono composes the handlers that matched in REGISTRATION order, so a
        // route registered first answers and never calls next().
        expect(seen).toContain('/late-probe');
        expect(seen).not.toContain(AUTH_PROBE);
        expect(seen).not.toContain(REST_PROBE);
        expect(seen).not.toContain(DISPATCHER_PROBE);
    }, 30_000);

    /**
     * Seam C — installed during Phase 1 (`init()`), before any route exists,
     * which is exactly where the adapter puts its own `installMiddlewareSeam()`.
     */
    it('MEASURED: a middleware installed in Phase 1 observes BOTH mounts, with status (seam C)', async () => {
        const seen: Array<{ route: string; status: number }> = [];
        const probePlugin: Plugin = {
            name: 'com.objectstack.test.phase1-observer',
            version: '1.0.0',
            requiresServices: ['http.server'],
            init: async (ctx: PluginContext) => {
                const httpServer = ctx.getService<IHttpServer>('http.server');
                const rawApp = (httpServer as unknown as { getRawApp(): any }).getRawApp();
                rawApp.use('*', async (c: any, next: any) => {
                    await next();
                    seen.push({ route: c.req.routePath, status: c.res.status });
                });
            },
        };

        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
        kernel.use(probePlugin);
        kernel.use(authLikePlugin());
        kernel.use(restLikePlugin());
        kernel.use(
            createDispatcherPlugin({
                prefix: '/api/v1',
                securityHeaders: false,
                observability: { metrics: new InMemoryMetricsRegistry() },
            } as any),
        );
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;

        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await kernel.shutdown();

        const routes = seen.map((s) => s.route);
        expect(routes).toContain(`${AUTH_BASE}/*`);
        expect(routes).toContain(REST_PROBE);
        expect(routes).toContain(DISPATCHER_PROBE);
        // The status label the counter needs is readable here, which is what
        // the framework-agnostic `use()` seam cannot offer.
        expect(seen.every((s) => typeof s.status === 'number')).toBe(true);
    }, 30_000);

    /**
     * The exact boundary `serve.ts:3429-3435` claims is sufficient. That
     * comment governs how the unknown-hostname guard (and anything copied
     * from it) is installed, so the claim is measured rather than trusted:
     *
     *   "Hono's `app.use('*')` is order-independent for matching, so as long
     *    as the middleware is added before kernel:listening fires, it
     *    intercepts every request regardless of which plugin registered its
     *    handler."
     *
     * Every route in the platform is mounted in a plugin's `start()`, i.e.
     * in Phase 2 — strictly BEFORE `kernel:bootstrapped` and `kernel:listening`.
     */
    it('MEASURED: a middleware installed at `kernel:bootstrapped` — before kernel:listening — still observes nothing', async () => {
        const seen: string[] = [];
        const lateObserver: Plugin = {
            name: 'com.objectstack.test.late-hook-observer',
            version: '1.0.0',
            requiresServices: ['http.server'],
            init: async (ctx: PluginContext) => {
                const httpServer = ctx.getService<IHttpServer>('http.server');
                const rawApp = (httpServer as unknown as { getRawApp(): any }).getRawApp();
                // Subscribed in init(), but the middleware is INSTALLED from
                // the hook — after every plugin's start() has mounted routes,
                // and still before kernel:listening.
                (ctx as any).hook('kernel:bootstrapped', async () => {
                    rawApp.use('*', async (c: any, next: any) => {
                        await next();
                        seen.push(c.req.path);
                    });
                });
            },
        };

        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
        kernel.use(lateObserver);
        kernel.use(authLikePlugin());
        kernel.use(restLikePlugin());
        kernel.use(
            createDispatcherPlugin({
                prefix: '/api/v1',
                securityHeaders: false,
                observability: { metrics: new InMemoryMetricsRegistry() },
            } as any),
        );
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;

        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await kernel.shutdown();

        // "Before kernel:listening" is NOT sufficient — Phase 1 is.
        expect(seen).toEqual([]);
    }, 30_000);

    it('MEASURED: the IHttpServer `use()` seam cannot observe status — it runs BEFORE dispatch', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const observed: Array<Record<string, unknown>> = [];
        httpServer.use(async (req: any, _res: any, next: any) => {
            observed.push({ method: req.method, path: req.path, body: req.body });
            await next();
        });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await kernel.shutdown();

        expect(observed.length).toBeGreaterThan(0);
        // The adapter runs the whole `use()` chain and only then returns
        // Hono's `next()` (adapter.ts installMiddlewareSeam), so a middleware
        // here has no response to read — which is why the existing,
        // order-independent seam cannot carry a `{status}` counter.
        expect(observed[0]).not.toHaveProperty('status');
        expect(observed[0].body).toBeUndefined();
    }, 30_000);
});

describe('#9650 §4 — the transport seam that was ruled, and its edges', () => {
    it('labels a parameterized route with the PATTERN, not the concrete path', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        await fetch(`${baseUrl}/api/v1/data/abc123`);
        await fetch(`${baseUrl}/api/v1/data/def456`);
        await kernel.shutdown();

        const seen = metrics.samples
            .filter((s) => s.name === HTTP_REQUESTS_TOTAL)
            .map((s) => s.labels.route);
        // Bounded cardinality: two distinct record ids, ONE series.
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: REST_PARAM_ROUTE })).toBe(2);
        expect(seen).not.toContain('/api/v1/data/abc123');
        expect(seen).not.toContain('/api/v1/data/def456');
    }, 30_000);

    it('counts a request the `use()` chain REFUSES — the seam is outside the middleware seam', async () => {
        const metrics = new InMemoryMetricsRegistry();
        // Stands in for the dispatcher's inbound rate limiter, which answers
        // 429 from a `use()` middleware without ever reaching a route
        // (`dispatcher-plugin.ts` start(), `createInboundRateLimitMiddleware`).
        const refuser: Plugin = {
            name: 'com.objectstack.test.refuser',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx: PluginContext) => {
                const server = ctx.getService<IHttpServer>('http.server');
                server.use(async (req: any, res: any, next: any) => {
                    if (req.path === '/refused') {
                        res.status(429);
                        res.json({ error: 'too many requests' });
                        return;
                    }
                    await next();
                });
            },
        };

        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false, observability: { metrics } }));
        kernel.use(refuser);
        kernel.use(authLikePlugin());
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;
        const refused = await fetch(`${baseUrl}/refused`);
        await kernel.shutdown();

        expect(refused.status).toBe(429);
        // A refused request is exactly the one an operator alerts on. Counting
        // only what got through would rebuild the card's blind spot one layer
        // in — which is why the counter is installed BEFORE the middleware
        // seam, not after it.
        const refusals = metrics.samples.filter(
            (s) => s.name === HTTP_REQUESTS_TOTAL && s.labels.status === '429',
        );
        expect(refusals.length).toBe(1);
    }, 30_000);

    it('does NOT count a CORS preflight the transport answers itself', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const kernel = new LiteKernel();
        kernel.use(
            new HonoServerPlugin({
                port: 0,
                // The origin the preflight below carries, named: the CORS
                // built-in refuses `'*'` while credentials are on, and an
                // admitted preflight is the one it answers on the way in.
                cors: { enabled: true, origins: ['https://app.test'] },
                observability: { metrics },
            }),
        );
        kernel.use(authLikePlugin());
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;
        const preflight = await fetch(`${baseUrl}${AUTH_PROBE}`, {
            method: 'OPTIONS',
            headers: { Origin: 'https://app.test', 'Access-Control-Request-Method': 'POST' },
        });
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await kernel.shutdown();

        expect(preflight.status).toBeLessThan(400);
        // A DOCUMENTED consequence of installing at the end of init(): the
        // transport's own CORS built-in is registered earlier, so a preflight
        // it answers short-circuits before this seam and never reaches a
        // route. Pinned so it is a known boundary rather than a discovery.
        const methods = metrics.samples
            .filter((s) => s.name === HTTP_REQUESTS_TOTAL)
            .map((s) => s.labels.method);
        expect(methods).not.toContain('OPTIONS');
        expect(methods).toContain('POST');
    }, 30_000);

    it('resolves the registry from the `observability:metrics` service when no option is passed', async () => {
        const metrics = new InMemoryMetricsRegistry();
        // The canonical chain `ObservabilityServicePlugin` documents:
        // explicit option → this service → nothing. Registered BEFORE the
        // transport, per that plugin's own "register first" contract.
        const registrar: Plugin = {
            name: 'com.objectstack.test.observability',
            version: '1.0.0',
            providesServices: [OBSERVABILITY_METRICS_SERVICE],
            init: async (ctx: PluginContext) => {
                ctx.registerService(OBSERVABILITY_METRICS_SERVICE, metrics);
            },
        };

        const kernel = new LiteKernel();
        kernel.use(registrar);
        kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
        kernel.use(authLikePlugin());
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await kernel.shutdown();

        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: `${AUTH_BASE}/*` })).toBe(1);
    }, 30_000);

    it('arms NO counter when the host configured no metrics backend', async () => {
        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
        kernel.use(authLikePlugin());
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;
        const res = await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await kernel.shutdown();

        // Not a disabled counter — no counter. Since #9835 the `afterResponse`
        // DELIVERY seam is mounted regardless (so consumers may register
        // observers at any time), disarmed to one array-length check per
        // request when nobody observes; the counter itself exists only when a
        // registry was resolved. The server is unaffected either way.
        expect(res.status).toBe(200);
    }, 30_000);

    /**
     * The #9833 double count, RETIRED by #9835 (this expectation was `toBe(2)`
     * while the dispatcher's Proxy still emitted its own copy — the file's
     * history keeps the measured defect). Two mechanisms compose here, both
     * of them the `IHttpServer.afterResponse` contract's ownership rule:
     *
     *  - the dispatcher feature-detects the seam on the transport and passes
     *    `emitHttpRequestsTotal: false` to `instrumentRouteHandler`, so its
     *    per-route wrapper no longer emits the counter;
     *  - both counter-arming sites (`HonoServerPlugin.init()` and the
     *    dispatcher's own `observability.metrics` offer) route through
     *    `armHttpRequestCounter`, whose per-server latch makes "exactly one
     *    counter-emitting observer per server" structural — one registry
     *    handed to both layers arms ONCE (first caller wins; here the
     *    transport plugin, in Phase 1).
     */
    it('the dispatcher route is counted ONCE — the #9833 duplicate is retired (#9835)', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await kernel.shutdown();

        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: DISPATCHER_PROBE })).toBe(1);
        // One request each, one count each: the ratio between surfaces —
        // which is what the 5xx-rate and traffic-share guidance reads — is
        // now true, not merely proportional.
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: `${AUTH_BASE}/*` })).toBe(1);
    }, 30_000);
});

describe('#9835 §5 — the `afterResponse` contract seam, on the real booted composition', () => {
    it('feature-detects runtime-real on the registered `http.server` — the ask a consumer must make', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel } = await bootMeasurementKernel(metrics);
        const httpServer = kernel.getService<IHttpServer>('http.server');
        await kernel.shutdown();

        // `typeof === 'function'`, the contract's detection idiom (#5122:
        // must be runtime-real — a wrapper that erases the member makes an
        // instrumented transport read as "not instrumented").
        expect(typeof httpServer.afterResponse === 'function').toBe(true);
    }, 30_000);

    it('fires once per request with STATUS + PATTERN — after boot, with zero Phase-1 choreography', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const httpServer = kernel.getService<IHttpServer>('http.server');

        // Registered AFTER bootstrap — the plugin mounted the delivery seam
        // in Phase 1, so an observer may join at any moment and still see
        // every surface. This is what the raw-app middleware measurements in
        // §3 could not offer (register-late saw nothing).
        const seen: Array<{ method: string; routePattern: string; status: number; elapsedMs: number }> = [];
        httpServer.afterResponse!((observation) => seen.push({ ...observation }));

        await fetch(`${baseUrl}/api/v1/data/abc123`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await kernel.shutdown();

        const paramRow = seen.find((o) => o.routePattern === REST_PARAM_ROUTE);
        expect(paramRow).toBeDefined();
        // The PATTERN, never the concrete path — the contract's hard
        // cardinality requirement, now asserted on the contract seam itself.
        expect(seen.map((o) => o.routePattern)).not.toContain('/api/v1/data/abc123');
        expect(paramRow!.status).toBe(200);
        expect(paramRow!.method).toBe('GET');
        expect(paramRow!.elapsedMs).toBeGreaterThanOrEqual(0);
        // The raw-app auth mount is inside the seam's reach, labelled by its
        // registered wildcard — the transport-agnostic seam keeps the reach
        // the ruled Hono middleware measured (#9650: do not regress).
        const authRow = seen.find((o) => o.routePattern === `${AUTH_BASE}/*`);
        expect(authRow).toBeDefined();
        expect(authRow!.status).toBe(200);
    }, 30_000);

    it('a host that wires metrics ONLY on the dispatcher now counts EVERY surface through the seam', async () => {
        // The wiring the production-readiness docs demonstrate. Before #9835
        // it reached only the dispatcher's own routes (the pre-#9650 blind
        // spot); the dispatcher now offers its registry to the transport seam
        // via `armHttpRequestCounter`, so the auth raw-app mount and the REST
        // RouteManager mount are counted too.
        const metrics = new InMemoryMetricsRegistry();
        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false })); // no registry here
        kernel.use(authLikePlugin());
        kernel.use(restLikePlugin());
        kernel.use(
            createDispatcherPlugin({
                prefix: '/api/v1',
                securityHeaders: false,
                observability: { metrics },
            } as any),
        );
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;

        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await kernel.shutdown();

        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: DISPATCHER_PROBE })).toBe(1);
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: `${AUTH_BASE}/*` })).toBe(1);
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: REST_PROBE })).toBe(1);
    }, 30_000);

    it('NO-DOUBLE-COUNT: an extra observer changes nothing, and every surface stays at exactly 1', async () => {
        // The card's de-duplication acceptance, pinned across all three
        // potential emitters at once: the transport's armed counter (Phase
        // 1), the dispatcher's registry offer (Phase 2, latched away), and
        // the dispatcher's per-route wrapper (suppressed by feature
        // detection). A second afterResponse OBSERVER is registered too —
        // observation is many-consumer by contract, while the COUNTER stays
        // single-owner.
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const observed: string[] = [];
        httpServer.afterResponse!((o) => observed.push(o.routePattern));

        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await kernel.shutdown();

        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: DISPATCHER_PROBE })).toBe(1);
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: `${AUTH_BASE}/*` })).toBe(1);
        expect(metrics.totalCounter(HTTP_REQUESTS_TOTAL, { route: REST_PROBE })).toBe(1);
        // The extra observer really was live the whole time — it observed all
        // three requests without adding a single count.
        expect(observed).toHaveLength(3);
    }, 30_000);

    it('answers X-Request-Id, and the duration series stays single-emitter', async () => {
        // Written for #9835, when the COUNTER alone had moved and the wrapper
        // still owned the histogram. #9834 moved the histogram to the same
        // seam, so the emitter behind `durations` changed — the ASSERTION did
        // not, and must not: `toBe(1)` is the de-duplication guard, and this
        // composition hands ONE registry to both layers, so a wrapper copy
        // left un-gated shows up here as 2 (the #9833 distortion).
        //
        // The request id is the transport's since it makes one for every
        // route; the wrapper reads it.
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const res = await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await kernel.shutdown();

        expect(res.headers.get('X-Request-Id')).toBeTruthy();
        const durations = metrics.samples.filter(
            (s) => s.name === RUNTIME_METRICS.httpRequestDurationMs && s.labels.route === DISPATCHER_PROBE,
        );
        expect(durations.length).toBe(1);
    }, 30_000);

    it('applies the dispatcher\'s request-id options to every route, and one request gets one id', async () => {
        let made = 0;
        const { kernel, baseUrl } = await bootMeasurementKernel(new InMemoryMetricsRegistry(), {
            generateRequestId: () => `host-${++made}`,
            requestIdHeader: 'X-Trace',
        });
        try {
            for (const [i, [path, method]] of ([
                [DISPATCHER_PROBE, 'GET'], [AUTH_PROBE, 'POST'], [REST_PROBE, 'GET'],
            ] as const).entries()) {
                const res = await fetch(`${baseUrl}${path}`, { method });
                expect(res.headers.get('X-Trace'), path).toBe(`host-${i + 1}`);
                expect(res.headers.get('X-Request-Id'), path).toBeNull();
            }
            expect(made).toBe(3);
        } finally {
            await kernel.shutdown();
        }
    }, 30_000);

    it('[#24025] PUT and PATCH carry the request id as well, and widening the Proxy adds no second emitter', async () => {
        // The case above, on every verb of one dispatcher route. `/api/v1/keys`
        // is mounted for all five; this composition registers no `auth`, so
        // each verb is answered by the domain's anonymous 401 — the status is
        // not under test, the wrapper's work on the answer is.
        //
        // Before #24025 the Proxy trapped get/post/delete only, so PUT and
        // PATCH came back with no `X-Request-Id` (the card's measurement on a
        // showcase boot). The counts are the other half: the transport counts
        // every verb through `afterResponse`, so wrapping PUT and PATCH must
        // leave each at exactly one sample per request — a 2 here is the
        // #9833 distortion one verb over.
        const KEYS = '/api/v1/keys';
        const verbs = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        const seen: Record<string, { echoed: string | null; minted: string | null }> = {};
        try {
            for (const method of verbs) {
                const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
                const send = (headers: Record<string, string>) =>
                    fetch(`${baseUrl}${KEYS}`, {
                        method,
                        headers: { ...(hasBody ? { 'content-type': 'application/json' } : {}), ...headers },
                        ...(hasBody ? { body: JSON.stringify({ name: 'probe' }) } : {}),
                    });
                const echoed = await send({ 'X-Request-Id': `probe-${method.toLowerCase()}-24025` });
                const minted = await send({});
                seen[method] = {
                    echoed: echoed.headers.get('X-Request-Id'),
                    minted: minted.headers.get('X-Request-Id'),
                };
            }
        } finally {
            await kernel.shutdown();
        }

        for (const method of verbs) {
            expect(seen[method].echoed, `${method} echoes the inbound id`).toBe(`probe-${method.toLowerCase()}-24025`);
            expect(seen[method].minted, `${method} mints one when none is sent`).toMatch(/^req_[0-9a-f]+$/);
            expect(
                metrics.totalCounter(HTTP_REQUESTS_TOTAL, { method, route: KEYS }),
                `${method}: two requests, two counts`,
            ).toBe(2);
            expect(
                metrics.histogramValues(RUNTIME_METRICS.httpRequestDurationMs, { method, route: KEYS }),
                `${method}: two requests, two duration samples`,
            ).toHaveLength(2);
        }
    }, 30_000);
});

/**
 * §6 — `http_request_duration_ms` on the transport seam (#9834).
 *
 * #9835 moved ONLY `http_requests_total` to the transport, so the p95-latency
 * half of the operator guidance kept #9650's blind spot: a dashboard drew
 * request volume for `/api/v1/*` next to a latency panel with no series for
 * it. The worse reading is the p95 that IS drawn — computed from dispatcher
 * routes only and presented as the server's.
 *
 * The mechanism is the one #9835 proved out on the counter, replicated per
 * family: a `Symbol.for` first-wins latch on the arming side, and
 * `emitHttpRequestDurationMs: !transportCountsRequests` on the dispatcher's
 * per-route wrapper. The dispatcher's `toBe(1)` below is the de-duplication
 * assertion — two live emitters on one route is the #9833 distortion, and it
 * is the failure this composition (ONE registry handed to both layers) is
 * built to expose.
 *
 * ⚠️ The observation window CHANGES with the emitter, and that is a value
 * shift an operator can see: the wrapper timed `await handler(req, res)`
 * (handler latency), the transport times its own `use('*')` around
 * `await next()` — the middleware chain and body parse included. Transport
 * timing is a superset, so the series can only move up. Recorded here
 * because it is the one thing about this change a dashboard notices.
 */
describe('#9834 §6 — the duration histogram reaches every inbound surface, exactly once', () => {
    const durations = (metrics: InMemoryMetricsRegistry, route: string) =>
        metrics.histogramValues(RUNTIME_METRICS.httpRequestDurationMs, { route });

    it('the auth raw-app mount and the REST RouteManager mount now have a latency series', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        await fetch(`${baseUrl}${DISPATCHER_PROBE}`);
        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await kernel.shutdown();

        // The two surfaces the card is about — both were EMPTY before this
        // change, which is the p95 hole in executable form.
        expect(durations(metrics, `${AUTH_BASE}/*`).length).toBe(1);
        expect(durations(metrics, REST_PROBE).length).toBe(1);
        // Positive control + de-duplication in one: the dispatcher's own
        // route was already covered, and must still be observed exactly ONCE
        // now that the transport owns the family.
        expect(durations(metrics, DISPATCHER_PROBE).length).toBe(1);
    }, 30_000);

    it('labels the histogram by PATTERN with the declared {method,route} label set', async () => {
        const metrics = new InMemoryMetricsRegistry();
        const { kernel, baseUrl } = await bootMeasurementKernel(metrics);
        await fetch(`${baseUrl}/api/v1/data/abc123`);
        await kernel.shutdown();

        // One series per mount, never one per record id.
        expect(durations(metrics, '/api/v1/data/abc123')).toEqual([]);
        const rows = metrics.samples.filter(
            (s) =>
                s.kind === 'histogram' &&
                s.name === RUNTIME_METRICS.httpRequestDurationMs &&
                s.labels.route === REST_PARAM_ROUTE,
        );
        expect(rows.length).toBe(1);
        expect(rows[0].labels).toEqual({ method: 'GET', route: REST_PARAM_ROUTE });
        expect(rows[0].value).toBeGreaterThanOrEqual(0);
    }, 30_000);

    it('a host that wires metrics ONLY on the dispatcher gets the latency series too', async () => {
        // The wiring the production-readiness docs demonstrate — the same
        // asymmetry #9835 fixed for the counter.
        const metrics = new InMemoryMetricsRegistry();
        const kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false })); // no registry here
        kernel.use(authLikePlugin());
        kernel.use(restLikePlugin());
        kernel.use(
            createDispatcherPlugin({
                prefix: '/api/v1',
                securityHeaders: false,
                observability: { metrics },
            } as any),
        );
        await kernel.bootstrap();
        const httpServer = kernel.getService<IHttpServer>('http.server');
        const baseUrl = `http://127.0.0.1:${httpServer.getPort!()}`;

        await fetch(`${baseUrl}${AUTH_PROBE}`, { method: 'POST' });
        await fetch(`${baseUrl}${REST_PROBE}`);
        await kernel.shutdown();

        expect(durations(metrics, `${AUTH_BASE}/*`).length).toBe(1);
        expect(durations(metrics, REST_PROBE).length).toBe(1);
    }, 30_000);
});
