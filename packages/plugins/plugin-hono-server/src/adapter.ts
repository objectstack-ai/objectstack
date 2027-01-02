// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Export IHttpServer from core
export * from '@objectstack/core';

import {
    IHttpServer,
    RouteHandler,
    Middleware,
    UNMATCHED_ROUTE_PATTERN,
    createLogger,
    openRequestSessionRead,
    withRequestSessionRead,
    withoutRequestSessionRead,
    withRequestGrantRows,
    type RequestSessionReadHandle,
} from '@objectstack/core';
import type {
    HttpResponseObserver,
    HttpResponseObservation,
} from '@objectstack/core';
import type { Logger, RequestIdOptions } from '@objectstack/spec/contracts';
import type { Context } from 'hono';
import {
    currentPerfTiming,
    armHttpRequestCounter,
    armHttpRequestDurationHistogram,
    type MetricsRegistry,
} from '@objectstack/observability';
import { Hono } from 'hono';
import { matchedRoutes, routePath } from 'hono/route';
import { serve, type HttpBindings, type Http2Bindings } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
// The TLS listener factory (#16804). `@hono/node-server` takes it as an
// OPTION — its `Options` type is a union whose https arm is
// `{ createServer: typeof https.createServer; serverOptions: https.ServerOptions }`
// — so terminating TLS needs no bridging code here: the same `fetch` handler,
// the same drain, one different server factory. See {@link HttpsListenerMaterial}.
import { createServer as createHttpsServer } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';

/** The responses one open connection still owes, for the drain in {@link HonoHttpServer.close}. */
type OwedResponses = Set<ServerResponse>;
import { matchesRoutePattern } from './route-pattern';
import { readRequestBody, type RequestBodyReading, type RequestBodyRefusal } from './request-body';
import {
    assertMaxRequestBodyBytes,
    declaredLength,
    installRequestBodyLimit,
    RawBodyTooLarge,
    rawBodyMaxBytes,
    requestBodyGuardOf,
    requestBodyTooLargeAnswer,
    requestBodyTooLargeEnvelope,
    resolveMaxRequestBodyBytes,
    RequestBodyTooLarge,
} from './body-limit';
import { resolveConnectionTimeouts, type ConnectionTimeoutOptions, type ConnectionTimeouts } from './connection-timeouts';
import { compressResponse } from './response-compression';
import { installApiNoindex } from './api-noindex';
import { installRequestId, type RequestIds } from './request-id';
import { installCredentialedAnswerCache, type ApiNamespaceReach } from './credentialed-answer-cache';
// The ADR-0112 wire vocabulary, read as DATA rather than restated: `ErrorCode`
// is the closed union (`StandardErrorCode` ∪ `ERROR_CODE_LEDGER`) a registered
// code must be a member of, and `HttpStatusErrorCodeMap` IS the set of statuses
// ADR-0112 declares — the same table `standardErrorCodeForHttpStatus` derives
// from, so "a declared ADR-0112 status" needs no second list here.
import { ErrorCode, HttpStatusErrorCodeMap } from '@objectstack/spec/api';
// The ONE rule for "what HTTP answer does a THROWN error declare?" (#8016), and
// the 5xx disclosure filter every door that emits a thrown message already runs
// (#3867 / #8086). Both are CALLED, never restated — a second ladder here is
// how the `/api/v1/packages` two-door divergence arose in the first place.
import {
    applyRetryAfter,
    declaredNotReady,
    declaredRefusalMessage,
    demotedDeclaredCode,
    resolveThrownHttpError,
    looksLikeInternalErrorLeak,
    INTERNAL_ERROR_MESSAGE,
    structuredCodeAnswer,
    isEngineDuplicateRecordEnvelope,
} from '@objectstack/types';

/**
 * Request headers allowed on preflight, by default.
 *
 * **The** default — three Hono-based CORS sites apply it (this package's
 * `hono-plugin.ts` and the `@objectstack/hono` adapter, which depends on this
 * package), and they used to each carry their own copy under "keep in sync"
 * comments. The copies happened to agree; the TSDoc on {@link
 * HonoCorsOptions.allowHeaders} did not — it had been three headers behind for
 * long enough to predate multi-tenant routing, so the one description a caller
 * actually reads was the one that drifted (#3786).
 *
 * `X-Tenant-ID` / `X-Environment-Id` route a request to its environment.
 * `If-Match` carries the OCC token on record PATCHes (objectui's inline edit,
 * REST `update` with `ifMatch`) — without it in the preflight allow-list every
 * cross-origin save fails in the browser with "Failed to fetch" (objectui#2572).
 * `If-None-Match` carries the `/meta` draft save's first-write pin (`*`, the
 * console's `DraftConflictDialog` and Studio's first-draft saves) and the
 * validator `@objectstack/client`'s cached metadata reads send back — without
 * it here the preflight refuses both and the browser answers a bare "Failed to
 * fetch" before the request reaches the door (#28970).
 * `X-Share-Password` carries a share-link password to the public
 * `/share-links/:token/resolve` and `/messages` routes — the preferred form,
 * since a header stays out of URLs (#21839); without it here a cross-origin
 * client could only use the query-parameter form. `X-Share-Password-Encoding`
 * declares that header's encoding (`utf-8`: percent-encoded UTF-8, #22049) —
 * the only way a password with a character above U+00FF can be sent from a
 * browser; without it here a cross-origin client could send only the
 * passwords a raw header can carry.
 * `Idempotency-Key` names a batch that may be sent twice (#44544).
 */
export const DEFAULT_CORS_ALLOW_HEADERS: readonly string[] = Object.freeze([
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Tenant-ID',
    'X-Environment-Id',
    'If-Match',
    'If-None-Match',
    'X-Share-Password',
    'X-Share-Password-Encoding',
    'Idempotency-Key',
]);

/**
 * Response headers exposed to cross-origin JS, by default. Same three sites,
 * same reason as {@link DEFAULT_CORS_ALLOW_HEADERS}.
 *
 * `set-auth-token` lets better-auth's `bearer()` plugin hand rotated session
 * tokens to cross-origin clients (see plugin-auth). `x-objectstack-dropped-fields`
 * (#3455) exposes the single-write drop warning (#3431); the body `droppedFields`
 * channel remains the primary, cross-origin-safe surface. `ETag` is the version
 * the metadata reads answer, which a cached read sends back as `If-None-Match`
 * and a save can pin as `If-Match` — without it here cross-origin JS reads it
 * as `null` (#28970). `Idempotent-Replayed` marks the answer to a batch that
 * was stored before (#44544). `Content-Disposition` names a watermarked copy and
 * `x-objectstack-incomplete-copy` says what it leaves out (#46319).
 */
export const DEFAULT_CORS_EXPOSE_HEADERS: readonly string[] = Object.freeze([
    'set-auth-token',
    'x-objectstack-dropped-fields',
    'ETag',
    'idempotent-replayed',
    'Content-Disposition',
    'x-objectstack-incomplete-copy',
]);

/**
 * PEM bytes for a TLS listener — the certificate and its private key, already
 * read (#16804).
 *
 * ⭐ BYTES, ⛔ not paths, and that division is the contract. Whoever hands this
 * adapter TLS material is the layer that knows WHY it has it — in the shipped
 * case, `os dev --cert … --key …`, which owns the flag names and can therefore
 * refuse an unreadable file by naming the flag the operator typed. A transport
 * adapter that took paths would have to invent that refusal from a filename,
 * and would own a second reader of the same file.
 *
 * ⛔ Nothing in this package generates a certificate, and nothing in it says
 * anything about installing one into a trust store. Absent this option the
 * listener is plain http, exactly as it always was.
 */
export interface HttpsListenerMaterial {
    /** The certificate chain, PEM. */
    cert: string | Buffer;
    /** The certificate's private key, PEM. */
    key: string | Buffer;
}

export interface HonoCorsOptions {
    enabled?: boolean;
    /**
     * The origins admitted to cross-origin requests: exact origins and
     * wildcard patterns (`https://*.example.com`, `http://localhost:*`), as an
     * array or one comma-separated string. Wins over `OS_CORS_ORIGIN`.
     *
     * No default list. With neither this nor `OS_CORS_ORIGIN` set, no
     * cross-origin caller is admitted. A loopback origin is admitted beside
     * the list, or without one, on a development boot only
     * (`NODE_ENV=development`). Same-origin requests need no CORS answer and
     * are unaffected either way.
     *
     * `'*'`, or a pattern whose host part is the bare `*` (`https://*`,
     * `*://*`), alone or in a list, is refused at init while
     * {@link HonoCorsOptions.credentials} is on; it is accepted with
     * credentials off.
     */
    origins?: string | string[];
    methods?: string[];
    /**
     * Request headers allowed on preflight (`Access-Control-Allow-Headers`).
     *
     * Defaults to {@link DEFAULT_CORS_ALLOW_HEADERS} — deliberately a link and
     * not a restatement. Supplying this REPLACES the default rather than
     * extending it, so spread the constant if you only mean to add:
     * `allowHeaders: [...DEFAULT_CORS_ALLOW_HEADERS, 'X-My-Header']`.
     */
    allowHeaders?: string[];
    /**
     * Response headers exposed to JS (`Access-Control-Expose-Headers`).
     *
     * Defaults to {@link DEFAULT_CORS_EXPOSE_HEADERS}. Unlike `allowHeaders`,
     * user-supplied values are MERGED with the default — those are always
     * exposed unless CORS is disabled entirely.
     */
    exposeHeaders?: string[];
    /**
     * Send `Access-Control-Allow-Credentials: true` to admitted origins.
     * Defaults to `OS_CORS_CREDENTIALS !== 'false'`, i.e. on.
     */
    credentials?: boolean;
    maxAge?: number;
}

/**
 * The request's headers as this adapter hands them to a {@link Middleware} and
 * to a route: Hono's lower-cased record, with `host` backfilled from the URL
 * when the request carries none. A Fetch API `Request` does not expose `Host`
 * (a forbidden header, derived from the URL by the transport), and
 * hostname-based routing in REST and the dispatcher depends on it.
 *
 * ONE reading for both, so a middleware and the route see the same header set:
 * the request's session-read carrier (`@objectstack/core`
 * `readRequestSession`) keys a read by every header, and the inbound rate
 * limiter's read in the middleware seam is the route's read only when the two
 * agree.
 */
function readRequestHeaders(c: any): Record<string, string> {
    const headers = c.req.header() as Record<string, string>;
    if (!headers.host) {
        try {
            const u = new URL(c.req.url);
            if (u.host) headers.host = u.host;
        } catch { /* non-URL request, leave headers as-is */ }
    }
    return headers;
}

/**
 * May the route Hono is running now be served the session reads the
 * middleware seam made for this request (the seam at `seamIndex` among the
 * handlers Hono matched)? Only when every handler Hono ran between the two is
 * a middleware the whole server runs (`use('*')`).
 *
 * A session read's answer can depend on ambient state a middleware opens for
 * the handlers below it, which the read's headers do not show: plugin-auth's
 * door under the auth base path carries the request's address to the reads
 * made behind it, and the organization's IP list is judged on those reads
 * only (ADR-0069 D5). That door is a middleware scoped to a path, so a route
 * behind any such middleware, or behind any other route that matched and
 * handed the request on, reads for itself in a fresh scope: a read made
 * outside a door never answers a reader inside it. Anything unreadable
 * answers no.
 */
function seamReadsReachRoute(c: any, seamIndex: number): boolean {
    try {
        const routes = matchedRoutes(c);
        const at = c.req.routeIndex;
        if (!Number.isInteger(seamIndex) || !Number.isInteger(at) || at <= seamIndex || at >= routes.length) {
            return false;
        }
        for (let i = seamIndex + 1; i < at; i++) {
            const route = routes[i];
            if (route?.method !== 'ALL' || (route.path !== '/*' && route.path !== '*')) return false;
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * The transport's peer address for a Hono context, when the runtime exposes one.
 *
 * `@hono/node-server` puts the Node `IncomingMessage` on `c.env.incoming`, so
 * the socket's `remoteAddress` is reachable without adding a dependency on
 * `hono/conninfo` (which resolves differently per runtime). Every access is
 * guarded: on a runtime that exposes nothing, callers get `undefined` and must
 * degrade deliberately rather than key security decisions off a fabricated
 * value.
 */
function readRemoteAddress(c: any): string | undefined {
    try {
        const incoming = c?.env?.incoming;
        const address = incoming?.socket?.remoteAddress ?? incoming?.connection?.remoteAddress;
        return typeof address === 'string' && address.length > 0 ? address : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Any thrown value, as a real `Error` whose `message` and `stack` survive
 * structured logging.
 *
 * ## The trap this exists for
 *
 * `Error.prototype.message` and `.stack` are **non-enumerable**. A rejection
 * handed straight to a structured logger's *meta* slot — `{ err }`,
 * `{ ...err }`, `JSON.stringify(err)` — therefore serializes to `{}`: the
 * record is emitted, the reader sees a log line, and the one thing they needed
 * is not in it. That is strictly worse than no log at all, because it reports
 * success. (cloud's `objectos-runtime/src/safe-log.ts` header documents the
 * same hazard from the other side of the wire.)
 *
 * The `Logger` contract's `error(message, error?: Error, meta?)` has a
 * dedicated `Error` slot precisely so implementations can lift those two
 * fields out by name, and all three in-repo implementations do
 * (`ObjectLogger`, `ConsoleLogger`, `JsonLogger`). So the adapter's job is
 * only to make sure what reaches that slot really is an `Error`:
 *
 *  - a genuine `Error` passes through untouched — original stack preserved;
 *  - an **error-like** object that fails `instanceof` (a cross-realm `Error`
 *    from a `vm` context or a worker, the shape a bare spread would flatten to
 *    `{}`) is rebuilt, carrying its own `name`/`message`/`stack` across;
 *  - anything else (`throw 'boom'`, `throw { code: 1 }`, `throw undefined`) is
 *    described in the message rather than dropped, and labelled as a non-Error
 *    throw so the synthesized stack is not mistaken for the thrower's.
 */
function toLoggableError(thrown: unknown): Error {
    if (thrown instanceof Error) return thrown;

    if (thrown !== null && typeof thrown === 'object') {
        const like = thrown as { name?: unknown; message?: unknown; stack?: unknown };
        if (typeof like.message === 'string') {
            const rebuilt = new Error(like.message);
            if (typeof like.name === 'string') rebuilt.name = like.name;
            if (typeof like.stack === 'string') rebuilt.stack = like.stack;
            return rebuilt;
        }
    }

    let described: string;
    try {
        described = typeof thrown === 'string' ? thrown : JSON.stringify(thrown) ?? String(thrown);
    } catch {
        // Circular / throwing `toJSON` — `String()` still yields something.
        described = String(thrown);
    }
    return new Error(`Non-Error value thrown: ${described}`);
}

/**
 * The declared ADR-0112 envelope an escaped throw CARRIES, or `undefined` when
 * it carries none (#16545, the `domain:cli` half of the #15999 ruling).
 *
 * ## What the ruling asked for
 *
 * > **Shared half** (`domain:cli`, hono adapter / registrar wrapper): an
 * > escaped throw carrying a declared ADR-0112 `status` + registered `code` is
 * > rendered by them, not as a bare `500 INTERNAL_ERROR "No response from
 * > handler"`. This changes what an escaped throw means for every direct-mount
 * > route; the PR pins that an escaped **non**-envelope throw still answers 500
 * > with no cause in the body.
 *
 * The measured motivating path: `service-datasource`'s `requireDatasourceAdmin`
 * re-raises `AuthzStoreUnavailableError` (declared `status: 503` / `code:
 * SERVICE_UNAVAILABLE`) on an unreadable authorization store, deliberately and
 * per the ruling commit 6a180e42d landed — and the caller was told `500 INTERNAL_ERROR "No
 * response from handler"`. The declared code never reached the caller and the
 * message named the wrong component. Only the RENDERING moves here; commit 6a180e42d's
 * discipline (an unreadable authz store licenses no verdict) is untouched.
 *
 * ## Why this is a GATE and not `sendThrownError`
 *
 * `packages/rest`'s `sendThrownError` maps EVERY throw through
 * `resolveThrownHttpError`, so an undeclared fault arrives as `500
 * INTERNAL_ERROR` carrying the thrown message. That is right for a REST
 * registrar, whose bodies are parsed against `BaseResponseSchema` by its own
 * conformance suite. It is NOT what this seam may do: the ruling pins that a
 * non-envelope throw keeps today's behaviour EXACTLY — 500, and no cause in the
 * body — so the fallback arm must stay byte-identical rather than gain the
 * thrown message. Hence a gate that answers `undefined` for everything the
 * ruling did not name, and `wrap`'s existing literal for that arm.
 *
 * ## The two conditions, both read off the ONE rule
 *
 * `resolveThrownHttpError` reports the DECLARATION it read — `declaredStatus`
 * is absent exactly when the throw declared no status (its docblock states the
 * distinction and why `status` cannot answer it), and `declaredCode` is the
 * producer's own spelling. So neither condition re-spells that function's
 * precedence chain here; a second chain is the divergence #8016 removed.
 *
 *  1. **a declared ADR-0112 status** — a key of `HttpStatusErrorCodeMap`. That
 *     table is ADR-0112's own status list, so the vocabulary has one home. A
 *     producer that declares `418` or `599` is NOT naming an ADR-0112 status
 *     and takes the fallback arm.
 *  2. **a registered code** — a member of `ErrorCode`, i.e. `StandardErrorCode`
 *     ∪ `ERROR_CODE_LEDGER`. ⛔ No code is minted here and no ledger row is
 *     added; a code this path carries that is NOT registered is a ledger gap
 *     under the #16404 ruling and takes the fallback arm rather than being
 *     registered in passing.
 *
 * ⚠️ **Blast radius, stated because it is wider than the motivating path.**
 * `resolveThrownHttpError` treats the validation SHAPE as a declaration too
 * (`err.name === 'ValidationError'` ⇒ `400` / `VALIDATION_FAILED`), so a bare
 * `ValidationError` escaping a direct-mount handler now answers `400
 * VALIDATION_FAILED` with its `fields[]` instead of a bare 500. That is the one
 * rule's own semantics, and second-guessing one of its limbs at this door is
 * precisely how two doors start disagreeing — so it is accepted and recorded,
 * not carved out.
 *
 * ⛔ `declaredCode` rides only on a not-ready answer whose producer spelled a
 * code outside the vocabulary, the one throw this gate admits without a
 * registered code. Everywhere else the producer's spelling IS a registered
 * member, so `demotedDeclaredCode`
 * returns `undefined` by construction — forwarding it would put two
 * spellings of one fact on every envelope this seam renders. That holds for
 * the one throw whose `code` is translated below as well: `DUPLICATE_RECORD`
 * is registered, and `RestServer`'s arm sends no `declaredCode` beside its
 * `UNIQUE_VIOLATION` either.
 *
 * ## One wire spelling for a unique-constraint refusal (#23587)
 *
 * Maintainer ruling (2026-09-03, recorded in commit 65846bc46): one wire
 * spelling on every route, `UNIQUE_VIOLATION`. The engine's
 * `DuplicateRecordError` declares `409` and its in-process identity,
 * `DUPLICATE_RECORD`, which an in-process caller (a hook, a flow node)
 * branches on and which is ⛔ not renamed. What crosses the HTTP boundary is
 * translated: `RestServer`'s arm, `metadata-protocol`'s batch rows and the
 * import runner's rows already answer that class as `UNIQUE_VIOLATION`, and
 * the Hono doors answered `DUPLICATE_RECORD` until this.
 *
 * So this seam decides the envelope's `code` for that class BEFORE the arm
 * is consulted, keyed exactly as the arm keys it: the registered code AND the
 * class name ({@link isEngineDuplicateRecordEnvelope}, `@objectstack/types`,
 * the same predicate the import runner asks), never message text. The code
 * itself is read off that arm (`structuredCodeAnswer`, #23714), never spelled
 * here. Then the arm agrees with the envelope, and its fields ride `details`
 * under the rule {@link declaredArmContext} states for every arm. A producer
 * that merely SPEAKS `DUPLICATE_RECORD` (a hook throwing the registered code
 * without being the engine's class) keeps its own code and its own body. The
 * `message` stays the thrown one, as on every other code at these doors.
 *
 * ## Exported for the other Hono door (#23365)
 *
 * `@objectstack/hono`'s `createHonoApp` is a second Hono door: it builds its own
 * app, and its two catch arms (the auth mount's and the `dispatch()`
 * catch-all's) read `statusCode` alone, so a declared `status` and `code` were
 * lost there and the answer was `500`. Those arms now ask THIS function, so the
 * two doors answer one throw alike. It is exported so that they can, and ⛔ it
 * is not restated there: a second recogniser is how the doors would start
 * disagreeing about what counts as declared. Each caller keeps its own
 * fallback arm for the `undefined` answer.
 *
 * ## A structured refusal's context (#23531, #23587)
 *
 * A refusal `RestServer`'s classification answers with structured fields
 * (`409 CONCURRENT_UPDATE`'s `currentVersion` and `currentRecord`, `409
 * DELETE_RESTRICTED`'s `developerMessage` / `dependentObject` /
 * `dependentCount`, …) also carries them here, in `details`, read off that
 * classification by {@link declaredArmContext}. Before this, both Hono doors
 * answered those refusals with `code` and `message` only. `currentRecord` is
 * forwarded because the producer reads it under the caller's own context
 * (#23586, PR #23628); that helper's docblock says why that matters.
 */
export function declaredEnvelopeForThrow(thrown: unknown): {
    status: number;
    body: { success: false; error: Record<string, unknown> };
} | undefined {
    const resolved = resolveThrownHttpError(thrown);

    // Condition 1 — the throw DECLARED a status, and it is one ADR-0112 names.
    if (resolved.declaredStatus === undefined) return undefined;
    if (!Object.prototype.hasOwnProperty.call(HttpStatusErrorCodeMap, resolved.declaredStatus)) {
        return undefined;
    }
    // Condition 2 — the producer's OWN code is a member of the closed union.
    // One declaration needs no code: "the environment is still starting"
    // (`declaredNotReady`, `@objectstack/types`), which is a complete answer by
    // its status and its wait. Its `code` is the one the status derives, as at
    // every other door.
    const notReady = declaredNotReady(thrown);
    const speaksCatalog = resolved.declaredCode !== undefined && ErrorCode.safeParse(resolved.declaredCode).success;
    if (!speaksCatalog && notReady === undefined) return undefined;

    // The 5xx disclosure filter every door emitting a thrown message runs
    // (`HttpDispatcher.error` since #3867, `packages/rest`'s registrars since
    // #8086). This seam becomes such a door with this change, so it owes the
    // rule from its first day: without it a driver dump reaching a declared
    // 5xx would newly travel to the client, where the old bare 500 disclosed
    // nothing. Scoped to 5xx, like the twins: a 4xx message is a
    // caller-facing answer by design.
    //
    // A not-ready throw without a catalog code was a generic 500 here, so its
    // prose starts out withheld, as the dispatcher and REST doors withhold it,
    // unless the producer declared the sentence to be for the caller.
    const message = !speaksCatalog
        ? declaredRefusalMessage(thrown) ?? INTERNAL_ERROR_MESSAGE
        : resolved.status >= 500 && looksLikeInternalErrorLeak(resolved.message)
            ? INTERNAL_ERROR_MESSAGE
            : resolved.message;
    const declaredCode = demotedDeclaredCode(resolved);

    // [#23587] The envelope's code: the producer's own, except the engine's
    // unique-constraint envelope, which crosses HTTP as the one ruled wire
    // spelling (see "One wire spelling" above). Decided here, before the arm
    // is consulted, so the arm's agreement rule below is unchanged.
    //
    // [#23714] That wire code is read off the shared classification's arm
    // for the class (`structuredCodeAnswer`, the arm `RestServer` answers
    // with), so this package spells no copy of it: the stamp stays where the
    // error-code ledger lists it, under `@objectstack/types`. The thrown code
    // is kept only if that arm ever answered no string code for the class.
    const duplicateArmCode = isEngineDuplicateRecordEnvelope(thrown)
        ? structuredCodeAnswer(thrown)?.body.code
        : undefined;
    const code = typeof duplicateArmCode === 'string' ? duplicateArmCode : resolved.code;

    // [#23531, #23587] The structured context `RestServer`'s classification
    // states for this refusal joins the producer's own context in `details`.
    // Absent unless the producer stated it.
    const armContext = declaredArmContext(thrown, { status: resolved.status, code });
    const details = armContext ? { ...resolved.details, ...armContext } : resolved.details;

    return {
        status: resolved.status,
        body: {
            success: false,
            error: {
                code,
                message,
                // The producer's structured context and its END-USER-addressed
                // refusal text (commit 79c46da90), forwarded exactly as the REST twin
                // forwards them. Both are absent unless the producer declared
                // them, so a throw that carried neither renders the same two
                // keys it always did.
                ...(details ? { details } : {}),
                ...(resolved.userMessage !== undefined ? { userMessage: resolved.userMessage } : {}),
                ...(declaredCode !== undefined ? { declaredCode } : {}),
                ...notReady,
            },
        },
    };
}

/**
 * [#23531, #23587] The structured context `RestServer`'s classification states
 * for this refusal, or `undefined` when no arm of it answers the envelope
 * already decided, and when the arm states none.
 *
 * ## Why
 *
 * `structuredCodeAnswer` (`@objectstack/types`) is the classification BOTH
 * REST doors ask first, so that a refusal's structured fields survive their
 * generic catch-alls: a `409 CONCURRENT_UPDATE` carries the server's
 * `currentVersion`, a `409 DELETE_RESTRICTED` the engine's `developerMessage`,
 * `dependentObject` and `dependentCount`, a `400 INVALID_FIELD` the `field`
 * and `object` it names, and so on. The two Hono doors answered those refusals
 * with `code` and `message` only: {@link declaredEnvelopeForThrow} forwards
 * only the `details` that `resolveThrownHttpError` derives, and these fields
 * are own properties of the thrown error that resolver never reads.
 *
 * ## ONE classification, not a third spelling
 *
 * The fields are read off the arm `RestServer`'s `mapDataError` answers the
 * same throw through. So the Hono doors forward what the REST door forwards,
 * under the same rule (each field only when the producer stated it), and an
 * arm that grows a field grows it at every door. ⛔ Never list the fields or
 * the codes here. The arm's own sentence and code are dropped because this
 * envelope already carries both, as `message` and `code`. No field is held
 * back by name (the ⚠️ paragraph below says what that rests on).
 *
 * ## The arm must agree with the envelope
 *
 * Both the status and the code must match the envelope already decided, so
 * an arm can only add context to that envelope, never change it. An arm that
 * answers a different code is not consulted. `DuplicateRecordError`'s arm
 * answers `UNIQUE_VIOLATION`, and it agrees because the envelope's code for
 * that class is decided as `UNIQUE_VIOLATION` before this function is asked
 * ({@link declaredEnvelopeForThrow}, "One wire spelling"); this rule does not
 * move a code itself.
 *
 * ## Where they land
 *
 * In `details`, the wrapped envelope's declared context slot
 * (`ApiErrorSchema.details`). That is where `@objectstack/client` reads a
 * wrapped body's context from (`errorBody.error.details`), and so where
 * objectui's `normaliseClientError` finds them. The REST door's flat body has
 * no envelope, so it carries them at the top level, beside its `code`. A
 * validation failure's `fields` is the one key both halves state, and it is
 * the same array (`validationFailureDetails` and the arm read it alike).
 *
 * ## What this function cannot add: the ROUTE's object
 *
 * Several arms add `object` only from the object the ROUTE named
 * (`DELETE_RESTRICTED`, `CONCURRENT_UPDATE`, `METADATA_CONFLICT`). This
 * function has no route, so the arm is asked without one, and those answers
 * carry no `object`; the caller named that object in its own URL. ⛔ It is not
 * substituted from the error's own `object`: a cascade's restrict names the
 * child it was deleting, not the object the route addressed, so that would be
 * a different answer from the REST door's. Arms that take the error's own
 * `object` (`INVALID_FIELD`, `OBJECT_NOT_FOUND`, the 403 access arms) carry it
 * here as they do there.
 *
 * ⚠️ Row data rides here only because its producer reads it as the caller.
 * `CONCURRENT_UPDATE`'s `currentRecord` is a row: on a version mismatch the
 * protocol re-reads it under the caller's own `context`, so every row- and
 * field-level rule of the read door applies (#23586, PR #23628). A row the
 * caller cannot read answers `404 RECORD_NOT_FOUND` with neither field, and a
 * readable row's `currentRecord` is that field-masked read, which these doors
 * forward as the REST door does. It was held here until that landed, while
 * the record was the row the existence probe (`probeRecord`) reads with a
 * system context. Every other field an arm carries today is a version token,
 * an API name, the caller's own input, or a count the producer has already
 * narrowed to what the caller may read (`dependentCountIsDisclosable` in
 * `@objectstack/objectql`). An arm that grows a field read with a system
 * context must be held here by name until its producer reads it as the caller.
 */
function declaredArmContext(
    thrown: unknown,
    resolved: { status: number; code: string },
): Record<string, unknown> | undefined {
    const arm = structuredCodeAnswer(thrown);
    if (arm === undefined || arm.status !== resolved.status || arm.body.code !== resolved.code) {
        return undefined;
    }
    const context = Object.fromEntries(
        Object.entries(arm.body).filter(([key]) => key !== 'error' && key !== 'code'),
    );
    return Object.keys(context).length > 0 ? context : undefined;
}

/**
 * The matched route's path parameters, or `{}` when there is no matched route.
 *
 * `c.req.param()` reads the router's match result, and in the `notFound` hook
 * there ISN'T one — Hono throws `Cannot read properties of undefined` rather
 * than returning empty (verified against hono 4.12, `HonoRequest.param` →
 * `#getAllDecodedParams`). The fallback seam (#5090) runs handlers in exactly
 * that context, so the read is guarded here rather than at one call site: an
 * unmatched request HAS no path params, which is `{}`, not a crash.
 */
function readRouteParams(c: any): Record<string, string> {
    try {
        return c?.req?.param?.() ?? {};
    } catch {
        return {};
    }
}

/**
 * The request's query parameters, with a REPEATED key surfacing as an array
 * and a single-valued key as a plain string (#6878, route 2).
 *
 * `c.req.query()` — what both construction sites used before — returns only the
 * FIRST value per key, so `?version=1.0.0&version=2.0.0` reached a handler as
 * `'1.0.0'` and the ambiguity was gone before anyone could refuse it. The
 * reference `NodeHttpServer` in `packages/qa/http-conformance` never collapsed:
 * it reads `url.searchParams.getAll(key)` and keeps the array. One request
 * therefore had two answers depending on which server booted, which is what
 * #6878 measured and what the cli-lane seat ruled (2026-08-10) to resolve in
 * this direction — the handler must be able to SEE the ambiguity in order to
 * reject it, per the `readSingleQueryValue` direction commit 293476148 landed.
 *
 * ⚠️ The normalisation is NOT optional. `c.req.queries()` returns an array for
 * EVERY key, single-valued ones included (measured on hono@4.12.x:
 * `{ version: ['1.0.0','2.0.0'], single: ['9'] }`), so a bare swap would have
 * silently turned every existing single-value read point on this adapter into
 * an array. PR #6941 left a control case in
 * `packages/qa/http-conformance/src/query-multiplicity.conformance.test.ts`
 * that fails on exactly that mistake — keep it green.
 *
 * Built with `Object.fromEntries` rather than dynamic property writes
 * (`obj[key] = …`): the keys come straight off the wire, and `?__proto__=…`
 * through a dynamic write is remote property injection. `fromEntries` creates
 * own data properties only. Same reasoning, same shape, as the reference
 * adapter's query block.
 */
function readQuery(c: any): Record<string, string | string[]> {
    const all: Record<string, string[]> = c.req.queries() ?? {};
    return Object.fromEntries(
        Object.entries(all).map(([key, values]) => [
            key,
            values.length > 1 ? values : values[0],
        ]),
    ) as Record<string, string | string[]>;
}

/**
 * The longest {@link HonoHttpServer.close} waits, once the drain window has
 * ended, for the refusals it just wrote to reach their sockets before it
 * force-closes every connection left. A refusal is a few hundred bytes and
 * normally closes its connection within milliseconds; this only bounds a
 * connection that does not.
 */
const DRAIN_REFUSAL_FLUSH_MS = 1_000;

/**
 * The answer for a request whose body was still arriving when the drain
 * window ended: `503 SERVICE_UNAVAILABLE` in the ADR-0112 envelope, with
 * `Connection: close`. The app never had the whole body, so it did not act
 * on the request, and the client may send it again.
 */
function drainWindowRefusal(): Response {
    const body = JSON.stringify({
        success: false,
        error: {
            code: HttpStatusErrorCodeMap[503],
            message: 'The server is shutting down and the request body did not finish arriving before it stopped. The request was not processed; send it again.',
        },
    });
    return new Response(body, {
        status: 503,
        headers: { 'content-type': 'application/json; charset=UTF-8', connection: 'close' },
    });
}

/** Whether an answer is an event stream, which stays open until its client leaves. */
function isEventStream(response: Response): boolean {
    return (response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/event-stream');
}

/**
 * Hono Implementation of IHttpServer
 */
export class HonoHttpServer implements IHttpServer {
    private app: Hono;
    private server: any;
    private listeningPort: number | undefined;
    /**
     * Set while {@link close} drains. Every response written from then on
     * closes its connection when it ends instead of keeping it alive — see
     * {@link trackForDrain}.
     */
    private draining = false;
    /**
     * The responses each open connection still owes, so {@link close} can reach
     * the in-flight ones. Keyed by connection and dropped when the connection
     * closes, so a response that will never be written (one pipelined behind
     * another on a connection that died) is not held past its connection.
     */
    private inFlightResponses = new Map<Socket, OwedResponses>();
    /**
     * Node's idle-connection sweep, held back because a response was still
     * flushing when it was asked for. {@link trackForDrain} runs it once none
     * is — see {@link closeIdleConnectionsOnceFlushed}.
     */
    private deferredIdleSweep: (() => void) | undefined;
    /**
     * For each request whose answer the app has not produced yet: settle that
     * answer as {@link drainWindowRefusal} instead. {@link close} calls it when
     * the drain window ends on a request whose body is still arriving. Keyed
     * by the response the answer is written to, and set and dropped by
     * {@link answerRequest}.
     */
    private windowRefusals = new WeakMap<object, () => void>();
    /**
     * The app's answer for each response it is being written to, noted by
     * {@link answerRequest}. {@link close} reads it when the drain begins, to
     * release an event stream: such a stream does not end on its own. Read
     * only then, after the answer has been written: reading a `Response`'s
     * headers changes how the Node listener writes them.
     */
    private answers = new WeakMap<object, Response>();
    /**
     * Every `(method, pattern)` pair registered through this server, kept so
     * the `notFound` handler can answer "the path exists but the method is
     * wrong" with a `405` + `Allow` instead of an opaque `404`. Populated by
     * the verb methods below; static/SPA catch-alls registered straight on the
     * raw Hono app are intentionally NOT tracked, so they never produce a 405.
     */
    private registeredRoutes: Array<{ method: string; pattern: string }> = [];
    /** Registered {@link Middleware}s, in registration order. See `use()`. */
    private middlewares: Array<{ path?: string; handler: Middleware }> = [];
    /** Whether the Hono middleware that runs {@link middlewares} is mounted. */
    private middlewareSeamInstalled = false;
    /**
     * Local idempotence for {@link installHttpMetricsSeam}. The cross-caller
     * "at most one counter per server" latch lives in
     * `armHttpRequestCounter` (per-server, whoever arms); this flag only
     * short-circuits repeat calls on this adapter instance.
     */
    private httpMetricsSeamInstalled = false;
    /**
     * Registered {@link HttpResponseObserver}s, in registration order — read
     * per request by the observation seam, so a consumer may register at ANY
     * moment after boot (same design as {@link middlewares}). See
     * {@link afterResponse}.
     */
    private responseObservers: HttpResponseObserver[] = [];
    /** Whether the Hono middleware that delivers to {@link responseObservers} is mounted. */
    private responseObservationSeamInstalled = false;
    /**
     * Requests that reached the `notFound` sink — i.e. matched NO registered
     * route (Hono routes method mismatches there too). Marked in
     * {@link installNotFoundSeam}'s hook, read by the observation seam so
     * `routePattern` can carry the contract's reserved unmatched label:
     * `routePath(c)` cannot answer this itself — after `next()` it reports
     * the deepest EXECUTED handler, which for an unrouted request is one of
     * this adapter's own `use('*')` seams (measured: `/*`), a spelling
     * indistinguishable from a real static catch-all route. Keyed on the
     * fetch `Request` object (per request, GC-safe).
     */
    private unmatchedMarks = new WeakSet<object>();
    /**
     * Requests whose answer {@link runHandler} produced from `res.write()` — a
     * stream (SSE, the AI data stream, a streamed export). Read by the
     * compression seam, which never encodes one: an encoder holds bytes back
     * until it has enough to emit, so an encoded stream would arrive late.
     * Keyed on the fetch `Request` object, like {@link unmatchedMarks}.
     */
    private streamedRequests = new WeakSet<object>();
    /**
     * The session-read scope the {@link installMiddlewareSeam} chain ran in,
     * with the seam's position among the handlers Hono matched, for the route
     * that serves the same request ({@link sessionReadScopeForRoute}). Keyed
     * on the Hono context, the one object the seam and the route share; held
     * only while the seam is waiting on the route.
     */
    private seamSessionReads = new WeakMap<object, { handle: RequestSessionReadHandle; seamIndex: number }>();
    /**
     * The LAST-RESORT handler installed by {@link setFallbackHandler}, or
     * `undefined` when no consumer installed one. Exactly one — installing
     * again REPLACES, per the contract.
     */
    private fallbackHandler: RouteHandler | undefined;
    /** Whether the Hono `notFound` hook that runs {@link unmatchedResponse} is mounted. */
    private notFoundSeamInstalled = false;
    /**
     * Where {@link reportHandlerFailure} writes. See {@link setLogger} for why
     * the default is a REAL logger and not a no-op.
     */
    private logger: Logger = createLogger({ name: 'hono' });
    /**
     * The request-body limit (`./body-limit.ts`): the default or
     * `OS_HTTP_MAX_BODY_BYTES` at construction, replaced by
     * {@link setMaxRequestBodyBytes}. Read per request.
     */
    private maxRequestBodyBytes: number = resolveMaxRequestBodyBytes();
    /**
     * How long a connection is kept (`./connection-timeouts.ts`): the defaults
     * or the environment at construction, replaced by
     * {@link setConnectionTimeouts}. Read when the listener is bound.
     */
    private connectionTimeouts: ConnectionTimeouts = resolveConnectionTimeouts();
    /** The reach of the credentialed-answer lane, fed by {@link addApiNamespace}. */
    private readonly credentialedAnswerReach: ApiNamespaceReach;
    /** The id of each request, and how ids are named and made (`./request-id.ts`). */
    private readonly requestIds: RequestIds;

    constructor(
        private port: number = 3000,
        private staticRoot?: string,
        /**
         * Max time (ms) to let in-flight requests drain on `close()` before
         * force-closing the remainder. Kept well under the kernel's 60s
         * `shutdownTimeout` so a slow request can't hang the whole shutdown.
         */
        private drainTimeoutMs: number = 10_000,
        /**
         * When present, {@link tryListen} binds a TLS listener instead of a
         * plain one (#16804). Fixed at construction because it decides what
         * the socket IS, not how a request is handled: every origin the boot
         * advertises is derived from the same answer one layer up, so a
         * mid-flight change would leave the process speaking one protocol and
         * advertising another.
         */
        private tls?: HttpsListenerMaterial,
    ) {
        this.app = new Hono();
        this.installErrorEnvelopeSeam();
        this.installResponseCompressionSeam();
        this.installSessionReadIsolationSeam();
        // Ahead of every gate and route, so a refusal carries the id too.
        this.requestIds = installRequestId(this.app);
        // Inside the compression seam, ahead of every other middleware and
        // route, so every reader of a request body reads through the limit.
        installRequestBodyLimit(this.app, () => this.maxRequestBodyBytes);
        // Every `/api/` answer tells search engines not to index it
        // (`./api-noindex.ts`). Installed here, before any route exists, so
        // raw-app mounts, the dispatcher and the not-found sink all pass
        // through it.
        installApiNoindex(this.app);
        // An API answer to a credentialed request is private to the caller:
        // `Cache-Control: private, no-store` and `Vary` on the credential
        // (`./credentialed-answer-cache.ts`). Installed beside the noindex
        // lane; it covers `/api` and every mount point
        // {@link addApiNamespace} is told about.
        this.credentialedAnswerReach = installCredentialedAnswerCache(this.app);
    }

    /**
     * Tell the credentialed-answer lane (`./credentialed-answer-cache.ts`)
     * about an API mount point outside `/api` (a moved REST base, dispatcher
     * prefix or auth base), so an answer under it to a credentialed request
     * is private to the caller too. `HonoServerPlugin` calls it with the bases
     * it is configured with; a host serving a bare `HonoHttpServer` calls it
     * for the bases it mounts.
     */
    addApiNamespace(prefix: string): void {
        this.credentialedAnswerReach.add(prefix);
    }

    /** `IHttpServer.configureRequestId`: the id's header name and generator, for every route. */
    configureRequestId(options: RequestIdOptions): void {
        if (!this.requestIds.configure(options)) {
            this.logger.warn('The configured request id header is not a valid header name; X-Request-Id is used instead', { header: options.header });
        }
    }

    /**
     * Set the request-body limit, in bytes (`./body-limit.ts`): a body over it
     * is not read past it and is answered `413 PAYLOAD_TOO_LARGE`. A value that
     * is not a positive whole number throws. Upload doors that read
     * `rawBody()` keep their own bound.
     */
    setMaxRequestBodyBytes(bytes: number): void {
        this.maxRequestBodyBytes = assertMaxRequestBodyBytes(bytes, 'maxRequestBodyBytes');
    }

    /** The request-body limit this server answers under, in bytes. */
    getMaxRequestBodyBytes(): number {
        return this.maxRequestBodyBytes;
    }

    /**
     * Set how long an idle connection is kept open and how long a request's
     * headers may take (`./connection-timeouts.ts`), before {@link listen}. A
     * value left out keeps its environment variable or default. One that is
     * not a whole number of milliseconds in range throws.
     */
    setConnectionTimeouts(options: ConnectionTimeoutOptions): void {
        this.connectionTimeouts = resolveConnectionTimeouts(options);
    }

    /**
     * Response compression, on by default (`./response-compression.ts` holds
     * every rule). Installed from the constructor, before any other `use()`,
     * so it is the OUTERMOST middleware: it sees the final answer of every
     * route, raw-app mounts and static files included, after every inner
     * middleware has set its headers.
     */
    private installResponseCompressionSeam(): void {
        this.app.use('*', async (c, next) => {
            await next();
            await compressResponse(c, { streamed: this.streamedRequests.has(c.req.raw) });
        });
    }

    /**
     * Start every request outside any session-read scope (`@objectstack/core`
     * `withoutRequestSessionRead`). Installed from the constructor, ahead of
     * every middleware but the compression seam (which reads no session), so a
     * request this server serves in process from inside another never reaches
     * the outer request's session reads.
     *
     * The scopes themselves are opened where the reads they share are made:
     * the {@link installMiddlewareSeam} chain runs in one (the inbound rate
     * limiter reads the caller there), and a route registered through this
     * class runs in that same scope or a fresh one
     * ({@link sessionReadScopeForRoute}). Why a scope and not the request
     * object: the seam and the route each get a request object of their own,
     * built from the same request, so nothing held on either could carry the
     * limiter's read to the route.
     *
     * The request's grant rows (`withRequestGrantRows`) are opened here for the
     * whole request, every route included: who reads them, and behind which
     * door, does not change them.
     */
    private installSessionReadIsolationSeam(): void {
        this.app.use('*', (_c, next) => withoutRequestSessionRead(() => withRequestGrantRows(() => next())));
    }

    /**
     * Run a registered route's handler in the session-read scope it may share:
     * the scope the {@link installMiddlewareSeam} chain ran in, when the chain
     * ran one and {@link seamReadsReachRoute} admits it, or a fresh one. Either
     * way the route's own readers (the identity step, REST's gate) share their
     * reads; only the first lets the route reuse the limiter's.
     */
    private sessionReadScopeForRoute<T>(c: any, fn: () => Promise<T>): Promise<T> {
        const seam = this.seamSessionReads.get(c);
        return seam && seamReadsReachRoute(c, seam.seamIndex) ? seam.handle.run(fn) : withRequestSessionRead(fn);
    }

    /** The scheme this server binds — derived from {@link tls}, settable nowhere else. */
    getProtocol(): 'http' | 'https' {
        return this.tls ? 'https' : 'http';
    }

    // internal helper to convert standard handler to Hono handler
    private wrap(handler: RouteHandler) {
        return async (c: any) => {
            // `renderDeclaredEnvelope` is the #16545 opt-in, and it is opt-IN
            // rather than the default because the OTHER caller of `runHandler`
            // — the `notFound` seam — must keep answering `Fallback handler
            // failed`: a fallback that threw is a broken consumer, not a
            // refusal the consumer declared. The ruling names direct-mount
            // ROUTES, which is exactly this call site.
            const { response } = await this.sessionReadScopeForRoute(c, () => this.runHandler(c, handler, {
                renderDeclaredEnvelope: true,
            }));
            // Unchanged, and pinned byte-for-byte: a throw that declared no
            // ADR-0112 envelope, and a handler that simply wrote nothing, both
            // still answer 500 with no cause in the body.
            return response ?? c.json(
                {
                    success: false,
                    error: { code: 'INTERNAL_ERROR', message: 'No response from handler' },
                },
                500,
            );
        };
    }

    /**
     * Run ONE {@link RouteHandler} against a Hono context and report what it
     * produced: a `Response` when it answered (buffered or streamed), `null`
     * when it wrote nothing, plus whether it threw.
     *
     * ## Why this is its own method (#5090)
     *
     * Two call sites now drive a `RouteHandler`: {@link wrap} (a registered
     * route) and the `notFound` seam ({@link installNotFoundSeam}, for the
     * handler installed by {@link setFallbackHandler}). The contract on
     * `IHttpServer.setFallbackHandler` promises the fallback a FULLY POPULATED
     * `IHttpRequest` — `req.body` included, parsed by content-type exactly as a
     * route handler gets it — and the only way to promise that credibly is for
     * both paths to build the request with the same code. A second, parallel
     * request-builder for the fallback is how the two would drift into
     * disagreeing about, say, `application/octet-stream`.
     *
     * The two callers differ only in what they make of "wrote nothing":
     * a route handler that answers nothing is a bug (500), while a FALLBACK
     * that answers nothing is the documented way to say "not mine" and leaves
     * the adapter's standard unmatched answer in place.
     */
    private async runHandler(
        c: any,
        handler: RouteHandler,
        opts: {
            /**
             * Render an escaped throw that carries a declared ADR-0112 status
             * and a registered code as THAT envelope (#16545). Off by default
             * — see {@link declaredEnvelopeForThrow} for the rule and
             * {@link wrap} for why only the route caller opts in.
             */
            renderDeclaredEnvelope?: boolean;
        } = {},
    ): Promise<{ response: Response | null; failed: boolean }> {
        // Ambient per-request timing collector — present only when the
        // Server-Timing / perf-tuning middleware established one for this
        // request. All marks below are no-ops otherwise (zero overhead).
        const _perf = currentPerfTiming();
        const _endParse = _perf?.start('parse', 'Body parse');

        // [#23914] Parsed by the declared content type, or a refusal, never an
        // invented `{}`. `readRequestBody` (`./request-body.ts`) says what each
        // media type answers and why the refusal waits for `req.body` to be read.
        let bodyReading: RequestBodyReading = await readRequestBody(c);
        let refusedBodyRead: RequestBodyRefusal | RequestBodyTooLarge | undefined;
        let rawBodyRead: Promise<Buffer> | undefined;
        /** Set once a `rawBody({ maxBytes })` read was refused past the door's own bound. */
        let refusedRawBodyRead: RawBodyTooLarge | undefined;

        _endParse?.();

        // `host` backfilled from the URL, as the middleware seam reads it too.
        const rawHeaders = readRequestHeaders(c);

        const req = {
            params: readRouteParams(c),
            query: readQuery(c),
            /**
             * [#23914] An accessor rather than a value: reading a body this
             * adapter could not parse throws the refusal, which stops the
             * handler before it acts on the request, and is answered below
             * whatever the handler made of the throw. A route that reads
             * `rawBody()` instead never reaches it. Writable as before.
             */
            get body(): any {
                if (bodyReading.refusal) {
                    refusedBodyRead = bodyReading.refusal;
                    throw bodyReading.refusal;
                }
                return bodyReading.body;
            },
            set body(value: any) {
                bodyReading = { body: value };
            },
            headers: rawHeaders,
            method: c.req.method,
            path: c.req.path,
            /**
             * A byte door's read: the ORIGINAL body, unbounded by the
             * request-body limit, because the door bounds it by its own
             * (`./body-limit.ts`). Hono's body cache once a pre-read of a body
             * within the limit went through it.
             *
             * The door states its bound as `maxBytes`, and it is held whether
             * or not a length is declared: a declared length over it is
             * refused unread, a body with no declared length is refused once
             * it passes the bound, read no further (`RawBodyTooLarge`). A
             * refusal the door lets escape is answered 413 below.
             *
             * A route that read `body`, was refused it for size, and then
             * reads `rawBody()` is a door taking over the read under its own
             * bound (an upload door's form larger than the request-body
             * limit), so that refusal no longer stands as the answer. Every
             * other refusal still does.
             */
            rawBody: (options?: { maxBytes?: number }) => {
                const maxBytes = rawBodyMaxBytes(options);
                if (refusedBodyRead instanceof RequestBodyTooLarge) refusedBodyRead = undefined;
                // Repeatable: a later call answers the bytes the first read,
                // judged against its own bound, or the first call's refusal.
                rawBodyRead ??= (async () => {
                    const declared = declaredLength(c.req.raw);
                    if (maxBytes !== undefined && declared !== undefined && declared > maxBytes) {
                        throw new RawBodyTooLarge(maxBytes);
                    }
                    const original = requestBodyGuardOf(c)?.readOriginal(maxBytes);
                    if (original) {
                        const bytes = await original;
                        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                    }
                    // Already read by a pre-read within the request-body
                    // limit (Hono's body cache), so judged once read.
                    return Buffer.from(await c.req.arrayBuffer());
                })();
                return rawBodyRead.then(
                    (bytes) => {
                        if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
                            refusedRawBodyRead = new RawBodyTooLarge(maxBytes);
                            throw refusedRawBodyRead;
                        }
                        return bytes;
                    },
                    (err: unknown) => {
                        if (err instanceof RawBodyTooLarge) refusedRawBodyRead = err;
                        throw err;
                    },
                );
            },
            /**
             * The transport's own peer address (`IHttpRequest.remoteAddress`)
             * — the unforgeable half of caller identification, never a
             * header. The middleware seam has always populated it; handlers
             * did not, so the one contract had two shapes depending on which
             * seam you entered through. Filled here (#5090) so every
             * `IHttpRequest` this adapter builds carries the same members,
             * which is what lets `setFallbackHandler`'s contract promise a
             * FULLY populated request without qualification. `undefined` on
             * a runtime that exposes no socket — consumers must degrade
             * deliberately, never substitute a header.
             */
            remoteAddress: readRemoteAddress(c),
            requestId: this.requestIds.of(c),
        };

        let capturedResponse: any;
        let streamController: ReadableStreamDefaultController | null = null;
        let streamEncoder: TextEncoder | null = null;
        let streamHeaders: Record<string, string> = {};
        let isStreaming = false;
        let streamClosed = false;

        // The unused stream is always created (see below) and may be closed
        // from two places — `res.end()` and the post-handler cleanup — so
        // guard against the double-close that crashes the event loop with
        // `ERR_INVALID_STATE: Controller is already closed`.
        const closeStream = () => {
            if (streamController && !streamClosed) {
                streamClosed = true;
                try { streamController.close(); } catch { /* already closed */ }
            }
        };

        const res = {
            json: (data: any) => {
                // `serialize` Server-Timing span — JSON-encoding the body is
                // the one adapter-owned cost between "handler done" and
                // "bytes on the wire". No-op when perf-tuning is off.
                const endSerialize = _perf?.start('serialize', 'Response serialize');
                capturedResponse = c.json(data);
                endSerialize?.();
            },
            send: (data: string | Uint8Array | ArrayBuffer | Buffer) => {
                if (data instanceof Uint8Array || data instanceof ArrayBuffer || (typeof Buffer !== 'undefined' && Buffer.isBuffer?.(data))) {
                    const body = data instanceof ArrayBuffer ? data : (data as Uint8Array).buffer.slice((data as Uint8Array).byteOffset, (data as Uint8Array).byteOffset + (data as Uint8Array).byteLength);
                    capturedResponse = c.body(body as ArrayBuffer);
                } else {
                    capturedResponse = c.html(data as string);
                }
            },
            status: (code: number) => { c.status(code); return res; },
            header: (name: string, value: string | string[]) => {
                // [#27506] An array is one header line per element — the
                // contract's own signature (`IHttpResponse.header`), and the
                // only correct spelling for `Set-Cookie`: the Fetch `Headers`
                // comma-join a repeated `set` would produce is parsed by a
                // browser as ONE cookie whose attributes carry the rest.
                if (Array.isArray(value)) {
                    for (const v of value) c.header(name, v, { append: true });
                    streamHeaders[name] = value.join(', ');
                } else {
                    c.header(name, value);
                    streamHeaders[name] = value;
                }
                return res;
            },
            write: (chunk: string | Uint8Array) => {
                isStreaming = true;
                if (streamController && streamEncoder) {
                    const data = typeof chunk === 'string' ? streamEncoder.encode(chunk) : chunk;
                    streamController.enqueue(data);
                }
            },
            end: () => {
                // Body-less response (e.g. 204 No Content) honoring any
                // status already set via `res.status()`. A null body avoids
                // the undici "Invalid response status code 204" thrown when
                // an empty *string* body is paired with a null-body status.
                if (!isStreaming && capturedResponse === undefined) {
                    capturedResponse = c.body(null);
                }
                closeStream();
            },
        };

        // Create a streaming response wrapper — if handler calls res.write(),
        // we return a ReadableStream; otherwise fall back to capturedResponse.
        const streamPromise = new Promise<{ response: Response | null; failed: boolean; thrown?: unknown }>((resolve) => {
            const stream = new ReadableStream({
                start(controller) {
                    streamController = controller;
                    streamEncoder = new TextEncoder();
                },
            });

            // Run the handler; once it's done, check if streaming was used.
            //
            // `Promise.try`-shaped on purpose: invoking the handler inside
            // this executor means a SYNCHRONOUS throw would reject the
            // promise instead of resolving it, while an async rejection
            // lands in `.catch` below — the same failure reported two
            // different ways depending on whether the handler happened to
            // be `async`. That asymmetry was survivable while the only
            // consumer was `wrap` (both ended as a 500, with different
            // bodies); it is not survivable for the `notFound` seam, whose
            // hook MUST return a Response — Hono answers a rejected
            // notFound with its own opaque error page, so a throwing
            // fallback could neither be reported nor declined (#5090).
            const _endHandler = _perf?.start('handler', 'Route handler');
            const done = (async () => handler(req as any, res as any))();
            done.then(() => {
                _endHandler?.();
                if (isStreaming) {
                    this.streamedRequests.add(c.req.raw);
                    resolve({
                        response: new Response(stream, {
                            status: 200,
                            headers: streamHeaders,
                        }),
                        failed: false,
                    });
                } else {
                    // Not streaming — close the unused stream and return null
                    closeStream();
                    resolve({ response: null, failed: false });
                }
            }).catch((err) => {
                _endHandler?.();
                closeStream();
                // [#16545] The throw is CARRIED OUT rather than reported here.
                // Reporting moved below so the diagnosis can name the answer
                // that was actually sent: since this seam may now render a
                // declared envelope, a line hard-coding "answered 500 with no
                // cause" would be false for exactly the requests the render
                // exists to fix. Still reported exactly once per escaped
                // throw, and still the ONLY place it is reported (#5848).
                resolve({ response: null, failed: true, thrown: err });
            });
        });

        const outcome = await streamPromise;

        // [#23914] The handler read a body this adapter refused. Its answer,
        // whatever it is, was built on a body the request never had: a catch
        // arm's 500, a classification's own dialect, or nothing. The refusal
        // is the answer, and it is not this handler's failure to report.
        if (refusedBodyRead) {
            const envelope = requestBodyTooLargeAnswer(refusedBodyRead) ?? declaredEnvelopeForThrow(refusedBodyRead);
            if (envelope) {
                closeStream();
                return { response: c.json(envelope.body, envelope.status), failed: false };
            }
        }

        // A handler that WROTE and then threw keeps what it wrote — unchanged,
        // and the reason the render decision is taken here rather than in the
        // `catch`: `capturedResponse` is not visible from inside the executor's
        // rejection path, so deciding there would have let a declared envelope
        // overwrite a response the handler had already produced.
        let response = outcome.response ?? capturedResponse ?? null;
        let rendered: { status: number; code: unknown } | undefined;

        // A door whose `rawBody({ maxBytes })` read was refused and that
        // answered nothing itself: the refusal is the caller's 413, not this
        // handler's failure to report. A door that answered keeps its answer.
        if (response === null && refusedRawBodyRead) {
            const envelope = requestBodyTooLargeAnswer(refusedRawBodyRead)!;
            closeStream();
            return { response: c.json(envelope.body, envelope.status), failed: false };
        }

        if (outcome.failed && response === null && opts.renderDeclaredEnvelope) {
            const envelope = declaredEnvelopeForThrow(outcome.thrown);
            if (envelope) {
                applyRetryAfter(c, envelope.body);
                response = c.json(envelope.body, envelope.status);
                rendered = { status: envelope.status, code: envelope.body.error.code };
            }
        }

        if (outcome.failed) {
            this.reportHandlerFailure(c, outcome.thrown, rendered,
                rendered === undefined ? (response as Response | null)?.status : undefined);
        }

        return { response, failed: outcome.failed };
    }

    /**
     * Point this adapter's diagnostics at the host's logger. Called by
     * `HonoServerPlugin.init()` with `ctx.logger`; a host that embeds
     * `HonoHttpServer` directly (cloud's serverless entrypoints, tests) may
     * call it itself, at any time.
     *
     * ## Why the default is a real logger, not a no-op (#5848)
     *
     * The failure this reports is one nobody can see any other way: a throw
     * that escapes a route handler produces a 500 carrying no cause, so a
     * silent default reproduces exactly the bug — bare 5xx, zero log — for
     * every host that forgets to wire this. That is not hypothetical: the
     * production report behind #5848 came from a control plane built on the
     * BARE adapter, i.e. the path that never sees `ctx.logger`, and its only
     * remedy was to re-wrap every route in its own try/catch (cloud#1144) —
     * paying off this seam's debt one route at a time, which is the tax
     * #4264 already described and did not remove.
     *
     * So the default is `createLogger()`: level `info` (an `error` always
     * passes), secrets redacted by field name, and `message`/`stack` lifted
     * out of the `Error` slot by name. Wiring a host logger REPLACES it;
     * silencing is a deliberate act (pass a `NoopLogger`), never the default.
     */
    setLogger(logger: Logger): void {
        this.logger = logger;
    }

    /**
     * Report a throw that escaped a {@link RouteHandler} — the diagnostic exit
     * that did not exist before #5848.
     *
     * Deliberately at `error`, not `warn`: per AGENTS.md "Degradation log
     * levels", the third legal answer — "the failure was handed to the CALLER"
     * — does NOT apply here. What the caller gets is a bare 500 whose body
     * names no cause, no code and no message; they were told that something
     * broke, not what, and nothing downstream can reconstruct it. Nor is this
     * a validation path that could fire once per malformed keystroke: an
     * unhandled throw out of a handler is a server-side defect, and one
     * `error` per occurrence is the correct volume.
     *
     * Method and path only. The request body is NOT logged — it is the most
     * likely place for credentials and PII to sit, and `message` + `stack`
     * already locate the failure in the code.
     */
    private reportHandlerFailure(
        c: any,
        thrown: unknown,
        /**
         * [#16545] What the caller actually answered, when the throw carried a
         * declared ADR-0112 envelope and this seam rendered it. Absent for
         * every throw that took the unchanged bare-500 arm.
         *
         * The log line branches on it because the old sentence is a factual
         * CLAIM about the response — "answered 500 with no cause in the body"
         * — and it stops being true for precisely the requests this card
         * repairs. An operator reading `503 SERVICE_UNAVAILABLE` on the wire
         * beside a log line insisting the caller got an opaque 500 would be
         * debugging the seam instead of the outage.
         */
        rendered?: { status: number; code: unknown },
        /**
         * [#45725] The status of the answer the handler had captured before it
         * threw. An export whose read fails after rows were written ends so on
         * purpose: its envelope is the answer, and the rows are dropped.
         */
        captured?: number,
    ): void {
        try {
            const method = typeof c?.req?.method === 'string' ? c.req.method : undefined;
            const path = typeof c?.req?.path === 'string' ? c.req.path : undefined;
            // Still `error`, in BOTH arms. A rendered envelope makes the answer
            // honest; it does not make the escape intentional — a handler that
            // throws its refusal past its own `catch` is still a server-side
            // defect, and the AGENTS.md "handed to the CALLER" exemption does
            // not apply to a throw nobody caught.
            this.logger.error(
                rendered
                    ? '[hono] route handler threw — request answered with the throw\'s declared ADR-0112 envelope'
                    : captured !== undefined
                        ? '[hono] route handler threw — request answered with what the handler had set'
                        : '[hono] route handler threw — request answered 500 with no cause in the body',
                toLoggableError(thrown),
                rendered
                    ? { method, path, status: rendered.status, code: rendered.code }
                    : { method, path, ...(captured !== undefined ? { status: captured } : {}) },
            );
        } catch {
            // Reporting the failure must never become a second failure: a
            // host logger that throws (or a partial one missing `error`)
            // would otherwise reject `runHandler`'s own promise and turn a
            // clean 500 into Hono's opaque error page.
        }
    }

    /**
     * Report a throw that escaped to the TRANSPORT seam — the diagnostic exit
     * for the population {@link reportHandlerFailure} cannot see.
     *
     * Two reporters, DISJOINT populations: `wrap()` catches everything a
     * {@link RouteHandler} throws and reports it there, so nothing reaching
     * this method has been reported already and nothing it reports will be
     * reported again. Hono's default handler wrote these to `console.error`;
     * routing them through the host logger is what puts a raw-mount failure in
     * the same stream as every other one.
     *
     * `error`, not `warn`, for the reason {@link reportHandlerFailure} states:
     * an unhandled throw out of a handler is a server-side defect, and the
     * AGENTS.md "handed to the CALLER" exemption does not apply to a throw
     * nobody caught. Method and path only — never the body.
     */
    private reportTransportEscape(
        c: any,
        thrown: unknown,
        rendered?: { status: number; code: unknown },
    ): void {
        try {
            const method = typeof c?.req?.method === 'string' ? c.req.method : undefined;
            const path = typeof c?.req?.path === 'string' ? c.req.path : undefined;
            this.logger.error(
                rendered
                    ? '[hono] a throw escaped to the transport — request answered with the throw\'s declared ADR-0112 envelope'
                    : '[hono] a throw escaped to the transport — request answered 500 INTERNAL_ERROR with no cause in the body',
                toLoggableError(thrown),
                rendered
                    ? { method, path, status: rendered.status, code: rendered.code }
                    : { method, path },
            );
        } catch {
            // Same discipline as {@link reportHandlerFailure}: a host logger
            // that throws would otherwise reject the error seam itself and
            // hand the caller Hono's opaque page — precisely the answer this
            // seam exists to remove.
        }
    }

    /**
     * Answer a throw that escaped to the TRANSPORT with the declared ADR-0112
     * envelope — the seam a route mounted through {@link getRawApp} funnels
     * through (#17411).
     *
     * ## The door this closes
     *
     * {@link wrap} catches everything a {@link RouteHandler} throws, so every
     * route registered through {@link get} / {@link post} / … already answers
     * the declared envelope (#16545). A route mounted on the framework handle
     * passes through NEITHER `wrap()` nor any registrar wrapper, so its
     * escaped throw reached Hono's own default handler — measured on
     * `7d350a46`, one `HonoHttpServer`, the raw pair mounted the way
     * `marketplace-install-local-plugin.ts` mounts:
     *
     * ```
     * /raw/envelope   -> 500 text/plain; charset=UTF-8   Internal Server Error
     * /raw/plain      -> 500 text/plain; charset=UTF-8   Internal Server Error
     * ```
     *
     * Byte-identical: a throw that DECLARED `503` / `SERVICE_UNAVAILABLE` and
     * a bare driver error answered the same thing, so the transport discarded
     * the producer's own declaration — the half of the defect that is
     * invisible from the producer's side, which is where anyone would look.
     *
     * ## Why the transport, and why this does not close the escape hatch
     *
     * {@link getRawApp}'s exemption is scoped to framework-native MOUNTING and
     * to route introspection, never to the wire shape of a refusal. The
     * contract says raw-handle mounts are "outside this table by construction
     * … this answers 'what routes did I register', not 'what paths might
     * respond'" ({@link IHttpServer.getMountedRoutes}), and the same contract
     * requires the unmatched answer to carry "the shared not-found error body
     * (the `errors.zod` envelope), never an adapter-native error page". An
     * error seam on the handle leaves the hatch fully intact: consumers still
     * mount natively, still stay outside `getMountedRoutes()`, still need no
     * adapter verb. It is the reasoning {@link installHttpMetricsSeam}'s
     * seam already rests on (#9650) — the transport is the one layer every
     * inbound request converges on, whatever registered the handler.
     *
     * ## ONE rule, not a second one
     *
     * The render is {@link declaredEnvelopeForThrow}, the same gate `wrap()`
     * opted into, so `/raw/*` and a direct-mount route answer the same shape
     * for the same throw — the `ValidationError`-shape-as-declaration limb
     * included. The fallback arm is the ADR-0112 `INTERNAL_ERROR` body
     * carrying {@link INTERNAL_ERROR_MESSAGE}: a non-envelope throw still
     * answers 500 with NO cause in the body, #16545's pinned invariant.
     *
     * ⛔ It deliberately does NOT copy `wrap()`'s literal `"No response from
     * handler"`. That sentence describes a handler that wrote nothing — a
     * state this seam never observes, because a Hono handler that returns
     * nothing is Hono's own error, not ours. Copying it would put a false
     * diagnosis on the wire; the `code` and the `status`, which are what a
     * client branches on, agree with `wrap()` exactly.
     *
     * ## Hono's own declared-`Response` limb is preserved
     *
     * Hono's default handler honours a thrown value carrying its own
     * `Response` (`HTTPException`) before falling back to
     * `text('Internal Server Error', 500)`, and that limb is kept verbatim: an
     * `HTTPException` is a framework-native refusal the producer DECLARED, and
     * overriding it would be this card's own defect with the roles reversed.
     * Measured at `7d350a46`: zero `HTTPException` producers anywhere in
     * `packages/`, so this preserves behaviour rather than adding any.
     *
     * ## Installed from the constructor, and overridable on purpose
     *
     * Once, unconditionally, so a bare `HonoHttpServer` (cloud's serverless
     * entrypoints, tests) gets it without wiring — the same reason
     * {@link setLogger}'s default is a real logger. A consumer that calls
     * `getRawApp().onError(...)` itself replaces it, which is the escape hatch
     * working as designed.
     */
    private installErrorEnvelopeSeam(): void {
        this.app.onError((err: Error, c: any) => {
            // A read the request-body limit refused (`./body-limit.ts`) is the
            // request's answer, and no transport escape to report.
            const guard = requestBodyGuardOf(c);
            if (guard?.tripped()) {
                const tooLarge = requestBodyTooLargeEnvelope(guard.limit);
                return c.json(tooLarge.body, tooLarge.status);
            }

            // Hono's own precedence, unchanged — see the docblock.
            if (err !== null && typeof err === 'object' && 'getResponse' in err) {
                const declared = (err as unknown as { getResponse(): Response }).getResponse();
                return c.newResponse(declared.body, declared);
            }

            const envelope = declaredEnvelopeForThrow(err);
            this.reportTransportEscape(
                c,
                err,
                envelope ? { status: envelope.status, code: envelope.body.error.code } : undefined,
            );

            if (envelope) applyRetryAfter(c, envelope.body);
            return envelope
                ? c.json(envelope.body, envelope.status)
                : c.json(
                    {
                        success: false,
                        error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE },
                    },
                    500,
                );
        });
    }

    get(path: string, handler: RouteHandler) {
        this.registeredRoutes.push({ method: 'GET', pattern: path });
        this.app.get(path, this.wrap(handler));
    }
    post(path: string, handler: RouteHandler) {
        this.registeredRoutes.push({ method: 'POST', pattern: path });
        this.app.post(path, this.wrap(handler));
    }
    put(path: string, handler: RouteHandler) {
        this.registeredRoutes.push({ method: 'PUT', pattern: path });
        this.app.put(path, this.wrap(handler));
    }
    delete(path: string, handler: RouteHandler) {
        this.registeredRoutes.push({ method: 'DELETE', pattern: path });
        this.app.delete(path, this.wrap(handler));
    }
    patch(path: string, handler: RouteHandler) {
        this.registeredRoutes.push({ method: 'PATCH', pattern: path });
        this.app.patch(path, this.wrap(handler));
    }

    /**
     * The LIVE mount table — every `(method, pattern)` this server registered,
     * in registration order. See `IHttpServer.getMountedRoutes` for the
     * contract; the ordering guarantee is load-bearing and honoured here
     * because {@link registeredRoutes} is appended to inside the verb methods,
     * on the same call that reaches `this.app`.
     *
     * A COPY, not the live array: a consumer of an OBSERVATION must not be able
     * to edit the thing observed.
     */
    getMountedRoutes(): ReadonlyArray<{ method: string; pattern: string }> {
        return this.registeredRoutes.map((r) => ({ ...r }));
    }

    /**
     * Ask the LIVE Hono router which registered route actually answers a
     * concrete request — see `IHttpServer.resolveMountedRoute` for why
     * "is it in the table" is not the same question.
     *
     * Implemented against `app.router.match()`, i.e. the very router object
     * that serves production traffic, so the answer is Hono's own and cannot
     * drift from it. `match()` returns the matched handlers in the order Hono
     * would run them — middleware included — so this walks that list and takes
     * the first entry whose `RouterRoute` corresponds to a route THIS adapter
     * registered. Middleware and the raw-app catch-alls (static / SPA) are
     * absent from {@link registeredRoutes} by construction, so they are skipped
     * rather than mistaken for the answer.
     *
     * `undefined` means the router matched no registered route at all — the
     * request would reach the `notFound` sink (404, or 405 via
     * {@link allowedMethodsForPath}).
     */
    resolveMountedRoute(method: string, path: string): { method: string; pattern: string } | undefined {
        const router: any = (this.app as any)?.router;
        if (!router || typeof router.match !== 'function') return undefined;
        const verb = method.toUpperCase();
        let matched: any;
        try {
            matched = router.match(verb, path);
        } catch {
            // A router that cannot answer is not evidence that nothing is
            // mounted — say "unknown" rather than invent a verdict.
            return undefined;
        }
        const handlers = Array.isArray(matched) ? matched[0] : undefined;
        if (!Array.isArray(handlers)) return undefined;
        for (const entry of handlers) {
            // Each entry is `[[handler, RouterRoute], paramIndexMap]`; the
            // RouterRoute carries the very `path` / `method` strings Hono was
            // registered with.
            const route = Array.isArray(entry) && Array.isArray(entry[0]) ? entry[0][1] : undefined;
            const pattern = typeof route?.path === 'string' ? route.path : undefined;
            const routeMethod = typeof route?.method === 'string' ? route.method.toUpperCase() : undefined;
            if (!pattern || !routeMethod) continue;
            const own = this.registeredRoutes.find(
                (r) => r.pattern === pattern && r.method === routeMethod,
            );
            if (own) return { ...own };
        }
        return undefined;
    }

    /**
     * The HTTP methods registered for a concrete request `path`, ignoring the
     * request's own method. Empty when no registered route matches the path at
     * all (a genuine 404). Used by the `notFound` handler to build a `405`
     * response with an accurate `Allow` header. `HEAD` is implied by `GET`
     * (Hono answers HEAD from GET routes automatically).
     */
    allowedMethodsForPath(path: string): string[] {
        const methods = new Set<string>();
        for (const route of this.registeredRoutes) {
            if (matchesRoutePattern(route.pattern, path)) methods.add(route.method);
        }
        if (methods.has('GET')) methods.add('HEAD');
        return Array.from(methods).sort();
    }

    /**
     * Install the LAST-RESORT handler — see the CONTRACT on
     * `IHttpServer.setFallbackHandler` in `@objectstack/spec/contracts`
     * (#5040 §1-C). This implementation honours it as follows:
     *
     *  1. **Only after every registered route has missed.** It is mounted on
     *     Hono's `app.notFound` hook — NEVER as a `/*` route. Hono runs
     *     `notFound` only when its router matched no handler, so a fallback is
     *     structurally incapable of shadowing a registered route and carries
     *     ZERO registration-order dependency (ADR-0076 D11: one route, one
     *     owner, by construction rather than by convention). Empirically
     *     confirmed against this Hono version in `fallback-seam.test.ts`,
     *     including the case the design flagged as a risk (#5040 §7-1): a
     *     METHOD mismatch on an existing path routes to the same `notFound`
     *     sink, so the fallback sees those too — and declining to answer leaves
     *     the 405 below intact.
     *  2. **`req.body` IS readable.** Nothing consumed the request stream —
     *     no route handler ran — so {@link runHandler} parses it by
     *     content-type exactly as it does for a route. That is the whole
     *     reason this seam exists and `use()` middleware cannot serve: the
     *     middleware contract explicitly does NOT populate `body`.
     *  3. **Replacement, not a chain.** One handler; calling again replaces it.
     *     The Hono hook is mounted once (idempotent) and reads the field per
     *     request, so replacing never re-mounts and can never stack.
     *  4. **A handler that writes nothing leaves the standard answer.** See
     *     {@link unmatchedResponse} — the 404/405 semantics this interface
     *     documents are produced there, after the fallback declines.
     */
    setFallbackHandler(handler: RouteHandler): void {
        this.fallbackHandler = handler;
        this.installNotFoundSeam();
    }

    /**
     * Mount the single Hono `notFound` hook that produces this adapter's
     * unmatched-request answer, running {@link fallbackHandler} first when one
     * is installed. Idempotent.
     *
     * WHY THE ADAPTER OWNS THIS (#5090). The 405/404 answer used to be written
     * by `HonoServerPlugin.start()` calling `getRawApp().notFound(...)` itself.
     * `app.notFound` is LAST-CALL-WINS (verified, not assumed), so with the
     * fallback seam added there would have been two writers of one hook and the
     * survivor would depend on plugin start order — the loser silently losing
     * either the fallback or the 405. One hook, one owner: the plugin now calls
     * this method instead, the two behaviours COMPOSE inside it, and
     * `setFallbackHandler` may be called at any moment, before or after.
     *
     * A bare `HonoHttpServer` (no plugin, e.g. cloud's serverless entrypoints)
     * still gets Hono's own 404 unless it calls this — or installs a fallback,
     * which mounts the seam for it.
     */
    installNotFoundSeam(): void {
        if (this.notFoundSeamInstalled) return;
        const app = this.app as unknown as { notFound?: (h: (c: Context) => unknown) => void };
        // Feature-detected rather than assumed: `getRawApp()` is an escape
        // hatch and a host may hand back something Hono-shaped but not Hono.
        if (typeof app.notFound !== 'function') return;
        this.notFoundSeamInstalled = true;

        app.notFound(async (c: any) => {
            // Reaching this hook IS the definition of "no registered route
            // matched" — mark it for the response-observation seam (#9835),
            // which labels these with the contract's reserved unmatched
            // pattern. Marked before the fallback runs: a fallback-served
            // request is still an unrouted one.
            if (c?.req?.raw) this.unmatchedMarks.add(c.req.raw);
            const handler = this.fallbackHandler;
            if (handler) {
                const { response, failed } = await this.runHandler(c, handler);
                if (response) return response;
                if (failed) {
                    // Prefer failing to falling back: a fallback that THREW is
                    // a broken consumer, and reporting its failure as this
                    // adapter's ordinary 404 would hide it behind the most
                    // unremarkable status on the wire.
                    return c.json(
                        {
                            success: false,
                            error: { code: 'INTERNAL_ERROR', message: 'Fallback handler failed' },
                        },
                        500,
                    );
                }
                // Wrote nothing — the documented way to say "not mine". Fall
                // through to the standard answer, unchanged.
            }
            return this.unmatchedResponse(c);
        });
    }

    /**
     * This adapter's standard answer for a request that matched no route —
     * the `IHttpServer` unmatched-request CONTRACT (#3607 / ADR-0076 OQ#10),
     * validated across adapters by `@objectstack/http-conformance`.
     *
     * Hono routes a method mismatch to the SAME `notFound` sink as a genuinely
     * missing path, so a `POST` to a `PUT`-only route (e.g. the metadata save
     * endpoint, see #2684) would otherwise return an opaque 404 with no hint
     * that the path exists under another verb. We re-match the request path
     * against the registered route patterns: if it lines up with routes under
     * other methods, answer `405 Method Not Allowed` with an accurate `Allow`
     * header so callers can self-correct. A path that matches nothing stays a
     * 404. This is framework-wide — every registered endpoint benefits, not
     * just metadata.
     *
     * ## Envelope
     *
     * Both answers are the declared `BaseResponseSchema` refusal envelope —
     * `{ success: false, error: { code, message } }` — with the ADR-0112
     * semantic code in `error.code` and the HTTP status carried only by the
     * response line. Until this was converted the two bodies spoke the
     * pre-#3675 dialect (`error` a bare STRING, so `body.error.message` read
     * `undefined`) and the 405 additionally put `code`/`method`/`path`/
     * `allowed` BESIDE `error` (#7035's twin, so `body.error.code` read
     * `undefined` too). The 405's three context keys moved into
     * `error.details`, which `ApiErrorSchema` declares for exactly this.
     *
     * The wire `code` VALUES are unchanged — `METHOD_NOT_ALLOWED` was already
     * the spelling this route shipped, and it is a `StandardErrorCode` member
     * — so a caller that already branched on `body.code` reads the same string
     * one level in. `ENDPOINT_NOT_FOUND` is the standard catalog's 404 member
     * for "API endpoint not found"; the 404 previously carried no code at all.
     *
     * ⚠️ The literals here are deliberately INLINE rather than hoisted into a
     * shared constant: `scripts/check-route-envelope.mjs` judges the object
     * LITERAL passed to `c.json(...)`, and an identifier reads to it as a
     * relayed body it must not police. Hoisting would zero this file's
     * counters by hiding the bodies from the scanner rather than by
     * conforming them — and would leave every later edit to them unaudited.
     * `packages/qa/http-conformance`'s `NodeHttpServer` mirrors these bodies
     * byte-for-byte and is locked to them cross-adapter by
     * `fallback-seam.conformance.test.ts`; change one and you must change both.
     */
    private unmatchedResponse(c: any) {
        const allowed = this.allowedMethodsForPath(c.req.path);
        if (allowed.length > 0 && !allowed.includes(c.req.method)) {
            c.header('Allow', allowed.join(', '));
            return c.json({
                success: false,
                error: {
                    code: 'METHOD_NOT_ALLOWED',
                    message: `${c.req.method} is not supported for ${c.req.path}. Allowed: ${allowed.join(', ')}.`,
                    details: {
                        method: c.req.method,
                        path: c.req.path,
                        allowed,
                    },
                },
            }, 405);
        }
        return c.json({
            success: false,
            error: { code: 'ENDPOINT_NOT_FOUND', message: 'Not found' },
        }, 404);
    }

    /**
     * Register middleware — see the CONTRACT on `IHttpServer.use` in
     * `@objectstack/spec/contracts`.
     *
     * ## What this used to be, and why it matters (#4910)
     *
     * Until #4910 both branches here handed the middleware `{} as any` for BOTH
     * `req` and `res`, and then ran `if (!nextCalled) await next()` — so a
     * middleware could not read the request, could not write a response, and
     * could not decline to continue. Every registered middleware was, in
     * practice, an `await`ed no-op with a `next()` bolted on. `IHttpServer.use`
     * was a declared seam with no execution behind it: exactly the
     * declared-≠-enforced shape Prime Directive #10 names, one layer below the
     * spec keys #4686 opened on. Nothing production caught it because nothing
     * production called it — the inbound rate limiter is the first consumer, and
     * building it is what surfaced this.
     *
     * ## Semantics now
     *
     * Middlewares run in registration order, before any route handler, and each
     * one either:
     *
     *  - calls `next()` — the chain continues; or
     *  - writes a response (`res.status(...).json(...)` / `.send(...)`) without
     *    calling `next()` — the chain SHORT-CIRCUITS and that response is
     *    returned. This is the branch that makes a 429 (or a 401, or a
     *    maintenance 503) possible at all.
     *
     * A middleware that does neither is treated as pass-through, so an
     * early-return on some condition cannot silently black-hole a request.
     *
     * ## Two deliberate limits, stated so they are not discovered
     *
     *  - **`req.body` is not populated.** Reading the body here would consume
     *    the request stream before the route handler that owns it, so a
     *    middleware sees headers/method/path/query only. Body-dependent policy
     *    belongs in a route handler or a dispatcher gate stage.
     *  - **The seam must be mounted before routes, but `use()` need not be
     *    called before them.** Hono composes the handlers that matched, in
     *    registration order, so a middleware Hono learns about after a route
     *    runs after that route's handler — useless for short-circuiting. This
     *    class therefore mounts ONE Hono middleware (the chain runner) and lets
     *    `use()` append to the chain it reads per request. {@link
     *    installMiddlewareSeam} places that runner; `HonoServerPlugin` calls it
     *    at the end of `init()`, after the transport's own built-ins and before
     *    any route exists, so every later `use()` — from any plugin, in either
     *    boot phase — gates everything. A standalone `HonoHttpServer` that never
     *    calls it gets the runner mounted on its first `use()` instead, and only
     *    that path carries the register-before-routes requirement.
     */
    use(pathOrHandler: string | Middleware, handler?: Middleware) {
        if (typeof pathOrHandler === 'string' && handler) {
            this.middlewares.push({ path: pathOrHandler, handler });
        } else if (typeof pathOrHandler === 'function') {
            this.middlewares.push({ handler: pathOrHandler });
        } else {
            return;
        }
        this.installMiddlewareSeam();
    }

    /**
     * Mount the single Hono middleware that runs the registered
     * {@link Middleware} chain. Idempotent.
     *
     * WHERE this is called decides what the seam can gate, and the two callers
     * are deliberate:
     *
     *  - **`HonoServerPlugin.init()`, at the end** — after the transport's own
     *    built-ins (Server-Timing, CORS) so a 429 short-circuit still carries
     *    CORS headers (otherwise a browser reports an opaque network error
     *    instead of the status), and before any route exists, since every route
     *    in the platform is mounted in some plugin's `start()`. From there a
     *    `use()` at ANY later moment gates the whole server, which is what lets
     *    the dispatcher install the rate limiter in `start()` — where "no
     *    http.server" is a settled fact rather than a mid-Phase-1 guess that a
     *    later plugin could contradict.
     *  - **the first `use()`** — for a bare `HonoHttpServer` composed without
     *    the plugin, so the seam is never silently absent.
     */
    installMiddlewareSeam(): void {
        if (this.middlewareSeamInstalled) return;
        this.middlewareSeamInstalled = true;

        this.app.use('*', async (c, next) => {
            // This seam's position among the handlers Hono matched, read before
            // anything awaits: see `seamReadsReachRoute`.
            const seamIndex = c.req.routeIndex;
            const chain = this.middlewares
                .filter((m) => m.path === undefined || matchesRoutePattern(m.path, c.req.path))
                .map((m) => m.handler);
            if (chain.length === 0) return next();

            // The route's own reading, `host` included: see `readRequestHeaders`.
            const headers = readRequestHeaders(c);
            const req = {
                params: {},
                query: readQuery(c),
                // Deliberately absent — see the `use()` contract above.
                body: undefined,
                headers,
                method: c.req.method,
                path: c.req.path,
                /**
                 * The transport's own peer address. This is the value a client
                 * CANNOT forge, which is what makes it the safe default for
                 * identifying an anonymous caller when no proxy is trusted
                 * (`server.trustProxy`). `@hono/node-server` exposes the Node
                 * request as `c.env.incoming`; other Hono runtimes may not, and
                 * consumers must treat it as optional.
                 */
                remoteAddress: readRemoteAddress(c),
                requestId: this.requestIds.of(c),
            } as any;

            let responded = false;
            let status = 200;
            const outHeaders = new Headers();
            let bodyJson: unknown;
            let bodyRaw: string | Uint8Array | ArrayBuffer | undefined;

            const res: any = {
                status(code: number) { status = code; return res; },
                header(name: string, value: string | string[]) {
                    for (const v of Array.isArray(value) ? value : [value]) outHeaders.append(name, v);
                    return res;
                },
                json(data: unknown) { responded = true; bodyJson = data; },
                send(data: string | Uint8Array | ArrayBuffer) { responded = true; bodyRaw = data; },
            };

            let index = 0;
            let continued = false;
            const run = async (): Promise<void> => {
                if (index >= chain.length) { continued = true; return; }
                const middleware = chain[index++];
                let nextCalled = false;
                await middleware(req, res, async () => { nextCalled = true; await run(); });
                // Neither continued nor answered → treat as pass-through, so a
                // middleware cannot black-hole a request by accident.
                if (!nextCalled && !responded) await run();
            };

            // The chain runs in a session-read scope of its own (the inbound
            // rate limiter reads the caller here), held open for the route that
            // serves this request and closed when that route has answered:
            // {@link sessionReadScopeForRoute}. Hono's own `next()` runs outside
            // it, so a raw-app handler below never reaches the chain's reads.
            const sessionReads = openRequestSessionRead();
            try {
                await sessionReads.run(run);

                if (responded && !continued) {
                    if (bodyJson !== undefined) {
                        outHeaders.set('Content-Type', 'application/json');
                        return new Response(JSON.stringify(bodyJson), { status, headers: outHeaders });
                    }
                    return new Response((bodyRaw ?? '') as any, { status, headers: outHeaders });
                }
                this.seamSessionReads.set(c, { handle: sessionReads, seamIndex });
                return await next();
            } finally {
                this.seamSessionReads.delete(c);
                sessionReads.close();
            }
        });
    }

    /**
     * Arm `http_requests_total{method,route,status}` for EVERY inbound
     * request on this transport, by registering the counter-emitting observer
     * on the {@link afterResponse} seam. Idempotent.
     *
     * ## Why the counter lives here and not one layer up (#9650)
     *
     * The counter used to be emitted by a wrapper the runtime dispatcher built
     * over its own `IHttpServer` handle, so it saw only the routes the
     * dispatcher itself registered. Everything else on the same server was
     * invisible to it — measured, at least 14 inbound surfaces in two classes:
     *
     *  - plugins that mount through {@link getRawApp} (auth, metadata HMR,
     *    cloud-connection, marketplace, runtime-config, trigger-api, webhooks,
     *    approvals, the console SPA). These bypass `IHttpServer` entirely, so
     *    NO wrapper at that level can ever reach them.
     *  - plugins that resolve `http.server` themselves and mount through the
     *    verb methods (the REST data API via `RouteManager`, storage, i18n,
     *    settings, datasource admin).
     *
     * An operator following the documented guidance ("alert on the 5xx rate
     * from `http_requests_total`") was therefore watching a counter that could
     * stay flat while `/api/v1/*` melted down. The transport is the one layer
     * every inbound request already converges on, whatever registered the
     * handler, which is why the counter is emitted from here.
     *
     * ## Route label is the PATTERN, never the concrete path
     *
     * `/api/v1/auth/*`, not `/api/v1/auth/sign-in/email`; `/api/v1/:object/:id`,
     * not one series per record id. Cardinality has to stay bounded or the
     * counter is unusable for exactly the alerting it exists for — and the
     * label is unfixable in place once dashboards are wired against the first
     * shipped one.
     *
     * ## Two consequences, stated so they are not discovered
     *
     *  - **A transport that does not install this seam reports no HTTP
     *    metrics.** The seam is Hono's; another `IHttpServer` implementation
     *    emits nothing until it grows its own. Zero is "not instrumented",
     *    never "no traffic".
     *  - **WHERE it is mounted decides what is counted.** `HonoServerPlugin`
     *    installs it immediately BEFORE {@link installMiddlewareSeam}, so a
     *    request a `use()` middleware short-circuits (the inbound rate
     *    limiter's 429) is still counted — a refused request is exactly the
     *    one an operator is alerting on. It sits AFTER the transport's own
     *    CORS built-in, so a preflight `OPTIONS` that CORS answers itself
     *    never reaches a route and is not counted.
     *
     * @param metrics the host's registry. Resolve it with the canonical chain
     *   (explicit option → `observability:metrics` service → none); pass
     *   nothing at all rather than a no-op, so an unconfigured deployment pays
     *   no per-request cost.
     */
    installHttpMetricsSeam(metrics: MetricsRegistry): void {
        if (this.httpMetricsSeamInstalled) return;
        this.httpMetricsSeamInstalled = true;

        // Since #9835 the counter is ONE OBSERVER on the contract-level
        // response-observation seam rather than a private middleware: the
        // delivery path (and therefore the reach measured for #9650) is
        // exactly the one every `afterResponse` consumer gets, so the two can
        // never drift — and a request can never be double-counted between
        // "the adapter middleware" and "the hook path", because they are the
        // same path. De-dup with OTHER arming sites (the runtime dispatcher's
        // `observability.metrics` wiring) is `armHttpRequestCounter`'s
        // per-server latch: every counter-arming call in the repo routes
        // through it, first caller wins — in the shipped composition that is
        // this plugin, in Phase 1, which is what makes the transport the
        // counter's owner in fact and not only in documentation.
        armHttpRequestCounter(this, metrics);
        // #9834: the duration histogram arms here too, so the transport owns
        // BOTH transport-observable HTTP families in the shipped composition
        // rather than splitting ownership across layers — a host that wires a
        // registry only to this plugin gets the latency series, not just the
        // counter.
        armHttpRequestDurationHistogram(this, metrics);
    }

    /**
     * Register a RESPONSE OBSERVER — the `IHttpServer.afterResponse` CONTRACT
     * (#9835); see `@objectstack/spec/contracts` for the full text. Honoured
     * here as follows:
     *
     *  - **Delivery** rides ONE Hono middleware ({@link
     *    installResponseObservationSeam}) that reads {@link responseObservers}
     *    per request, so registration works at any moment after boot — same
     *    design as {@link use}. `HonoServerPlugin` mounts the seam at the end
     *    of `init()`; a bare `HonoHttpServer` gets it mounted on first
     *    registration, and only that path carries the register-before-routes
     *    requirement.
     *  - **`routePattern` is the matched PATTERN** — `routePath(c)` after
     *    `next()`, i.e. the route that actually answered; the reserved
     *    `UNMATCHED_ROUTE_PATTERN` when nothing matched.
     *  - **Reach**: raw-app mounts included (the seam is a raw-app
     *    middleware), `use()` short-circuits included (mounted before the
     *    middleware seam). The documented boundary: a CORS preflight the
     *    transport's own built-in answers is outside the seam.
     *  - **Isolation**: each observer runs in its own try/catch — a throwing
     *    observer affects neither the response nor sibling observers.
     */
    afterResponse(observer: HttpResponseObserver): void {
        this.responseObservers.push(observer);
        this.installResponseObservationSeam();
    }

    /**
     * Mount the single Hono middleware that delivers
     * {@link HttpResponseObservation}s to every registered observer.
     * Idempotent.
     *
     * WHERE this is called decides what can be observed, exactly like
     * {@link installMiddlewareSeam} (the two callers are the same pair):
     *
     *  - **`HonoServerPlugin.init()`, immediately BEFORE
     *    `installMiddlewareSeam()`** — after the transport's own built-ins
     *    (Server-Timing, CORS), so a preflight CORS answers itself is not
     *    observed; before the middleware seam, so a request a `use()`
     *    middleware refuses (the inbound rate limiter's 429) IS observed — a
     *    refused request is exactly the one an operator alerts on; and before
     *    any route exists (every route mounts in some plugin's `start()`), so
     *    the observation wraps every handler however late the observer
     *    registers.
     *  - **the first {@link afterResponse}** — for a bare `HonoHttpServer`
     *    composed without the plugin, so the seam is never silently absent.
     *
     * A request pays one array-length check when no observers are registered
     * — the disarmed cost, same shape as the middleware seam's empty-chain
     * fast path.
     */
    installResponseObservationSeam(): void {
        if (this.responseObservationSeamInstalled) return;
        this.responseObservationSeamInstalled = true;

        this.app.use('*', async (c, next) => {
            if (this.responseObservers.length === 0) return next();
            const startedAt = Date.now();
            // Default 500: if `next()` rejects, `c.res` is not yet set here —
            // reading it would synthesize a response and change what the
            // caller receives.
            let status = 500;
            try {
                await next();
                status = c.res.status;
            } catch (err) {
                // … and 500 stopped being the whole answer with #17411: the
                // transport error seam ({@link installErrorEnvelopeSeam}) may
                // render a DECLARED status for this throw, and it runs after
                // this middleware unwinds. `HttpResponseObservation.status` is
                // contracted as "the status of the response as sent", so the
                // observer is owed that status — read off the SAME rule the
                // seam renders from, never a second copy of it. The throw is
                // re-raised untouched: observing is not handling.
                status = declaredEnvelopeForThrow(err)?.status ?? 500;
                throw err;
            } finally {
                // An unrouted request executes only this adapter's own
                // `use('*')` seams, so after `next()` `routePath(c)` reports
                // `/*` — OUR registration, indistinguishable from a real
                // static catch-all. The `notFound` sink is the authority on
                // "nothing matched" and marks the request (see
                // {@link unmatchedMarks}); on a bare server that never
                // mounted the notFound seam the mark cannot exist and the
                // label degrades to what `routePath` reports.
                const unrouted = c.req?.raw ? this.unmatchedMarks.has(c.req.raw) : false;
                const observation: HttpResponseObservation = {
                    method: c.req.method,
                    // `routePath(c)` is the non-deprecated spelling of
                    // `c.req.routePath` and returns the same matched
                    // PATTERN — read after `next()`, so it is the route
                    // that actually answered rather than this middleware's
                    // own `*`.
                    routePattern: unrouted
                        ? UNMATCHED_ROUTE_PATTERN
                        : routePath(c) || UNMATCHED_ROUTE_PATTERN,
                    status,
                    elapsedMs: Date.now() - startedAt,
                };
                // Snapshot so an observer registering from inside an observer
                // cannot mutate the list mid-delivery.
                for (const observer of [...this.responseObservers]) {
                    try {
                        observer(observation);
                    } catch {
                        // An observer must never be able to break a response
                        // or a sibling observer. Same discipline as a metrics
                        // backend / the error reporter.
                    }
                }
            }
        });
    }

    /**
     * Mount a sub-application or router
     */
    mount(path: string, subApp: Hono) {
        this.app.route(path, subApp);
    }


    async listen(port: number) {
        if (this.staticRoot) {
            this.app.get('/*', serveStatic({ root: this.staticRoot }));
        }

        const targetPort = port || this.port;
        const maxRetries = 20;

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            const tryPort = targetPort + attempt;
            try {
                await this.tryListen(tryPort);
                return;
            } catch (err: any) {
                if (err.code === 'EADDRINUSE' && attempt < maxRetries - 1) {
                    if (this.server && typeof this.server.close === 'function') {
                        this.server.close();
                    }
                    continue;
                }
                throw err;
            }
        }
    }

    private tryListen(port: number): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            // ⛔ The two arms are spelled out rather than assembled from a
            // spread, because `@hono/node-server`'s `Options` is a UNION of
            // per-protocol arms: a conditionally-built object widens to the
            // union and loses the pairing between `createServer` and the
            // `serverOptions` that factory accepts — which is the one thing a
            // type can check here. Everything else about the two calls, and
            // everything about `close()`, is identical.
            const server = this.tls
                ? serve({
                    fetch: this.answerRequest,
                    port,
                    createServer: createHttpsServer,
                    serverOptions: { cert: this.tls.cert, key: this.tls.key },
                }, (info) => {
                    this.listeningPort = info.port;
                    resolve();
                })
                : serve({
                    fetch: this.answerRequest,
                    port
                }, (info) => {
                    this.listeningPort = info.port;
                    resolve();
                });
            this.server = server;
            // Both are properties of Node's HTTP/1.1 servers, the only kind
            // bound above. Set before the first connection is accepted.
            if ('keepAliveTimeout' in server) {
                server.keepAliveTimeout = this.connectionTimeouts.keepAliveTimeoutMs;
                server.headersTimeout = this.connectionTimeouts.headersTimeoutMs;
            }
            // On the instance, so `server.close()` reaches it too: Node's
            // `httpServerPreClose` calls `server.closeIdleConnections()`.
            if ('closeIdleConnections' in server) {
                const sweepIdle: () => void = server.closeIdleConnections.bind(server);
                server.closeIdleConnections = () => this.closeIdleConnectionsOnceFlushed(sweepIdle);
            }
            // Prepended so it runs before the Hono listener can write a
            // synchronous response's headers.
            server.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
                this.trackForDrain(req, res);
            });
            server.on('error', (err: any) => {
                reject(err);
            });
        });
    }

    /**
     * The `fetch` the Node listener calls: the app's own answer, plus the two
     * things the drain in {@link close} needs to know about it.
     *
     * - **An answer still pending can be settled as the window refusal.**
     *   While the app works on a request, {@link windowRefusals} holds a way
     *   to settle its answer as {@link drainWindowRefusal}. When the drain
     *   window ends on a request whose body is still arriving, {@link close}
     *   uses it. The refusal then goes out through the listener's normal
     *   write path, so the connection carries exactly one answer. Whatever the
     *   app answers afterwards is dropped.
     * - **The answer is noted** in {@link answers}, so that {@link close} can
     *   tell an event stream: it stays open until its client leaves, so there
     *   is no end for a drain to wait for, and the drain releases it.
     *
     * An answer the app produced synchronously has nothing to settle, and is
     * passed on unchanged.
     */
    private readonly answerRequest = (
        request: Request,
        env: HttpBindings | Http2Bindings,
    ): Response | Promise<Response> => {
        const answer = this.app.fetch(request, env);
        const outgoing: object | undefined = env?.outgoing;
        if (!outgoing) return answer;
        if (!(answer instanceof Promise)) return this.noteAnswer(answer, outgoing);
        return new Promise<Response>((resolve, reject) => {
            this.windowRefusals.set(outgoing, () => resolve(this.requestIds.stamp(request, drainWindowRefusal())));
            answer.then(
                (response) => {
                    this.windowRefusals.delete(outgoing);
                    resolve(this.noteAnswer(response, outgoing));
                },
                (error: unknown) => {
                    this.windowRefusals.delete(outgoing);
                    reject(error);
                },
            );
        });
    };

    /** Note the app's answer for `outgoing` — see {@link answerRequest}. */
    private noteAnswer(response: Response, outgoing: object): Response {
        this.answers.set(outgoing, response);
        return response;
    }

    /**
     * Keep the drain in {@link close} from waiting on a connection that has
     * nothing left to send.
     *
     * `closeIdleConnections()` at the start of a drain cannot release a
     * connection whose request is still running, and Node never runs it again.
     * Left alone, that connection outlives its response as an idle keep-alive
     * socket, and `server.close()` waits until the CLIENT drops it — measured
     * at 3 s for `fetch` and 4 s for the `node:http(s)` agent under a 5 s idle
     * timeout, the server's `Keep-Alive` hint less each client's margin — or until the
     * server's own keep-alive timer fires. So during a drain:
     *
     * - a response whose headers are not yet written goes out with
     *   `Connection: close`, and Node ends the socket once it is sent. The
     *   client is told, so it never reuses a socket that is about to close;
     * - a response that had already written its keep-alive headers when the
     *   drain began ends its OWN connection once it has finished — every byte
     *   handed to the socket — and no other response on that connection is
     *   pending. `destroySoon()` flushes what is queued before it closes.
     *
     * ⛔ Never Node's own server-wide sweep from here: Node counts a response
     * as done once it has called `end()`, before its bytes are flushed, so a
     * sweep when one response ends destroys any other connection whose
     * response is ended but still flushing to a slow reader. The only sweep
     * run here is one `close()` asked for and
     * {@link closeIdleConnectionsOnceFlushed} held back, and it still runs only
     * once no response is flushing.
     *
     * A connection's entry is dropped when the connection closes, not only
     * when each response does: a response pipelined behind another never gets
     * a socket if the connection dies first, and never emits `'close'`.
     */
    private trackForDrain(req: IncomingMessage, res: ServerResponse) {
        if (this.draining) res.shouldKeepAlive = false;
        // `req.socket`, not `res.socket`: a pipelined response waiting its turn
        // has no socket yet.
        const socket = req.socket;
        const owed: OwedResponses = this.responsesOwedOn(socket);
        owed.add(res);
        res.once('close', () => {
            owed.delete(res);
            if (this.draining && owed.size === 0 && res.writableFinished
                && !socket.destroyed && !socket.writableEnded) {
                socket.destroySoon();
            }
            const sweep = this.deferredIdleSweep;
            if (sweep) this.closeIdleConnectionsOnceFlushed(sweep);
        });
    }

    /**
     * Node's `closeIdleConnections()`, but never while a response is ended and
     * still flushing.
     *
     * Node counts a connection as idle once its request has been read, and
     * skips it only while its response has not called `end()`. `end()` comes
     * before the bytes are flushed, so a sweep destroys a connection that is
     * still sending an ended response to a slow reader, and the client gets a
     * truncated body. `server.close()` runs that sweep first thing (Node 19 and
     * later), so the drain's force-close backstop never gets a say. Such a
     * connection closes on its own once flushed ({@link trackForDrain}); the
     * sweep is held back until no response is flushing, then run for the idle
     * connections it is for.
     */
    private closeIdleConnectionsOnceFlushed(sweep: () => void) {
        for (const owed of this.inFlightResponses.values()) {
            for (const res of owed) {
                if (res.writableEnded && !res.writableFinished) {
                    this.deferredIdleSweep = sweep;
                    return;
                }
            }
        }
        this.deferredIdleSweep = undefined;
        sweep();
    }

    /** The {@link inFlightResponses} entry for one connection, made on its first request and dropped when it closes. */
    private responsesOwedOn(socket: Socket): OwedResponses {
        const known: OwedResponses | undefined = this.inFlightResponses.get(socket);
        if (known) return known;
        const created: OwedResponses = new Set();
        this.inFlightResponses.set(socket, created);
        socket.once('close', () => {
            if (this.inFlightResponses.get(socket) === created) this.inFlightResponses.delete(socket);
        });
        return created;
    }

    getPort() {
        return this.listeningPort || this.port;
    }

    // Expose raw app for scenarios where standard interface is not enough
    getRawApp() {
        return this.app;
    }

    /** Whether `res` carries an event stream whose headers are out — see {@link answers}. */
    private isOpenEventStream(res: ServerResponse): boolean {
        const answer = this.answers.get(res);
        return answer !== undefined && isEventStream(answer);
    }

    /**
     * At the end of the drain window: answer every request whose body is
     * still arriving with {@link drainWindowRefusal}, then wait (at most
     * {@link DRAIN_REFUSAL_FLUSH_MS}) until each of those connections has
     * closed. Node closes each one once its refusal is sent, because a
     * draining response carries `Connection: close`.
     *
     * Only a request still uploading is refused. Its app never had the whole
     * body, so it cannot have acted on it, and the refusal tells the client
     * so. A request whose body did arrive, and whose handler is still running,
     * keeps the force-close: a refusal there could claim that work was not
     * done when it was. A response whose headers already went out cannot
     * carry a refusal either, and is force-closed too.
     */
    private refuseUnfinishedUploads(): Promise<void> {
        const closed: Array<Promise<void>> = [];
        for (const owed of this.inFlightResponses.values()) {
            for (const res of owed) {
                const refuse = this.windowRefusals.get(res);
                const socket = res.socket;
                if (!refuse || !socket || res.headersSent || res.req.complete) continue;
                closed.push(new Promise<void>((done) => socket.once('close', () => done())));
                refuse();
            }
        }
        if (closed.length === 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
            const cap = setTimeout(resolve, DRAIN_REFUSAL_FLUSH_MS);
            if (typeof cap.unref === 'function') cap.unref();
            void Promise.all(closed).then(() => {
                clearTimeout(cap);
                resolve();
            });
        });
    }

    async close() {
        if (!this.server) return;
        const server = this.server;
        // Graceful drain (P1-3): stop accepting new connections and let in-flight
        // requests finish rather than force-killing them mid-response.
        // `closeIdleConnections()` releases idle keep-alive sockets so the process
        // can exit promptly, once no ended response is still flushing
        // (`closeIdleConnectionsOnceFlushed`); active requests keep running
        // until they complete or the drain window elapses, and each one's
        // connection closes as soon as its response ends (`trackForDrain`), so
        // the drain finishes with the last in-flight request rather than a
        // keep-alive window after it. A request whose body is still arriving
        // is one of them: it is served if its body arrives inside the window,
        // and refused with a 503 if it is still arriving when the window ends
        // (`refuseUnfinishedUploads`).
        //
        // An event stream already open is released here, at the start: it
        // does not end on its own, so waiting for it would hold every drain
        // for the whole window. Its client sees the connection close and
        // reconnects, which a rolling restart sends to another instance.
        this.draining = true;
        for (const owed of this.inFlightResponses.values()) {
            for (const res of owed) {
                if (!res.headersSent) res.shouldKeepAlive = false;
                else if (this.isOpenEventStream(res)) res.destroy();
            }
        }
        await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => { if (!settled) { settled = true; resolve(); } };

            // Fires once every connection has ended (drained).
            server.close(() => finish());
            if (typeof server.closeIdleConnections === 'function') {
                server.closeIdleConnections();
            }

            // Safety net: if requests outlast the drain window, refuse the
            // ones still uploading, then force-close the remainder so shutdown
            // can't hang past the kernel's shutdownTimeout.
            const timer = setTimeout(() => {
                void this.refuseUnfinishedUploads().then(() => {
                    if (typeof server.closeAllConnections === 'function') {
                        server.closeAllConnections();
                    }
                    finish();
                });
            }, this.drainTimeoutMs);
            if (typeof timer.unref === 'function') timer.unref();
        });
        this.server = undefined;
        this.draining = false;
        this.deferredIdleSweep = undefined;
        this.inFlightResponses.clear();
    }
}
