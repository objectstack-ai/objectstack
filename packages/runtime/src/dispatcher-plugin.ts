// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Plugin, PluginContext, IHttpServer, ANONYMOUS_DENY_BODY, ANONYMOUS_DENY_STATUS, AuthzStoreUnavailableError, resolveEnvironmentMembershipEnforcement } from '@objectstack/core';
import { looksLikeInternalErrorLeak, INTERNAL_ERROR_MESSAGE, resolveThrownHttpError, answerVariesByLanguage, applyRetryAfter, declaredNotReady, LOCALIZED_ANSWER_VARY, serverFaultProvenance, declaredRefusalMessage, demotedDeclaredCode, logServerFault, describeFaultRequest, inProcessSessionReadInput } from '@objectstack/types';
import { DispatcherErrorCode } from '@objectstack/spec/api';
import type { IAuthService, IMetadataService, Logger } from '@objectstack/spec/contracts';
import { HttpDispatcher, HttpDispatcherResult, type HttpProtocolContext } from './http-dispatcher.js';
import { isServiceServeable } from './service-serveable.js';
import { announceAgentsWithoutAiService } from './agents-without-ai-service.js';
import { deferRequestBody } from './deferred-request-body.js';
import { validationFailureDetails, VALIDATION_FAILED_STATUS } from './validation-failure.js';
import { buildApiError } from './error-envelope.js';
import { appEndpointMountPrefix, isAppEndpointPath, runAppEndpointStep, type AppEndpointExecutionInput } from './api-endpoint-step.js';
import { matchForwardedDoorPath, sendWebResponse, toWebRequest } from './forwarded-door-fallback.js';
import type { EndpointExecutorDeps } from './endpoint-executor.js';
import { callData } from './action-execution.js';
import { createEndpointRateLimiterRegistry } from './endpoint-policy.js';
import {
    buildSecurityHeaders,
    createKernelInboundRateLimitMiddleware,
    type InboundRateLimitBudget,
    type SecurityHeadersOptions,
} from './security/index.js';
import { resolveSessionData, resolveSessionPrincipalId } from './security/resolve-session-principal.js';
import { sessionAdmittedPrincipal } from './security/admitting-credential.js';
import { buildActorUser } from './security/actor-user.js';
import { resolveKernelCache } from './security/kernel-cache.js';
import { readTrustProxy, type ClientAddressTrust } from '@objectstack/plugin-auth/client-address';
import {
    NoopMetricsRegistry,
    NoopErrorReporter,
    instrumentRouteHandler,
    armHttpRequestCounter,
    armHttpRequestDurationHistogram,
    type MetricsRegistry,
    type ErrorReporter,
} from './observability/index.js';

export interface DispatcherPluginConfig {
    /**
     * API path prefix for all endpoints.
     * @default '/api/v1'
     */
    prefix?: string;

    /**
     * Project-scoping configuration. Must match the REST API
     * `enableProjectScoping` / `projectResolution` fields so AI / automation
     * routes stay in lockstep with /data and /meta.
     *
     * When `enableProjectScoping` is true and `projectResolution` is:
     *   - `required` — only `/environments/:environmentId/...` variants are registered.
     *   - `optional` / `auto` — both unscoped and scoped variants are registered
     *     (the scoped handler forwards `req.params.environmentId` into context).
     */
    scoping?: {
        enableProjectScoping?: boolean;
        projectResolution?: 'required' | 'optional' | 'auto';
    };

    /**
     * Enforce per-project membership (`sys_environment_member`) on scoped
     * data-plane routes. Returns 403 for non-members unless they are
     * staff (platform org) or the project is the well-known system
     * project.
     *
     * Defaults to `true` when `scoping.enableProjectScoping` is enabled;
     * explicitly set to `false` for tests and single-tenant deployments
     * where membership has not been seeded.
     */
    enforceProjectMembership?: boolean;

    /**
     * Security response headers. When provided, every response routed
     * through this plugin gets the headers merged in (route-specific
     * headers still win on conflict).
     *
     * Pass `false` to disable. Pass `true` (or omit) to enable with
     * conservative API-server defaults (CSP=deny-all, XCTO=nosniff,
     * X-Frame-Options=DENY, etc.). Pass an object to customize — see
     * {@link SecurityHeadersOptions}.
     *
     * @default true
     */
    securityHeaders?: boolean | SecurityHeadersOptions;

    /**
     * Observability wiring. All fields optional; defaults are noop
     * (zero overhead, no behavior change).
     *
     *   - `metrics`: registry receiving `http_requests_total` and
     *     `http_request_duration_ms`. Both are emitted by the TRANSPORT
     *     through the `IHttpServer.afterResponse` seam when it offers one, so
     *     they cover every inbound request on the server rather than only the
     *     routes this plugin mounts; on a transport without the seam this
     *     plugin emits them for its own routes instead. Plug in `prom-client` /
     *     `@opentelemetry/api-metrics` / your own adapter.
     *     (`http_request_errors_total` was retired by #9834 — read the 5xx rate
     *     from `http_requests_total{status=~"5.."}`.)
     *
     *   - `errorReporter`: invoked on 5xx responses with the thrown
     *     error and `{ requestId, method, route }`. Plug in Sentry /
     *     Datadog / Rollbar.
     *
     *   - `generateRequestId`: customize the format of minted request
     *     ids (default: `req_<uuid>` via `crypto.randomUUID`). The
     *     incoming `X-Request-Id` header is honored when present and
     *     well-formed, regardless of this setting. A generated value that
     *     is not a valid id (128 characters at most, `A-Za-z0-9._:-`) gives
     *     way to the default.
     *
     *   - `requestIdHeader`: response header name to echo the id back
     *     on. Defaults to `X-Request-Id`.
     *
     *     These two apply to every route of a transport that makes the ids
     *     itself (`IHttpServer.configureRequestId`), and to this plugin's own
     *     routes on one that does not.
     */
    observability?: {
        metrics?: MetricsRegistry;
        errorReporter?: ErrorReporter;
        generateRequestId?: () => string;
        requestIdHeader?: string;
    };

    /**
     * Inbound rate limiting, forwarded from the stack's authored
     * `server:` block by `objectstack serve` (#4910).
     *
     * This field is the one `security/rate-limit.ts` used to name in the
     * present tense while it did not exist (#4937) — it exists now, and it is
     * the only way the limiter is armed: omit it, or leave
     * `budget.enabled` false, and no middleware is registered at all
     * (zero per-request cost, not a disabled check).
     *
     * When armed, the plugin installs the limiter as GLOBAL middleware on the
     * `http.server` service. Global is load-bearing:
     * `server.security.rateLimit` is a SERVER-level budget, and a limiter
     * covering only this plugin's own routes while `/data` ran unmetered would
     * be the same declared-≠-enforced half-truth the key was introduced to end.
     *
     * It goes in `start()` rather than `init()` so that "this kernel has no
     * `http.server`" is a settled fact when it is reported, not a Phase-1 guess
     * a later-initializing transport could contradict (#4771). That is only safe
     * because the transport mounts the middleware SEAM at the end of its own
     * `init()` — a `use()` at any later point still gates every route, so the
     * gate does not have to win a race with route registration to be complete.
     *
     * Endpoint-level `ApiEndpointSchema.rateLimit` is NOT read here. It remains
     * KNOWN-UNWIRED and is now tracked by #5040, the endpoint-executor build.
     * (`ApiEndpointRegistrationSchema.rateLimit`, the second spelling this note
     * used to name, no longer exists — that whole registry family was retired
     * in #4939.) #4936 settled the fate this note called undecided: the
     * `ApiEndpoint` vocabulary is KEPT, a non-empty `apis:` is rejected at
     * publish/validate until the executor exists, and every endpoint-level key
     * — this one included — gets wired there, reusing the server-level seam
     * below as its pattern.
     */
    rateLimit?: {
        /** The authored `server.security.rateLimit` budget. */
        budget?: InboundRateLimitBudget;
        /**
         * The authored `server.trustProxy`, read once by `readTrustProxy`
         * when the plugin is created: `true` or a malformed trusted-network
         * form fails the boot instead of trusting nobody.
         */
        trustProxy?: ClientAddressTrust;
    };
}

/**
 * ADR-0069: the session USER the declared-endpoint fallback asks the
 * authentication-policy gate about (`EndpointPolicyContext.resolveGatedSessionUser`).
 *
 * It mirrors REST's posture read (`RestServer.computeExecCtx`) case for case:
 *
 *  - No gate feature is active, or the probe is absent or throws: the answer
 *    is `undefined` and no session is read. The gate costs nothing while it
 *    is off, and a host whose probe faults never declared a gate.
 *  - The gate is active and the request's own session admitted the principal
 *    (`admitted`, read off the identity step's record): the posture decided
 *    off that same read. ⛔ No second read: the request's session is read
 *    once, and every seam of the request shares that read.
 *  - The gate is active otherwise: a dedicated session read. The answer is its
 *    user, or `undefined` when there is no session. The API-key caller and the
 *    anonymous caller have none, and no policy holds them.
 *  - The gate is active and the read FAILS: the branded authorization-store
 *    outage, answered `503 SERVICE_UNAVAILABLE` by the fallback's error exit.
 *    It is never `undefined`: an enforcement the deployment declared active
 *    must not vanish into "no session" (#13906, decision 2 option B).
 *
 * The principal lookup beside it (`resolveSessionPrincipalId`) swallows every
 * failure as anonymous, which is right for keying a rate-limit bucket and
 * wrong here. That is why this is a read of its own, as it is on REST.
 */
async function readGatedSessionUser(
    authService: IAuthService | undefined,
    headers: Record<string, unknown>,
    admitted?: { authGate: unknown },
): Promise<unknown> {
    let active = false;
    try {
        active = authService?.isAuthGateActive?.() === true;
    } catch {
        active = false;
    }
    if (!authService || !active) return undefined;
    if (admitted) return { authGate: admitted.authGate };
    try {
        const api = authService.api ?? (await authService.getApi?.());
        // A provider that mounts no session API has no session to hold.
        if (!api || typeof api.getSession !== 'function') return undefined;
        const webHeaders = new Headers();
        for (const [name, value] of Object.entries(headers)) {
            if (value != null) webHeaders.set(name, Array.isArray(value) ? value.join(',') : String(value));
        }
        // [#22258] The in-process session-read rule: a cookie request reads
        // without renewal, because this door's response never carries a
        // renewed cookie. [#24222] Typed as `AuthSessionApi` declares the
        // answer (`api` is the contract's handle), no longer through `any`.
        const session = await api.getSession(inProcessSessionReadInput(webHeaders));
        return session?.user;
    } catch (err) {
        throw new AuthzStoreUnavailableError('auth_gate', err);
    }
}

/**
 * Route definition emitted by service plugins (e.g. AIServicePlugin) via hooks.
 * Minimal interface — matches the shape produced by `buildAIRoutes()`.
 */
interface RouteDefinition {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    path: string;
    description: string;
    /** Whether this route requires authentication (default: true). */
    auth?: boolean;
    /** Required permissions for accessing this route. */
    permissions?: string[];
    handler: (req: any) => Promise<any>;
}

/**
 * [#14310] What the two response exits need in order to make a 5xx loud: the
 * kernel logger to write to, and the request whose coordinates the line
 * carries.
 *
 * Threaded as one optional bag rather than two positional parameters because
 * both exits are called from ~50 route handlers through the locally-shadowed
 * `sendResult` / `errorResponse` wrappers — the bag lets those wrappers bind
 * the logger once at `start()` and add only the per-request half at the call
 * site. Optional throughout: a caller that supplies nothing still gets the
 * line, on `console.error`, which is the property this issue is about.
 */
interface DispatcherFaultLogContext {
    logger?: Logger;
    req?: unknown;
}

/**
 * Register a single RouteDefinition on the HTTP server.
 * Returns true if the route was successfully registered.
 */
function mountRouteOnServer(
    route: RouteDefinition,
    server: IHttpServer,
    routePath: string,
    securityHeaders?: Record<string, string>,
    resolveUser?: (headers: Record<string, any>) => Promise<any | undefined>,
    faultLogger?: Logger,
): boolean {
    const handler = async (req: any, res: any) => {
        try {
            // Resolve the authenticated user from request headers (cookie /
            // bearer) so route handlers can attribute the request to an
            // actor — wires up `req.user` for AI routes, action endpoints,
            // anything that needs identity-aware execution.
            let user: any;
            if (resolveUser) {
                try {
                    user = await resolveUser(req.headers ?? {});
                } catch {
                    /* fall through anonymous — enforced just below */
                }
            }

            // Enforce the route's declared `auth` contract. This used to be
            // assumed to run "separately"/upstream, but nothing did: an
            // anonymous caller reached `auth: true` handlers (e.g.
            // `GET /ai/status`) and got adapter/model config back. [#3963] The
            // gate is unconditional now — the deployment-wide `requireAuth`
            // opt-out is retired, so only a route declaring `auth: false` opens
            // itself, and it does so by declaration.
            if (route.auth !== false && !user) {
                res.status(ANONYMOUS_DENY_STATUS);
                if (securityHeaders) {
                    for (const [k, v] of Object.entries(securityHeaders)) res.header(k, v);
                }
                // [#9823] The shared flat deny body from @objectstack/core —
                // this used to be an inline `{ error, message }` copy, which is
                // exactly why #9487's additive `code` key never reached it.
                // Writing the constant keeps this seam from drifting again;
                // the wrapper question (flat vs nested, ADR-0112 D5) is not
                // settled here.
                res.json(ANONYMOUS_DENY_BODY);
                return;
            }

            const result = await route.handler({
                body: req.body,
                params: req.params,
                query: req.query,
                headers: req.headers,
                user,
            });

            if (result.stream && result.events) {
                // SSE streaming response
                res.status(result.status);

                if (securityHeaders) {
                    for (const [k, v] of Object.entries(securityHeaders)) {
                        res.header(k, v);
                    }
                }

                // Apply headers from the route result if available
                if (result.headers) {
                    for (const [k, v] of Object.entries(result.headers)) {
                        res.header(k, String(v));
                    }
                } else {
                    res.header('Content-Type', 'text/event-stream');
                    res.header('Cache-Control', 'no-cache');
                    res.header('Connection', 'keep-alive');
                }

                // Write the stream — events are pre-encoded SSE strings
                if (typeof res.write === 'function' && typeof res.end === 'function') {
                    for await (const event of result.events) {
                        res.write(typeof event === 'string' ? event : `data: ${JSON.stringify(event)}\n\n`);
                    }
                    res.end();
                } else {
                    // [#9936] Buffered fallback — the IHttpResponse contract's
                    // own prescription (#3607, ADR-0076 OQ#10; the JSDoc on
                    // `write` in packages/spec/src/contracts/http-server.ts):
                    // a transport that omits the OPTIONAL `write`/`end`
                    // streaming surface receives the SAME SSE bytes, buffered
                    // and delivered through `send()` under the streaming
                    // headers already set above. A caller that asked for a
                    // stream parses this body with the same `data:`-line
                    // reader, frame for frame — the encoding ternary below is
                    // deliberately identical to the streamed branch's.
                    //
                    // This used to answer a bare `res.json({ events })`: a
                    // JSON dialect of the same frames that no SSE reader could
                    // decode (both shipped readers split raw bytes on
                    // newlines, and a JSON body contains none), off
                    // BaseResponseSchema besides. No shipped transport lacks
                    // `write`/`end`, so this branch is live only for an
                    // external `Runtime({ server })` transport — exactly the
                    // composition the contract note anticipates.
                    let buffered = '';
                    for await (const event of result.events) {
                        buffered += typeof event === 'string' ? event : `data: ${JSON.stringify(event)}\n\n`;
                    }
                    res.send(buffered);
                }
            } else {
                // [#14310] This family writes its own result rather than going
                // through `sendResultBase`, so it owes the same 5xx line. A
                // declared fault here carries no throw — the envelope's own
                // message is what there is to print.
                logServerFault(
                    {
                        status: result.status,
                        ...(typeof result.body?.error?.message === 'string'
                            ? { message: result.body.error.message }
                            : {}),
                        ...(typeof result.body?.error?.code === 'string'
                            ? { code: result.body.error.code }
                            : {}),
                        request: describeFaultRequest(req),
                    },
                    faultLogger,
                );
                res.status(result.status);
                if (securityHeaders) {
                    for (const [k, v] of Object.entries(securityHeaders)) {
                        res.header(k, v);
                    }
                }
                if (result.body !== undefined) {
                    res.json(result.body);
                } else {
                    res.end();
                }
            }
        } catch (err: any) {
            errorResponseBase(err, res, securityHeaders, { logger: faultLogger, req });
        }
    };

    const m = route.method.toLowerCase();
    if (m === 'get' && typeof server.get === 'function') {
        server.get(routePath, handler);
        return true;
    } else if (m === 'post' && typeof server.post === 'function') {
        server.post(routePath, handler);
        return true;
    } else if (m === 'delete' && typeof server.delete === 'function') {
        server.delete(routePath, handler);
        return true;
    } else if (m === 'patch' && typeof server.patch === 'function') {
        server.patch(routePath, handler);
        return true;
    }
    return false;
}

/**
 * Send an HttpDispatcherResult through IHttpResponse.
 * Differentiates between handled, unhandled (404), and special results.
 *
 * @param securityHeaders headers to merge into every response (under
 * the route-specific headers so the dispatcher can override on a
 * per-route basis when truly needed).
 */
function sendResultBase(
    result: HttpDispatcherResult,
    res: any,
    securityHeaders?: Record<string, string>,
    fault?: DispatcherFaultLogContext,
): void {
    // [#14310] The RETURNED exit's half. This is the path the card was filed
    // on: every `/packages` handler catches its own fault and answers
    // `deps.errorFromThrown(e, 500)`, so nothing is ever thrown past here —
    // `errorResponseBase` is not reached, `__obsRecordedError` is never set,
    // and the 500 left no trace of any kind.
    //
    // The original throw is already unwound by the time the envelope arrives,
    // so this line carries the envelope's own `code` and `message` rather than
    // a stack. That is not a shortfall to fix by threading the error down: a
    // 5xx message is withheld from the WIRE (#3867), not from this process, so
    // `deps.error`'s pre-sanitisation text is what the door resolved and the
    // code is what a search keys on. The stack-bearing line is the thrown
    // exit's, one function up.
    if (result.handled && result.response) {
        const body = result.response.body as { error?: { code?: unknown; message?: unknown } } | undefined;
        // [#37864] An answer whose body is in the caller's language names the
        // English its log line prints (`faultLogMessage`): the operator's line
        // keeps one language whoever asked first.
        const logMessage = typeof result.response.faultLogMessage === 'string'
            ? result.response.faultLogMessage
            : body?.error?.message;
        logServerFault(
            {
                status: result.response.status,
                ...(typeof body?.error?.code === 'string' ? { code: body.error.code } : {}),
                ...(typeof logMessage === 'string' ? { message: logMessage } : {}),
                request: describeFaultRequest(fault?.req ?? (res as any)?.__obsRequest),
            },
            fault?.logger,
        );
    }
    const applySecurityHeaders = () => {
        if (!securityHeaders) return;
        for (const [k, v] of Object.entries(securityHeaders)) {
            // Don't clobber route-set headers — `res.header` semantics
            // vary by adapter, so we set unconditionally and rely on the
            // call ordering (security headers first, route headers
            // overwrite below).
            res.header(k, v);
        }
    };

    if (result.handled) {
        if (result.response) {
            res.status(result.response.status);
            applySecurityHeaders();
            if (result.response.headers) {
                for (const [k, v] of Object.entries(result.response.headers)) {
                    res.header(k, v);
                }
            }
            // [#38123] The RETURNED exit's half of #37828's rule. A domain that
            // catches its own fault answers through `errorFromThrown`, `deps.error`
            // with a `userMessage` (the automation resume and trigger doors), the
            // dispatch foot's `PERMISSION_DENIED` or the `/actions` door, and every
            // one of those HTTP answers leaves here, never through
            // `errorResponseBase`. (mcp.ts's `resumeDoorError` answers the in-process
            // `dispatchActionResume`, not a route, so no header applies to it.)
            // When the body carries a `userMessage` it is in the caller's
            // language, so the answer varies by `Accept-Language`
            // (`answerVariesByLanguage`, `@objectstack/types`, asked of the body
            // actually sent). Written after the route's own
            // headers and in the contract's multi-value form, which the hosts
            // APPEND, so a `Vary` the route or another layer wrote keeps its tokens.
            if (answerVariesByLanguage(result.response.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
            res.json(result.response.body);
            return;
        }
        if (result.result) {
            // Special results from the dispatcher's `result.result` channel.
            // Currently the only shape we handle here is the SSE/streaming
            // descriptor returned by AI routes:
            //   { status, stream: true, events: AsyncIterable<string>,
            //     headers?: Record<string, string>, contentType?: string }
            // Anything else falls through to JSON so older callers keep
            // working.
            const r = result.result as any;
            const isStream = r && typeof r === 'object' && (r.type === 'stream' || r.stream === true) && r.events;
            if (isStream && typeof res.write === 'function' && typeof res.end === 'function') {
                res.status(typeof r.status === 'number' ? r.status : 200);
                applySecurityHeaders();
                if (r.headers && typeof r.headers === 'object') {
                    for (const [k, v] of Object.entries(r.headers)) {
                        res.header(k, String(v));
                    }
                } else {
                    res.header('Content-Type', r.contentType || 'text/event-stream');
                    res.header('Cache-Control', 'no-cache');
                    res.header('Connection', 'keep-alive');
                }
                // Flip the adapter's `isStreaming` flag synchronously so the
                // outer handler can return before the AsyncIterable is fully
                // drained. Without this empty write, the Hono adapter would
                // see no streaming activity by the time the route handler
                // resolves and would close the body, truncating the SSE.
                res.write('');
                // Drain the events in the background; the adapter's
                // ReadableStream stays open until res.end() fires.
                (async () => {
                    try {
                        for await (const event of r.events as AsyncIterable<unknown>) {
                            if (event == null) continue;
                            res.write(typeof event === 'string' ? event : `data: ${JSON.stringify(event)}\n\n`);
                        }
                    } catch (streamErr) {
                        try {
                            res.write(`event: error\ndata: ${JSON.stringify({ message: streamErr instanceof Error ? streamErr.message : String(streamErr) })}\n\n`);
                        } catch { /* connection already gone */ }
                    } finally {
                        try { res.end(); } catch { /* idem */ }
                    }
                })();
                return;
            }
            if (isStream) {
                // [#9961] Buffered fallback for a transport whose `res` cannot
                // stream — the same #3607 / ADR-0076 OQ#10 contract
                // prescription the route-wrapper branch applies (see
                // `mountRouteOnServer`): drain the descriptor's AsyncIterable
                // and deliver the identical SSE bytes through `send()` under
                // the streaming headers. Frame encoding, the `null` skip and
                // the trailing `event: error` frame all mirror the streamed
                // branch above so the buffered body is byte-identical to what
                // a streaming transport would have received.
                //
                // This used to fall through to `res.json(result.result)`,
                // which serialized the descriptor itself: `JSON.stringify`
                // collapses the `events` AsyncIterable to `{}`, so the caller
                // got HTTP 200 with the payload gone and the iterable was
                // never drained — silent total event loss.
                res.status(typeof r.status === 'number' ? r.status : 200);
                applySecurityHeaders();
                if (r.headers && typeof r.headers === 'object') {
                    for (const [k, v] of Object.entries(r.headers)) {
                        res.header(k, String(v));
                    }
                } else {
                    res.header('Content-Type', r.contentType || 'text/event-stream');
                    res.header('Cache-Control', 'no-cache');
                    res.header('Connection', 'keep-alive');
                }
                // Drained in the same detached shape as the streaming path —
                // this function is synchronous by signature, and the response
                // is delivered when the iterable settles.
                (async () => {
                    let buffered = '';
                    try {
                        for await (const event of r.events as AsyncIterable<unknown>) {
                            if (event == null) continue;
                            buffered += typeof event === 'string' ? event : `data: ${JSON.stringify(event)}\n\n`;
                        }
                    } catch (streamErr) {
                        buffered += `event: error\ndata: ${JSON.stringify({ message: streamErr instanceof Error ? streamErr.message : String(streamErr) })}\n\n`;
                    } finally {
                        try { res.send(buffered); } catch { /* connection already gone */ }
                    }
                })();
                return;
            }
            res.status(200);
            applySecurityHeaders();
            res.json(result.result);
            return;
        }
    }
    // Semantic 404: no route matched — include diagnostic info
    res.status(404);
    applySecurityHeaders();
    res.json({
        success: false,
        error: buildApiError({
            code: DispatcherErrorCode.enum.ROUTE_NOT_FOUND,
            message: 'Not Found',
            httpStatus: 404,
            extra: {
                hint: 'No handler matched this request. Check the API discovery endpoint for available routes.',
            },
        }),
    });
}

/**
 * The single error exit for EVERY dispatcher-plugin route — `/analytics`,
 * `/packages`, `/i18n`, `/automation`, `/auth`, `/notifications`,
 * `/mcp`, … Each handler catches and calls here rather than re-throwing.
 *
 * [#3867] Two things were wrong with it, both invisible until a driver error
 * actually reached this path:
 *
 * 1. **It only honoured `statusCode`.** Domain errors across this codebase
 *    carry their HTTP status as `status` (the protocol layer's
 *    `OBJECT_NOT_FOUND`/`RECORD_NOT_FOUND`/`CLONE_DISABLED`, plugin-sharing's
 *    `FORBIDDEN`, …); `HttpDispatcher.errorFromThrown` already reads `status`
 *    first, `statusCode` second. Here a deliberate 404 was rendered as a
 *    **500** — the wrong code, and it dragged the message through the
 *    sanitiser below for no reason. Now aligned with `errorFromThrown`.
 *
 * 2. **It returned `err.message` verbatim.** `@objectstack/rest` has guarded
 *    its data routes against driver dumps since forever (`mapDataError`), but
 *    this boundary had no equivalent, so `POST /analytics/query` on an
 *    unresolvable cube answered with a real SQL statement in the body. The
 *    shared predicate now applies here too — but ONLY on a 5xx: a 4xx message
 *    is a deliberate business/validation answer and must reach the caller
 *    intact.
 *
 * Sanitising costs no diagnostics: the untouched error is still handed to
 * `errorReporter` through the `__obsRecordedError` side-channel below.
 *
 * [#3918] A third defect, of the same family as (1): a record-level
 * `ValidationError` carries neither `status` nor `statusCode`, so it landed on
 * the 500 fallback — and because the body was only `{message, code}`, its
 * `fields[]` was dropped AND the 5xx sanitiser above replaced the human message
 * with the generic INTERNAL_ERROR_MESSAGE. A user typing a bad email got back a
 * 500 "internal error" with nothing to attach to the offending input.
 * `@objectstack/rest` has mapped this shape to a 400 with `fields[]` since
 * forever (`mapDataError`); this exit now does the same, so a form served by
 * the dispatcher can highlight the field the way a form served by /data can.
 * `details` is only emitted for that shape — everything else keeps the exact
 * two-key body it had.
 *
 * [#5811] A fourth, and the reason (2)'s "shared predicate" is now two of them.
 * `looksLikeInternalErrorLeak` is a heuristic over SQL/driver PHRASING, so it
 * closes this exit only against faults that *sound* like a driver. It never saw
 * `service-analytics`' fail-closed read-scope refusals — measured, all eleven
 * shapes return FALSE — and those messages name the field names and comparands of
 * the RLS POLICY the tenant is being filtered by:
 *
 * ```
 * ⚠️ PAST TENSE — the leak this entry CLOSED, not what this exit answers today.
 *    For the current body see the corrected shape at the end of this block.
 * POST /analytics/query      (tenant caller, object with a broken sharing rule)
 * → 500 {"success":false,"error":{"message":"[read-scope-sql] unsafe field
 *        identifier \"secret_policy_field\" — refusing to build read scope
 *        (fail-closed).","code":"READ_SCOPE_COMPILE_FAILED"}}
 * ```
 *
 * The sibling face — `/analytics/dataset/query` in `@objectstack/rest` — closed
 * this in #5367/#5808 by keying on the DECLARATION rather than the prose, but the
 * rule was written in-line there because one consumer does not justify a shared
 * surface. This exit is the second consumer, so it was promoted:
 * `declaresServerFault`, next to the heuristic it complements, read by both
 * boundaries. ⛔ It is NOT "withhold every 5xx" — #5667 kept UNDECLARED 5xx
 * legible on purpose, and a bare `Error` still goes through the heuristic alone.
 *
 * [commit 0783d7b80] A fifth, and the reason that predicate is now {@link
 * serverFaultProvenance}: `declaresServerFault` required a non-empty string
 * `code` beside the 5xx and read the `status` spelling only, so this exit
 * withheld a NARROWER band than `/data` — a declared 5xx with no code, and a
 * declared 5xx spelled `statusCode`, both shipped their prose here and were
 * withheld one door over. Ruled 2026-08-27 on #12509 (option D): this exit
 * adopts the structural withhold for EVERY declared 5xx message, and reads the
 * shared judgement rather than growing a second copy of it. Measured before the
 * change: the population that changes hands today is EMPTY (the two repo-wide
 * no-code 5xx producer families cannot reach this door), which is precisely why
 * now was the cheapest moment — the alignment costs no legibility that exists
 * and buys the invariant forward.
 *
 * The code still travels, and `READ_SCOPE_COMPILE_FAILED` reaches the client
 * untouched — so what a machine reads is unchanged and only the prose is withheld,
 * into `errorReporter` and the log.
 *
 * ⚠️ It reaches the client at `error.code` — NOT `error.details.code`, which is
 * where this note pointed until #6270 corrected it (commit 59d1933f9 corrected the same
 * sentence at three sibling sites). The `details` assembly below (#3842) only
 * STAGES the code in a local object; `buildApiError` then runs
 * `splitSemanticCode` (`./error-envelope.ts`), which PROMOTES it into the declared
 * `ApiErrorSchema` field and returns the now-empty `details` as `undefined` — so
 * the key is omitted from the body and `error.details.code` is never present to
 * read. Do not mistake the local variable name for the wire contract. The measured
 * 500 body is exactly:
 *
 * ```json
 * {"success":false,"error":{"code":"READ_SCOPE_COMPILE_FAILED",
 *  "message":"Internal server error","httpStatus":500}}
 * ```
 *
 * Pinned end-to-end in `analytics-query-read-scope-withhold.test.ts`, which
 * asserts the code at `error.code` against a real `AnalyticsService` on a real
 * mounted route.
 */
function errorResponseBase(
    err: any,
    res: any,
    securityHeaders?: Record<string, string>,
    fault?: DispatcherFaultLogContext,
): void {
    const validation = validationFailureDetails(err);
    const httpStatus =
        (typeof err?.status === 'number' ? err.status : undefined) ??
        (typeof err?.statusCode === 'number' ? err.statusCode : undefined) ??
        (validation ? VALIDATION_FAILED_STATUS : 500);
    // [#14310] The THROWN exit's half of "a 5xx is never silent". The
    // `__obsRecordedError` side-channel below hands the same error to
    // `errorReporter`, which is NOT a substitute: it defaults to
    // `NoopErrorReporter`, so on a dev server — the surface an operator
    // actually watches — the fault reached nobody. `logServerFault` owns the
    // 5xx test, so a 4xx refusal answered here still costs no line.
    logServerFault(
        {
            status: httpStatus,
            error: err,
            request: describeFaultRequest(fault?.req ?? (res as any)?.__obsRequest),
        },
        fault?.logger,
    );
    res.status(httpStatus);
    if (securityHeaders) {
        for (const [k, v] of Object.entries(securityHeaders)) {
            res.header(k, v);
        }
    }
    // Side-channel: remember the original error so the observability
    // wrapper can hand it to errorReporter on 5xx. Handlers catch the
    // error and call us here instead of re-throwing, so this is the
    // only place we still have it.
    if (httpStatus >= 500) {
        try {
            (res as any).__obsRecordedError = err;
        } catch {
            // res is a frozen / proxy object — skip
        }
    }
    const raw = err?.message;
    // [#3842] A thrown error's own `.code` finally has somewhere to go — see the
    // `declaredCode` note below for WHICH spelling travels. Resolved HERE, above
    // the message ternary, because [commit 0783d7b80] that ternary now reads the same
    // resolver answer: one read of the throw, one set of facts, so the prose rule
    // and the code rule can never be looking at different errors.
    const thrown = resolveThrownHttpError(err, 500);
    // [#5811 / commit 0783d7b80] Two independent reasons to withhold, both 5xx-only. The
    // declaration comes first because it needs no guess about the text.
    //
    // [commit 0783d7b80] The declaration limb is `serverFaultProvenance(thrown) ===
    // 'declared'` — the ONE definition of "the producer named this 5xx itself"
    // (`@objectstack/types`), ruled 2026-08-27 (option D) and already read by
    // `demotedDeclaredCode` for the code channel. ⛔ Not re-derived here: "one
    // rule, every door inherits" is the point of #12509, and a per-door variant
    // is the divergence this family has now been repaired for twice.
    //
    // It replaces `declaresServerFault`, which withheld on `status >= 500` AND a
    // non-empty string `code`, and closes the TWO axes that read apart from
    // `/data`'s `declaredHttpStatus`:
    //   1. a declared 5xx carrying NO `code` fell through to the heuristic alone
    //      — the half #5811's own argument found insufficient;
    //   2. `declaresServerFault` read `status` ONLY, so a fully ADR-0112-compliant
    //      producer that merely spells `statusCode` shipped its prose here while
    //      `/data` withheld it. `declaredStatus` reads `status ?? statusCode`.
    //
    // ⛔ Still NOT "withhold every 5xx". The gate is the DECLARED status, never
    // the resolved `httpStatus` above (which falls back to 500 for a throw that
    // declared nothing): `serverFaultProvenance` answers `'undeclared'` exactly
    // when `declaredStatus` is absent, so #5667's tiering survives intact — a
    // bare `Error` from our own code is the operator's own bug report and still
    // goes through the heuristic alone. A naive `httpStatus >= 500` test would
    // silently delete that, which is the one way this change could do harm.
    //
    // The author-facing text channel is `userMessage` (commit 79c46da90), never the raw
    // message — a producer whose 5xx prose is addressed to a human declares it
    // there and it survives the withhold on its own channel.
    //
    // [#16146 / #17153] A sixth, and the ONE exception to the declaration limb
    // above. `serverFaultProvenance` answers WHO named this 5xx; it cannot
    // answer WHAT KIND it is, so this exit withheld a deliberate REFUSAL —
    // prose the producer authored for its caller — exactly as it withholds a
    // driver fault. The director seat ruled the distinction a producer-side
    // DECLARATION on the published ADR-0112 envelope (decision batch #58,
    // 2026-09-06, option C): `ApiErrorSchema.refusal`, which this exit's own
    // `ErrorResponseSchema` nests. `declaredRefusalMessage` is that read,
    // ⛔ not a second copy — this exit is the THIRD arm of three that withhold
    // on a declaration, and the other two (`declaredServerFaultAnswer` and
    // `resolveErrorResponse`'s 5xx passthrough, `@objectstack/rest`) call the
    // same function, which is what keeps "one rule, every door inherits"
    // (#12509) a construction rather than three suites agreeing about a field
    // name.
    //
    // ⛔ Still NOT a widening of the `'declared'` limb. Absent the flag this
    // expression is byte-identical, so commit 0783d7b80's structural withhold is intact
    // for every producer that declares a FAULT — which is the default, and the
    // only thing a rewrap can carry. The shared read is fail-closed on its own
    // account too: it requires a declared in-band 5xx, a non-empty string
    // `code`, prose, and prose that does not trip `looksLikeInternalErrorLeak`
    // — so a refusal cannot buy its way past the driver/SQL filter this exit
    // has applied since #3867, and the heuristic limb below stays unconditional.
    const refusalMessage = declaredRefusalMessage(err);
    const message =
        refusalMessage
        ?? (serverFaultProvenance(thrown) === 'declared' || (httpStatus >= 500 && looksLikeInternalErrorLeak(raw))
            ? INTERNAL_ERROR_MESSAGE
            : raw || 'Internal Server Error');
    // [#3842] A thrown error's own `.code` finally has somewhere to go — the
    // declared field, so the same SDK method reports the same code whichever
    // exit answered. [#9106] WHICH spelling goes there is the shared resolver's
    // answer, not this exit's: `error.code` is a closed vocabulary at every
    // door (maintainer ruling 2026-08-16), so the resolver's narrowed `code` is
    // passed explicitly — for a registered code that IS the producer's own
    // spelling, for a validation shape it is `VALIDATION_FAILED`, exactly the
    // answers this exit's details-promotion used to produce — and an
    // unregistered spelling rides the wire's `declaredCode` sibling instead
    // (presence means demotion; the tenant-authored limb #9106 measured). The
    // resolver's status chain is byte-identical to `httpStatus` above (status →
    // statusCode → validation 400 → 500), so the two reads cannot disagree. A
    // non-string `.code` (a driver errno) stays in `details`, as context.
    const declaredCode = demotedDeclaredCode(thrown);
    // [commit a21d2a9cf] The author-facing text channel the withhold above assumes as its
    // compensation. `resolveThrownHttpError` ALREADY answered whether the throw
    // declared one — `thrown.userMessage` is `declaredUserMessage`'s non-empty
    // string rule, the ONE read every boundary applies (`@objectstack/types`) —
    // and this exit simply did not read the answer, making it the only ADR-0112
    // boundary that dropped the field (`/data` carries it via
    // `boundedDeclaredUserMessage`, the caught-path sibling `errorFromThrown`
    // via this same `extra` mechanism). ⛔ Not a second definition of "marked":
    // re-deriving the predicate here is the per-door drift #12509 exists to
    // stop, which is why the shared resolver's field is read rather than
    // `err.userMessage` probed inline.
    //
    // ⚠️ Status-agnostic on purpose (the ruling's second constraint, commit 79c46da90) — a 400, 403 or
    // 409 refusal may carry the mark too, so this is NOT gated on the 5xx limb
    // above. The withhold touches only the diagnostic `message`; the marked
    // channel is text an author deliberately addressed to the end user, so it
    // survives on its own channel exactly as the ruling says it should.
    //
    // ⛔ ONE `extra` object, not two conditional spreads. Two `...( ? {extra:…})`
    // spreads on the same literal do not merge — the second REPLACES the first,
    // so a throw carrying both a demoted `declaredCode` and a `userMessage`
    // would silently ship only whichever spread came last. This mirrors
    // `errorFromThrown`'s expression byte for byte, which is what keeps the two
    // runtime doors agreeing by construction rather than by review.
    const extra = {
        ...(declaredCode !== undefined ? { declaredCode } : {}),
        ...(thrown.userMessage !== undefined ? { userMessage: thrown.userMessage } : {}),
        // The environment is still starting: the retry fields, read off the throw.
        ...declaredNotReady(err),
    };
    const details =
        (err?.code && typeof err.code !== 'string') || validation
            ? { ...(err?.code && typeof err.code !== 'string' ? { code: err.code } : {}), ...(validation ?? {}) }
            : undefined;
    const body = {
        success: false,
        error: buildApiError({
            message,
            httpStatus,
            code: thrown.code,
            details,
            ...(Object.keys(extra).length > 0 ? { extra } : {}),
        }),
    };
    // [#37828] The `userMessage` above is in the caller's language, so the
    // answer varies by `Accept-Language` (`answerVariesByLanguage`,
    // `@objectstack/types`, asked of the body actually sent). The contract's
    // multi-value form, which the hosts APPEND, so a `Vary` another layer adds
    // keeps its tokens.
    if (answerVariesByLanguage(body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
    applyRetryAfter(res, body);
    res.json(body);
}

/**
 * Dispatcher Plugin
 *
 * Bridges legacy HttpDispatcher handlers to the IHttpServer route-registration model.
 * Registers routes for domains NOT covered by @objectstack/rest:
 *   - /.well-known/objectstack (discovery)
 *   - /auth      (authentication)
 *   - /analytics (BI queries)
 *   - /packages  (package management)
 *   - /i18n      (internationalization — locales, translations, field labels)
 *   - /automation (CRUD + triggers + runs)
 *
 * NOT /storage — `@objectstack/service-storage` owns that surface and mounts
 * it on this same http-server (#4087).
 *
 * Usage:
 * ```ts
 * import { createDispatcherPlugin } from '@objectstack/runtime';
 * runtime.use(createDispatcherPlugin({ prefix: '/api/v1' }));
 * ```
 */
export function createDispatcherPlugin(config: DispatcherPluginConfig = {}): Plugin {
    // One reading of `server.trustProxy` for both limiters below, so the
    // trusted-network form reaches each of them as authored.
    const trustProxy = readTrustProxy(config.rateLimit?.trustProxy);
    return {
        name: 'com.objectstack.runtime.dispatcher',
        version: '1.0.0',

        init: async (_ctx: PluginContext) => {
            // Consumer-only plugin — no services registered.
        },

        start: async (ctx: PluginContext) => {
            // [ADR-0078 · ADR-0164 D4] This plugin answers `501` for the AI
            // routes where no AI service serves them, so it is also the one
            // that says, once per boot, which published agents will not run.
            // At `kernel:bootstrapped`: the marketplace ledger is restored
            // during `kernel:ready`, and its packages' agents count.
            ctx.hook('kernel:bootstrapped', () => announceAgentsWithoutAiService(ctx));

            let server: IHttpServer | undefined;
            try {
                server = ctx.getService<IHttpServer>('http.server');
            } catch {
                // No HTTP server available — skip silently
                server = undefined;
            }

            // ── Inbound rate limit (#4910) ──────────────────────────────
            // Installed in `start()`, deliberately. Phase 1 is over, so "no
            // `http.server`" is a FACT rather than a mid-boot guess a later
            // plugin could contradict — the #4771 class of defect, which is
            // exactly what makes the warning below safe to emit. The gate still
            // precedes every route because the transport mounts the middleware
            // SEAM at the end of its own `init()`; `use()` appends to a chain
            // that seam reads per request, so registration order stops mattering
            // (see `HonoHttpServer.installMiddlewareSeam`).
            //
            // The read goes through the request's session-read carrier, with
            // the engine the auth service reads through: the route's own
            // identity step is answered by this read, so a request reads its
            // session once with the limiter armed. These are the HOST plugin
            // context's `auth` and `objectql` on purpose: the limiter runs
            // before any environment is resolved, and the principal it reads
            // only keys a rate-limit bucket. It admits nobody and authorizes
            // nothing; who is calling is judged per request off the request's
            // kernel by the identity step and, for a declared endpoint, the
            // step below. One composition for every door that meters a
            // kernel: `createKernelInboundRateLimitMiddleware`.
            const rateLimitMiddleware = createKernelInboundRateLimitMiddleware(ctx, {
                ...(config.rateLimit?.budget ? { budget: config.rateLimit.budget } : {}),
                trustProxy,
                logger: ctx.logger,
            });
            // `null` = no budget declared, or declared disabled. Nothing is
            // registered at all, so an unmetered deployment pays zero
            // per-request cost — not a disabled check, no check.
            if (rateLimitMiddleware) {
                if (server) {
                    server.use(rateLimitMiddleware);
                    const budget = config.rateLimit?.budget;
                    ctx.logger.info('Inbound rate limit armed', {
                        maxRequests: budget?.maxRequests ?? 100,
                        windowMs: budget?.windowMs ?? 60_000,
                        // NOT `key:` — the logger redacts that field name, and
                        // `key: ***REDACTED***` tells an operator nothing about
                        // what the limit is actually keyed on.
                        keyedBy: 'principal, falling back to caller IP',
                        trustProxy,
                    });
                } else {
                    // Absence must be loud (route-ownership rule 3): a stack
                    // that ASKED to be rate limited and is not must never find
                    // out from a load test.
                    ctx.logger.warn(
                        '[dispatcher] `server.security.rateLimit` is enabled but this kernel has no `http.server` '
                        + 'service, so this declaration meters no request. A host that serves the kernel with '
                        + '`createHonoApp` (@objectstack/hono) hands that door its budget: '
                        + '`createHonoApp({ kernel, rateLimit: { budget, trustProxy } })`. Otherwise mount a transport '
                        + 'plugin (e.g. @objectstack/plugin-hono-server), or remove the rate-limit declaration.',
                    );
                }
            }

            if (!server) return;

            const kernel = ctx.getKernel();
            // Default: enable membership enforcement iff environment-scoping is on.
            // Tests / single-tenant deploys can opt out via the explicit flag.
            // The ONE reading of the switch — the REST plugin reads it through
            // the same function, so one host's doors are on or off together.
            const enforceMembership = resolveEnvironmentMembershipEnforcement({
                enforceProjectMembership: config.enforceProjectMembership,
                enableProjectScoping: config.scoping?.enableProjectScoping,
            });
            // [#3963] Anonymous callers are denied unconditionally on every
            // surface that reaches object data — the deployment-wide opt-out is
            // retired, so there is nothing to resolve or warn about here. The
            // dispatcher gates the same data as REST through sibling surfaces
            // (`/ai`, the `/meta` catch-all, service routes), and by-surface
            // consistency is exactly what #2567 established.
            const dispatcher = new HttpDispatcher(kernel, undefined, {
                enforceProjectMembership: enforceMembership,
            });
            const prefix = config.prefix || '/api/v1';

            // ── Security: resolve once at startup; applied on every response.
            // Defaults to ON because every production API server should be
            // sending these headers. Opt out with `securityHeaders: false`
            // (only sensible for tests or when an upstream reverse proxy is
            // already setting them).
            const securityHeaders: Record<string, string> | undefined =
                config.securityHeaders === false
                    ? undefined
                    : buildSecurityHeaders(
                          typeof config.securityHeaders === 'object'
                              ? config.securityHeaders
                              : {},
                      );

            // Locally-shadowed wrappers — every `sendResult(...)` /
            // `errorResponse(...)` call below picks these up via lexical
            // scope, so the 50+ route handlers don't need to thread the
            // security headers through manually.
            // [#14310] The fault logger is bound ONCE here, so every route's
            // `sendResult(...)` / `errorResponse(...)` call is unchanged and
            // still gets a loud 5xx. The per-request half rides the
            // `res.__obsRequest` side-channel the instrument wrapper parks.
            const sendResult = (result: HttpDispatcherResult, res: any) =>
                sendResultBase(result, res, securityHeaders, { logger: ctx.logger });
            const errorResponse = (err: any, res: any) =>
                errorResponseBase(err, res, securityHeaders, { logger: ctx.logger });
            // [#24151] Every mount below whose domain reads a body hands
            // `dispatch()` `deferRequestBody(req)`, ⛔ never `req.body`. Reading
            // `req.body` here runs the transport's refuse-on-read ahead of
            // `dispatch()`, so a body it cannot parse was answered `400` before
            // the domain's anonymous decision (ADR-0138 D2: the domain's first
            // statement) could answer `401`. Deferred, the domain reads the body
            // once it has admitted the caller (`readDispatchedBody`), so the
            // anonymous answer no longer depends on whether the body parses,
            // and an admitted caller's unparseable body still gets the
            // transport's refusal. See `./deferred-request-body.ts`.

            // ── Observability ──────────────────────────────────────────
            // Noop defaults; production hosts inject real adapters.
            const metrics: MetricsRegistry =
                config.observability?.metrics ?? new NoopMetricsRegistry();
            const errorReporter: ErrorReporter =
                config.observability?.errorReporter ?? new NoopErrorReporter();
            const generateRequestId = config.observability?.generateRequestId;
            const requestIdHeader =
                config.observability?.requestIdHeader ?? 'X-Request-Id';
            // The transport makes every request's id where it can
            // (`IHttpServer.configureRequestId`), so these two options are its
            // to apply, to every route and not this plugin's alone. On a
            // transport without the member the wrapper below makes the ids.
            (server as IHttpServer).configureRequestId?.({
                header: config.observability?.requestIdHeader,
                generate: generateRequestId,
            });

            /**
             * Wrap the IHttpServer so every route registration is
             * automatically instrumented. We override all five route
             * verbs `IHttpServer` declares; everything else (`use`,
             * `getRawApp`, `setFallbackHandler`, …) passes through
             * unchanged.
             */
            const rawServer = server;
            // ── `http_requests_total` on the transport seam (#9835) ────
            // A transport implementing `IHttpServer.afterResponse` OWNS the
            // request counter for every inbound request on it (the 2026-08-18
            // ruling on #9650 put the counter at the transport; the contract
            // JSDoc records the ownership rule). Two consequences here, both
            // feature-detected runtime-real per the contract:
            //
            //  1. When the host wired a registry to THIS plugin, offer it to
            //     the transport seam. `armHttpRequestCounter` latches
            //     per-server, first caller wins — a transport plugin that
            //     already armed its own registry in Phase 1 keeps ownership
            //     and this call is a no-op, so one registry handed to both
            //     layers (the ordinary wiring) can never double-count. A host
            //     that wired ONLY the dispatcher — the wiring the docs
            //     demonstrate — now gets every inbound surface counted, not
            //     just the dispatcher's own routes.
            //  2. The per-route wrapper below stops emitting its copy of the
            //     counter (`emitHttpRequestsTotal: false`): the seam already
            //     counts these routes, and the duplicate would land on the
            //     same series under the same labels — the measured #9833
            //     distortion, counting ONLY the dispatcher's routes twice.
            //
            // On a transport WITHOUT the seam both revert to the legacy
            // behavior: the wrapper counts the dispatcher's own routes, and
            // (documented expectation, #9650 ruling) every other surface on
            // that transport reports no HTTP metrics — zero there is "not
            // instrumented", never "no traffic".
            const transportCountsRequests =
                typeof (rawServer as IHttpServer).afterResponse === 'function';
            if (transportCountsRequests && config.observability?.metrics) {
                armHttpRequestCounter(rawServer as IHttpServer, config.observability.metrics);
                // #9834: the duration histogram takes the same route, on its
                // own first-wins latch. Without it the docs' two derived
                // signals disagreed — 5xx rate saw every inbound surface
                // while p95 latency saw the dispatcher's own routes only.
                armHttpRequestDurationHistogram(
                    rawServer as IHttpServer,
                    config.observability.metrics,
                );
            }
            // [#24025] Every route verb, not the three the first mounts used.
            // A verb missing here is not a smaller instrumentation surface: a
            // route registered through it answers with no request-id header,
            // leaves `req.requestId` unset, never reaches `errorReporter` on a
            // 5xx, and its 5xx log line loses the `res.__obsRequest`
            // coordinates. PUT and PATCH ran that way while this arm named
            // only get/post/delete — `/keys`, `/notifications`, `/packages/:id`,
            // `/automation/:name`, the `/ai/*` wildcards and service-emitted
            // PATCH routes among them. Widening the arm adds no second metrics
            // emitter: on a transport implementing `afterResponse` the two
            // `emit*` flags below leave the counter and the histogram to the
            // transport for every verb alike, and on one without it PUT and
            // PATCH now get both from the wrapper, as the other three always did.
            const instrumentedRouteVerbs: ReadonlySet<PropertyKey> = new Set(
                ['get', 'post', 'put', 'delete', 'patch'] satisfies ReadonlyArray<keyof IHttpServer>,
            );
            server = new Proxy(rawServer, {
                get(target, prop, receiver) {
                    if (instrumentedRouteVerbs.has(prop)) {
                        const method = String(prop).toUpperCase();
                        const original = (target as any)[prop];
                        if (typeof original !== 'function') return original;
                        return (route: string, handler: any) => {
                            return original.call(
                                target,
                                route,
                                instrumentRouteHandler(method, route, handler, {
                                    metrics,
                                    errorReporter,
                                    generateRequestId,
                                    requestIdHeader,
                                    emitHttpRequestsTotal: !transportCountsRequests,
                                    emitHttpRequestDurationMs: !transportCountsRequests,
                                }),
                            );
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            }) as IHttpServer;

            // ── Paths whose domain decides EVERY verb (#24228) ──────────
            // `IHttpServer` can register five verbs. A request under any other
            // verb — `OPTIONS` when the transport's CORS is off, `TRACE`, an
            // extension method — and under any of the five a path does not
            // mount, matches no route, and the transport answers it itself:
            // `405`, with an `Allow` built from the verbs REGISTERED on the
            // path. That answer is wrong twice for a path whose domain decides
            // every verb (ADR-0138 D2: the anonymous decision is the domain's
            // first statement, taken once per domain; RFC 9110 §15.5.6: `Allow`
            // names the SUPPORTED methods):
            //   1. an anonymous caller is told the route's shape instead of 401,
            //      because the domain never ran (`/actions` mounts `POST` only);
            //   2. a verb mounted only so the domain could refuse it is listed as
            //      supported (`/keys` answered `OPTIONS` with
            //      `Allow: DELETE, GET, HEAD, PATCH, POST, PUT`; it serves `POST`).
            // So such a path is declared here, by the route that serves it, and
            // the fallback seam below hands every request the router could not
            // route on it to `dispatch()` — the domain answers, exactly as it
            // does on a `createHonoApp` host, whose catch-all hands it every
            // verb. Refusal-only MOUNTS are not the answer for `/actions`: each
            // one would be one more verb the transport lists in `Allow`.
            //
            // A declaration is the serving route's verb and its pattern, spelled
            // as it was registered. The fallback asks the transport's own router
            // which registered route a path resolves to (`resolveMountedRoute`),
            // so whether a path belongs to a declared route is the router's
            // verdict, never a second matcher written here.
            const domainDecidedRoutes = new Map<'GET' | 'POST', Set<string>>();
            const domainDecidesEveryVerb = (method: 'GET' | 'POST', pattern: string): void => {
                const patterns = domainDecidedRoutes.get(method) ?? new Set<string>();
                patterns.add(pattern);
                domainDecidedRoutes.set(method, patterns);
            };

            // ── Discovery (.well-known) ─────────────────────────────────
            server.get('/.well-known/objectstack', async (_req: any, res: any) => {
                if (securityHeaders) {
                    for (const [k, v] of Object.entries(securityHeaders)) {
                        res.header(k, v);
                    }
                }
                // Discovery reflects MUTABLE runtime config (which routes/services
                // are live — e.g. `mcp` unless OS_MCP_SERVER_ENABLED=false). It
                // must never be cached by an edge/CDN, or a config change (enable
                // MCP) leaves clients reading a stale payload that still says the
                // route is absent — the Integrations UI then shows "MCP not
                // enabled" against a live server (cloud#152). The body is computed
                // fresh per request; the only staleness is the HTTP cache layer.
                res.header('Cache-Control', 'no-store');
                // Enveloped (`{ success: true, data }`) under the #9436 maintainer
                // ruling (2026-08-18, option A), inherited by #9813 — machine-read
                // discovery bodies are the envelope's core constituency and the
                // migration is one additive key. Deliberately NOT #9389's pre-auth
                // exemption: that is a closed list of SPA-read surfaces, and this
                // body is read by SDKs (`connect()`'s fallback probe), codegen and
                // AI clients. Every measured reader tolerates the added key.
                res.json({ success: true, data: await dispatcher.getDiscoveryInfo(prefix) });
            });

            // ── Discovery (versioned API path) ──────────────────────────
            // Single owner (ADR-0076 D11 / OQ#9): when the REST plugin is
            // mounted on the same kernel it registers `${prefix}/discovery`
            // itself (rest-server registerDiscoveryEndpoints), and which
            // payload a client saw used to depend on plugin start order
            // (first-registration-wins on Hono). Cede the route to REST
            // deterministically; this bridge registers it only as the
            // fallback owner in REST-less compositions. `/.well-known/
            // objectstack` above stays dispatcher-owned unconditionally —
            // no other plugin registers it.
            const restRegistered =
                typeof (kernel as { hasPlugin?: (n: string) => boolean }).hasPlugin === 'function' &&
                (kernel as { hasPlugin: (n: string) => boolean }).hasPlugin('com.objectstack.rest.api');
            if (!restRegistered) {
                server.get(`${prefix}/discovery`, async (_req: any, res: any) => {
                    if (securityHeaders) {
                        for (const [k, v] of Object.entries(securityHeaders)) {
                            res.header(k, v);
                        }
                    }
                    // See the .well-known handler above: discovery must not be cached
                    // (mutable runtime config; cloud#152 stale `routes.mcp`), and the
                    // body is enveloped under the same #9436 ruling (via #9813).
                    res.header('Cache-Control', 'no-store');
                    res.json({ success: true, data: await dispatcher.getDiscoveryInfo(prefix) });
                });
            } else {
                ctx.logger.info(`[Dispatcher] ${prefix}/discovery ceded to com.objectstack.rest.api (single owner)`);
            }

            // ── Health ──────────────────────────────────────────────────
            server.get(`${prefix}/health`, async (_req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', '/health', undefined, {}, { request: _req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            // ── Readiness ───────────────────────────────────────────────
            // Like /health, the dispatcher owns the /ready branch but it is
            // only reachable over HTTP once mounted EXPLICITLY here (there is
            // no catch-all). 200 while the kernel is `running`, 503 while it is
            // booting or shutting down — the contract the EE multi-node
            // rolling-restart drain gate polls (cloud ADR-0018) so a load
            // balancer stops routing to a replica before it closes.
            server.get(`${prefix}/ready`, async (_req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', '/ready', undefined, {}, { request: _req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            // ── Auth: DELIBERATELY NOT MOUNTED ──────────────────────────
            // The /auth/* wildcard is mounted by AuthProxyPlugin (cloud) or
            // AuthPlugin (single-tenant) directly on the raw Hono app —
            // those handlers can return native Web `Response` objects which
            // is what better-auth produces. The dispatcher cannot represent
            // a streaming Response cleanly through `IHttpServer.send`, so
            // this plugin registers NO auth route at all.
            //
            // [#5085] It used to register exactly one — a "legacy explicit
            // `POST ${prefix}/auth/login` retained for self-hosted clients"
            // — and that single mount was the only producer in this repo that
            // handed better-auth a NON-Fetch request. `IHttpServer` gives a
            // handler the adapter's internal `IHttpRequest`, whose `headers`
            // is a PLAIN OBJECT (`HonoHttpServer.runHandler` builds it from
            // `c.req.header()`); `handleAuthRequest` forwards
            // `context.request` whole to `IAuthService.handleRequest(request:
            // Request)`, and better-auth's fetch-style handler opens with
            // `request.headers.get(…)`. Measured on a real showcase boot:
            // `POST /api/v1/auth/login` → HTTP 500 with the raw
            // `request.headers.get is not a function` in the response body,
            // while `POST /api/v1/auth/sign-in/email` — the same forwarding
            // layer, reached through the raw-app wildcard with `c.req.raw` —
            // answered 200.
            //
            // The route could not work for any caller: `/login` is not a
            // better-auth endpoint (it is absent from `plugin-auth`'s
            // `auth-route-ledger.ts`, and `content/docs/api/
            // plugin-endpoints.mdx` says in as many words "There is no
            // `/auth/login` route"), and `handleAuthRequest` does not route on
            // the sub-path at all (#4113) — so the ONLY thing this mount ever
            // added over the wildcard was a 500 where the wildcard yields
            // better-auth's own clean 404. Converting the internal request
            // into a Fetch `Request` here would be the consumer-side
            // accommodation Prime Directive #12 rejects, and would buy nothing
            // but a more expensive 404. So it is deleted, and every unknown
            // auth sub-path now falls to the namespace owner exactly like
            // every other one.

            // ── Analytics ───────────────────────────────────────────────
            // [#3891 follow-through / ADR-0076 D11] The /analytics wire
            // surface exists only when the capability does. Phase-1 init has
            // completed by the time this start() runs, so in single-kernel
            // mode "is the `analytics` service registered" is authoritative:
            // absent ⇒ the routes are NOT mounted and the path answers the
            // adapter's shared not-found contract — no route-table entry, no
            // 405 Allow hint for an API that isn't there. A multi-tenant host
            // (kernel-resolver wired) mounts unconditionally: mounts are
            // host-global while the analytics service lives in the per-project
            // kernel, so presence is a per-request question — answered by the
            // analytics domain's existing `handled:false` → 404.
            //
            // Route via dispatch() (not handleAnalytics directly) so the host
            // dispatcher's project-aware kernel swap runs first — the
            // per-project kernel owns the `analytics` service.
            //
            // [#4000] "Registered" is not the test — `handlerReady` is. A
            // service that self-declares as a stub (ADR-0076 D12) occupies the
            // slot without being the capability, and the domain answers it with
            // the same `handled:false` 404 an empty slot gets; mounting routes
            // that can only 404 would re-advertise a capability that isn't
            // there. Same predicate on both, so the wire surface and the
            // handler can't disagree.
            const analyticsInstalled = dispatcher.isMultiTenantHost() || await (async () => {
                const k: any = kernel;
                try {
                    let svc: unknown;
                    if (k && typeof k.getServiceAsync === 'function') {
                        svc = await k.getServiceAsync('analytics').catch(() => undefined);
                    }
                    if (!svc) svc = k?.getService?.('analytics');
                    return isServiceServeable(svc);
                } catch {
                    return false;
                }
            })();

            if (analyticsInstalled) {
                server.post(`${prefix}/analytics/query`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/analytics/query', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server.get(`${prefix}/analytics/meta`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/analytics/meta', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server.post(`${prefix}/analytics/sql`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/analytics/sql', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            } else {
                ctx.logger?.info?.(
                    '[dispatcher] /analytics not mounted — no `analytics` service is registered ' +
                    '(or the registered one self-declares as a stub). ' +
                    'Install @objectstack/service-analytics to enable the analytics API.',
                );
            }

            // ── MCP (Streamable HTTP) + API keys (ADR-0036) ─────────────
            // Mounted explicitly (there is no catch-all) and routed through
            // dispatch() so the host's project-aware kernel swap + execution
            // context resolution run first. /mcp is mounted for POST, GET and
            // DELETE and the transport reads the method from the request: it
            // is stateless, so it serves POST (JSON-RPC) and answers GET and
            // DELETE `405 Allow: POST` itself (#25759). GET and DELETE stay
            // mounted so that answer comes from the transport, after the
            // dispatcher's anonymous refusal, and not from the adapter's
            // unmatched-route handler. The dispatcher gates on
            // OS_MCP_SERVER_ENABLED and the resolved principal. NOTE: the
            // dispatch() branches alone are unreachable over HTTP without these
            // registrations.
            const mountMcp = (method: 'GET' | 'POST' | 'DELETE') => {
                const register = method === 'GET' ? server.get : method === 'DELETE' ? server.delete : server.post;
                register.call(server, `${prefix}/mcp`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(method, '/mcp', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };
            mountMcp('POST');
            mountMcp('GET');
            mountMcp('DELETE');
            // [#25759] `PUT`, `PATCH` and every verb the transport cannot route
            // reach the same `dispatch()` through the fallback seam (#24228):
            // the anonymous 401 first, then the transport's own `405 Allow:
            // POST`, as on a `createHonoApp` host. Without it the adapter
            // answered them `405` with the mounted verbs in `Allow`, before
            // the domain could refuse an anonymous caller.
            domainDecidesEveryVerb('POST', `${prefix}/mcp`);

            // Public SKILL.md download (env-customized portable Agent Skill).
            // Separate registration: `/mcp` above is an exact-path mount, so
            // the sub-path needs its own route to be reachable over HTTP.
            //
            // [#7649] Mounted for the SAME method set as `/mcp` above rather
            // than GET alone, even though GET is the only method this route
            // SERVES. The domain owns a 405 branch for the rest
            // (`handleMcpSkillRequest`: "Method not allowed — use GET", body
            // built through `buildApiError` per #3842) — but a branch can only
            // answer a mismatch that REACHES the dispatcher. With GET as the
            // sole registration, Hono routed `POST /api/v1/mcp/skill` to
            // `notFound`, where the adapter's `unmatchedResponse()` answered
            // with its own `{error, code, message, method, path, allowed}`
            // shape: a second, non-standard 405 envelope on the wire, and the
            // domain branch dead code on this adapter. Registering the verbs
            // hands the mismatch to the branch that already exists.
            //
            // The method set tracks `/mcp`'s deliberately, so the two sibling
            // routes answer the same verbs. Instrumentation is no reason either
            // way any more: the observability Proxy above wraps every verb
            // (#24025), where it once wrapped only get/post/delete.
            const mountMcpSkill = (method: 'GET' | 'POST' | 'DELETE') => {
                const register = method === 'GET' ? server.get : method === 'DELETE' ? server.delete : server.post;
                register.call(server, `${prefix}/mcp/skill`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(method, '/mcp/skill', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };
            mountMcpSkill('GET');
            mountMcpSkill('POST');
            mountMcpSkill('DELETE');
            // [#24228] `PUT`, `PATCH` and every verb the transport cannot route
            // reach the same branch through the fallback seam, so the only
            // `Allow` this path answers is the domain's `GET`.
            domainDecidesEveryVerb('GET', `${prefix}/mcp/skill`);

            // [#23909] `/keys` is mounted for EVERY verb, though `POST` (mint)
            // is the only one it serves. The published v18 text is "`/keys`:
            // `401 UNAUTHENTICATED` for every verb", and the domain keeps it as
            // its first statement (`handleKeysRequest`, ADR-0138 D2: the
            // anonymous decision ahead of the method check) — but a floor can
            // only answer a verb that REACHES it. With `POST` as the sole
            // registration, any other verb matched no route and the adapter's
            // unmatched-route answer replied first: `405`, naming the allowed
            // method, to an anonymous caller as well. Same remedy as
            // `/mcp/skill` above (#7649): register the verbs and the mismatch
            // goes to the domain, which answers an anonymous caller 401 and a
            // signed-in one its own 405 in the dispatcher's envelope.
            //
            // Unlike `/mcp/skill`, PUT and PATCH are mounted too, because the
            // contract says every verb. All five go through the observability
            // Proxy above like every other mount here (#24025).
            server.post(`${prefix}/keys`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('POST', '/keys', deferRequestBody(req), req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });
            const mountKeys = (method: 'GET' | 'PUT' | 'PATCH' | 'DELETE') => {
                const register =
                    method === 'GET' ? server.get
                        : method === 'PUT' ? server.put
                            : method === 'PATCH' ? server.patch
                                : server.delete;
                register.call(server, `${prefix}/keys`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(method, '/keys', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };
            mountKeys('GET');
            mountKeys('PUT');
            mountKeys('PATCH');
            mountKeys('DELETE');
            // [#24228] And every verb `IHttpServer` cannot register (`OPTIONS`
            // with CORS off, `TRACE`, …) reaches the domain through the fallback
            // seam, rather than the transport's `405` listing the four
            // refusal-only mounts above as supported.
            domainDecidesEveryVerb('POST', `${prefix}/keys`);

            // ── Background jobs (#45722) ────────────────────────────────
            server.post(`${prefix}/jobs/run-again`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('POST', '/jobs/run-again', deferRequestBody(req), req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            // ── In-app notifications (ADR-0030) ─────────────────────────
            // The inbox list + receipt mark-read surface backed by the
            // messaging service. `handleNotification` + its discovery entry
            // already existed, but only the cloud hosts' @objectstack/hono
            // catch-all reached it — the standalone / `os dev` server mounts
            // ONLY the explicit routes here, so every `/api/v1/notifications*`
            // request 404'd (mark-read had no working endpoint: the console's
            // direct receipt write is rejected by ADR-0103's engine-owned
            // gate, and this REST fallback was unreachable). Mount them
            // explicitly so read-state actually persists in every deployment.
            server.get(`${prefix}/notifications`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', '/notifications', undefined, req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            server.post(`${prefix}/notifications/read`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('POST', '/notifications/read', deferRequestBody(req), req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            server.post(`${prefix}/notifications/read/all`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('POST', '/notifications/read/all', deferRequestBody(req), req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            // [#24024] Each of the three faces is mounted for EVERY verb, though
            // each serves one. The published v18 text is "`/notifications`:
            // `401 UNAUTHENTICATED` on every face", and the domain keeps it as
            // its first statement (`handleNotificationRequest`, ADR-0138 D2: the
            // anonymous decision ahead of the inbox probe and of every face) —
            // but a floor can only answer a verb that REACHES it. With the three
            // served verbs as the only registrations, any other verb on these
            // paths matched no route and the adapter's unmatched-route answer
            // replied first: `405`, naming the allowed methods, to an anonymous
            // caller as well. Same remedy as `/keys` above (#23909): register the
            // verbs and the mismatch goes to the domain, which answers an
            // anonymous caller 401, and a signed-in one what it answers on
            // `createHonoApp`'s catch-all: the 501 capability answer on a
            // deployment with no inbox, and otherwise the dispatcher's 404 for a
            // route the domain does not serve.
            //
            // Exact paths only, like `/keys`: a sub-path no face names (say
            // `/notifications/xyz`) is not mounted, and keeps the adapter's 404.
            // No body is handed on: none of these verbs is a face, so the domain
            // never reads one, and reading `req.body` here would answer a body
            // the transport cannot parse with its `400` ahead of the floor's 401.
            const mountNotificationsVerb = (
                subPath: '/notifications' | '/notifications/read' | '/notifications/read/all',
                method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
            ) => {
                const register =
                    method === 'GET' ? server.get
                        : method === 'POST' ? server.post
                            : method === 'PUT' ? server.put
                                : method === 'PATCH' ? server.patch
                                    : server.delete;
                register.call(server, `${prefix}${subPath}`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(method, subPath, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };
            for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
                mountNotificationsVerb('/notifications', method);
            }
            for (const subPath of ['/notifications/read', '/notifications/read/all'] as const) {
                for (const method of ['GET', 'PUT', 'PATCH', 'DELETE'] as const) {
                    mountNotificationsVerb(subPath, method);
                }
            }
            // [#24228] Every verb `IHttpServer` cannot register reaches the
            // domain through the fallback seam, as on `/keys` above.
            domainDecidesEveryVerb('GET', `${prefix}/notifications`);
            domainDecidesEveryVerb('POST', `${prefix}/notifications/read`);
            domainDecidesEveryVerb('POST', `${prefix}/notifications/read/all`);

            // ── Push devices (ADR-0012 §6) ──────────────────────────────
            // The device registry's two faces, served by the same domain
            // (`handleNotificationRequest`) behind the same anonymous floor:
            // `POST /notifications/devices` registers or refreshes the
            // caller's device, `DELETE /notifications/devices/:deviceId`
            // removes the caller's own. Mounted here because this is the only
            // HTTP owner the standalone server has for `/notifications*`; the
            // cloud hosts reach the domain through `dispatch()` as before.
            //
            // The device id is re-encoded on the way in: the router hands
            // `req.params` decoded, and the domain decodes the segment it
            // reads, so an id carrying `/` or `%` reaches the service as sent.
            server.post(`${prefix}/notifications/devices`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('POST', '/notifications/devices', deferRequestBody(req), req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });
            server.delete(`${prefix}/notifications/devices/:deviceId`, async (req: any, res: any) => {
                try {
                    const path = `/notifications/devices/${encodeURIComponent(String(req.params?.deviceId ?? ''))}`;
                    const result = await dispatcher.dispatch('DELETE', path, undefined, req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });
            // [#24024] As for the three inbox faces: every other verb on the two
            // device paths is mounted too, so it reaches the domain's anonymous
            // floor (401) instead of the adapter's 405, and a signed-in caller
            // gets the domain's 404. No body is handed on: none is a face.
            const mountDevicesRefusal = (
                pattern: '/notifications/devices' | '/notifications/devices/:deviceId',
                method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
            ) => {
                const register =
                    method === 'GET' ? server.get
                        : method === 'POST' ? server.post
                            : method === 'PUT' ? server.put
                                : method === 'PATCH' ? server.patch
                                    : server.delete;
                register.call(server, `${prefix}${pattern}`, async (req: any, res: any) => {
                    try {
                        const path = pattern === '/notifications/devices'
                            ? pattern
                            : `/notifications/devices/${encodeURIComponent(String(req.params?.deviceId ?? ''))}`;
                        const result = await dispatcher.dispatch(method, path, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };
            for (const method of ['GET', 'PUT', 'PATCH', 'DELETE'] as const) {
                mountDevicesRefusal('/notifications/devices', method);
            }
            for (const method of ['GET', 'POST', 'PUT', 'PATCH'] as const) {
                mountDevicesRefusal('/notifications/devices/:deviceId', method);
            }
            domainDecidesEveryVerb('POST', `${prefix}/notifications/devices`);
            domainDecidesEveryVerb('GET', `${prefix}/notifications/devices/:deviceId`);

            // ── Packages ────────────────────────────────────────────────
            // Single pipeline (ADR-0076 D11 / OQ#9): every package route flows
            // through dispatch() — like analytics / i18n / automation / AI —
            // so both HTTP entries into this domain (these explicit mounts and
            // the @objectstack/hono catch-all the cloud hosts mount underneath)
            // run the SAME per-request pipeline: kernel resolution, identity
            // resolution, auth gate. These used to call handlePackages()
            // directly, which skipped that pipeline entirely and dropped
            // req.query on several routes (so the documented `?overwrite=true`
            // install flag never reached the handler).
            //
            // [#16781] A `base`-taking registrar, exactly like
            // `registerAutomationRoutes` / `registerActionRoutes` /
            // `registerAIRoutes` below, so the SAME handler can be mounted at
            // the environment-scoped prefix as well. It used to close over
            // `prefix` directly, and that is the whole reason
            // `/api/v1/environments/:id/packages` had no door on a host
            // composed as `plugin-hono-server` + this plugin WITHOUT
            // `@objectstack/hono`'s catch-all: the domain has resolved scoped
            // package paths since #15859, but nothing mounted one here. The
            // scoped registration is at the `enableProjectScoping` block below,
            // beside its three siblings; `dispatch()` is still handed the
            // UNSCOPED subpath, and the `:environmentId` rides on `req.params`
            // for `prepareResolverHints` to read — the same convention the
            // action routes document.
            const registerPackageRoutes = (base: string) => {
                const mountPackagesRoute = (
                    verb: 'get' | 'post' | 'patch' | 'delete',
                    routePath: string,
                    toSubPath: (req: any) => string,
                ) => {
                    (server as any)[verb](`${base}/packages${routePath}`, async (req: any, res: any) => {
                        try {
                            const result = await dispatcher.dispatch(
                                verb.toUpperCase(),
                                `/packages${toSubPath(req)}`,
                                deferRequestBody(req),
                                req.query ?? {},
                                { request: req },
                            );
                            sendResult(result, res);
                        } catch (err: any) {
                            errorResponse(err, res);
                        }
                    });
                };

                mountPackagesRoute('get', '', () => '');
                mountPackagesRoute('post', '', () => '');
                // [#28914] The whole-deployment export, registered ahead of
                // `/:id` so the literal segment wins; `export` is never a
                // package id (two dot-separated segments at least).
                mountPackagesRoute('get', '/export', () => '/export');
                // [#42129] The slim summary listing, ahead of `/:id` for the
                // same reason: the mount, not the domain's branch order, says
                // what answers `/packages/summary`.
                mountPackagesRoute('get', '/summary', () => '/summary');
                mountPackagesRoute('get', '/:id/export', (req) => `/${req.params.id}/export`);
                // ADR-0146 D8 item 4 — what this deployment changed on an
                // installed base (overrides, extensions, switched-off items).
                mountPackagesRoute('get', '/:id/customizations', (req) => `/${req.params.id}/customizations`);
                mountPackagesRoute('get', '/:id', (req) => `/${req.params.id}`);
                mountPackagesRoute('delete', '/:id', (req) => `/${req.params.id}`);
                // Edit a package's manifest (name / description / version). `/:id`
                // is a single segment, so this does not shadow the
                // `/:id/enable|disable` routes below.
                mountPackagesRoute('patch', '/:id', (req) => `/${req.params.id}`);
                mountPackagesRoute('patch', '/:id/enable', (req) => `/${req.params.id}/enable`);
                mountPackagesRoute('patch', '/:id/disable', (req) => `/${req.params.id}/disable`);
                mountPackagesRoute('post', '/:id/publish', (req) => `/${req.params.id}/publish`);
                // ADR-0033 — publish every pending draft bound to a package ("publish
                // whole app"). Distinct from /publish (which needs the metadata
                // service): this promotes sys_metadata draft rows via the protocol.
                mountPackagesRoute('post', '/:id/publish-drafts', (req) => `/${req.params.id}/publish-drafts`);
                mountPackagesRoute('post', '/:id/revert', (req) => `/${req.params.id}/revert`);
                // duplicate (ADR-0070 D4), discard-drafts, and
                // the ADR-0067 commit-history / rollback family.
                mountPackagesRoute('post', '/:id/duplicate', (req) => `/${req.params.id}/duplicate`);
                // [ADR-0084 amendment 2026-11-26] Move a selection of loose items into the package.
                mountPackagesRoute('post', '/:id/move-in', (req) => `/${req.params.id}/move-in`);
                mountPackagesRoute('post', '/:id/discard-drafts', (req) => `/${req.params.id}/discard-drafts`);
                mountPackagesRoute('get', '/:id/commits', (req) => `/${req.params.id}/commits`);
                mountPackagesRoute('post', '/:id/commits/:commitId/revert', (req) => `/${req.params.id}/commits/${req.params.commitId}/revert`);
                mountPackagesRoute('post', '/:id/rollback', (req) => `/${req.params.id}/rollback`);
                // ADR-0146 D3 — ensure the base's paired `.custom` package.
                mountPackagesRoute('post', '/:id/ensure-customization', (req) => `/${req.params.id}/ensure-customization`);
                // [#40333] ADR-0146 D3 — ensure the deployment's one organization
                // customization package. A dot-less literal, which no package id
                // can be, so no POST `/:id` route is shadowed (there is none).
                mountPackagesRoute('post', '/ensure-organization-customization', () => '/ensure-organization-customization');
            };

            // Mounted at the UNSCOPED prefix right here, keeping the exact
            // registration ORDER these routes have always had — Hono resolves
            // competing patterns first-registration-wins (the ADR-0076 D11
            // hazard this file's fallback note explains), so moving this call
            // down beside the scoped one would be a behaviour change wearing a
            // refactor's clothes. The scoped mount is purely ADDITIVE and
            // cannot shadow anything: it lives under a different path prefix.
            registerPackageRoutes(prefix);

            // ── Storage ─────────────────────────────────────────────────
            // Nothing mounted here on purpose (#4087). The dispatcher used to
            // bridge `POST /storage/upload` and `GET /storage/file/:id` to the
            // `file-storage` service, off the contract both ends actually
            // speak: `upload(key, data, options?)` was called as
            // `upload(file, { request })` — a guaranteed TypeError against
            // every implementation in the repo — and the download branch
            // switched on a `{ url | stream | mimeType }` result no
            // implementation has ever returned (`download(key)` resolves a
            // Buffer). What kept that invisible is not that something shadowed
            // these paths — service-storage mounts `/storage/upload/...`, not
            // `/storage/upload`, so both stayed mounted and reachable — but
            // that nothing speaks their dialect: no SDK method, no console
            // call. They were reachable and broken, and the only thing that
            // ever routed a request to them was a reader of the old docs.
            //
            // `/api/v1/storage` is service-storage's surface: it registers the
            // presigned / chunked / signed-URL protocol on this same
            // http-server (`storage-routes.ts`), and that protocol is what
            // `@objectstack/client` speaks. Without that package the path
            // simply has no handler — the honest answer, and the one an empty
            // capability slot gives everywhere else.

            // ── i18n ────────────────────────────────────────────────────
            // Route via dispatch() (not handleI18n directly) so the host
            // dispatcher's project-aware kernel swap runs first. Without this,
            // i18n requests hit the host kernel's in-memory fallback (which
            // is always empty) instead of the per-project I18nServicePlugin
            // populated by ArtifactKernelFactory with the artifact's
            // translation bundles.
            server.get(`${prefix}/i18n/locales`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', '/i18n/locales', undefined, req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            server.get(`${prefix}/i18n/translations/:locale`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', `/i18n/translations/${req.params.locale}`, undefined, req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            server.get(`${prefix}/i18n/labels/:object/:locale`, async (req: any, res: any) => {
                try {
                    const result = await dispatcher.dispatch('GET', `/i18n/labels/${req.params.object}/${req.params.locale}`, undefined, req.query, { request: req });
                    sendResult(result, res);
                } catch (err: any) {
                    errorResponse(err, res);
                }
            });

            // ── Automation ──────────────────────────────────────────────
            // Registered at both `${prefix}/automation/...` and
            // `${prefix}/environments/:environmentId/automation/...` when project
            // scoping is enabled. Always dispatched through
            // `dispatcher.dispatch()` so the multi-kernel host can swap
            // to the per-project kernel before resolving the
            // `automation` service (which lives on the project kernel,
            // not the host kernel, in ObjectOS multi-tenant mode).
            const registerAutomationRoutes = (base: string) => {
                // [#19543, door ④; #38174] Nothing is mounted at
                // `${base}/automation` itself: the flow list (GET) and the
                // create door (POST) are both RETIRED, so the host gives its
                // standard unmatched answer. Flows are metadata (ADR-0106): the
                // list is `GET /api/v1/meta/flow` and a new flow is created by
                // `PUT /api/v1/meta/flow/:name?package=` (ruling 7234518908).

                // [#7526] `/actions`, `/connectors`, `/_status` — REGISTERED
                // BEFORE `/automation/:name`, which is the whole point.
                //
                // `domains/automation.ts` has always ordered these three ahead
                // of its `/:name → getFlow` catch-all, and its module doc says
                // in as many words that the order is load-bearing. That care
                // was spent inside `dispatch()`, on a path no request took:
                // this bridge is the only thing that mounts `/automation`, and
                // it mounted `/:name` and never these — so `GET
                // /api/v1/automation/actions` resolved to `getFlow('actions')`
                // and answered a flow-not-found where the ledger promises the
                // action-descriptor palette. Found by the live-mount parity
                // gate this issue added, as three more instances of the class
                // it was built for.
                server!.get(`${base}/automation/actions`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/automation/actions', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.get(`${base}/automation/connectors`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/automation/connectors', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [#27237] The connector credential door (ruling A on #27230),
                // registered before `/automation/:name` for the reason above.
                // The reference is re-encoded into the dispatched path, so one
                // that carries a `/` stays one segment; the domain decodes it.
                server!.get(`${base}/automation/connectors/credential-refs`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/automation/connectors/credential-refs', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.put(`${base}/automation/connectors/credential-refs/:ref`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('PUT', `/automation/connectors/credential-refs/${encodeURIComponent(req.params.ref)}`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.delete(`${base}/automation/connectors/credential-refs/:ref`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('DELETE', `/automation/connectors/credential-refs/${encodeURIComponent(req.params.ref)}`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // ADR-0143 D5 — the connector connection door, registered
                // before `/automation/:name` for the reason above. The callback
                // is a literal path, so it is registered ahead of `/:name/connection`.
                server!.get(`${base}/automation/connectors/oauth/callback`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/automation/connectors/oauth/callback', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                for (const verb of ['get', 'post', 'delete'] as const) {
                    server![verb](`${base}/automation/connectors/:name/connection`, async (req: any, res: any) => {
                        try {
                            const result = await dispatcher.dispatch(
                                verb.toUpperCase(),
                                `/automation/connectors/${encodeURIComponent(req.params.name)}/connection`,
                                // Only the begin leg reads a body: the OAuth client an
                                // administrator entered for an instance declaring
                                // `clientSource: 'installer'` (ADR-0143 D2.1). Read once
                                // the floor has admitted the caller, never ahead of it.
                                verb === 'post' ? deferRequestBody(req) : undefined,
                                req.query,
                                { request: req },
                            );
                            sendResult(result, res);
                        } catch (err: any) {
                            errorResponse(err, res);
                        }
                    });
                }

                server!.get(`${base}/automation/_status`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', '/automation/_status', undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [#35928] The record-update preview the stage-change confirms
                // read; a literal, registered with `/_status` ahead of
                // `/automation/:name` for the reason above.
                server!.post(`${base}/automation/_record-starts`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/automation/_record-starts', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [ADR-0153 D4] The purge of one mapping's synced rows, a literal
                // registered ahead of `/automation/:name` for the same reason.
                server!.post(`${base}/automation/_sync-purge`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/automation/_sync-purge', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [ADR-0153 D7] One pull job started now, another such literal.
                server!.post(`${base}/automation/_sync-run`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/automation/_sync-run', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // The test read of a connector source, another such literal.
                server!.post(`${base}/automation/_source-trial`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', '/automation/_source-trial', deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.get(`${base}/automation/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', `/automation/${req.params.name}`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.put(`${base}/automation/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('PUT', `/automation/${req.params.name}`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.delete(`${base}/automation/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('DELETE', `/automation/${req.params.name}`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.post(`${base}/automation/trigger/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/trigger/${req.params.name}`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.post(`${base}/automation/:name/trigger`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/trigger`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.post(`${base}/automation/:name/toggle`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/toggle`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [#20676] ADR-0126 §7.1 — the clone door, the sanctioned way
                // to customize a packaged flow whose base is locked. The
                // domain arm (`domains/automation.ts`, `manage_metadata`-gated
                // through `isFlowAuthoringWrite`) has existed since #12156, but
                // nothing mounted it here, so every clone — from the API and
                // from Setup's Clone dialog — answered the transport's 404
                // before `dispatch()` ran, while the arm's unit test stayed
                // green because it calls the handler directly. Pinned over
                // HTTP in `qa/dogfood/test/automation-flow-clone-door.dogfood.test.ts`.
                //
                // Same shape as `/:name/toggle` and registered after
                // `trigger/:name`, so `POST /automation/trigger/clone` keeps
                // reaching the legacy execution door for a flow literally
                // named `clone` — and either mount rebuilds the identical
                // dispatch path, which the domain answers `trigger` first.
                server!.post(`${base}/automation/:name/clone`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/clone`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.get(`${base}/automation/:name/runs`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', `/automation/${req.params.name}/runs`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.get(`${base}/automation/:name/runs/:runId`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', `/automation/${req.params.name}/runs/${req.params.runId}`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // Screen-flow runtime (ADR-0019): resume a paused run with a
                // screen node's collected input, and re-fetch its pending screen.
                server!.post(`${base}/automation/:name/runs/:runId/resume`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/runs/${req.params.runId}/resume`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [#13953] The two OPERATOR RUN-LIFECYCLE verbs — cancel a
                // suspended run (ADR-0044) and put back the suspension a failed
                // resume consumed (#13909). LITERAL registrations, one per verb,
                // for the reason `resume` above is one: nothing else registered
                // on this router answers a 5-segment POST under `/automation`,
                // so a ledger row with no `server!.post` here answers Hono's
                // `notFound` at runtime while every ledger-reading guard passes
                // it — the exact class the route-ledger ↔ live-mount parity gate
                // (#7526) exists to catch, and the class it caught this in.
                //
                // ⛔ These arms carry NO authority logic. The gate is one
                // predicate in `domains/automation.ts` (`isRunLifecycleWrite`,
                // the ADR-0095 posture rung, unconditional) read by the gate and
                // by both route arms there; a second spelling here would be a
                // second policy that happens to agree today.
                server!.post(`${base}/automation/:name/runs/:runId/cancel`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/runs/${req.params.runId}/cancel`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.post(`${base}/automation/:name/runs/:runId/restore-suspension`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/automation/${req.params.name}/runs/${req.params.runId}/restore-suspension`, deferRequestBody(req), req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                server!.get(`${base}/automation/:name/runs/:runId/screen`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('GET', `/automation/${req.params.name}/runs/${req.params.runId}/screen`, undefined, req.query, { request: req });
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });

                // [ADR-0150 D5, epic child G1] The addressed shapes: a flow named
                // by an installed namespace or `_env` in front of its name, the
                // legacy trigger's `trigger/:ns/:name`, and a connector
                // instance's connection under a namespace. Registered AFTER every
                // bare mount above, so a path both spell is the bare mount's; each
                // mount rebuilds the path it matched, so the domain receives the
                // path the caller sent either way and reads the namespace
                // position itself (`domains/automation-address.ts`). A path whose
                // segment there is no address (a literal, a sub-resource name, no
                // installed namespace) is the bare grammar's: served as before, or
                // declined by the domain and answered the dispatcher's no-route
                // 404. Flow segments are forwarded as the bare mounts forward
                // theirs; the connector's name is re-encoded as its bare mount's is.
                const addressedAutomationRoutes: ReadonlyArray<{
                    verb: 'get' | 'post' | 'put' | 'delete'; pattern: string; readsBody: boolean; encode?: boolean;
                }> = [
                    { verb: 'get', pattern: '/automation/:ns/:name', readsBody: false },
                    { verb: 'put', pattern: '/automation/:ns/:name', readsBody: true },
                    { verb: 'delete', pattern: '/automation/:ns/:name', readsBody: false },
                    { verb: 'post', pattern: '/automation/:ns/:name/trigger', readsBody: true },
                    { verb: 'post', pattern: '/automation/:ns/:name/toggle', readsBody: true },
                    { verb: 'post', pattern: '/automation/:ns/:name/clone', readsBody: true },
                    { verb: 'get', pattern: '/automation/:ns/:name/runs', readsBody: false },
                    { verb: 'get', pattern: '/automation/:ns/:name/runs/:runId', readsBody: false },
                    { verb: 'post', pattern: '/automation/:ns/:name/runs/:runId/resume', readsBody: true },
                    { verb: 'post', pattern: '/automation/:ns/:name/runs/:runId/cancel', readsBody: true },
                    { verb: 'post', pattern: '/automation/:ns/:name/runs/:runId/restore-suspension', readsBody: true },
                    { verb: 'get', pattern: '/automation/:ns/:name/runs/:runId/screen', readsBody: false },
                    { verb: 'post', pattern: '/automation/trigger/:ns/:name', readsBody: true },
                    { verb: 'get', pattern: '/automation/connectors/:ns/:name/connection', readsBody: false, encode: true },
                    { verb: 'post', pattern: '/automation/connectors/:ns/:name/connection', readsBody: true, encode: true },
                    { verb: 'delete', pattern: '/automation/connectors/:ns/:name/connection', readsBody: false, encode: true },
                ];
                // Every two-segment path now matches a mount by its parameters
                // alone (`/automation/:ns/:name` under GET, PUT and DELETE), so
                // the transport's own `405` would build its `Allow` from mounts
                // that never serve the path. The domain decides every verb there
                // instead (`automationRouteAllow`): the GET patterns a
                // two-segment path resolves to are declared — the addressed one
                // and the two earlier GET mounts that win the path under GET.
                domainDecidesEveryVerb('GET', `${base}/automation/:ns/:name`);
                domainDecidesEveryVerb('GET', `${base}/automation/:name/runs`);
                domainDecidesEveryVerb('GET', `${base}/automation/connectors/credential-refs`);
                // An address is served exactly as its bare path (ADR-0150 D5),
                // so the addressed shapes of the bare rows above are declared
                // too: the addressed `/runs` list, `trigger` and legacy trigger.
                // Left undeclared, a verb they are not served under was the
                // transport's `405` (its envelope, `Allow: GET, HEAD`, and that
                // answer ahead of an anonymous caller's `401`), not the domain's.
                domainDecidesEveryVerb('GET', `${base}/automation/:ns/:name/runs`);
                domainDecidesEveryVerb('POST', `${base}/automation/:ns/:name/trigger`);
                domainDecidesEveryVerb('POST', `${base}/automation/trigger/:ns/:name`);
                for (const { verb, pattern, readsBody, encode } of addressedAutomationRoutes) {
                    server![verb](`${base}${pattern}`, async (req: any, res: any) => {
                        try {
                            const path = pattern.replace(/:([A-Za-z]+)/g, (_m, key: string) => {
                                const value = String(req.params[key]);
                                return encode ? encodeURIComponent(value) : value;
                            });
                            const result = await dispatcher.dispatch(
                                verb.toUpperCase(), path, readsBody ? deferRequestBody(req) : undefined, req.query, { request: req },
                            );
                            sendResult(result, res);
                        } catch (err: any) {
                            errorResponse(err, res);
                        }
                    });
                }
            };

            // ── AI / Assistants ─────────────────────────────────────────
            // The AI service plugin registers a large, dynamic surface
            // (chat, models, conversations, tools, agents, assistants)
            // whose exact routes are built at start() time from the
            // service's tool / agent registries. To support multi-tenant
            // hosts where the AI service lives on per-project kernels,
            // mount a method-wildcard catch-all that always dispatches
            // through `dispatcher.dispatch()` — that triggers the kernel
            // swap and then routes via `handleAI`, which looks up the
            // AI service on the current (project) kernel.
            //
            // [#21806] `patch` is mounted beside the other four: the SDK's
            // `ai.conversations.update` sends it. The wildcard decides nothing
            // per route — `handleAIRequest` matches the table, answering an
            // undeclared method on a declared path `405` and an undeclared path
            // `404`. A verb missing here makes every route the table declares
            // under it unreachable: on a host where these wildcards are the
            // only door into `/ai/**`, the adapter answers its own `405` before
            // the table is ever consulted.
            const registerAIRoutes = (base: string) => {
                const wildcards: Array<['get'|'post'|'delete'|'put'|'patch', string]> = [
                    ['get', `${base}/ai/*`],
                    ['post', `${base}/ai/*`],
                    ['delete', `${base}/ai/*`],
                    ['put', `${base}/ai/*`],
                    ['patch', `${base}/ai/*`],
                ];
                for (const [method, pattern] of wildcards) {
                    (server as any)![method](pattern, async (req: any, res: any) => {
                        try {
                            // Reconstruct the AI subpath without the prefix
                            // so dispatch() routes via the /ai branch.
                            const fullPath: string = req.path ?? '';
                            const idx = fullPath.lastIndexOf('/ai');
                            const aiSubPath = idx >= 0 ? fullPath.slice(idx) : '/ai';
                            const result = await dispatcher.dispatch(method.toUpperCase(), aiSubPath, deferRequestBody(req), req.query, { request: req });
                            sendResult(result, res);
                        } catch (err: any) {
                            errorResponse(err, res);
                        }
                    });
                }
            };

            // ── Actions (server-registered handlers, e.g. CRM convertLead) ───
            // Bridges UI `script` / `modal` actions to ObjectQL handlers
            // registered via `engine.registerAction(object, action, fn)`.
            // Dispatched through `dispatcher.dispatch()` (like automation/AI) so
            // the per-request pipeline resolves the session into `executionContext`
            // and swaps to the per-project kernel BEFORE the action body sandbox
            // runs — otherwise the handler's `ctx.user` sees no session and falls
            // back to `system` (#2701). The scoped-URL `:environmentId` rides on
            // `req.params` and is picked up by `prepareResolverHints`, exactly as
            // the automation routes handle it.
            // [#38894, ruling A] The `/actions` door's answer: a file an api
            // action's target sent as an attachment comes back from the domain
            // as a `Response` (`HttpDispatcherResult.result`), written here as
            // it is, status, headers and bytes. The security headers are
            // written on it too (a relayed file keeps the CSP and
            // `X-Frame-Options` every other answer carries). `sendResult` writes
            // every other answer as JSON, as before.
            const sendActionResult = async (result: HttpDispatcherResult, res: any): Promise<void> => {
                if (result.handled && result.result instanceof Response) {
                    if (securityHeaders) for (const [k, v] of Object.entries(securityHeaders)) res.header(k, v);
                    await sendWebResponse(result.result, res);
                    return;
                }
                sendResult(result, res);
            };
            const registerActionRoutes = (base: string) => {
                // [#3913 follow-up] The OBJECT-LESS shape, with the object
                // segment left empty: `POST /actions//:action`. This is the URL
                // an SDK that has no object to name emits, and it is the exact
                // one #3913 was filed against. `handleActionsRequest` has
                // routed it at the canonical `'global'` key since #3913 — but
                // ONLY when something delivers the path, and nothing did:
                // `:object` does not match an empty segment, so the request
                // fell through to Hono's `notFound` and answered a bare
                // `{error: 'Not found'}` without the domain ever running. The
                // unit tests call `handleActions()` / `dispatch()` directly,
                // which is precisely why they could not catch this — found by
                // dogfooding the real HTTP surface.
                //
                // Registered FIRST and with the empty segment spelled out.
                // Hono matches the literal `//` and does not let this shadow
                // the two-segment route below (verified against the router).
                server!.post(`${base}/actions//:action`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/actions//${req.params.action}`, deferRequestBody(req), req.query, { request: req });
                        await sendActionResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                server!.post(`${base}/actions/:object/:action`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/actions/${req.params.object}/${req.params.action}`, deferRequestBody(req), req.query, { request: req });
                        await sendActionResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                server!.post(`${base}/actions/:object/:action/:recordId`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch('POST', `/actions/${req.params.object}/${req.params.action}/${req.params.recordId}`, deferRequestBody(req), req.query, { request: req });
                        await sendActionResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0150 D5, epic child G1] The addressed record-scoped call,
                // `/actions/:ns/:object/:action/:recordId` (and `_env` in the
                // namespace position): the one addressed shape the three mounts
                // above cannot match. Its 3-segment siblings
                // (`/actions/:ns/:object/:action`, `/actions/:ns/global/:action`)
                // reach the domain through the `:recordId` mount, whose rebuilt
                // path is byte-identical; `handleActionsRequest` reads the
                // namespace position.
                server!.post(`${base}/actions/:ns/:object/:action/:recordId`, async (req: any, res: any) => {
                    try {
                        const { ns, object, action, recordId } = req.params;
                        const result = await dispatcher.dispatch('POST', `/actions/${ns}/${object}/${action}/${recordId}`, deferRequestBody(req), req.query, { request: req });
                        // A path whose first segment is no address (a literal,
                        // or no installed namespace) is no route of this mount:
                        // the domain declines it, and `sendResult` answers the
                        // dispatcher's no-route 404. A catch-all host answers
                        // the same since G1 (the domain declines every path past
                        // three segments); before, this host answered the
                        // transport's unmatched 404 and a catch-all host ran
                        // the call with the tail ignored.
                        await sendActionResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [#24228] `POST` is the one verb these paths serve, and the only
                // one mounted. Every other verb reaches the domain through the
                // fallback seam, so its anonymous baseline — the FIRST statement
                // of `handleActionsRequest` (ADR-0138 D2) — answers `401`, and a
                // signed-in caller gets the domain's own `405` + `Allow: POST`.
                // Before this, the transport answered both `405` itself.
                // ⛔ Not refusal-only `GET`/`PUT`/`PATCH`/`DELETE` mounts (the
                // `/keys` shape): the transport would list each one in the
                // `Allow` it builds for the verbs left over.
                domainDecidesEveryVerb('POST', `${base}/actions//:action`);
                domainDecidesEveryVerb('POST', `${base}/actions/:object/:action`);
                domainDecidesEveryVerb('POST', `${base}/actions/:object/:action/:recordId`);
                domainDecidesEveryVerb('POST', `${base}/actions/:ns/:object/:action/:recordId`);
            };

            // ── Security catalog activation (ADR-0126 §3 regime C, ADR-0131 D3/D6) ──
            // `POST /security/_activation/:type/:name` — switch a position, a
            // permission set or a declared sharing rule on/off for this deployment
            // (`domains/catalog-activation.ts`). The rest of `/security` is the
            // REST server's on the wire; this one door is the dispatcher's,
            // because the activation gate and the two sibling activation doors
            // live here. Dispatched through `dispatcher.dispatch()` like the
            // action door, so the session resolves into `executionContext` and
            // the per-project kernel is swapped in before the gates read either.
            // The literal `_activation` segment collides with no REST-mounted
            // `/security` route (machine names cannot begin with `_`).
            //
            // [ADR-0126 §7.1] Beside it, `POST /security/permission-sets/:name/clone`
            // — the permission-set clone door (`domains/permission-set-clone.ts`),
            // mounted here for the same reason: its arm lives in the dispatcher's
            // `/security` domain. The REST server mounts nothing under
            // `/security/permission-sets`. [ADR-0168 D3.1] The object default
            // visibility door's three routes are mounted here too, last.
            const registerSecurityActivationRoutes = (base: string) => {
                server!.post(`${base}/security/_activation/:type/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'POST',
                            `/security/_activation/${req.params.type}/${req.params.name}`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0150 D5, #31699] One namespace's declared webhook.
                server!.post(`${base}/security/_activation/webhook/:ns/:name`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'POST',
                            `/security/_activation/webhook/${req.params.ns}/${req.params.name}`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                server!.post(`${base}/security/permission-sets/:name/clone`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'POST',
                            `/security/permission-sets/${encodeURIComponent(req.params.name)}/clone`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168 D3.1, #41795] The object default visibility door
                // (`domains/object-default-visibility.ts`), mounted beside the
                // clone door for its reason: its arm lives in the dispatcher's
                // `/security` domain, and the REST server mounts nothing under
                // `/security/object-default-visibility`. Unmounted, all three
                // answered `404 ENDPOINT_NOT_FOUND` on the wire, so Setup's
                // Access overview could neither read nor set a value.
                server!.get(`${base}/security/object-default-visibility`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'GET', '/security/object-default-visibility', undefined, req.query, { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                server!.get(`${base}/security/object-default-visibility/:object`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'GET',
                            `/security/object-default-visibility/${encodeURIComponent(req.params.object)}`,
                            undefined,
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                server!.put(`${base}/security/object-default-visibility/:object`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'PUT',
                            `/security/object-default-visibility/${encodeURIComponent(req.params.object)}`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168 D3.3, #41798] The permission-set adjustment door
                // (`domains/permission-set-adjustment.ts`), mounted beside the
                // clone door for its reason: its arm lives in the dispatcher's
                // `/security` domain, and the REST server mounts nothing under
                // `/security/permission-sets`. Unmounted, it answers
                // `404 ENDPOINT_NOT_FOUND` on the wire.
                server!.put(`${base}/security/permission-sets/:name/adjustment`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'PUT',
                            `/security/permission-sets/${encodeURIComponent(req.params.name)}/adjustment`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168 D3.2] The position adjustment door
                // (`domains/position-adjustment.ts`), mounted beside the
                // permission-set adjustment door for its reason. Unmounted, it
                // answers `404 ENDPOINT_NOT_FOUND` on the wire.
                server!.put(`${base}/security/positions/:name/adjustment`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'PUT',
                            `/security/positions/${encodeURIComponent(req.params.name)}/adjustment`,
                            deferRequestBody(req),
                            req.query,
                            { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168, epic phase 2] The access-impact door
                // (`domains/access-impact.ts`), mounted beside the adjustment
                // door for its reason: its arm lives in the dispatcher's
                // `/security` domain, and the REST server mounts nothing under
                // `/security/access-impact`. Unmounted, it answers
                // `404 ENDPOINT_NOT_FOUND` on the wire.
                server!.post(`${base}/security/access-impact`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'POST', '/security/access-impact', deferRequestBody(req), req.query, { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168 D2, #41803 scope 8] The access adjustment findings
                // door (`domains/access-adjustment-findings.ts`), mounted beside
                // the access-impact door for its reason. Unmounted, it answers
                // `404 ENDPOINT_NOT_FOUND` on the wire.
                server!.get(`${base}/security/access-adjustment-findings`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'GET', '/security/access-adjustment-findings', undefined, req.query, { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
                // [ADR-0168 R8, #41806] The package access census door
                // (`domains/package-access-census.ts`): what disabling or
                // uninstalling a package does to access, read by the Disable
                // and Delete confirmations. Mounted beside the findings door.
                server!.get(`${base}/security/package-access-census`, async (req: any, res: any) => {
                    try {
                        const result = await dispatcher.dispatch(
                            'GET', '/security/package-access-census', undefined, req.query, { request: req },
                        );
                        sendResult(result, res);
                    } catch (err: any) {
                        errorResponse(err, res);
                    }
                });
            };

            const enableProjectScoping = config.scoping?.enableProjectScoping ?? false;
            const projectResolution = config.scoping?.projectResolution ?? 'auto';

            if (enableProjectScoping && projectResolution === 'required') {
                registerAutomationRoutes(`${prefix}/environments/:environmentId`);
                registerActionRoutes(`${prefix}/environments/:environmentId`);
                registerSecurityActivationRoutes(`${prefix}/environments/:environmentId`);
                registerAIRoutes(`${prefix}/environments/:environmentId`);
            } else {
                registerAutomationRoutes(prefix);
                registerActionRoutes(prefix);
                registerSecurityActivationRoutes(prefix);
                registerAIRoutes(prefix);
                if (enableProjectScoping) {
                    registerAutomationRoutes(`${prefix}/environments/:environmentId`);
                    registerActionRoutes(`${prefix}/environments/:environmentId`);
                    registerSecurityActivationRoutes(`${prefix}/environments/:environmentId`);
                    registerAIRoutes(`${prefix}/environments/:environmentId`);
                }
            }

            // [#16781] The scoped `/packages` door, the residue PR #16628 was
            // authorised to leave behind (ruling C′ on #14503 step 2). Same
            // handler as the unscoped mount above — `registerPackageRoutes` is
            // called a second time with the scoped base, never re-implemented.
            //
            // ONE condition rather than the three-way branch its siblings take,
            // and the difference is deliberate: `registerAutomationRoutes` /
            // `registerActionRoutes` / `registerAIRoutes` DROP their unscoped
            // mounts under `projectResolution: 'required'`, while the package
            // routes above are mounted unconditionally and stay that way. This
            // card adds a missing door; taking one away is a different change
            // with a different blast radius, so the asymmetry is left standing
            // and recorded here rather than silently "tidied" into a removal.
            if (enableProjectScoping) {
                registerPackageRoutes(`${prefix}/environments/:environmentId`);
            }

            ctx.logger.info('Dispatcher bridge routes registered', { prefix, enableProjectScoping, projectResolution });

            // ── Declarative endpoint mount seam (#5040 E3) ───────────────
            // The ONE path by which a metadata-declared `apis:` endpoint can
            // ever reach a handler. It is installed as the server's LAST-RESORT
            // handler, not as a `${prefix}/apps/*` wildcard route, and the
            // difference is structural rather than stylistic: a wildcard route
            // competes with every route registered after it and Hono resolves
            // that by first-registration-wins across plugin `start()` order —
            // the exact ADR-0076 D11 hazard. A fallback runs only once every
            // explicitly registered route has missed, so it CANNOT shadow one,
            // whatever order the plugins started in.
            //
            // Feature-detected: the member is optional on `IHttpServer`, and an
            // adapter that cannot express a not-found hook simply omits it (see
            // the contract in `@objectstack/spec/contracts`). Installed on the
            // RAW server rather than the observability Proxy above, which wraps
            // route registration only.
            //
            // A miss writes NOTHING. That is load-bearing: the transport's
            // existing unmatched answer (404, or 405 + `Allow` for a method
            // mismatch) then stands unchanged, so this seam costs today's
            // callers nothing. Folding those bare 404s into the dispatcher's
            // semantic `ROUTE_NOT_FOUND` envelope is a separate decision and
            // deliberately NOT taken here (#5090).
            if (typeof rawServer.setFallbackHandler === 'function') {
                // ── The endpoint rate-limit registry: built ONCE ─────────────
                // Per-endpoint token buckets over one shared counter store.
                // Building it per request would rebuild the lazy store handle
                // every time, which re-emits the "no shared cache, so the
                // effective limit is budget × nodes" warning on every request AND
                // throws away the bucket cache the limiter keys its budget on —
                // an endpoint budget that resets on every call is not a budget.
                // Same `resolveCache` the server-level limiter uses, so one
                // deployment has one counter backend, not two.
                const endpointLimiters = createEndpointRateLimiterRegistry({
                    resolveCache: () => resolveKernelCache(ctx),
                    logger: ctx.logger,
                });

                // ── [#24228] Does an unrouted request belong to a domain that
                // decides every verb? The router's own verdict: the path belongs
                // to a declared route when the transport resolves it, under that
                // route's verb, to that route's pattern — one router match per
                // declared verb. Read per request, never cached: the declarations
                // are made during this same `start()`. Optional on `IHttpServer`,
                // so feature-detected; without it the transport's own answer
                // stands, and the boot says so below.
                const resolveMountedRoute = typeof rawServer.resolveMountedRoute === 'function'
                    ? rawServer.resolveMountedRoute.bind(rawServer)
                    : undefined;
                const isDomainDecidedPath = (path: string): boolean => {
                    if (!resolveMountedRoute || !path.startsWith(prefix)) return false;
                    for (const [verb, patterns] of domainDecidedRoutes) {
                        const route = resolveMountedRoute(verb, path);
                        if (route && route.method === verb && patterns.has(route.pattern)) return true;
                    }
                    return false;
                };
                if (!resolveMountedRoute) {
                    ctx.logger.warn(
                        '[dispatcher] http.server exposes no `resolveMountedRoute`: on /actions, /keys, '
                        + '/notifications, /mcp and /mcp/skill a verb the transport cannot route is answered by the '
                        + 'transport\'s own 405, not by the domain — an anonymous caller is told the route\'s '
                        + 'shape instead of 401, and `Allow` names verbs mounted only to be refused. '
                        + 'Fix: compose an HTTP adapter that implements `resolveMountedRoute` '
                        + '(e.g. `@objectstack/plugin-hono-server`).',
                        { domainDecidedRoutes: [...domainDecidedRoutes].map(([verb, p]) => `${verb}: ${[...p].join(', ')}`) },
                    );
                }

                rawServer.setFallbackHandler(async (req: any, res: any) => {
                    try {
                        const path: string = req.path ?? '';
                        // ── [#24228] A path whose domain decides every verb ─────
                        // The router found no route for this verb, but the path is
                        // one a declared route serves: the domain answers, so its
                        // anonymous baseline runs first and its `405` carries its
                        // own `Allow` (see `domainDecidesEveryVerb`). Handed on as
                        // `createHonoApp`'s catch-all hands it: the whole sub-path
                        // after the prefix, `/environments/:id` included — an
                        // unrouted request has no route params, so `dispatch()`
                        // reads the environment off the path itself. No body: no
                        // domain reads one for a verb it refuses, and reading
                        // `req.body` would let the transport's `400` for a body it
                        // cannot parse answer ahead of the floor's `401`.
                        if (isDomainDecidedPath(path)) {
                            const result = await dispatcher.dispatch(
                                req.method,
                                path.substring(prefix.length),
                                undefined,
                                req.query,
                                { request: req },
                            );
                            sendResult(result, res);
                            return;
                        }
                        // ── [#36469] A forwarded door on a multi-tenant host ────
                        // A door whose plugin lives on the per-environment
                        // kernel (the comment doors) is mounted on no route table
                        // here, and this host has no `createHonoApp` catch-all to
                        // carry it into `dispatch()`. Exact door shapes only, so
                        // a miss still writes nothing; multi-tenant only, so a
                        // single-kernel host keeps today's answers byte for byte.
                        // See `forwarded-door-fallback.ts`.
                        if (dispatcher.isMultiTenantHost() && matchForwardedDoorPath(req.method, path, prefix)) {
                            const result = await dispatcher.dispatch(
                                req.method,
                                path.substring(prefix.length),
                                undefined,
                                req.query,
                                { request: await toWebRequest(req) },
                                prefix,
                            );
                            if (result.handled && result.result instanceof Response) {
                                await sendWebResponse(result.result, res);
                                return;
                            }
                            sendResult(result, res);
                            return;
                        }
                        // ── Scoping test FIRST, before any resolution ────────
                        // Everything below costs something (a kernel resolve, a
                        // session lookup), and an unmatched request that is not
                        // under the endpoint carve-out must keep costing exactly
                        // what it costs today: nothing. The same predicate the
                        // step itself applies — spelled once, in the step.
                        if (!isAppEndpointPath(path, prefix)) return;

                        // ── Per-request environment + identity ───────────────
                        // The SAME resolution `dispatch()` performs, through the
                        // same method (#5040 E5b). It must run BEFORE the match:
                        // on a multi-tenant host `matchEndpoint` has to be asked
                        // on the request's own kernel, or one tenant's
                        // declarations decide another tenant's URLs. It also
                        // yields the `executionContext` / `dataDriver` /
                        // `environmentId` the delegated call needs to run as the
                        // caller instead of as the system principal (#4936).
                        // For a caller with no session this is the ONE place the
                        // guest principal is built (#22147, ruling C): the
                        // runtime face takes the explicit guest entry, so an
                        // anonymous request an `authRequired: false` endpoint
                        // admits executes as the guest, never principal-less.
                        const protocolContext: HttpProtocolContext = { request: req };
                        await dispatcher.resolveRequestScope(protocolContext, path.replace(/\/$/, ''));

                        // A multi-tenant host that could not place this request
                        // in an environment DECLINES — writes nothing, so the
                        // transport's own 404 stands. Serving it from the default
                        // kernel would answer one tenant's URL out of another
                        // tenant's data, which is worse than not answering.
                        if (dispatcher.isMultiTenantHost() && !protocolContext.environmentId) {
                            ctx.logger.warn(
                                '[dispatcher] a declarative-endpoint path reached the fallback on a multi-tenant '
                                + 'host but resolved to no environment; declining rather than serving it from the '
                                + 'default kernel.',
                                { path },
                            );
                            return;
                        }

                        // Both slots are resolved PER REQUEST and never cached:
                        // during `start()` a slot may still be filling, and
                        // recording "absent" as a verdict that outlives the
                        // moment is the #4771 defect class.
                        //
                        // `metadata` is resolved WITH the environment id — the
                        // same lookup `callData` performs for this very request's
                        // ADR-0049 exposure gate. `automation` is resolved
                        // WITHOUT one, which is what `POST /automation/:name/
                        // trigger` does (`domains/automation.ts` reads it off the
                        // request kernel): a declared endpoint must reach the same
                        // occupant the built-in route reaches, or "same operation,
                        // same answer" (#5040 §4) stops being true.
                        // [#5155] Every lookup names the request it belongs
                        // to. `execDeps` is the ONE object the host built at
                        // start(); it cannot know which of the requests in
                        // flight is asking, and on a multi-tenant host guessing
                        // means answering out of another tenant's kernel.
                        const execDeps = dispatcher.actionExecutionDeps;
                        const metadataService = await execDeps
                            .resolveService(protocolContext, 'metadata', protocolContext.environmentId)
                            .catch(() => undefined) as IMetadataService | undefined;
                        const automationService = await execDeps
                            .resolveService(protocolContext, 'automation')
                            .catch(() => undefined);
                        // [ADR-0150 D3, #31696] The holder table a flow
                        // endpoint's `target` resolves over, from the
                        // endpoint's own package: the request kernel's
                        // ObjectQL registry. One that cannot be read leaves
                        // the bare name, which the engine refuses for a
                        // shared name (fail closed).
                        const registry = (await Promise.resolve()
                            .then(() => execDeps.getObjectQL(protocolContext, protocolContext.environmentId))
                            .catch(() => null) as { registry?: EndpointExecutorDeps['registry'] } | null)?.registry;

                        // The execution wiring one request scope hands the step. Every
                        // read and identity below comes off that scope, so a caller
                        // the endpoint serves as the guest (`asGuest`) leaves
                        // nothing of theirs in it.
                        const executionOf = (caller: HttpProtocolContext): AppEndpointExecutionInput => ({
                            request: {
                                method: req.method,
                                path,
                                query: req.query ?? {},
                                headers: req.headers ?? {},
                                // [#24252] Deferred, ⛔ never `req.body`: this
                                // object is built before the step matches an
                                // endpoint or runs its policies, and reading a
                                // body the transport could not parse here would
                                // answer its `400` ahead of the miss's `404`
                                // and `authRequired`'s `401`. The step reads it
                                // with `readDispatchedBody` once the policy
                                // chain admitted the caller.
                                body: deferRequestBody(req),
                                ...(req.remoteAddress ? { remoteAddress: req.remoteAddress } : {}),
                            },
                            deps: {
                                // `callData` with its `deps` bound — the same
                                // object, and therefore the same pipeline,
                                // `/data` calls (`domains/data.ts`).
                                callData: (action, params, driver, scope, ec) =>
                                    callData(execDeps, caller, action, params, driver, scope, ec),
                                ...(automationService !== undefined ? { automationService } : {}),
                                ...(registry && typeof registry === 'object' ? { registry } : {}),
                                // [ADR-0151 D3 rule 3] What the trigger routes
                                // read for an AI service account's start of a
                                // flow a confirmation-gated action targets.
                                actionDeclarations: () => dispatcher.flowStartActionDeclarations(caller),
                            },
                            ...(caller.executionContext !== undefined
                                ? { executionContext: caller.executionContext }
                                : {}),
                            ...(caller.environmentId !== undefined
                                ? { environmentId: caller.environmentId }
                                : {}),
                            ...(caller.dataDriver !== undefined
                                ? { dataDriver: caller.dataDriver }
                                : {}),
                        });
                        const answer = await runAppEndpointStep({
                            method: req.method,
                            path,
                            prefix,
                            metadataService,
                            // The environment-membership check `dispatch()`
                            // runs after this same resolution.
                            membership: () => dispatcher.environmentMembershipRefusal(protocolContext),
                            policy: {
                                headers: req.headers ?? {},
                                ...(req.remoteAddress ? { remoteAddress: req.remoteAddress } : {}),
                                // The SAME session query the server-level limiter
                                // and the dispatcher's route mounts make (#4910).
                                // Two answers to "who is calling" eventually
                                // disagree about what counts as authenticated.
                                //
                                // A principal this request's own session read
                                // already admitted (the identity step above,
                                // `resolveRequestScope`) is answered from that
                                // read: the session is read once per request.
                                //
                                // The `auth` asked is the one THIS request's
                                // identity is judged with, resolved per request
                                // off the request's kernel
                                // (`HttpDispatcher.resolveIdentityAuth`), ⛔
                                // never the host plugin context's: the session
                                // and the policy gate answer for the kernel the
                                // request was placed on. One that cannot be read
                                // keys no principal here, and answers the
                                // outage in the gate read below.
                                resolvePrincipalId: async (headers) => {
                                    const admitted = sessionAdmittedPrincipal(protocolContext);
                                    if (admitted) return admitted.userId;
                                    const authService = await dispatcher.resolveIdentityAuth(protocolContext)
                                        .catch(() => undefined) as IAuthService | undefined;
                                    return resolveSessionPrincipalId(authService, headers as Record<string, unknown>);
                                },
                                // ADR-0069: the session the authentication-policy
                                // gate is asked about, read only while a gate feature
                                // is active. Same `auth` occupant as the lookup above.
                                //
                                // [#23287 — ruling C′ item 3] A principal an API KEY
                                // admitted (`resolveRequestScope` above) is judged by
                                // the key's own answer from the shared key-admission
                                // seam, as the dispatcher's gate judges it: the
                                // owner's account-scope posture, or none. ⛔ No cookie
                                // re-read for it.
                                resolveGatedSessionUser: async (headers) =>
                                    protocolContext.admission?.credential === 'api_key'
                                        ? { authGate: protocolContext.admission.authGate }
                                        : readGatedSessionUser(
                                            await dispatcher.resolveIdentityAuth(protocolContext) as IAuthService | undefined,
                                            headers as Record<string, unknown>,
                                            // The posture off the identity step's
                                            // read, for a principal the request's
                                            // own session admitted: no second read.
                                            sessionAdmittedPrincipal(protocolContext),
                                        ),
                                limiters: endpointLimiters,
                                // The authored `server.trustProxy`, read from the
                                // same declaration the server-level limiter reads.
                                // A second trust switch is a second answer to
                                // "may I believe X-Forwarded-For".
                                trustProxy,
                                logger: ctx.logger,
                            },
                            execution: executionOf(protocolContext),
                            // The same request, signed out: no session read keys
                            // its rate limit or answers the authentication-policy
                            // gate, as for a request that presents no credential.
                            asGuest: async () => {
                                const guest = await dispatcher.resolveGuestScope(protocolContext, path.replace(/\/$/, ''));
                                return guest && {
                                    policy: {
                                        headers: req.headers ?? {},
                                        ...(req.remoteAddress ? { remoteAddress: req.remoteAddress } : {}),
                                        limiters: endpointLimiters,
                                        trustProxy,
                                        logger: ctx.logger,
                                    },
                                    execution: executionOf(guest),
                                };
                            },
                        });
                        // `undefined` = no matcher, or no declaration owns it.
                        // Writing nothing is how this handler says "not mine"
                        // (contract on setFallbackHandler).
                        if (!answer) return;
                        res.status(answer.status);
                        if (securityHeaders) {
                            for (const [k, v] of Object.entries(securityHeaders)) res.header(k, v);
                        }
                        // The answer's OWN headers — `Retry-After` on a 429,
                        // `Cache-Control` on a success. Written after the security
                        // headers so an answer-specific value wins, and written at
                        // all because a 429 that loses its `Retry-After` has told
                        // the client nothing it can act on.
                        if (answer.headers) {
                            for (const [k, v] of Object.entries(answer.headers)) res.header(k, v);
                        }
                        res.json(answer.body);
                    } catch (err: any) {
                        // `matchEndpoint` throws when it cannot read its store —
                        // its contract says so explicitly, so that an outage
                        // cannot masquerade as a 404. Answer 5xx like any other
                        // dispatcher exit rather than degrading to not-found.
                        errorResponse(err, res);
                    }
                });
                ctx.logger.info('Declarative endpoint dispatch step armed', {
                    mount: appEndpointMountPrefix(prefix),
                    // True as of #5040 E5b: policy chain + target execution are
                    // wired. And reachable as of the E7 publish flip — a
                    // non-empty `apis:` publishes, so this describes a surface
                    // deployments actually serve.
                    executes: true,
                });
            } else {
                // ── Absence must be loud (AGENTS.md, Route & surface ownership
                // §3) ────────────────────────────────────────────────────────
                // `warn` since #5400. This was `debug`, on a reason that has
                // since expired: it read "no stack can declare an endpoint yet",
                // true only while a non-empty `apis:` was rejected WHOLESALE at
                // publish. The #5040 E7 flip ended that — declarations publish
                // now and stacks ship them — so on an adapter without this seam
                // they are legitimately, permanently unservable. At `debug` that
                // was not a signal at all: the default `level: 'info'` does not
                // print it (`isEnabled`, `packages/core/src/logger.ts`), leaving
                // a bare 404 as the only evidence — precisely the "leave a bare
                // 404 to be diagnosed" outcome the rule names.
                //
                // `warn`, NOT `error`, deliberately. AGENTS.md's "Degradation log
                // levels" question — does the system look normal from outside
                // while something it claims is PERSISTED did not land? — answers
                // no: nothing here claims durability. This is a functional
                // degradation (a capability is not mounted, and the next caller
                // of it finds out), the same shape as the reference text
                // "scheduled flows will not run until a job service is
                // registered". `dispatcher-plugin.fallback-absence-warn.test.ts`
                // welds the level so a quiet slide back to `debug` fails.
                //
                // The line owes both halves the rule demands, and carries them
                // in the first (and only) thing it prints:
                //   consequence — every metadata-declared `apis:` endpoint is
                //     unreachable on this transport, answering a bare 404;
                //   remedy — compose an adapter that implements the seam.
                ctx.logger.warn(
                    '[dispatcher] http.server exposes no `setFallbackHandler`: every metadata-declared '
                    + '`apis:` endpoint is UNREACHABLE on this transport and will answer a bare 404, and on '
                    + '/actions, /keys, /notifications and /mcp/skill a verb the transport cannot route is '
                    + 'answered by the transport, not by the domain. '
                    + 'Fix: compose an HTTP adapter that implements `setFallbackHandler` '
                    + '(e.g. `@objectstack/plugin-hono-server`).',
                    { mount: appEndpointMountPrefix(prefix), declarativeEndpoints: 'unreachable' },
                );
            }

            // Resolve the authenticated user from a request's headers by
            // delegating to the AuthService's `getSession` API (better-auth
            // compatible). Returns a slim user shape that route handlers
            // can rely on without touching the underlying auth provider.
            //
            // Defensive: any failure → undefined (anonymous). The route's
            // `auth: true` guard still runs separately so unauthenticated
            // hits to protected routes are rejected upstream.
            const resolveRequestUser = async (headers: Record<string, any>): Promise<any | undefined> => {
                try {
                    // [#4127 batch 4] The KERNEL's `ctx.getService` is a
                    // different, still-untyped surface — typing it is its own
                    // change. Naming the contract in the cast is the point: the
                    // claim being made is the ledger's (`auth` -> IAuthService),
                    // written where a reader can check it, instead of `any`,
                    // which claims the same thing while saying nothing.
                    const authService = ctx.getService('auth') as IAuthService | undefined;
                    if (!authService) return undefined;
                    // [#4910] The session lookup itself lives in
                    // `security/resolve-session-principal.ts` — the inbound rate
                    // limiter asks the same question one kernel phase earlier,
                    // and two copies of "who is calling" would eventually
                    // disagree about what counts as authenticated.
                    const sessionData = await resolveSessionData(authService, headers);
                    const userId: string | undefined = sessionData?.user?.id ?? sessionData?.session?.userId;
                    if (!userId) return undefined;
                    // AI-route req.user permissions (incl. the synthesized `ai_seat`) are
                    // populated from the ExecutionContext by the /ai/* dispatch path
                    // (http-dispatcher → resolveExecutionContext, the single scope-correct
                    // source). This concrete-route resolver returns an empty set.
                    //
                    // [#4705] `systemPermissions` — the CAPABILITY channel
                    // (`manage_metadata`, `studio.access`, …) that domains/ai.ts
                    // now carries across from the ExecutionContext — is spelled
                    // out here as an empty array for the same reason
                    // `permissions` is: this resolver has no ExecutionContext to
                    // read, and inventing a capability source for it would hand
                    // out authority the platform never granted. Written
                    // explicitly rather than omitted so the two producers of an
                    // AI-route `req.user` agree on the SHAPE: a consumer sees
                    // "holds no capabilities", never `undefined`, so it never
                    // needs a `?? []` of its own to tell the two apart.
                    //
                    // Reachability, for the record: these concrete mounts are
                    // shadowed in practice — `registerAIRoutes` mounts the
                    // `${prefix}/ai/*` method-wildcards through
                    // `dispatcher.dispatch()` EARLIER in this same `start()`, so
                    // the ExecutionContext-backed path is the one that answers a
                    // real `/api/v1/ai/...` request.
                    //
                    // [#5372] Built by the shared producer so the two AI-route
                    // `req.user` producers agree on the key set by
                    // CONSTRUCTION rather than by two literals being kept in
                    // sync by hand — that is exactly how the three dispatch
                    // paths drifted. The display name is the session's own
                    // `user.name` (better-auth's projection of `sys_user.name`,
                    // the same authority the ExecutionContext-backed producer
                    // reads), so no extra lookup happens here. Its former
                    // `?? user.email` middle arm is gone: `name === id` now
                    // means "no display name" on EVERY path, and the address
                    // is still served under its own `email` key.
                    return buildActorUser({
                        id: userId,
                        displayName: sessionData?.user?.name,
                        email: sessionData?.user?.email,
                        organizationId: sessionData?.session?.activeOrganizationId,
                    });
                } catch {
                    return undefined;
                }
            };

            // ── Dynamic service routes (AI, etc.) ───────────────────
            // Listen for route definitions emitted by service plugins.
            // The AIServicePlugin emits 'ai:routes' with RouteDefinition[].
            //
            // When environment-scoping is enabled, each AI route is mounted on
            // BOTH `${prefix}${path}` and `${prefix}/environments/:environmentId${path}`
            // (or only the scoped variant when `projectResolution === 'required'`).
            const toScopedPath = (routePath: string): string => {
                // routePath may already include /api/v1; splice /environments/:environmentId
                // after the `${prefix}` portion to produce the scoped variant.
                if (routePath.startsWith(prefix)) {
                    const tail = routePath.slice(prefix.length);
                    return `${prefix}/environments/:environmentId${tail}`;
                }
                return `/environments/:environmentId${routePath}`;
            };

            const mountAiRoute = (route: RouteDefinition) => {
                if (!server) return 0;
                const routePath = route.path.startsWith('/api/v1')
                    ? route.path
                    : `${prefix}${route.path}`;

                let count = 0;
                if (enableProjectScoping && projectResolution === 'required') {
                    if (mountRouteOnServer(route, server, toScopedPath(routePath), securityHeaders, resolveRequestUser, ctx.logger)) count++;
                } else {
                    if (mountRouteOnServer(route, server, routePath, securityHeaders, resolveRequestUser, ctx.logger)) count++;
                    if (enableProjectScoping) {
                        if (mountRouteOnServer(route, server, toScopedPath(routePath), securityHeaders, resolveRequestUser, ctx.logger)) count++;
                    }
                }
                return count;
            };

            ctx.hook('ai:routes', async (routes: RouteDefinition[]) => {
                if (!server) return;
                let total = 0;
                for (const route of routes) {
                    total += mountAiRoute(route);
                }
                ctx.logger.info(`[Dispatcher] Registered ${total} AI route mount(s) from ${routes.length} definition(s)`);
            });

            // ── Fallback: recover routes cached before hook was registered ──
            // If AIServicePlugin.start() ran before DispatcherPlugin.start()
            // (possible when plugin start order differs from registration order),
            // the 'ai:routes' trigger fires with no listener. The AIServicePlugin
            // caches the routes on the kernel as __aiRoutes (see AIServicePlugin.start())
            // as an internal cross-plugin protocol so we can recover them here.
            // TODO: replace with a formal kernel.getCachedRoutes('ai') API in a future release.
            const cachedRoutes = (kernel as any).__aiRoutes as RouteDefinition[] | undefined;
            if (cachedRoutes && Array.isArray(cachedRoutes) && cachedRoutes.length > 0) {
                let registered = 0;
                for (const route of cachedRoutes) {
                    registered += mountAiRoute(route);
                }
                if (registered > 0) {
                    ctx.logger.info(`[Dispatcher] Recovered ${registered} cached AI route mount(s) (hook timing fallback)`);
                }
            }
        },
    };
}
