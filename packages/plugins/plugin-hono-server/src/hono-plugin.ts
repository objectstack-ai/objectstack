// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Plugin, PluginContext } from '@objectstack/core';
import { RestServerConfig } from '@objectstack/spec/api';
import { registerCurrentUserEndpoints } from './current-user-endpoints';
import {
    HonoHttpServer,
    HonoCorsOptions,
    DEFAULT_CORS_ALLOW_HEADERS,
    DEFAULT_CORS_EXPOSE_HEADERS,
} from './adapter';
import { cors } from 'hono/cors';
import { serveStatic } from '@hono/node-server/serve-static';
import * as fs from 'fs';
import * as path from 'path';
import { resolveCorsAdmission } from './cors-admission';
import type { HttpsListenerMaterial } from './adapter';
import { readEnvWithDeprecation } from '@objectstack/types';
import {
    PerfTiming,
    runWithPerfTiming,
    runWithPerfDisclosure,
    allowPerfDisclosure,
    isPerfDisclosurePrincipal,
    OBSERVABILITY_METRICS_SERVICE,
    type PerfDisclosureGate,
    type MetricsRegistry,
} from '@objectstack/observability';

export interface StaticMount {
    root: string;
    path?: string;
    rewrite?: boolean;
    spa?: boolean;
}

export interface HonoPluginOptions {
    port?: number;
    /**
     * Terminate TLS on this server's own socket, using the caller's PEM bytes
     * (#16804).
     *
     * Absent — the overwhelmingly common case, and the only one before this
     * option existed — the listener is plain http and nothing about the boot
     * changes. ⛔ This package neither generates a certificate nor says anything
     * about trusting one; see {@link HttpsListenerMaterial}.
     */
    tls?: HttpsListenerMaterial;
    staticRoot?: string;
    /**
     * Multiple static resource mounts
     */
    staticMounts?: StaticMount[];
    /**
     * REST server configuration
     * Controls automatic endpoint generation and API behavior
     */
    restConfig?: RestServerConfig;
    // `useApiRegistry` REMOVED in #4939. It advertised "load endpoints from
    // API Registry" and was defaulted to `true` in the constructor, but no
    // code path ever read it — and the `api-registry` service it named was
    // itself composed only in `packages/core/examples/`, so there were never
    // endpoints to load. The ApiRegistry family is retired; the option went
    // with it rather than outliving the thing it configured.

    /**
     * Whether to enable SPA fallback
     * If true, returns index.html for non-API 404s
     * @default false
     */
    spaFallback?: boolean;

    /**
     * CORS configuration. Set to `false` to disable entirely.
     *
     * Mounted by default. It admits the origins it is told about —
     * {@link HonoCorsOptions.origins}, else `OS_CORS_ORIGIN` — and, with
     * neither set, **no cross-origin caller**: a same-origin request needs no
     * CORS answer. A loopback origin (`localhost` / `127.0.0.1` / `[::1]`, any
     * port) is admitted, with a list or without one, on a development boot
     * only (`NODE_ENV` exactly `development`, which `os dev` and
     * `os serve --dev` set).
     *
     * `'*'`, or a pattern whose host part is the bare `*` (`https://*`),
     * together with credentials (on unless turned off) is refused at init, so
     * the boot fails: name the origins instead, or turn credentials off to
     * serve it to anonymous callers. The rule is `resolveCorsAdmission`, which
     * `@objectstack/hono`'s `createHonoApp` reads too.
     *
     * Can also be controlled via environment variables:
     *   OS_CORS_ENABLED, OS_CORS_ORIGIN, OS_CORS_CREDENTIALS, OS_CORS_MAX_AGE
     *   (legacy CORS_* names still honoured with a deprecation warning).
     */
    cors?: HonoCorsOptions | false;

    /**
     * Per-request performance timing via the `Server-Timing` response header
     * ("perf-tuning mode"). The header discloses internal phase durations
     * (total / auth / db / hooks / serialize), which is handy for profiling but
     * is also a mild backend-fingerprinting surface, so disclosure is gated:
     *
     *  - **GLOBAL** — `serverTiming: true`, or `OS_SERVER_TIMING=true` /
     *    `OS_PERF_TIMING=1`: every response carries the header (an environment
     *    under active investigation).
     *  - **PER-REQUEST** — always available unless hard-disabled: a caller sends
     *    `X-OS-Debug-Timing: 1` and the header is returned ONLY after the request
     *    resolves an admin/service identity (the dispatcher opens the disclosure
     *    gate). Ordinary users can never pull timings just by sending the header.
     *    `X-OS-Debug-Timing: json` additionally returns an admin-only
     *    `X-OS-Debug-Timing-Detail` header — compact JSON listing the slowest
     *    per-query SQL *shapes* (parametrized, no bindings) — never disclosed to
     *    a non-admin, even under global mode.
     *  - `serverTiming: false` hard-disables BOTH paths (no middleware).
     *
     * `undefined` (the default) leaves global mode off but keeps the
     * admin-gated per-request path available.
     * @default undefined
     */
    serverTiming?: boolean;

    /**
     * The request-body limit, in bytes. A body over it is not read past the
     * limit and is answered `413 PAYLOAD_TOO_LARGE`; a declared length over it
     * is not read at all. Upload doors that read the raw bytes
     * (`IHttpRequest.rawBody()`) keep their own bound, the storage
     * `max_upload_mb`.
     *
     * Unset, the limit is `OS_HTTP_MAX_BODY_BYTES`, else 10 MiB. A value that
     * is not a positive whole number of bytes fails the plugin's construction.
     * @default 10485760
     */
    maxRequestBodyBytes?: number;

    /**
     * How long an idle connection is kept open for its next request, in
     * milliseconds. Keep it above the time a reverse proxy in front of the
     * server keeps its own connections, or a save can be answered with the
     * proxy's `502` (`./connection-timeouts.ts` says why).
     *
     * Unset, it is `OS_HTTP_KEEP_ALIVE_TIMEOUT_MS`, else 65 seconds. A value
     * that is not a whole number from 1 to 86400000 (24 hours) fails the
     * plugin's construction.
     * @default 65000
     */
    keepAliveTimeoutMs?: number;

    /**
     * How long a request's headers may take to arrive, in milliseconds.
     *
     * Unset, it is `OS_HTTP_HEADERS_TIMEOUT_MS`, else one second above
     * {@link keepAliveTimeoutMs}, never under 60 seconds and never over 5
     * minutes. A value that is not a whole number from 1 to 300000 (5 minutes)
     * fails the plugin's construction.
     * @default 66000
     */
    headersTimeoutMs?: number;

    /**
     * Observability backends for the transport's own signals.
     *
     * `metrics` receives `http_requests_total{method,route,status}` for every
     * inbound request on this server — see
     * {@link HonoHttpServer.installHttpMetricsSeam} for why the counter is
     * emitted at the transport rather than one layer up (#9650).
     *
     * Resolution chain, the canonical one (`ObservabilityServicePlugin`):
     *
     *   1. this option — explicit wiring, and the escape hatch tests use;
     *   2. the `observability:metrics` service, when the host registered one
     *      BEFORE this plugin;
     *   3. neither — then **no counter-emitting observer is registered**, so
     *      an unconfigured deployment pays no per-request metrics cost (the
     *      `afterResponse` delivery seam is still mounted, disarmed at one
     *      array-length check per request — #9835). Not a disabled counter;
     *      no counter.
     */
    observability?: {
        metrics?: MetricsRegistry;
    };
}

/**
 * [#27627] The aggregate `Server-Timing` marks every timed response carries,
 * zero when the request spent nothing there — `db` (the SQL driver counts each
 * query into it) and `meta` (the `/meta` routes count each metadata read). With
 * `total`, the three a reading needs to split origin time.
 */
const SEEDED_TIMING_MARKS: ReadonlyArray<readonly [name: string, unit: string]> = [
    ['db', 'queries'],
    ['meta', 'reads'],
];

/**
 * How much per-request timing the caller opted into via `X-OS-Debug-Timing`:
 *  - `off`   — no header sent (or an unrecognized value).
 *  - `basic` — `1` / `true` / `yes` / `on`: the `Server-Timing` header only.
 *  - `json`  — `json` / `detail` / `verbose`: also the admin-only richer detail
 *              payload (per-query SQL shapes, slowest query).
 */
export type DebugTimingMode = 'off' | 'basic' | 'json';

/** Parse the `X-OS-Debug-Timing` request-header value into a {@link DebugTimingMode}. */
export function debugTimingMode(value: string | undefined | null): DebugTimingMode {
    if (!value) return 'off';
    const v = value.trim().toLowerCase();
    if (v === 'json' || v === 'detail' || v === 'verbose') return 'json';
    if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return 'basic';
    return 'off';
}

/**
 * Whether a request opted into per-request perf timing via `X-OS-Debug-Timing`
 * (any recognized mode — basic or json).
 */
export function isDebugTimingRequested(value: string | undefined | null): boolean {
    return debugTimingMode(value) !== 'off';
}

/** Max individual queries listed in the detail payload (bounds header size). */
const DETAIL_MAX_QUERIES = 20;
/** Max characters kept per query label in the detail payload. */
const DETAIL_MAX_LABEL = 300;

/**
 * Coerce a detail label (a parametrized SQL statement) to a header-safe,
 * printable-ASCII string: non-token bytes and control chars become spaces so the
 * JSON stays valid and the `X-OS-Debug-Timing-Detail` header can never carry a
 * CR/LF (header-injection) or a non-latin1 byte the Fetch Headers API rejects.
 */
function sanitizeDetailLabel(s: string): string {
    let out = '';
    for (const ch of String(s)) {
        const c = ch.codePointAt(0)!;
        out += c >= 0x20 && c <= 0x7e ? ch : ' ';
    }
    return out.replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX_LABEL);
}

/**
 * Build the admin-only `X-OS-Debug-Timing-Detail` payload (compact JSON) from a
 * collector's captured `db` detail: the slowest queries by shape, the single
 * slowest, and the captured count + total. Returns `''` when nothing was
 * captured. SQL is parametrized (no bindings) and sanitized to printable ASCII.
 */
export function buildTimingDetail(timing: PerfTiming): string {
    const db = timing.details('db');
    if (db.length === 0) return '';
    const round = (n: number) => Math.round(n * 100) / 100;
    const sorted = [...db].sort((a, b) => b.dur - a.dur);
    const queries = sorted.slice(0, DETAIL_MAX_QUERIES).map((d) => ({
        sql: sanitizeDetailLabel(d.label),
        dur: round(d.dur),
    }));
    const totalMs = round(db.reduce((sum, d) => sum + d.dur, 0));
    const payload: Record<string, unknown> = {
        db: {
            count: db.length,
            totalMs,
            slowest: queries[0] ?? null,
            queries,
            ...(sorted.length > queries.length ? { truncated: sorted.length - queries.length } : {}),
        },
    };
    return JSON.stringify(payload);
}

/**
 * The two plugins that own the data + discovery APIs (ADR-0076 D11 / OQ#9).
 * `@objectstack/rest` serves `metadata-protocol`'s registry-driven
 * `getDiscovery()` and full `/data` CRUD; the runtime dispatcher serves
 * `HttpDispatcher.getDiscoveryInfo()` and the service routes.
 *
 * This plugin serves neither (#4073) — it is a transport adapter. These names
 * exist only so a boot that mounts NO owner can say so out loud instead of
 * leaving callers to diagnose a bare 404.
 */
const REST_API_PLUGIN = 'com.objectstack.rest.api';
const RUNTIME_DISPATCHER_PLUGIN = 'com.objectstack.runtime.dispatcher';

/**
 * Hono Server Plugin
 *
 * Provides HTTP server capabilities using Hono framework.
 * Registers the IHttpServer service so other plugins can register routes.
 *
 * Route registration is handled by plugins:
 * - `@objectstack/rest` → CRUD, metadata, discovery, UI, batch
 * - `createDispatcherPlugin()` → auth, graphql, analytics, packages, etc.
 *
 * The current-user endpoints (`/auth/me/permissions`, `/auth/me/localization`,
 * `/me/apps`) are this plugin's own, and are the platform's only supply — see
 * `./current-user-endpoints`, which exports the registrar so a host serving a
 * bare {@link HonoHttpServer} instead of this plugin can supply them too.
 */
export class HonoServerPlugin implements Plugin {
    name = 'com.objectstack.server.hono';
    /**
     * Services init() registers on every path (ADR-0116, #4131) — lets the
     * kernel name this plugin when a consumer requires one before it inits.
     */
    providesServices = ['http.server', 'http-server'];
    type = 'server' as const;
    version = '0.9.0';

    // No endpoint-priority constants: three of them (DEFAULT/CORE/DISCOVERY)
    // sat here unreferenced by anything in the repo, and `DISCOVERY_ENDPOINT_
    // PRIORITY = 900` in particular implied a priority mechanism that does not
    // exist — route precedence here is Hono's first-registration-wins, which is
    // exactly what the #4018 cede and the `kernel:ready` ordering above turn on.
    // Removed (#4073) so the file stops advertising a dead concept.

    private options: HonoPluginOptions;
    private server: HonoHttpServer;
    /** The drain {@link drain} started, shared by `kernel:shutdown` and {@link destroy}. */
    private drained: Promise<void> | undefined;

    constructor(options: HonoPluginOptions = {}) {
        this.options = {
            port: 3000,
            spaFallback: false,
            ...options
        };
        // We handle static root manually in start() to support SPA fallback.
        // `undefined` for staticRoot and the drain window keeps both at the
        // adapter's own defaults — named positionally only because `tls`
        // follows them (#16804).
        this.server = new HonoHttpServer(this.options.port, undefined, undefined, this.options.tls);
        if (this.options.maxRequestBodyBytes !== undefined) {
            this.server.setMaxRequestBodyBytes(this.options.maxRequestBodyBytes);
        }
        if (this.options.keepAliveTimeoutMs !== undefined || this.options.headersTimeoutMs !== undefined) {
            this.server.setConnectionTimeouts(this.options);
        }
        // The API base this plugin is configured with (the same base the SPA
        // fallback below reads) is part of the API namespace the
        // credentialed-answer lane covers (`./credentialed-answer-cache.ts`).
        const api = this.options.restConfig?.api;
        for (const base of [api?.basePath, api?.apiPath]) {
            if (typeof base === 'string') this.server.addApiNamespace(base);
        }
    }

    /**
     * Init phase - Setup HTTP server and register as service
     */
    init = async (ctx: PluginContext) => {
        // Hand the adapter the host's logger BEFORE the server is reachable as
        // a service — that is the earliest point `ctx` exists (the adapter is
        // constructed in this plugin's constructor, which has no context), and
        // it is what routes an escaped handler throw into the host's log
        // pipeline instead of the adapter's own default (#5848).
        this.server.setLogger(ctx.logger);

        ctx.logger.debug('Initializing Hono server plugin', {
            port: this.options.port,
            staticRoot: this.options.staticRoot
        });

        // Register HTTP server service as IHttpServer — `http.server` is the
        // CANONICAL name (the ledger entry in `@objectstack/spec/contracts`
        // documents it; runtime's `config.server` path registers only this one).
        ctx.registerService('http.server', this.server);
        // DEPRECATED alias (#4251): same instance, second name. Kept while
        // alias readers migrate; dropped at a release boundary — new code must
        // read `http.server`.
        ctx.registerService('http-server', this.server);
        ctx.logger.debug('HTTP server service registered', { serviceName: 'http.server' });

        // ─── Server-Timing (perf-tuning mode) ─────────────────────────────────
        // Per-request performance timing exposed via the `Server-Timing`
        // response header. Registered FIRST (before CORS) so the `total` mark
        // brackets the whole request and the ambient timing collector is
        // established — via AsyncLocalStorage — for every downstream layer
        // (CORS, route handler, body parse, SQL driver, hooks) to record
        // sub-phases into.
        //
        // Two ways to turn it on (see the `serverTiming` option JSDoc):
        //   • GLOBAL   — `serverTiming: true` / `OS_SERVER_TIMING=true` /
        //                `OS_PERF_TIMING=1`: the header is returned to EVERY
        //                caller. The disclosure gate opens up front.
        //   • PER-REQUEST — the caller sends `X-OS-Debug-Timing: 1`; the header
        //                is returned ONLY after the dispatcher resolves an
        //                admin/service identity and opens the gate, so an
        //                ordinary user can never fingerprint the backend by
        //                sending the header alone.
        // `serverTiming: false` hard-disables both paths (no middleware).
        if (this.options.serverTiming !== false) {
            const globalTiming =
                this.options.serverTiming === true ||
                process.env.OS_SERVER_TIMING === 'true' ||
                process.env.OS_PERF_TIMING === '1' ||
                process.env.OS_PERF_TIMING === 'true';
            const rawApp = this.server.getRawApp();
            rawApp.use('*', async (c, next) => {
                const mode = debugTimingMode(c.req.header('X-OS-Debug-Timing'));
                // Nothing asked for timing on this request — a single header
                // read, then straight through. Zero collector overhead.
                if (!globalTiming && mode === 'off') return next();

                const timing = new PerfTiming();
                // `json` opts into per-query DETAIL capture (parametrized SQL
                // shapes) — recorded now, disclosed later only to an admin.
                if (mode === 'json') timing.enableDetail();
                // Global mode opens the gate for everyone; the per-request path
                // starts closed and is opened only if an admin/service identity
                // is proven during dispatch (`allowPerfDisclosure`).
                const gate: PerfDisclosureGate = { allowed: globalTiming };
                const endTotal = timing.start('total', 'Total server time');
                await runWithPerfTiming(timing, () => runWithPerfDisclosure(gate, () => next()));
                // [#27627] `db` and `meta` on EVERY timed response: a request
                // that ran no SQL or read no metadata says so with a zero mark,
                // so "no time spent there" never reads like "not instrumented"
                // (the two looked identical before — an absent member).
                for (const [name, unit] of SEEDED_TIMING_MARKS) {
                    if (!timing.marks().some((m) => m.name === name)) timing.record(name, 0, `0 ${unit}`);
                }
                endTotal();
                if (!gate.allowed) return; // per-request, unverified caller — withhold
                const header = timing.toHeader();
                // `append` (not `set`) so we coexist with any upstream proxy
                // that already added a Server-Timing entry.
                if (header) c.res.headers.append('Server-Timing', header);
                // Richer per-query detail is ADMIN-ONLY — even under global mode
                // an ordinary caller must never see SQL shapes. Emit only when the
                // principal was proven privileged (admin/service) AND detail was
                // requested/captured.
                if (gate.privileged && timing.detailEnabled) {
                    const detail = buildTimingDetail(timing);
                    // Guard the append: an exotic label the Fetch Headers API
                    // still rejects must never break the response.
                    if (detail) {
                        try {
                            c.res.headers.append('X-OS-Debug-Timing-Detail', detail);
                        } catch {
                            /* header rejected — skip the detail, keep the response */
                        }
                    }
                }
            });
            ctx.logger.debug('Server-Timing (perf-tuning) middleware enabled');
        }

        // ─── CORS Middleware ──────────────────────────────────────────────────
        // Mounted by default. Controlled via options.cors or environment variables.
        //
        // What it ADMITS is not decided here: `resolveCorsAdmission`
        // (`cors-admission.ts`) is the one rule, and `@objectstack/hono`'s
        // `createHonoApp` reads it too, so one configuration gets one answer at
        // both doors. The governing text is `docs/HARDENING.md` § CORS: a list
        // (`cors.origins`, else `OS_CORS_ORIGIN`) admits exactly that list; no
        // list admits no cross-origin caller; a loopback origin is admitted on
        // a development boot only; and an entry that admits every host (`'*'`,
        // `https://*`) while credentials are on is refused — here, in `init()`,
        // so the boot fails (`kernel.bootstrap()` rethrows an `init()` throw,
        // the route `@objectstack/plugin-dev`'s production guard takes).
        const corsDisabledByEnv = readEnvWithDeprecation('OS_CORS_ENABLED', 'CORS_ENABLED', { silent: true }) === 'false';
        if (this.options.cors !== false && !corsDisabledByEnv) {
            const corsOpts = typeof this.options.cors === 'object' ? this.options.cors : {};
            const enabled = corsOpts.enabled ?? true;

            if (enabled) {
                const admission = resolveCorsAdmission({
                    door: { name: '@objectstack/plugin-hono-server', originsOption: 'cors.origins' },
                    origins: corsOpts.origins,
                    credentials: corsOpts.credentials,
                });
                const maxAgeEnv = readEnvWithDeprecation('OS_CORS_MAX_AGE', 'CORS_MAX_AGE', { silent: true });
                const maxAge = corsOpts.maxAge ?? (maxAgeEnv ? parseInt(maxAgeEnv, 10) : 86400);

                const rawApp = this.server.getRawApp();
                // Both defaults come from `adapter.ts` (#3786). They used to be
                // spelled out here AND in the `@objectstack/hono` adapter, each
                // under a "keep in sync" comment; the per-entry rationale now
                // lives on the constants themselves.
                const allowHeaders = corsOpts.allowHeaders ?? [...DEFAULT_CORS_ALLOW_HEADERS];
                const exposeHeaders = Array.from(new Set([
                    ...DEFAULT_CORS_EXPOSE_HEADERS,
                    ...(corsOpts.exposeHeaders ?? []),
                ]));

                rawApp.use('*', cors({
                    origin: admission.origin,
                    allowMethods: corsOpts.methods || ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'],
                    allowHeaders,
                    exposeHeaders,
                    credentials: admission.credentials,
                    maxAge,
                }));

                ctx.logger.debug('CORS middleware enabled', { origin: admission.admits, credentials: admission.credentials });
            }
        }

        // ─── IHttpServer middleware seam ──────────────────────────────────────
        // Mounted LAST in init(), and that position is the whole point (#4910).
        //
        // After the built-ins above, so a middleware that short-circuits (the
        // inbound rate limiter's 429) still gets CORS headers applied — a
        // browser shown a header-less 429 reports an opaque network error and
        // the operator debugs the wrong thing.
        //
        // Before any route, because every route on this server is mounted in
        // some plugin's `start()` (Phase 2) and Phase 1 completes first. Hono
        // composes matched handlers in registration order, so this is the last
        // moment at which a gate can still precede all of them — and placing it
        // here means a consumer's `use()` no longer has to win a race with route
        // registration. It can register whenever it has the facts.

        // ─── `http_requests_total` seam (#9650) ───────────────────────────────
        // Mounted immediately BEFORE the middleware seam, and that order is
        // load-bearing in both directions:
        //
        //  - before it, so a request the `use()` chain short-circuits (the
        //    dispatcher's inbound rate limiter answering 429) is still counted.
        //    A refused request is precisely the one an operator alerts on;
        //    counting only what got through would rebuild, one layer in, the
        //    blind spot this seam exists to close.
        //  - still at the END of `init()`, i.e. before any route exists, since
        //    every route in the platform is mounted in some plugin's `start()`
        //    and Hono composes the handlers that MATCHED in registration
        //    order. A middleware Hono learns about after a route runs after
        //    that route's handler — which is why installing this from a later
        //    phase (or from `kernel:bootstrapped`) observes nothing at all.
        // The DELIVERY middleware is mounted unconditionally (#9835): the
        // `IHttpServer.afterResponse` contract lets any consumer register an
        // observer at any later moment (the seam reads the observer list per
        // request, like the middleware seam reads its chain), and Phase 1 is
        // the last moment a middleware can still precede every route. With no
        // observers registered the per-request cost is one array-length
        // check. The COUNTER below stays conditional: no backend, no counter.
        this.server.installResponseObservationSeam();
        const metrics = this.resolveMetrics(ctx);
        if (metrics) {
            this.server.installHttpMetricsSeam(metrics);
            ctx.logger.debug('HTTP request counter armed', {
                metric: 'http_requests_total',
                labels: 'method, route (pattern), status',
            });
        }

        this.server.installMiddlewareSeam();
    }

    /**
     * The canonical metrics-resolution chain, as documented on
     * `ObservabilityServicePlugin`: explicit option, then the
     * `observability:metrics` service, then nothing.
     *
     * Returns `undefined` rather than a no-op registry so the caller can skip
     * installing the middleware entirely when no backend is configured.
     */
    private resolveMetrics(ctx: PluginContext): MetricsRegistry | undefined {
        const explicit = this.options.observability?.metrics;
        if (explicit) return explicit;
        try {
            const fromService = ctx.getService<MetricsRegistry | undefined>(
                OBSERVABILITY_METRICS_SERVICE,
            );
            if (fromService) return fromService;
        } catch {
            // No host registry registered — the counter is simply absent.
        }
        return undefined;
    }

    /**
     * Start phase - Configure static files and start listening
     */
    start = async (ctx: PluginContext) => {
        ctx.logger.debug('Starting Hono server plugin');

        // Configure Static Files & SPA Fallback
        const mounts: StaticMount[] = this.options.staticMounts || [];

        // Auto-discover UI Plugins
        try {
            const rawKernel = ctx.getKernel() as any;
            if (rawKernel.plugins) {
                const loadedPlugins = rawKernel.plugins instanceof Map
                    ? Array.from(rawKernel.plugins.values())
                    : Array.isArray(rawKernel.plugins) ? rawKernel.plugins : Object.values(rawKernel.plugins);

                for (const plugin of (loadedPlugins as any[])) {
                    // Check for UI Plugin signature
                    if (plugin.type === 'ui' && plugin.staticPath) {
                        // Derive base route from name: @org/console -> console
                        const slug = plugin.slug || plugin.name.split('/').pop();
                        const baseRoute = `/${slug}`;

                        ctx.logger.debug(`Auto-mounting UI Plugin: ${plugin.name}`, {
                            path: baseRoute,
                            root: plugin.staticPath
                        });

                        mounts.push({
                            root: plugin.staticPath,
                            path: baseRoute,
                            rewrite: true, // Strip prefix: /console/assets/x -> /assets/x
                            spa: true
                        });

                        // Handle Default Plugin Redirect
                        if (plugin.default || plugin.isDefault) {
                             const rawApp = this.server.getRawApp();
                             rawApp.get('/', (c) => c.redirect(baseRoute));
                             ctx.logger.debug(`Set default UI redirect: / -> ${baseRoute}`);
                        }
                    }
                }
            }
        } catch (err: any) {
            ctx.logger.warn('Failed to auto-discover UI plugins', { error: err.message || err });
        }

        // Backward compatibility for staticRoot
        if (this.options.staticRoot) {
            mounts.push({
                root: this.options.staticRoot,
                path: '/',
                rewrite: false,
                spa: this.options.spaFallback
            });
        }

        if (mounts.length > 0) {
            const rawApp = this.server.getRawApp();

            for (const mount of mounts) {
                const mountRoot = path.resolve(process.cwd(), mount.root);

                if (!fs.existsSync(mountRoot)) {
                    ctx.logger.warn(`Static mount root not found: ${mountRoot}. Skipping.`);
                    continue;
                }

                const mountPath = mount.path || '/';
                const normalizedPath = mountPath.startsWith('/') ? mountPath : `/${mountPath}`;
                const routePattern = normalizedPath === '/' ? '/*' : `${normalizedPath.replace(/\/$/, '')}/*`;

                // Routes to register: both /mount and /mount/*
                const routes = normalizedPath === '/' ? [routePattern] : [normalizedPath, routePattern];

                ctx.logger.debug('Mounting static files', {
                    to: routes,
                    from: mountRoot,
                    rewrite: mount.rewrite,
                    spa: mount.spa
                });

                routes.forEach(route => {
                    // 1. Serve Static Files
                    rawApp.get(
                        route,
                        serveStatic({
                            root: mount.root,
                            rewriteRequestPath: (reqPath) => {
                                if (mount.rewrite && normalizedPath !== '/') {
                                    // /console/assets/style.css -> /assets/style.css
                                    if (reqPath.startsWith(normalizedPath)) {
                                        return reqPath.substring(normalizedPath.length) || '/';
                                    }
                                }
                                return reqPath;
                            }
                        })
                    );

                    // 2. SPA Fallback (Scoped)
                    if (mount.spa) {
                        rawApp.get(route, async (c, next) => {
                            // Skip if API path check
                            const config = this.options.restConfig || {};
                            const basePath = config.api?.basePath || '/api';

                            if (c.req.path.startsWith(basePath)) {
                                return next();
                            }

                            return serveStatic({
                                root: mount.root,
                                rewriteRequestPath: () => 'index.html'
                            })(c, next);
                        });
                    }
                });
            }
        }

        // ─── Unmatched-request seam ───────────────────────────────────────────
        // Catch-all: ensure unmatched requests always get a proper Response
        // (prevents Hono "Context is not finalized" error), and answer a method
        // mismatch with 405 + `Allow` rather than an opaque 404 (#2684).
        //
        // The answer itself now lives in `HonoHttpServer.unmatchedResponse` and
        // this call only MOUNTS the hook (#5090). It moved because `notFound` is
        // last-call-wins and gained a second writer: `setFallbackHandler` — the
        // `IHttpServer` seam the declarative-endpoint dispatcher installs — maps
        // onto the same hook. Two writers of one hook would have meant the
        // survivor was decided by plugin start order, silently costing whichever
        // lost. One hook, one owner: the adapter composes fallback-then-standard
        // answer inside it, so this call and any `setFallbackHandler()` are
        // order-independent.
        this.server.installNotFoundSeam();

        // Register endpoints during kernel:ready so they're wired up alongside
        // other plugins' route registrations.
        //
        // The current-user endpoints go first and are NOT gated (#4073): this
        // plugin is their only provider on any host that mounts it, so they must
        // not depend on a flag whose stated job is the optional CRUD/discovery
        // convenience surface. Registering them ahead of that block also keeps
        // their position in the `kernel:ready` order exactly where it was, which
        // matters: plugin-auth mounts a TERMINAL `rawApp.all('/api/v1/auth/*')`
        // from its own `kernel:ready` hook, and `/auth/me/*` only wins the match
        // by being registered first.
        //
        // The registrar lives in `./current-user-endpoints` and is exported, so a
        // host serving a bare `HonoHttpServer` instead of this plugin (cloud's
        // Vercel/serverless entrypoints) supplies the same three endpoints from
        // the same code (cloud#924). It is idempotent: a host that pre-registers
        // them on the raw app AND mounts this plugin gets one registration, the
        // host's — this call then no-ops rather than shadowing it.
        ctx.hook('kernel:ready', async () => {
            registerCurrentUserEndpoints({ rawApp: this.server.getRawApp(), ctx });
        });

        // The auth service's own base path joins the API namespace the
        // credentialed-answer lane covers, wherever it was configured. Read on
        // `kernel:ready`, after every plugin has registered its services and
        // before the socket opens on `kernel:listening`.
        ctx.hook('kernel:ready', async () => {
            const authBase = readAuthBasePath(ctx);
            if (authBase !== undefined) this.server.addApiNamespace(authBase);
        });

        // This plugin is a TRANSPORT ADAPTER: it owns the socket, the middleware
        // and the three current-user endpoints above, and nothing else. The data
        // and discovery APIs belong to `@objectstack/rest` and the runtime
        // dispatcher — one owner per route (ADR-0076 D11). The convenience
        // surface that used to duplicate them here is gone (#4073).
        //
        // A host that mounts neither owner therefore has NO data or discovery
        // API. That is a real composition (a bare transport host), and its
        // failure mode without this warning is a bare 404 with nothing pointing
        // at the cause. Absence must be loud — the same honesty rule #4018
        // applied to the discovery cede. Checked on `kernel:ready` so every
        // `kernel.use()` has landed, and silent whenever an owner IS mounted so
        // transport-only compositions are not nagged.
        ctx.hook('kernel:ready', async () => {
            const kernel = ctx.getKernel() as { hasPlugin?(name: string): boolean } | undefined;
            const hasPlugin = (name: string) =>
                typeof kernel?.hasPlugin === 'function' && kernel.hasPlugin(name);
            if (!hasPlugin(REST_API_PLUGIN) && !hasPlugin(RUNTIME_DISPATCHER_PLUGIN)) {
                ctx.logger.warn(
                    'No data or discovery API is mounted on this server. HonoServerPlugin is a '
                    + 'transport adapter and serves neither. Mount `createRestApiPlugin` '
                    + 'from @objectstack/rest for full CRUD behind the gate stack, or '
                    + '`createDispatcherPlugin` from @objectstack/runtime.',
                );
            }
        });

        // Drain the HTTP server FIRST on shutdown, and wait for it. The kernel
        // runs every `kernel:shutdown` handler before any plugin's `destroy()`,
        // so a request still being served (its body still arriving, or its
        // handler still running) finishes against live services: the plugins
        // registered after this one, which a request needs (auth, data, ...),
        // are destroyed in reverse order and so BEFORE this plugin's own
        // `destroy()`. The adapter bounds the wait by its drain window.
        ctx.hook('kernel:shutdown', async () => {
            await this.drain();
        });

        // Open the listening socket on kernel:listening — this fires
        // STRICTLY AFTER every kernel:ready handler completes, so all
        // plugins have finished registering routes by the time the
        // server starts accepting requests.
        //
        // Why this matters: Hono seals the route matcher the first
        // time a request is matched. If we listen during kernel:ready
        // and a request arrives before sibling plugins (auth, i18n,
        // storage, …) finish registering their routes, those late
        // `app.get(...)` calls throw "matcher is already built" and
        // crash the process. Cloudflare Containers fronts traffic the
        // millisecond port 4000 opens, so the race fires on every
        // cold boot in production. See
        // packages/spec/src/contracts/plugin-lifecycle-events.ts for
        // the full rationale.
        ctx.hook('kernel:listening', async () => {
            const port = this.options.port ?? 3000;
            ctx.logger.debug('Starting HTTP server', { port });

            await this.server.listen(port);

            const actualPort = this.server.getPort();
            // Port 0 is a request for a kernel-assigned port, not a busy one:
            // `listen(0)` can never bind the number it was given, so a mismatch
            // there says nothing about a port in use. The started line below
            // already names the bound port. Only a non-zero request that the
            // adapter's EADDRINUSE walk moved is a drift worth a warning.
            if (port !== 0 && actualPort !== port) {
                ctx.logger.warn(`Port ${port} is in use, using port ${actualPort} instead`);
            }
            ctx.logger.info('HTTP server started successfully', {
                port: actualPort,
                url: `http://localhost:${actualPort}`
            });
        });
    }

    /**
     * Destroy phase - Stop server
     */
    async destroy() {
        // Awaited: a kernel exits the process once `shutdown()` resolves, so a
        // drain left running here is cut off with the process, and every
        // connection it was draining closes with no answer. Usually already
        // done, by the `kernel:shutdown` hook above.
        await this.drain();
        // Note: Can't use ctx.logger here since we're in destroy
        console.log('[HonoServerPlugin] Server stopped');
    }

    /** Close the server and drain it, once; later calls share that drain. */
    private drain(): Promise<void> {
        this.drained ??= this.server.close();
        return this.drained;
    }
}

/**
 * The base path the kernel's `auth` service serves under (`AuthManager`'s
 * `getBasePath()`), or `undefined` when there is no such service or it does
 * not answer one. Never throws: an absent service leaves the lane's reach as
 * it was.
 */
function readAuthBasePath(ctx: PluginContext): string | undefined {
    try {
        const service = ctx.getService<{ getBasePath?(): unknown } | null | undefined>('auth');
        const base = typeof service?.getBasePath === 'function' ? service.getBasePath() : undefined;
        return typeof base === 'string' ? base : undefined;
    } catch {
        return undefined;
    }
}
