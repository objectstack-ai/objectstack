// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import {
    ObjectKernel, getEnv, evaluateAuthGate, isAuthGateAllowlisted,
    // [#22773] The inbound hook's one reading — the allow-list row's — read by
    // the membership gate's skip below.
    matchInboundHookRoute,
    // [#13906 decision 1 A] The identity step's net re-raises ONLY the loud
    // authz-store outage (the `.catch` shape `@objectstack/core` prescribes for
    // every seam between `resolveAuthzContext` and a door), and the tenancy
    // read is classified by the REGISTRY's own "never registered" brand.
    rethrowAuthzStoreUnavailable, isServiceNotRegisteredError,
    // [#23367] ...and the branded API-key lifecycle refusal, by the same kind of brand.
    isApiKeyLifecycleRefusalError,
    // [#21941] The environment-membership gate raises the same loud outage
    // when its own read cannot answer.
    AuthzStoreUnavailableError,
    // The ONE environment-membership judgment — this dispatcher and the REST
    // server ask it alike, so the two doors of one host cannot disagree.
    judgeEnvironmentMembership as judgeEnvironmentMembershipOf, isMembershipJudgedEnvironment,
    readOrganizationTextLocale, resolveOfferedLocale,
    type AuthGate,
} from '@objectstack/core';
import { isMcpServerEnabled, looksLikeInternalErrorLeak, INTERNAL_ERROR_MESSAGE, declaredUserMessage, inProcessSessionReadInput, driverNotNullRefusalAnswer, thrownAnswerOf, answerVariesByLanguage, LOCALIZED_ANSWER_VARY } from '@objectstack/types';
import { measureServerTiming, allowPerfDisclosure, isPerfDisclosurePrincipal } from '@objectstack/observability';
import { CoreServiceName, serviceUnavailableMessage, inProcessServiceMessage } from '@objectstack/spec/system';
import type { AuthSessionApi, IDataEngine, IObjectQLEngine } from '@objectstack/spec/contracts';
import type { PrimaryDatasourceVerdict } from '@objectstack/objectql';
import { declaresMultiNode, probeClusterDriverHealth, type ClusterDriverHealth } from '@objectstack/service-cluster';
import { readServiceSelfInfo, readChannelRoute, readAuthFamilies, isSubscribableChannel, DispatcherErrorCode, resolveDiscoveryEnvironment } from '@objectstack/spec/api';
import type { ServiceInfo } from '@objectstack/spec/api';
// [#20477] The caller's VETTED organization, read by the one helper `RestServer`
// and the dispatcher's `/meta` doors share — imported, never restated.
import { metaCallerOrganizationId } from '@objectstack/rest';
import { apiErrorResponse } from './error-envelope.js';
import { resolveRuntimeVersion } from './runtime-version.js';
import { readSeedReadiness, type SeedReadiness } from './seed-readiness.js';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { DomainHandlerRegistry, type DomainRoute, type DomainHandlerDeps, type ClassifiedServiceLookup } from './domain-handler-registry.js';
// `import * as actionExec from './action-execution.js'` was dropped in #4936:
// the dispatcher's own `callData` delegate was its last consumer here, and the
// delegate died with the `handleApiEndpoint` branch. The domain modules import
// `action-execution` for themselves. What came back in #5040 E5b is the TYPE
// only — `actionExecutionDeps` hands the endpoint step the same `deps` object
// every domain already passes to `callData`, without this file calling it.
import type { ActionExecutionDeps } from './action-execution.js';
import { admittingCredentialKind, sessionAdmittedPrincipal } from './security/admitting-credential.js';
import { createAnalyticsDomain, handleAnalyticsRequest } from './domains/analytics.js';
import { isServiceServeable } from './service-serveable.js';
import { createI18nDomain, handleI18nRequest } from './domains/i18n.js';
import { createNotificationsDomain, handleNotificationRequest } from './domains/notifications.js';
import { createSecurityDomain, handleSecurityRequest } from './domains/security.js';
import { createKeysDomains, handleKeysRequest } from './domains/keys.js';
import { createUiDomain, handleUiRequest } from './domains/ui.js';
import { createShareLinksDomain, handleShareLinksRequest } from './domains/share-links.js';
import { createPackagesDomain, handlePackagesRequest } from './domains/packages.js';
import { createAutomationDomain, handleAutomationRequest, servedActionDeclarations } from './domains/automation.js';
import type { FlowStartActionDeclaration } from './flow-start-admission.js';
import { createAuthDomain, handleAuthRequest } from './domains/auth.js';
import { createApprovalsActDomain, APPROVALS_ACT_ROUTE } from './domains/approvals.js';
import { createJobsRunAgainDomain } from './domains/jobs.js';
import { createWebhooksRedeliverDomain, createWebhooksTestDomain } from './domains/webhooks.js';
import { createCommentsDomain } from './domains/comments.js';
import { createPersonalViewsDomain } from './domains/personal-views.js';
import { createAttachmentsDomain } from './domains/attachments.js';
import { createTaskNotesDomain } from './domains/task-notes.js';
import { createCalendarFeedsDomain, isCalendarFeedReadPath } from './domains/calendar-feeds.js';
import { createPrintDomain } from './domains/print.js';
import { createAiDomain, handleAIRequest } from './domains/ai.js';
import { createActionsDomain, handleActionsRequest } from './domains/actions.js';
import { dispatchActionRequest, type ActionDispatchAnswer, type ActionDispatchRequest, type ActionResumeRequest } from './action-dispatch.js';
import { createMcpDomains, handleMcpRequest, handleMcpSkillRequest, buildMcpBridge, resumeActionRunRequest } from './domains/mcp.js';
import { inProcessAuthoringRegistryRequest, type InProcessAuthoringRegistry, type InProcessAuthoringRequest } from './in-process-authoring.js';
import { dispatchToolRecordRequest, type ToolRecordCallRequest } from './tool-record-door.js';
import { dispatchRecordDeleteRequest, type RecordDeleteDispatchRequest } from './record-delete-door.js';
import { createMetaDomain, handleMetadataRequest } from './domains/meta.js';
import { createDataDomain, handleDataRequest } from './domains/data.js';

/** What the auth service's in-process session read answers, as `AuthSessionApi` declares it. */
type SessionRead = Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>>;

/** Minimal local interface — full EnvironmentScopeManager was removed in Phase R. */
interface EnvironmentScopeManager {
    touch(environmentId: string): void;
}
import {
    resolveExecutionContext,
    isPermissionDeniedError,
} from './security/resolve-execution-context.js';
import {
    permissionDeniedErrorDetails,
    describeDeniedDiagnostics,
    routeObjectFromPath,
} from './security/permission-denied-envelope.js';
// [#38232] A sandboxed hook's refusal on a `/data/:object` route, answered as `RestServer` answers it.
import { dataRouteHookRefusalAnswer } from './data-route-hook-refusal.js';

// randomUUID moved to ./domains/auth.ts with its only consumer (D11③ PR-7).


// The per-request `Server-Timing` disclosure predicate (#2408) now lives in
// `@objectstack/observability` — the ONE definition shared by every HTTP entry
// point that resolves a principal (this dispatcher, the REST server, the
// standalone Hono CRUD surface), so an admin-serving path can never drift into
// under- or over-disclosing (#3361). Re-exported here for back-compat with the
// dispatcher's existing consumers/tests.
export { isPerfDisclosurePrincipal } from '@objectstack/observability';

export interface HttpProtocolContext {
    request: any;
    response?: any;
    environmentId?: string;   // Resolved environment ID (set by the host's KernelResolver)
    dataDriver?: any; // IDataDriver - Resolved environment-scoped driver (set by the host's KernelResolver)
    /**
     * Dispatcher-provided hint for the host's {@link KernelResolver}: the
     * cleaned route path (API prefix stripped). Lets the resolver apply its
     * own path policy (e.g. skip env resolution for control-plane routes)
     * without re-deriving the dispatcher's URL handling.
     */
    routePath?: string;
    /**
     * Dispatcher-provided hint for the host's {@link KernelResolver}: the
     * UNVALIDATED environment-id candidate parsed from the scoped URL form
     * (`/environments/:id/...`) or the router's `params.environmentId`.
     * URL parsing is the dispatcher's routing convention, so it stays here;
     * validation (registry lookup) is the resolver's job.
     */
    urlEnvironmentId?: string;
    /**
     * Identity envelope resolved by `resolveExecutionContext` and threaded
     * into every ObjectQL call so the SecurityPlugin middleware can apply
     * RBAC/RLS/FLS. Optional — anonymous requests carry an empty context.
     */
    executionContext?: ExecutionContext;
    /**
     * [#23287, ruling C′ item 3] Which credential admitted
     * {@link executionContext}'s principal, and — for an API key — the
     * key-admission seam's ADR-0069 answer on the key's owner. Written by
     * {@link HttpDispatcher.resolveRequestScope}; read by the ADR-0069 gate,
     * which judges a key-admitted request by the key's answer and a principal
     * the request's own session admitted by the posture decided off that same
     * read (`sessionAdmittedPrincipal`), so the session is read once per
     * request. Undefined for an anonymous request.
     */
    admission?: { credential: 'api_key' | 'session'; authGate: AuthGate | undefined };
    /**
     * The kernel THIS request is served from (#5155).
     *
     * Written by {@link HttpDispatcher.resolveRequestScope}: the host's
     * {@link KernelResolver} picks it, or it is the dispatcher's own
     * `defaultKernel` when no resolver is registered / the resolver declines.
     * Every service lookup the request makes afterwards — identity
     * resolution, the domain handler, `callData` — resolves off THIS field.
     *
     * It lives on the per-request context and NOT on the dispatcher because
     * one `HttpDispatcher` serves every route of a host: a single mutable
     * `this.kernel` written per request and read across the request's
     * subsequent `await`s let two interleaved requests on a multi-tenant host
     * swap data sources under each other — request A resuming after request B
     * resolved a different environment read B's kernel. Node's single thread
     * only protects code that does NOT hold mutable shared state across an
     * `await`; that code held it across several.
     *
     * Undefined until `resolveRequestScope` has run. Consumers must never
     * default it themselves — `HttpDispatcher.requestKernel()` owns the one
     * "not placed in any environment → the host kernel" answer.
     */
    kernel?: ObjectKernel;
}

export interface HttpDispatcherResult {
    handled: boolean;
    response?: {
        status: number;
        body?: any;
        /**
         * Response headers. A `string[]` value is emitted as one header line
         * PER ELEMENT (`IHttpResponse.header` accepts the array) — the only
         * correct spelling for `Set-Cookie`, which may not be comma-joined
         * (#27506: the api-action forward relays a target's cookie rotation).
         */
        headers?: Record<string, string | string[]>;
        /**
         * [#37864] The sentence the operator's fault log prints for this
         * answer when it is not the body's `error.message`. Never written to
         * the wire. [#38139] Every `501` whose body is in the caller's language
         * (`localizedNotImplemented`, `domains/own-door-bridge.ts`: the catalog
         * `501`s, `capabilityUnavailable` and the own-door bridges among them)
         * sets it to the English, so the one line a declared capability absence earns per
         * route per process (`logServerFault`, `@objectstack/types`) does not
         * take the language of whichever request reached the route first.
         */
        faultLogMessage?: string;
    };
    result?: any; // For flexible return types or direct response objects (Response/NextResponse)
}

/**
 * ADR-0006 generic kernel-resolution seam.
 *
 * A host (e.g. the ObjectOS Cloud control plane) injects a resolver to own
 * per-request kernel selection. The framework ships NO multi-tenant
 * implementation — all hostname→env strategy, the per-env kernel cache, and
 * the control plane live in the host distribution
 * (`@objectstack/objectos-runtime`). When no resolver
 * is injected the dispatcher serves every request from its single
 * `defaultKernel` (single-environment mode).
 *
 * Returning `undefined` routes the request to `defaultKernel` — resolvers use
 * this for control-plane / unscoped / single-environment requests.
 *
 * As of ADR-0006 Phase 5 the resolver owns the ENTIRE per-request environment
 * resolution, not just kernel selection: the dispatcher no longer performs any
 * hostname / header / session → environment lookup of its own. The dispatcher
 * provides parsing hints on the context (`routePath`, `urlEnvironmentId`) and
 * expects the resolver to SET `context.environmentId` (and optionally
 * `context.dataDriver`) for scoped requests — downstream dispatcher stages
 * (project-membership enforcement, scope TTL touch, scoped service resolution)
 * key off `context.environmentId`.
 */
export interface KernelResolver {
    resolveKernel(
        context: HttpProtocolContext,
        defaultKernel: ObjectKernel,
    ): Promise<ObjectKernel | undefined> | ObjectKernel | undefined;

    /**
     * Resolve ONLY the request's environment onto `context`. **No kernel
     * acquisition.**
     *
     * `resolveKernel` answers two questions at once — *which environment?* and
     * *give me its kernel* — because every dispatcher consumer needed both.
     * A consumer that needs only the first (`@objectstack/rest`'s
     * `resolveRequestEnvironmentId` seam) had no way to ask for it, so it asked
     * the kernel-acquisition API and threw the kernel away. On a WARM
     * environment the discarded acquisition is a cache hit and costs nothing,
     * which is why it stayed invisible; on a cold or wedged one it opens the
     * host's whole bounded waiter window, and the consumer then acquires the
     * kernel again for real. Measured on a live multi-tenant host with a 20s
     * `waiterTimeoutMs`: REST-owned routes answered 503 after **42s** — two
     * serial windows — where dispatcher-owned routes answered after 21s.
     * Catching the resolver's rejection and keeping the id it already wrote
     * does NOT recover it (measured 2.38x/2.02x, still two acquisitions): the
     * window is spent inside the resolver call, before any id is returned.
     *
     * Contract for an implementor:
     *  - Write `context.environmentId` (and, where it is free, `dataDriver`)
     *    exactly as `resolveKernel` would for the same request — this is
     *    `resolveKernel`'s environment-resolution half, split out, not a second
     *    strategy. Two answers for one request is the failure this seam exists
     *    to prevent.
     *  - Acquire NO kernel. An implementation that awaits one has simply
     *    reproduced `resolveKernel` under a new name.
     *  - Leaving `context.environmentId` unset is a real answer — "unscoped /
     *    control-plane / single-environment" — and consumers treat it as final.
     *    Do not signal "ask `resolveKernel` instead" by declining.
     *
     * Optional on purpose: a host that implements only `resolveKernel` keeps
     * working unchanged (it keeps paying for the discarded acquisition on cold
     * builds), so this landed with no flag day. Consumers that need the kernel
     * itself — the dispatcher's own `resolveRequestScope`, its
     * `resolveProjectKernelObjectQL` seam — keep calling `resolveKernel`; this
     * member never replaces it.
     */
    resolveEnvironment?(
        context: HttpProtocolContext,
        defaultKernel: ObjectKernel,
    ): Promise<void> | void;
}

/**
 * Optional configuration passed to the dispatcher constructor. Supports the
 * legacy `enforceProjectMembership` toggle plus the new multi-kernel
 * scheduling hook required by ADR-0003's cloud runtime mode.
 */
export interface HttpDispatcherOptions {
    enforceProjectMembership?: boolean;
    /**
     * Optional generic kernel-resolution seam (ADR-0006). The SOLE
     * multi-tenant hook: the host's resolver owns env resolution + kernel
     * selection per request (see {@link KernelResolver}). Falls back to
     * `resolveService('kernel-resolver')`. Hosts that register none run
     * single-environment on `defaultKernel`. (The legacy `kernelManager`
     * option and the dispatcher's built-in hostname/header/session
     * resolution were removed in ADR-0006 Phase 5 — that strategy lives in
     * the cloud distribution's resolver now.)
     */
    kernelResolver?: KernelResolver;
    /**
     * Optional {@link EnvironmentScopeManager}. When present, `touch(environmentId)` is
     * called on every scoped request so idle projects are evicted after TTL.
     */
    scopeManager?: EnvironmentScopeManager;
}

/**
 * Is `path` the ADR-0043 action page route — `/approvals/act` exactly,
 * optionally under one `/environments/:id` scope — and nothing under or beside
 * it? The membership gate's skip for the one route whose only credential is its
 * token (#22576). Exactly as wide as the route's own claim (`match: 'exact'`),
 * which is also why there is no `?` arm: a path carrying its query string is
 * not claimed by that route either.
 */
function isApprovalsActPath(path: string): boolean {
    return path.replace(/^\/environments\/[^/]+(?=\/)/, '') === APPROVALS_ACT_ROUTE;
}

/**
 * Whether `path` IS `prefix` or lies UNDER it — a prefix test that stops at a
 * segment boundary (#16263).
 *
 * The boundary is `'/'`, `'?'` or end-of-string. `charCodeAt` past the end
 * yields `NaN`, and `NaN` fails both comparisons, so the end-of-string case is
 * the `prefix.length === path.length` equality that `startsWith` already
 * established — no separate length check.
 *
 * ⛔ Not a general path utility and deliberately not exported: it exists for
 * the CONTROL-PLANE SKIP LIST, where the query form has to keep matching. A
 * domain's route claim is a different question with a different answer —
 * `DomainHandlerRegistry`'s `match: 'segment'`, which does not accept `'?'`
 * because a `?`-suffixed prefix is spelled as its own route there.
 */
function isPathWithinPrefix(path: string, prefix: string): boolean {
    if (!path.startsWith(prefix)) return false;
    const next = path.charCodeAt(prefix.length);
    return Number.isNaN(next) || next === 47 /* '/' */ || next === 63 /* '?' */;
}

/**
 * The protocol-standard discovery route, and the canonical spelling of the API
 * root (#17625).
 *
 * Read by exactly two sites — the root canonicalisation at the top of
 * `dispatch()` and the discovery branch that serves it — so "which route does
 * the bare root resolve to" is answered once. ⛔ Never re-spell either site as
 * a literal: the whole defect #17625 repairs was two places disagreeing about
 * what the empty path meant, and a third disagreement is one edit away if the
 * value is typed twice.
 *
 * It is also the string the ADR-0069 gate sees for a root request, which is
 * why the value has to be the ALLOW-LISTED route name rather than `'/'`:
 * `ALLOW_ROUTES` in `packages/core/src/security/auth-gate.ts` carries
 * `['discovery']` and nothing that matches a segment-less path.
 */
const DISCOVERY_ROUTE = '/discovery';

/**
 * `services.search`'s in-process remedy string (#7939), kept out of the
 * shared `inProcessServiceMessage('search')` path on purpose: that helper's
 * wording ("Kernel-internal service — consumed in-process via the service
 * registry") is written for `cache`/`queue`/`job` — kernel-managed contracts
 * with no HTTP surface *by construction*. A registered search service is the
 * opposite kind of occupant: an external engine (Elasticsearch/Meilisearch,
 * per `core-services.zod.ts`'s `REMEDY_DETAIL['search']`) that simply has no
 * *dispatcher* route to advertise. Reusing the shared sentence would call an
 * external engine "kernel-internal", which is false; this says the true thing
 * instead, and cross-references `capabilities.search` (a different question
 * about the same slot — see #7602 / PR #7937) rather than leaving readers to
 * wonder why an occupied slot never got a route.
 */
const SEARCH_IN_PROCESS_MESSAGE =
    "Search engine registered, but the dispatcher has no HTTP route for the 'search' slot — "
    + 'no dedicated search endpoint is mounted on its behalf. Cross-object search, where a host '
    + 'serves it, is reported separately by capabilities.search.';

/**
 * What `/ready` learned about the data plane on one probe (#13408).
 *
 * The two readings travel together because they are read together and expire
 * together: `primary` is only ever consulted to decide what `unhealthy` MEANS,
 * so a memo holding one without the other could answer a probe from a fresh
 * health reading and a stale verdict about which datasource matters.
 */
interface DriverReadiness {
    /** Registered drivers that cannot serve a query right now. */
    readonly unhealthy: string[];
    /**
     * Which datasource is the primary one — `undefined` when the question was
     * not asked because nothing was unhealthy (see {@link HttpDispatcher} —
     * `driverReadiness`), and an unresolved verdict when it was asked and could
     * not be answered.
     */
    readonly primary?: PrimaryDatasourceReading;
}

/**
 * The readiness handler's view of the #13408 primary-datasource criterion.
 *
 * Collapsed from {@link PrimaryDatasourceVerdict} to exactly two shapes on
 * purpose: the ruling gives every "cannot tell" the SAME consequence —
 *
 * > 判据解析失败或歧义时 ⇒ fail toward draining(宁可误摘不可静默保留)
 *
 * — so an engine that predates the probe, a probe that throws, and a
 * deployment whose system objects are genuinely split must be indistinguishable
 * at the point the status code is chosen. `reason` is carried for the operator,
 * ⛔ never to branch on.
 */
type PrimaryDatasourceReading =
    | { readonly kind: 'resolved'; readonly datasource: string }
    | { readonly kind: 'unresolved'; readonly reason: string };

/**
 * A `/ready` 200 body with the cluster driver's reading folded in (#31601).
 *
 * With no reading the body is returned AS GIVEN — the same object, no key
 * added — so a deployment the reading does not apply to (single node, or no
 * redis cluster driver) answers byte-identically to before. With one, the body
 * gains a `cluster` entry, and an unreachable store turns `status` into
 * `'degraded'` (PM decision D4: still 200 — see `clusterReadiness`).
 */
function withClusterReading<T extends { status: string }>(
    body: T,
    cluster: ClusterDriverHealth | undefined,
): T | (Omit<T, 'status'> & { status: string; cluster: ClusterDriverHealth }) {
    if (!cluster) return body;
    return { ...body, status: cluster.reachable ? body.status : 'degraded', cluster };
}

/**
 * A `/ready` 200 body with the boot seed's state folded in (#33233).
 *
 * With no reading — no seed pipeline on this kernel — the body is returned AS
 * GIVEN, the same object and no key added, so a deployment that seeds nothing
 * answers byte-identically to before. With one, the body gains `seed`:
 * `'pending'` while a source is still writing, then `'settled'` or `'failed'`
 * (see `./seed-readiness.ts`). The status code is not touched: a seed still
 * writing does not take a replica out of rotation.
 */
function withSeedReading<T extends { status: string }>(
    body: T,
    seed: SeedReadiness | undefined,
): T | (T & { seed: SeedReadiness }) {
    if (seed === undefined) return body;
    return { ...body, seed };
}

/**
 * Which kernels may answer a service lookup made for a request.
 *
 * - `'own-kernel'` (the default everywhere): the request's own kernel alone.
 *   On a host with one kernel that kernel is the host kernel, so its scoped
 *   lookup is the request's own and is asked as it always was. On a
 *   `kernel-resolver` host a request placed on a kernel of its own is served
 *   by that kernel and no other: a slot that kernel lacks reads as absent, and
 *   the door gives the answer it gives for an absent service.
 * - `'host-fallback'`: the request's own kernel first, then the host kernel's
 *   scoped lookup. Passed at exactly two call sites:
 *   ① {@link HttpDispatcher.resolveIdentityAuth}, the `auth` service a
 *   request's identity is judged with (its session read, the authentication
 *   gate, the API-key lifecycle policy). Only `auth`: every other read the
 *   identity step makes (`tenancy`, `settings`, its ObjectQL) is own-kernel.
 *   ② {@link HOST_TRANSPORT_SLOT}, the transport a same-origin forward is
 *   injected into.
 *
 * Every other member of {@link DomainHandlerDeps} reads `'own-kernel'`, so no
 * dispatcher door has a host-fallback lookup to reach for. The domain tests in
 * `./domains/door-own-kernel.test.ts` hold that, per member, and hold the set
 * of call sites that pass `'host-fallback'`.
 */
type ServiceReach = 'own-kernel' | 'host-fallback';

/**
 * The one slot a door's lookup reads with `'host-fallback'` reach: the HTTP
 * transport. It is no environment's service — a tenant kernel owns no socket
 * and registers none — and a same-origin `type: 'api'` forward is injected
 * into the host's raw app, which places it in the request's environment
 * ({@link resolverPlacedEnvironmentOf}) like any request it receives.
 */
const HOST_TRANSPORT_SLOT = 'http.server';

/**
 * [#32887] The environment a host's {@link KernelResolver} placed each request
 * in, kept beside the request and readable only through
 * {@link resolverPlacedEnvironmentOf}.
 *
 * A same-origin `type: 'api'` action forwards into the host's raw app, which
 * places the forwarded request as it places any request it receives. The
 * forward needs the placement's answer, not the signal that produced it: a
 * request placed by its bound hostname or its `X-Environment-Id` carries that
 * signal across, but one placed only by its scoped URL
 * (`/environments/:id/…`) does not — the forward targets the action's own
 * path — so on a shared origin it was placed in no environment. Kept off
 * {@link HttpProtocolContext} on purpose: a caller builds that object, and the
 * forward's routing identity must be the resolver's answer, never a field a
 * caller could pre-write.
 */
const resolverPlacements = new WeakMap<HttpProtocolContext, string>();

/**
 * The environment the host's {@link KernelResolver} placed this request in, as
 * the placement step left it: `undefined` when no resolver is wired (a single
 * kernel), when it placed the request in no environment, or in `platform` (the
 * control plane, not an environment).
 */
export function resolverPlacedEnvironmentOf(context: HttpProtocolContext | undefined): string | undefined {
    return context ? resolverPlacements.get(context) : undefined;
}

/**
 * The HTTP dispatch engine — translates an inbound (method, path, body, ctx)
 * request into a kernel response. Used directly by the framework's HTTP adapters
 * (express / fastify / nextjs / nestjs / nuxt / sveltekit / hono) and plugin-msw,
 * which need a *callable* dispatcher.
 *
 * NOTE: `createDispatcherPlugin()` is a different thing — a kernel plugin that
 * registers routes on a kernel-hosted HTTP server. It is NOT a drop-in for
 * adapters. Retiring this public class behind a `createHttpDispatcher()` factory
 * is tracked in #2380 (a deliberate adapter-API change, not yet done) — so this
 * is intentionally NOT marked `@deprecated` while no working replacement exists.
 */
export class HttpDispatcher {
    /**
     * The HOST kernel this dispatcher was constructed with — process-lifetime
     * state, never per-request. Everything that describes the replica rather
     * than a request (`/ready`, the driver-health probe, the single-environment
     * default) reads it directly; a request reads `context.kernel`
     * ({@link HttpProtocolContext.kernel}) instead. There is deliberately no
     * `this.kernel` (#5155).
     */
    private readonly defaultKernel: ObjectKernel;
    /**
     * The value served as `version` on `GET /health` and in the discovery
     * payload (#10993) — an injected `OS_RUNTIME_VERSION` stamp, falling back
     * to the resolved `@objectstack/runtime` package version. Resolved ONCE
     * here, at construction, not per request: it names the running process,
     * which cannot change over the dispatcher's lifetime. See
     * {@link resolveRuntimeVersion} for the derivation and the fallback
     * order.
     */
    private readonly runtimeVersion: string;
    private defaultProject?: { environmentId: string; orgId?: string };
    private kernelResolver?: KernelResolver;
    private scopeManager?: EnvironmentScopeManager;
    /**
     * ADR-0076 D11 step ③ decomposition seam — consulted by `dispatch()`
     * before the legacy if-chain. See {@link DomainHandlerRegistry}.
     */
    private readonly domainRegistry = new DomainHandlerRegistry();
    /**
     * Short-TTL memo for `/ready`'s driver probe (framework#3756). Kubernetes
     * polls readiness every few seconds per replica; without this, every poll
     * would be a database round-trip. One second is short enough that the
     * verdict tracks an outage within a single probe interval and long enough
     * that concurrent probes collapse onto one query.
     *
     * Holds the whole {@link DriverReadiness} reading, not just the unhealthy
     * names (#13408): the primary-datasource verdict is what decides whether
     * those names drain the replica, so caching one without the other would let
     * a fresh health reading be judged by a stale verdict.
     */
    private driverHealthMemo?: DriverReadiness & { at: number };
    private static readonly DRIVER_HEALTH_TTL_MS = 1_000;
    /**
     * Short-TTL memo for `/ready`'s cluster-driver probe (#31601), on the same
     * TTL and for the same reason as {@link driverHealthMemo}: a replica polled
     * every few seconds must not become a Redis round-trip per poll, and a
     * store that is down must not cost every concurrent probe its own timeout.
     * `reading` is `undefined` when the probe does not apply (see
     * {@link clusterReadiness}) — memoized too, so the answer "not declared"
     * costs nothing either.
     */
    private clusterHealthMemo?: { at: number; reading: ClusterDriverHealth | undefined };
    /**
     * When `true`, scoped data-plane routes enforce a
     * `sys_environment_member` lookup and return 403 for non-members.
     * Defaults to `true` when a environmentId is resolvable — legacy callers
     * can opt out via the third constructor argument (see
     * `DispatcherConfig.enforceProjectMembership`).
     */
    private enforceMembership: boolean;

    /**
     * @param _envRegistryIgnored — RETIRED (ADR-0006 Phase 5). Environment
     * resolution moved behind the host's {@link KernelResolver}; the
     * positional parameter is kept so existing 3-arg callers keep compiling,
     * but its value is ignored.
     */
    constructor(kernel: ObjectKernel, _envRegistryIgnored?: unknown, options?: HttpDispatcherOptions) {
        this.defaultKernel = kernel;
        this.runtimeVersion = resolveRuntimeVersion();
        const resolveService = (name: string): any => {
            try { return (kernel as any).getService?.(name); } catch { return undefined; }
        };
        this.enforceMembership = options?.enforceProjectMembership ?? true;
        // ADR-0006 kernel-resolution seam — the host's resolver owns env
        // resolution + kernel selection. Optional service so single-environment
        // hosts that register none are unchanged.
        this.kernelResolver = options?.kernelResolver ?? resolveService('kernel-resolver');
        this.scopeManager = options?.scopeManager ?? resolveService('scope-manager');
        // Single-project default is resolved lazily on first request — the
        // plugin that registers it (`createSingleEnvironmentPlugin`) may run
        // its `init()` after the HttpDispatcher is constructed.
        this.registerBuiltinDomains();
    }

    /**
     * The explicit dispatcher-facility contract extracted domain bodies run
     * against (ADR-0076 D11 step ③ PR-2). One instance per dispatcher;
     * methods bound here are the ONLY dispatcher surface a domain module may
     * touch — see {@link DomainHandlerDeps}.
     */
    private readonly domainDeps: DomainHandlerDeps = {
        // [#4127] Both are slot-typed on the deps contract now (`resolveService`
        // via overloads, since it also takes non-core names like `protocol`).
        // The parameters are annotated because an arrow cannot be contextually
        // typed against an overloaded signature. Resolution below stays
        // name-based and unchanged — the typing lives in what the DOMAINS see.
        //
        // [#5155] Every kernel-reading facility takes the REQUEST as its first
        // parameter. This object is built once and shared by every request the
        // host serves, so it cannot hold "the kernel of the request in flight"
        // — there is no such thing here. The request carries its own.
        //
        // Every kernel-reading member below reads the request's OWN kernel
        // alone (`ServiceReach` 'own-kernel'): a door is served only by the
        // kernel the request was placed on. The transport slot is the one
        // name read with host reach (`HOST_TRANSPORT_SLOT` says why).
        resolveService: (context: HttpProtocolContext, name: string, environmentId?: string) =>
            this.resolveService(this.requestKernel(context), name, environmentId,
                name === HOST_TRANSPORT_SLOT ? 'host-fallback' : 'own-kernel'),
        // The `auth` a request's identity is judged with, for a door that
        // signs a credential under the same policy admission judges it by.
        resolveIdentityAuth: (context: HttpProtocolContext, options?: { faultIsOutage?: boolean }) => this.resolveIdentityAuth(context, options),
        // [#15900] The classified lookup, reachable from a DOMAIN gate. The
        // identity step has read `tenancy` this way since #15366/PR #15909; the
        // two gates that decide a mint and an install-wide activation write ask
        // the same question about the same fact, so they read it the same way.
        // The probe above is untouched — this adds a second, opted-into path,
        // it does not reroute a name for every domain (#15900 option C).
        resolveServiceOrLoud: (context: HttpProtocolContext, name: string, environmentId?: string) =>
            this.resolveServiceOrLoud(this.requestKernel(context), name, environmentId),
        // The same lookup with its two quiet misses told apart, for a door
        // whose answer differs between them (the `knowledge_source` save
        // doors). Opted into per call site, as the member above is.
        classifyServiceOrLoud: (context: HttpProtocolContext, name: string, environmentId?: string) =>
            this.classifyService(this.requestKernel(context), name, environmentId),
        getService: (context: HttpProtocolContext, name: string) =>
            this.getService(this.requestKernel(context), name as Parameters<HttpDispatcher['getService']>[1]),
        getObjectQL: (context, environmentId) =>
            this.getObjectQLService(this.requestKernel(context), environmentId),
        // Reads off the request's OWN resolved kernel — never the scoped
        // factory, never the host kernel. See the deps contract note.
        // [#4127 batch 4] Annotated for the same reason as the two above: an
        // arrow cannot be contextually typed against an overloaded signature.
        getRequestKernelService: async (context: HttpProtocolContext, name: string) => {
            const k: any = this.requestKernel(context);
            return typeof k?.getServiceAsync === 'function'
                ? k.getServiceAsync(name)
                : k?.getService?.(name);
        },
        success: (data, meta) => this.success(data, meta),
        // [#24914, ruling B′] `extra` is the declared `userMessage` slot only
        // (see the deps contract); an absent one passes nothing, so a call
        // without it builds exactly the envelope it always built.
        error: (message, code, details, extra) => this.error(
            message, code, details, undefined,
            typeof extra?.userMessage === 'string' ? { userMessage: extra.userMessage } : undefined,
        ),
        routeNotFound: (route) => this.routeNotFound(route),
        errorFromThrown: (e, fallbackStatus) => this.errorFromThrown(e, fallbackStatus),
        resolveActiveOrganizationId: (context) => this.resolveActiveOrganizationId(context),
        announceKernelEvent: async (context, event, payload) => {
            const k: any = this.requestKernel(context);
            if (k?.context?.trigger) await k.context.trigger(event, payload);
        },
        logger: (this as any).logger,
        getDefaultEnvironmentId: () => this.resolveDefaultProject()?.environmentId,
        isMultiTenantHost: () => !!this.kernelResolver,
        resolveProjectKernelObjectQL: async (context) => {
            if (!this.kernelResolver || !context.environmentId || context.environmentId === 'platform') return null;
            try {
                const projectKernel: any = await this.kernelResolver.resolveKernel(context, this.defaultKernel);
                if (projectKernel) {
                    // The swap this seam owns, written where it belongs: on THIS
                    // request. Its callers keep making `deps.*` lookups
                    // afterwards and must see the swapped kernel — but only they
                    // may (#5155).
                    context.kernel = projectKernel;
                    if (typeof projectKernel.getServiceAsync === 'function') {
                        return await projectKernel.getServiceAsync('objectql').catch(() => null);
                    }
                }
            } catch { /* fall back to defaultKernel resolution downstream */ }
            return null;
        },
        getRegisteredAiRoutes: (context) => (this.requestKernel(context) as any)?.__aiRoutes,
        isRequestKernelReady: (context) => {
            const kernel = this.requestKernel(context);
            return typeof kernel?.hasBootPhaseSettled === 'function'
                && kernel.hasBootPhaseSettled('kernel:ready') === true;
        },
    };

    /**
     * The kernel a given request is served from — the ONE place that answers
     * it (#5155).
     *
     * `resolveRequestScope` writes {@link HttpProtocolContext.kernel} on every
     * request that goes through `dispatch()` or the declarative-endpoint
     * fallback. A context that never went through it has not been placed in
     * any environment, and the honest answer for one of those is the HOST
     * kernel — which is what a single-environment deployment serves from
     * anyway. It is emphatically NOT "whichever tenant resolved most
     * recently", which is what a dispatcher-level field answered before.
     *
     * Domains must never write this fallback themselves: a `??` at a call site
     * is how a second, quieter answer to "which kernel" gets born.
     */
    private requestKernel(context: HttpProtocolContext | undefined): any {
        return context?.kernel ?? this.defaultKernel;
    }

    /**
     * Whether this dispatcher serves a multi-tenant host (a `kernel-resolver`
     * is wired, so each request may resolve to a different per-project
     * kernel). Consulted by the dispatcher plugin's capability-conditional
     * route mounting (#3891 follow-through): on a multi-tenant host, route
     * mounts are host-global while optional services live per project kernel,
     * so "is the capability installed" is a per-request question the domain
     * handler answers — never a mount-time one.
     */
    isMultiTenantHost(): boolean {
        return !!this.kernelResolver;
    }

    /**
     * Resolve the per-request ENVIRONMENT, kernel and identity envelope — the
     * step {@link dispatch} performs before any handler runs, extracted so a
     * caller that serves from OUTSIDE the route pipeline gets the SAME answers
     * rather than a lookalike.
     *
     * It mutates `context` in place, exactly as it always did inside
     * `dispatch()`: the host's resolver writes `environmentId` (+ `dataDriver`),
     * the identity step writes `executionContext`, and `context.kernel` is set
     * to the kernel this request is served from.
     *
     * That last one used to be a dispatcher FIELD (#5155). One dispatcher
     * serves the whole host, so a field could only ever hold "the kernel of
     * the request that resolved most recently" — and every reader of it sat
     * behind at least one `await`. Writing it on the context is what makes two
     * interleaved requests on two environments independent.
     *
     * ## Its one out-of-band caller (#5040 E5b)
     *
     * The declarative-endpoint step runs in the transport's
     * `setFallbackHandler` seam, which `dispatch()` deliberately never sees
     * (#5090 keeps unmatched requests out of the dispatch pipeline). But that
     * step DELEGATES into `callData` and the automation service, so it needs
     * precisely what a `/data` request has: the request's kernel, its
     * environment, its driver, and its `ExecutionContext`. Restating this block
     * there would be a second, weaker identity resolution — and #4936 is the
     * record of what a data call with no `ExecutionContext` does: it reads as
     * the system principal with RLS bypassed.
     *
     * `cleanPath` is the dispatcher's cleaned route path (trailing slash
     * trimmed). It feeds URL parsing hints and the MCP-only OAuth decision
     * below, nothing else.
     */
    async resolveRequestScope(context: HttpProtocolContext, cleanPath: string): Promise<void> {
        await this.resolveRequestKernel(context, cleanPath);
        await this.resolveRequestIdentity(context, cleanPath);
    }

    /**
     * The scope this same request would have if it presented no credential: the
     * environment, kernel and driver it is already placed on, and the guest
     * principal the identity step gives a signed-out request. Read by the
     * declarative-endpoint fallback for a caller an endpoint serves as a guest
     * (`servesSignedInCallerAsGuest`, `flow-start-admission.ts`).
     *
     * `undefined` when no guest principal resolves, so the caller is never
     * served without a principal.
     */
    async resolveGuestScope(context: HttpProtocolContext, cleanPath: string): Promise<HttpProtocolContext | undefined> {
        const { executionContext: _person, admission: _credential, ...placed } = context;
        const guest: HttpProtocolContext = { ...placed };
        await this.resolveRequestIdentity(guest, cleanPath, true);
        const ec = guest.executionContext;
        return ec?.principalKind === 'guest' && !ec.userId ? guest : undefined;
    }

    /**
     * The IDENTITY half of {@link resolveRequestScope}, on the kernel the request
     * is already placed on. `signedOut` resolves it as a request that presents no
     * credential ({@link resolveGuestScope}).
     */
    private async resolveRequestIdentity(context: HttpProtocolContext, cleanPath: string, signedOut = false): Promise<void> {
        // ── Identity Resolution (RBAC/RLS/FLS context) ──
        // Resolve once per request; SecurityPlugin middleware reads
        // ctx.userId/roles/permissions/tenantId via opCtx.context.
        try {
            context.executionContext = await this.timedResolveExecutionContext({
                // [#13906 decision 1 A] `resolveService` is a capability PROBE:
                // its fallback chain absorbs every rejection at every step and
                // answers `undefined`, which is the right shape for "is this
                // optional service installed" and the wrong shape for the ONE
                // authorization INPUT the resolver reads through this facade.
                // For `tenancy` the resolver must see the registry's CLASSIFIED
                // rejection — branded "never registered" (absorbed, the
                // supported no-tenancy composition) versus unbranded
                // "registered and failed to build" (re-raised, so the door
                // answers 503 instead of admitting on a posture it could not
                // read). Every other name keeps the probe.
                // `auth` is read with the identity reach (`ServiceReach` ①,
                // `resolveIdentityAuth`); every other name, `tenancy` and
                // `settings` included, off the request's own kernel alone.
                getService: (n: string) => n === 'auth'
                    ? this.resolveIdentityAuth(context)
                    : n === 'tenancy'
                        ? this.resolveServiceOrLoud(this.requestKernel(context), n, context.environmentId)
                        : this.resolveService(this.requestKernel(context), n, context.environmentId),
                // Resolve ObjectQL from the per-request kernel DIRECTLY. The scoped
                // `resolveService('objectql', envId)` factory can return a different
                // instance that doesn't see THIS env's rows (the gotcha
                // `handleActions` works around) — which made the api-key lookup miss
                // `sys_api_key` on the MCP path and reject valid keys with 401, while
                // REST accepted them (rest-server resolves identity via
                // `kernel.getServiceAsync('objectql')`). Resolving off THIS REQUEST's
                // kernel keeps REST + MCP identity resolution aligned; falls back to
                // the scoped path when the kernel can't hand back an objectql
                // directly. [#5155] `context.kernel`, not a dispatcher field — this
                // closure runs after several awaits, which is exactly where a shared
                // field used to be rewritten by the next request.
                getQl: async () => {
                    const k: any = this.requestKernel(context);
                    if (k && typeof k.getServiceAsync === 'function') {
                        const ql = await k.getServiceAsync('objectql').catch(() => undefined);
                        if (ql && (ql.registry || typeof ql.find === 'function')) return ql;
                    }
                    return this.getObjectQLService(this.requestKernel(context), context.environmentId);
                },
                request: context.request,
                // OAuth 2.1 access tokens are honoured ONLY on the MCP
                // surface (#2698): their coarse tool-family scopes are
                // enforced at MCP tool dispatch, which other routes don't do.
                // Matches the plain and `/environments/:environmentId`-scoped
                // route forms (the scoped prefix is stripped only by the caller,
                // later, which is why this tests the still-scoped path).
                //
                // Third reading of the one scoped-URL convention, and it carried
                // the same pre-ADR-0006 `/projects/` residue as the strip in
                // `dispatch()`. On its own that was unobservable — a scoped
                // `/mcp` URL never reached the MCP domain at all — so repairing
                // the strip is exactly what makes this line reachable, and the two
                // have to move together: left behind, scoped MCP callers would
                // reach the domain with their OAuth 2.1 access tokens refused.
                acceptOAuthAccessToken: /^(?:\/environments\/[^/]+)?\/mcp(?:[/?]|$)/.test(cleanPath),
                // [#23287] Kept on THIS request, beside the envelope, for the
                // ADR-0069 gate below (`enforceAuthGate`).
                onAdmission: (admission) => { context.admission = admission; },
                ...(signedOut ? { signedOut } : {}),
            });
        } catch (err) {
            // [#13906 decision 1 A / commit 6a180e42d] The ONE fault that must stay loud:
            // an authorization input that exists and could not be read (a
            // failed permission-store read, a `tenancy` service that is
            // registered and failed to build). Swallowing it here answered an
            // outage as an anonymous request — a 401 byte-identical to a caller
            // with no credential, which is the "changed disguise" the shared
            // `rethrowAuthzStoreUnavailable` exists to end. It re-raises that
            // class by brand and returns `undefined` for everything else, so
            // every other fault still degrades exactly as before.
            //
            // [#23367, ruling A item 3] The one other throw that leaves: a key
            // its own lifecycle refused (revoked, expired, inactive). It is a
            // verdict on the credential presented, not an absent one, and it
            // carries its declared 403 and ledger code, which the transport's
            // error render answers. Matched by brand, so every unbranded fault
            // still falls through to the anonymous request below.
            if (isApiKeyLifecycleRefusalError(err)) throw err;
            rethrowAuthzStoreUnavailable(err);
            // anonymous request — leave executionContext undefined
        }
    }

    /**
     * The ENVIRONMENT and KERNEL half of {@link resolveRequestScope}: the
     * resolver hints parsed from the route path, then the placement
     * ({@link placeRequestOnKernel}). A resolver that throws throws out of
     * here, as it throws out of `dispatch()`.
     */
    private async resolveRequestKernel(context: HttpProtocolContext, cleanPath: string): Promise<void> {
        // ── Environment Resolution + Multi-Kernel Routing (ADR-0006 Phase 5) ──
        // The host's KernelResolver owns the whole step: it resolves the
        // request to an environment (hostname / header / session / defaults —
        // strategy lives in the cloud distribution), SETS
        // `context.environmentId` (+ `dataDriver`), and returns the kernel to
        // serve from. The dispatcher only contributes parsing hints. No
        // resolver registered → single-environment: every request serves from
        // `defaultKernel` with no environment context.
        this.prepareResolverHints(context, cleanPath);
        await this.placeRequestOnKernel(context);
    }

    /**
     * The placement both doors share, once the resolver hints are on
     * `context`: the host's {@link KernelResolver} (or `defaultKernel`) and
     * the scope touch, written onto `context` exactly as `dispatch()` writes
     * them. A resolver that throws throws out of here.
     *
     * Its second caller is the host action door ({@link dispatchHostAction},
     * the published `dispatchAction`), whose caller the host already
     * authenticated and whose request has no URL: it writes the same two
     * hints from the call's VALUES ({@link placeHostActionRequest}) and is
     * placed by this same step, never a lookalike.
     */
    private async placeRequestOnKernel(context: HttpProtocolContext): Promise<void> {
        // [#5155] The resolved kernel is written on the REQUEST, not on the
        // dispatcher. Two requests interleaving across the awaits below (and
        // across every await their handlers make afterwards) each keep their
        // own; before this, the second resolution silently moved the first
        // request onto the second one's environment.
        if (this.kernelResolver) {
            context.kernel = (await this.kernelResolver.resolveKernel(context, this.defaultKernel)) ?? this.defaultKernel;
            // [#32887] What the resolver answered, kept for the api forward
            // ({@link resolverPlacedEnvironmentOf}). Read here, before any door
            // writes a fallback environment, so a request nothing placed
            // routes nothing.
            const placed = context.environmentId;
            if (typeof placed === 'string' && placed !== '' && placed !== 'platform') resolverPlacements.set(context, placed);
            else resolverPlacements.delete(context);
        } else {
            context.kernel = this.defaultKernel;
        }

        // Touch scope for TTL/LRU tracking in shared-kernel mode
        if (this.scopeManager && context.environmentId && context.environmentId !== 'platform') {
            this.scopeManager.touch(context.environmentId);
        }
    }

    /**
     * The action-execution facilities — the `deps` argument
     * `action-execution.callData(deps, …)` takes — bound to this dispatcher's
     * per-request kernel.
     *
     * Every live data path already calls `callData` with exactly this object;
     * it reaches them as part of {@link DomainHandlerDeps} because they are
     * domain modules. The declarative-endpoint step is not a domain module (it
     * serves from the fallback seam, outside `dispatch()`), so it needs the same
     * object by a name it can ask for. Exposing the NARROW `ActionExecutionDeps`
     * view rather than the whole dispatcher-facility contract is the point: the
     * endpoint executor may look services up and run data calls, and nothing
     * else.
     */
    get actionExecutionDeps(): ActionExecutionDeps {
        return this.domainDeps;
    }

    /**
     * [ADR-0151 D3 rule 3] The action declarations this request's environment
     * serves, read as the trigger routes read them for flow start admission's
     * rule 2b (`servedActionDeclarations`, `domains/automation.ts`). The
     * declared-endpoint step starts a flow by name outside `dispatch()`, so it
     * asks for the same rows here: an AI service account's start of a flow
     * that a confirmation-gated action targets is refused at a flow endpoint
     * as at the trigger routes.
     */
    flowStartActionDeclarations(context: HttpProtocolContext): Promise<readonly FlowStartActionDeclaration[]> {
        return servedActionDeclarations(this.domainDeps, context);
    }

    /**
     * ADR-0076 D11 step ③ — seed the domain registry with the domains lifted
     * out of the `dispatch()` if-chain. Bodies of the four service-backed
     * domains live under `./domains/` (PR-2); `/health` + `/ready` stay
     * inline because their "body" IS dispatcher state (kernel lifecycle).
     * Registration stays dispatcher-owned for multi-provider service slots —
     * see {@link DomainHandlerRegistry} for the rationale.
     */
    private registerBuiltinDomains(): void {
        // GET /health — liveness probe (was branch "0b").
        //
        // Deliberately checks NOTHING beyond "this process is executing code",
        // and must stay that way (framework#3756). A failing liveness probe
        // makes the orchestrator RESTART the pod — which cannot fix an
        // unreachable database, but would put every replica into a restart
        // storm for the duration of the outage and kill in-flight requests
        // that had nothing to do with the data layer. The dependency check
        // belongs on `/ready`, whose failure mode (leave the LB rotation) is
        // the one that actually helps.
        //
        // [#15910] `liveness: true` extends that promise from this handler's
        // BODY to the whole REQUEST (maintainer ruling 2026-09-06, decision
        // batch #57, option C — verbatim 「同意」). The handler checked nothing,
        // but `dispatch()`'s identity step ran before it and read the tenancy
        // posture, so after #15909 a `tenancy` service that was registered and
        // failed to build answered an uncredentialed `GET /health` with 503 —
        // the restart loop this comment already argues against, arriving
        // through the preamble instead of through the body. The flag is read by
        // `DomainHandlerRegistry.resolveLiveness`; see the carve-out at the head
        // of `dispatch()` for why the set is derived and never listed.
        this.domainRegistry.register({
            prefix: '/health', match: 'exact', methods: ['GET'], liveness: true,
            handler: async () => ({
                handled: true,
                response: this.success({
                    status: 'ok',
                    timestamp: new Date().toISOString(),
                    version: this.runtimeVersion,
                    uptime: typeof process !== 'undefined' ? process.uptime() : undefined,
                }),
            }),
        });
        // GET /ready — k8s / load-balancer readiness probe (was branch "0b2").
        // 200 only when the kernel is fully running AND the data plane this
        // replica depends on can serve a query. 503 while booting
        // (idle/initializing) or shutting down (stopping/stopped) so a load
        // balancer stops routing to this replica BEFORE in-flight requests are
        // drained and the server closes (graceful rolling restart).
        //
        // WHICH driver failures drain the replica is the #13408 ruling
        // (2026-08-31, 第 6 场总监席决裁批 #12, maintainer verbatim 「同意」):
        // only the PRIMARY/default datasource. A secondary/tenant datasource's
        // failure is reported in the 200 body and drains nothing.
        //
        // ⚠️ framework#3756 is NOT overturned by that, and its comment is
        // rewritten here rather than deleted. Its reasoning was a QUANTIFIED
        // claim — "a replica that would fail 100% of its requests" — and that
        // antecedent still holds wherever it was measured: in a
        // single-datasource deployment the primary IS the only source, so this
        // handler still answers 503 for exactly the case #3756 fixed. What
        // #3756's reasoning never covered is the multi-datasource shape, where
        // a tenant's misconfigured datasource fails SOME requests and the old
        // implementation drained every replica anyway — including replicas
        // serving a perfectly healthy Postgres. #13408 carves out that branch;
        // it does not revisit the single-datasource one.
        //
        // ⛔ The rejected fourth option stays rejected: a failed driver is
        // never filtered OUT of this response to make it green. It is named in
        // `degraded.drivers` on the 200 precisely so alerting still sees it.
        //
        // [#33233] Both 200 bodies also say whether the boot seed has landed
        // (`seed: 'pending' | 'settled' | 'failed'`, see `withSeedReading`),
        // so a process that does not hold the `os serve` IPC channel can wait
        // for it. It never changes the status code.
        this.domainRegistry.register({
            prefix: '/ready', match: 'exact', methods: ['GET'],
            handler: async () => {
                // [#5155] The HOST kernel, deliberately: readiness is a
                // property of this replica, not of whichever tenant happens to
                // have made the last request.
                const host: any = this.defaultKernel;
                const state: string = typeof host?.getState === 'function'
                    ? host.getState()
                    : 'running';
                if (state !== 'running') {
                    return { handled: true, response: this.error('Service not ready', 503, { state }) };
                }
                const { unhealthy, primary } = await this.driverReadiness();
                if (unhealthy.length === 0) {
                    const cluster = await this.clusterReadiness();
                    const body = withSeedReading({ status: 'ready', state }, readSeedReadiness(host));
                    return { handled: true, response: this.success(withClusterReading(body, cluster)) };
                }
                // #13408: drain only when the PRIMARY datasource is the one
                // that is down — or when we could not establish which
                // datasource that is. Every other path below falls through to
                // the 503, which is the ruled fail-toward-draining direction
                // written as control flow: staying in rotation needs a POSITIVE
                // reading (a resolved primary, absent from the unhealthy set),
                // never the absence of a negative one.
                if (primary?.kind === 'resolved' && !unhealthy.includes(primary.datasource)) {
                    const cluster = await this.clusterReadiness();
                    return {
                        handled: true,
                        // The healthy 200 body is untouched — `degraded` appears
                        // only on this branch, so a probe consumer that never
                        // sees a degraded secondary sees exactly what it saw
                        // before #13408.
                        response: this.success(withClusterReading(withSeedReading({
                            status: 'ready',
                            state,
                            degraded: { drivers: unhealthy, primaryDatasource: primary.datasource },
                        }, readSeedReadiness(host)), cluster)),
                    };
                }
                // Byte-identical to the pre-#13408 envelope, deliberately: this
                // is still framework#3756's answer, and a single-datasource
                // deployment must not be able to tell that this handler changed.
                return {
                    handled: true,
                    response: this.error('Data driver unavailable', 503, {
                        state,
                        drivers: unhealthy,
                    }),
                };
            },
        });
        this.domainRegistry.register(createAnalyticsDomain(this.domainDeps));
        this.domainRegistry.register(createI18nDomain(this.domainDeps));
        this.domainRegistry.register(createNotificationsDomain(this.domainDeps));
        this.domainRegistry.register(createSecurityDomain(this.domainDeps));
        for (const route of createKeysDomains(this.domainDeps)) this.domainRegistry.register(route);
        // No `/storage` domain (#4087): the dispatcher's two-route bridge was
        // retired. `/api/v1/storage` is service-storage's surface — it mounts
        // the presigned / chunked / signed-URL protocol autonomously on the
        // host http-server. See route-ledger.ts for the disposition.
        this.domainRegistry.register(createUiDomain(this.domainDeps));
        this.domainRegistry.register(createShareLinksDomain(this.domainDeps));
        this.domainRegistry.register(createPackagesDomain(this.domainDeps));
        this.domainRegistry.register(createAutomationDomain(this.domainDeps));
        this.domainRegistry.register(createAuthDomain(this.domainDeps));
        // The ADR-0043 action page for a kernel with no raw app (#22438,
        // ruling A, segment 2): exactly `/approvals/act`, forwarded to the
        // `approvals` slot's `handleActionPage`. See `./domains/approvals.ts`.
        this.domainRegistry.register(createApprovalsActDomain(this.domainDeps));
        // The webhook redeliver door for a kernel with no raw app (#22755,
        // segment 2 of #22564's stage 2; ruling A on #22438): exactly
        // `POST /webhooks/redeliver`, forwarded to the `webhooks` slot's
        // `handleRedeliver`, resolved per request. See `./domains/webhooks.ts`.
        this.domainRegistry.register(createWebhooksRedeliverDomain(this.domainDeps));
        // `POST /webhooks/test`, forwarded to the same slot's optional
        // `handleTest` (#40711): one test delivery through the outbox.
        this.domainRegistry.register(createWebhooksTestDomain(this.domainDeps));
        // `POST /jobs/run-again` (#45722): run a failed background job once more. See `./domains/jobs.ts`.
        this.domainRegistry.register(createJobsRunAgainDomain(this.domainDeps));
        // The three comment doors and the comment threads read for a kernel
        // with no `http.server` (#36469, #39134; ruling A on #22438): exactly
        // their four method and path shapes, forwarded to the `comments`
        // slot's `handleCommentDoor`, resolved per request. See
        // `./domains/comments.ts`.
        this.domainRegistry.register(createCommentsDomain(this.domainDeps));
        // The personal-view delete door and the attachment's own doors for a kernel with no `http.server` (#36506; ruling A on
        // #22438): exactly their method and path shapes, forwarded to the
        // REQUEST kernel's `personal-views` / `file-attachments` member, read
        // per request. See `./domains/own-door-bridge.ts`.
        this.domainRegistry.register(createPersonalViewsDomain(this.domainDeps));
        this.domainRegistry.register(createAttachmentsDomain(this.domainDeps));
        // The task and note delete doors for a kernel with no `http.server`
        // (#40893): forwarded to the REQUEST kernel's `task-notes` member.
        // See `./domains/task-notes.ts`.
        this.domainRegistry.register(createTaskNotesDomain(this.domainDeps));
        // [#39920] The calendar subscription doors (plugin-auth's calendar-feed-routes.ts).
        this.domainRegistry.register(createCalendarFeedsDomain(this.domainDeps));
        // The print door for a kernel with no `http.server` (#36840): exactly
        // `POST /print/records`, forwarded to the REQUEST kernel's `print`
        // service's `handlePrintDoor`. See `./domains/print.ts`.
        this.domainRegistry.register(createPrintDomain(this.domainDeps));
        this.domainRegistry.register(createAiDomain(this.domainDeps));
        this.domainRegistry.register(createActionsDomain(this.domainDeps));
        for (const route of createMcpDomains(this.domainDeps)) this.domainRegistry.register(route);
        this.domainRegistry.register(createMetaDomain(this.domainDeps));
        this.domainRegistry.register(createDataDomain(this.domainDeps));
    }

    /**
     * Public registration seam for follow-up D11 domain PRs: an owning
     * service package registers its normalized handler here instead of the
     * dispatcher hard-coding another if-branch. Entries are consulted before
     * the legacy if-chain, first match wins.
     */
    registerDomainHandler(route: DomainRoute): void {
        this.domainRegistry.register(route);
    }

    /**
     * One readiness reading of the data plane, memoized for
     * {@link DRIVER_HEALTH_TTL_MS} (framework#3756 — k8s polls every few
     * seconds and this must not become a database round-trip per poll).
     *
     * ⭐ The primary-datasource criterion is resolved ONLY when something is
     * already unhealthy, and that ordering is load-bearing rather than a
     * micro-optimization. It is what makes #13408 a strict carve-out: every
     * deployment whose drivers are all healthy takes the identical path it took
     * before, so the new criterion cannot introduce a way to LOSE a 200. The
     * only transition this change can produce is 503 → 200, on the one branch
     * the ruling opened.
     */
    private async driverReadiness(): Promise<DriverReadiness> {
        const memo = this.driverHealthMemo;
        if (memo && Date.now() - memo.at < HttpDispatcher.DRIVER_HEALTH_TTL_MS) {
            return memo;
        }
        const unhealthy = await this.unhealthyDrivers();
        const reading: DriverReadiness = unhealthy.length === 0
            ? { unhealthy }
            : { unhealthy, primary: this.primaryDatasource() };
        this.driverHealthMemo = { at: Date.now(), ...reading };
        return reading;
    }

    /**
     * The cluster driver's reachability, for `/ready` (#31601) — or `undefined`
     * when the reading does not apply, which leaves the body exactly as it was.
     *
     * Applies only behind BOTH halves of the cloud epic #3814 R3 ruling, read
     * verbatim: 「同意：每张卡都只在"声明多副本并接上 Redis 驱动"时才生效」 —
     * the operator DECLARES a multi-node deployment (`declaresMultiNode`, the
     * same predicate the split-brain guard and the shared cache read), AND the
     * registered `cluster` service runs the `redis` driver and offers its
     * connection. A single-node boot never resolves the `cluster` service here,
     * so its readiness probe does exactly the work it did before.
     *
     * ⭐ Reports, never drains — PM decision D4: an unreachable store answers
     * 200 with `status: 'degraded'`, not 503. Every replica loses a shared store
     * at the same moment, so a 503 here would take EVERY replica out of
     * rotation and turn a degraded cluster into a total outage while the
     * database, still the source of truth, can serve. Which is also why it is
     * consulted only on the 200 branches: the booting / stopping 503 and the
     * primary-datasource 503 are reached before it and stay byte-identical.
     *
     * Never throws: `probeClusterDriverHealth` answers every probe failure as a
     * reading, and a `cluster` lookup that throws reads as "not applicable" —
     * the declaration is still loud at boot, where the split-brain guard and
     * the shared cache read it.
     */
    private async clusterReadiness(): Promise<ClusterDriverHealth | undefined> {
        const memo = this.clusterHealthMemo;
        if (memo && Date.now() - memo.at < HttpDispatcher.DRIVER_HEALTH_TTL_MS) {
            return memo.reading;
        }
        let reading: ClusterDriverHealth | undefined;
        if (declaresMultiNode(typeof process !== 'undefined' ? process.env : {})) {
            let cluster: unknown;
            try {
                // [#5155] Host kernel — see the `/ready` handler.
                cluster = (this.defaultKernel as any)?.getService?.('cluster');
            } catch {
                cluster = undefined;
            }
            reading = await probeClusterDriverHealth(cluster, 'redis');
        }
        this.clusterHealthMemo = { at: Date.now(), reading };
        return reading;
    }

    /**
     * WHICH datasource is the primary one, as this replica can read it —
     * the #13408 criterion, consulted through the engine because the ruling
     * requires 「判据的判定逻辑单点实现」 and the five-step routing order that
     * decides it lives in `ObjectQL.resolvePrimaryDatasource()`. ⛔ Never
     * re-derive it here: a second implementation of "which datasource carries
     * `sys_*`" is exactly the drift the single-point requirement forbids.
     *
     * ⭐ Fails toward DRAINING — the opposite direction from
     * {@link unhealthyDrivers}, and the asymmetry is the ruling, not an
     * oversight:
     *
     * > 判据解析失败或歧义时 ⇒ fail toward draining(宁可误摘不可静默保留),
     * > 并有钉断言这个方向
     *
     * `unhealthyDrivers` fails open because an inconclusive HEALTH probe must
     * not black-hole a working deployment. This one fails closed because it is
     * only ever reached when a driver IS positively unhealthy: the question on
     * the table is no longer "is anything wrong" but "may we keep serving
     * anyway", and an unreadable criterion is not permission. Every failure
     * class — no engine, an engine predating the probe, a throwing probe, a
     * malformed verdict, a genuinely split deployment — lands on `unresolved`,
     * and the handler drains on all of them.
     */
    private primaryDatasource(): PrimaryDatasourceReading {
        try {
            // Same slot and same [#4251] argument as `unhealthyDrivers`: the
            // `data` ledger entry stays the narrow `IDataEngine` view, and the
            // one wider member probed is named structurally.
            let engine: (IDataEngine & { resolvePrimaryDatasource?: () => PrimaryDatasourceVerdict })
                | undefined;
            try {
                // [#5155] Host kernel — see the `/ready` handler.
                engine = (this.defaultKernel as any)?.getService?.('data');
            } catch {
                return { kind: 'unresolved', reason: 'data-service-unreadable' };
            }
            if (typeof engine?.resolvePrimaryDatasource !== 'function') {
                return { kind: 'unresolved', reason: 'engine-cannot-name-a-primary-datasource' };
            }
            const verdict = engine.resolvePrimaryDatasource();
            // `resolved === true` is required positively: a verdict that is
            // undefined, malformed, or carries an empty name must not be able
            // to keep a replica in rotation.
            if (verdict && verdict.resolved === true
                && typeof verdict.datasource === 'string' && verdict.datasource.length > 0) {
                return { kind: 'resolved', datasource: verdict.datasource };
            }
            const reason = verdict && verdict.resolved === false ? verdict.reason : 'malformed-verdict';
            return { kind: 'unresolved', reason };
        } catch {
            return { kind: 'unresolved', reason: 'primary-datasource-probe-threw' };
        }
    }

    /**
     * Names of the data drivers that cannot serve a query right now, for
     * `/ready` (framework#3756). Empty means "no driver positively reports
     * itself down" — which includes every case where we cannot tell.
     *
     * Fails OPEN by design, and the asymmetry is deliberate: readiness gates
     * whether this replica receives ANY traffic, so an inconclusive probe must
     * not black-hole a working deployment. A kernel with no data engine (lite
     * kernels, edge, metadata-only hosts), an engine predating
     * `checkDriversHealth`, or a probe that itself throws all read as ready —
     * exactly as they did before this check existed. Only a driver that
     * positively reports itself unhealthy takes the replica out.
     *
     * ⚠️ This answers WHICH drivers are down, never whether that should drain
     * the replica — {@link primaryDatasource} answers the second question and
     * fails in the OPPOSITE direction. Reading this method's fail-open posture
     * as the whole readiness posture is the #13408 mistake in miniature.
     */
    private async unhealthyDrivers(): Promise<string[]> {
        let unhealthy: string[] = [];
        try {
            // [#4251] `checkDriversHealth` is ObjectQL's (IObjectQLEngine), not
            // `IDataEngine`'s — and this lookup resolves the `data` slot, whose
            // ledger entry deliberately stays the narrow view. Partial<Pick<…>>
            // names the one wider member probed; the probe below is what runs
            // when the slot holds an engine without a driver-health surface.
            let engine: (IDataEngine & Partial<Pick<IObjectQLEngine, 'checkDriversHealth'>>) | undefined;
            try {
                // [#5155] Host kernel — see the `/ready` handler.
                engine = (this.defaultKernel as any)?.getService?.('data');
            } catch {
                // 'data' not registered — no data plane to gate readiness on.
            }
            if (typeof engine?.checkDriversHealth === 'function') {
                const results = await engine.checkDriversHealth();
                unhealthy = (Array.isArray(results) ? results : [])
                    .filter((r: any) => r && r.healthy === false)
                    .map((r: any) => String(r.driverName));
            }
        } catch {
            // The probe itself failed — inconclusive, not unhealthy. See above.
            unhealthy = [];
        }
        return unhealthy;
    }

    private resolveDefaultProject(): { environmentId: string; orgId?: string } | undefined {
        if (this.defaultProject) return this.defaultProject;
        try {
            // [#5155] Host kernel: `createSingleEnvironmentPlugin` registers
            // this slot on the host, and the answer is memoized for the
            // process — reading it off a per-request kernel would freeze one
            // request's environment into dispatcher-lifetime state.
            const v = (this.defaultKernel as any).getService?.('default-project');
            if (v?.environmentId) {
                this.defaultProject = v;
                return v;
            }
        } catch {
            // service not registered — single-environment plugin not in stack
        }
        return undefined;
    }

    /**
     * Resolve the per-request identity/session, timed as the `auth`
     * `Server-Timing` span — the prime suspect for unexplained data-API
     * overhead (session lookup, org-scope resolution). A no-op wrapper when
     * perf-tuning is off, so it costs nothing on the normal path.
     */
    private async timedResolveExecutionContext(
        opts: Parameters<typeof resolveExecutionContext>[0],
    ): Promise<ExecutionContext> {
        const ec = await measureServerTiming('auth', () => resolveExecutionContext(opts), 'Identity/session');
        // Perf-tuning disclosure gate (#2408): when timing was opened
        // per-request via `X-OS-Debug-Timing`, the `Server-Timing` header stays
        // withheld until the request proves an admin/service identity — never
        // leak phase timings to an ordinary caller. A no-op when perf-tuning is
        // off or already global (no gate, or gate already open).
        if (isPerfDisclosurePrincipal(ec)) allowPerfDisclosure();
        return ec;
    }

    private success(data: any, meta?: any) {
        return {
            status: 200,
            body: { success: true, data, meta }
        };
    }

    /**
     * The single construction point for every error response this dispatcher
     * RETURNS. Distinct from `dispatcher-plugin`'s `errorResponseBase`, which
     * covers the errors that are THROWN out of `dispatch()` — a returned
     * `{handled: true, response}` goes to `sendResult`, never through that
     * catch. #3867 sanitised the thrown path; this is the returned one, and it
     * needs the same guard for the same reason.
     *
     * Reachable with a raw driver/engine message today via
     * {@link errorFromThrown} (`/meta` save, `/packages` install) and the MCP
     * transport's `deps.error(err?.message, 500)` — any of which can be
     * carrying a SQL dump naming physical tables and columns.
     *
     * Scoped to 5xx: a 4xx message is a deliberate business/validation answer
     * (`Path must be /actions/:object/:action`, a hook's own `throw`, a
     * `saveMetaItem` field error) and must reach the caller intact. `details`
     * is left alone apart from the code promotion below — it carries structured
     * `issues`/`fields` the UI maps to fields, never free-form driver prose.
     *
     * The unsanitised error is not lost: callers that THREW still hand the
     * original to `errorReporter` via `__obsRecordedError`, and every 5xx is
     * logged server-side.
     *
     * [#3842] The second parameter is the HTTP status and always was — it is now
     * named for what it is, and lands in `error.httpStatus` instead of
     * `error.code`, which goes back to being the semantic string
     * `ApiErrorSchema` declares. Call sites are unchanged: a site that already
     * expressed its real code as `details.code` gets it promoted into
     * `error.code` by the shared builder, and a site that has none gets one
     * derived from the status. See `./error-envelope.ts`.
     *
     * [#8016] `code` is optional and, when given, WINS over anything in
     * `details` — the precedence `buildApiError` already declares. Only
     * {@link errorFromThrown} passes it, because the shared resolver it
     * delegates to has already answered the code question for both package
     * doors (and, for the engine's `DuplicateRecordError` alone, the method
     * passes the ruled wire spelling instead — #23686); every other call site
     * still expresses its code the way it did (a `details.code` to promote, or
     * none at all and let the status derive one).
     *
     * [#9106] `extra` carries declared siblings of `code` (today only the
     * demoted `declaredCode`); again only {@link errorFromThrown} passes it.
     */
    private error(message: string, httpStatus: number = 500, details?: any, code?: string, extra?: Record<string, unknown>) {
        const safe =
            httpStatus >= 500 && looksLikeInternalErrorLeak(message)
                ? INTERNAL_ERROR_MESSAGE
                : message;
        return apiErrorResponse({ message: safe, httpStatus, details, ...(code ? { code } : {}), ...(extra ? { extra } : {}) });
    }

    /**
     * Build an error response from a THROWN service/protocol error, preserving
     * the error's own HTTP `status` and — critically — any structured `issues`
     * array (e.g. spec-validation `{ path, message, code }[]` from
     * `protocol.saveMetaItem`). The plain `error(msg, status)` path collapses a
     * validation failure to a single message, so the UI can only show a generic
     * banner; carrying `issues` in `details` lets it map each error back to the
     * offending field. Falls back to `fallbackStatus` and behaves exactly like
     * `error()` for errors that carry neither.
     *
     * [#3842 → #9106] The error's own `.code` reaches the declared field only
     * when the ledger knows it: the resolver's narrowed `code` is passed
     * explicitly, and an unregistered spelling travels as the wire's
     * `declaredCode` sibling instead (see the note inside the method).
     *
     * [#3918] A record-level `ValidationError` is the third structured shape,
     * and it used to fall through BOTH branches: it carries no `.status` (so a
     * `/meta`-style 400 fallback saved it, but a 500-fallback caller did not)
     * and no `.issues` (so its `.fields[]` — the whole point — was dropped and
     * the UI could only show a banner). It now maps the way
     * `@objectstack/rest`'s `mapDataError` has always mapped it: status 400,
     * `fields[]` passed through in `details`. An explicit `.status` /
     * `.statusCode` still wins, so this only supplies the fallback.
     *
     * [#8016] The rule itself moved to `resolveThrownHttpError`
     * (`@objectstack/types`) and this method became its caller. Nothing about
     * the precedence changed — it is the same table, read from one place now,
     * because `/api/v1/packages` has a SECOND door (`@objectstack/rest`'s
     * direct-mount registrar) that answered `500 INTERNAL_ERROR` for the very
     * throws this method mapped correctly, and that door is the one production
     * serves. A rule two doors must agree on cannot live inside one of them —
     * and it could not live in this package regardless, since `rest` cannot
     * import `runtime`.
     *
     * The one thing that stayed here is DISCLOSURE: `this.error` withholds a
     * leaky 5xx message (#3867), which is a property of this surface's answer
     * rather than of the throw.
     *
     * ## One wire spelling for a unique-constraint refusal (#23686)
     *
     * Maintainer ruling (2026-09-03, recorded in commit 65846bc46): one wire
     * spelling on every route, `UNIQUE_VIOLATION`; the row reports it too.
     *
     * The engine's `DuplicateRecordError` declares `409` and its in-process
     * identity, `DUPLICATE_RECORD`, which an in-process caller (a hook, a flow
     * node) branches on and which is ⛔ not renamed. The shared resolver
     * passes that registered code through unchanged, so every domain whose
     * catch arm hands the throw here (an action body's write, an action or
     * catalog activation flip losing a race on the ledger's unique key)
     * answered `409 DUPLICATE_RECORD`, while `RestServer`'s arm, the batch and
     * import rows and both Hono doors answer the same throw as
     * `UNIQUE_VIOLATION`.
     *
     * So this method decides the code for that class before writing it, keyed
     * exactly as those doors key it: the registered code AND the class name
     * ({@link isEngineDuplicateRecordEnvelope}, `@objectstack/types`), never
     * message text. The code itself is read off `RestServer`'s arm
     * (`structuredCodeAnswer`, #23714), never spelled here. A producer that
     * merely SPEAKS `DUPLICATE_RECORD` (a handler or hook throwing the
     * registered code without being the engine's class) keeps its own code
     * and its own body. Beside the code,
     * the envelope's `details` carries what `RestServer`'s arm carries beside
     * its own, read off that one classification (`thrownAnswerOf`, `@objectstack/types`, #31319)
     * rather than listed here: `developerMessage`, `object`, and `field` when
     * the driver named the column. `message` stays the thrown one, as on every
     * other code at this door and at the Hono doors; `declaredCode` stays
     * absent, as `DUPLICATE_RECORD` is a registered member.
     *
     * ⚠️ `dispatcher-plugin`'s `errorResponseBase`, the exit for a throw that
     * LEAVES `dispatch()`, does not carry this translation. No domain it
     * serves was measured handing it the engine's class (every write those
     * routes reach is caught in its domain and answered here), so the
     * divergence is declared rather than closed by a second translator.
     */
    private errorFromThrown(e: any, fallbackStatus = 500) {
        // [#31319] The answer is composed ONCE, by `thrownAnswerOf`
        // (`@objectstack/types`), the function the `/actions` door's reader
        // (`actionsDoorAnswerOf`) answers its declared-status and rejection
        // arms with. Every term the notes above describe (the resolver's
        // closed code, the engine duplicate's wire spelling and arm context,
        // the demoted `declaredCode`, the declared `userMessage`, the 5xx leak
        // withhold) is that function's, so no door answering a thrown value
        // carries a copy that could drift from the others. `this.error` stays
        // the one construction point for the envelope.
        const answer = thrownAnswerOf(e, fallbackStatus);
        const extra = {
            ...(answer.declaredCode !== undefined ? { declaredCode: answer.declaredCode } : {}),
            ...(answer.userMessage !== undefined ? { userMessage: answer.userMessage } : {}),
        };
        return this.error(
            answer.message, answer.status, answer.details, answer.code,
            Object.keys(extra).length > 0 ? extra : undefined,
        );
    }

    /**
     * 404 Route Not Found — no route is registered for this path.
     *
     * [#3842] `ROUTE_NOT_FOUND` used to sit in `error.type` — a THIRD spelling,
     * sibling to a numeric `error.code` — because `code` was taken by the status.
     * It is now the `code`, spelled from the spec's own `DispatcherErrorCode` so
     * the string has exactly one definition. `route` and `hint` stay siblings:
     * `DispatcherErrorResponseSchema` declares them as part of this error, not as
     * `details` context.
     */
    private routeNotFound(route: string) {
        return apiErrorResponse({
            code: DispatcherErrorCode.enum.ROUTE_NOT_FOUND,
            message: `Route Not Found: ${route}`,
            httpStatus: 404,
            extra: {
                route,
                hint: 'No route is registered for this path. Check the API discovery endpoint for available routes.',
            },
        });
    }

    // The private `callData` delegate that stood here was removed with
    // `handleApiEndpoint` in #4936 — that dead branch was its ONLY caller, and
    // `tsc` said so (TS6133) the moment the branch went. Every live data path
    // calls `actionExec.callData(deps, …)` directly from its domain module
    // (`domains/data.ts`, `domains/mcp.ts`, `domains/actions.ts`), which is the
    // D11③ shape anyway; the wrapper was a leftover of the pre-extraction
    // dispatcher.

    /** Thin delegate — body extracted to `./domains/mcp.ts` (D11③ PR-9). */
    async handleMcp(body: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleMcpRequest(this.domainDeps, body, context);
    }

    /** Thin delegate — body extracted to `./domains/mcp.ts` (D11③ PR-9); kept for direct callers (tests). */
    buildMcpBridge(context: HttpProtocolContext): any {
        return buildMcpBridge(this.domainDeps, context);
    }

    /**
     * Whether the MCP HTTP surface is on for this single-env runtime.
     * Default-on core capability; `OS_MCP_SERVER_ENABLED=false` opts out
     * (single decision point: `isMcpServerEnabled` in `@objectstack/types`).
     */

    /** Thin delegate — body extracted to `./domains/mcp.ts` (D11③ PR-9). */
    async handleMcpSkill(method: string, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleMcpSkillRequest(this.domainDeps, method, context);
    }



    // ── MCP action bridge helpers ──────────────────────────────────────

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /**
     * True when an action is destructive by author signal/heuristic — the
     * LISTING predicate, which advises a client to ask its human.
     *
     * [#15942] No longer a bare "HITL hint": the platform now ENFORCES the
     * declared flag. An action whose author set `ai.requiresConfirmation: true`
     * is REFUSED at the AI-facing door (`ACTION_CONFIRMATION_REQUIRED`, 428)
     * unless the request carries the confirmation member, and for an AI service
     * account whatever the request carries (ADR-0151 D3 rule 3) — see
     * `actionConfirmationRefusal` in `./action-execution.ts`. This predicate is
     * the WIDER of the two and is not the one that refuses: it also answers
     * `true` on the `mode:'delete'` / `variant:'danger'` heuristic, where the
     * author declared nothing and so asked for no gate.
     */
    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Project an action's declarative metadata into a lean MCP summary. */
    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Map an ObjectStack field type to a JSON-Schema primitive (conservative). */
    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Resolve an action's params into LLM-facing summaries (field-backed types resolved). */
    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /**
     * Slim engine facade matching the ActionContext.engine shape handlers expect.
     *
     * ⚠️ TRUSTED (SECURITY-DEFINER-like) BY DESIGN (#2849): these calls carry the
     * caller's envelope elevated with `isSystem: true` (`buildActionExecutionContext`
     * in `./action-execution.ts`, #3914), so the data engine's security middleware
     * short-circuits RLS / FLS / CRUD. They used to carry NO ExecutionContext,
     * which the middleware then skipped and since ADR-0096 D5 refuses. Action
     * bodies are the app author's own code
     * and legitimately perform cross-object writes the invoking user could not
     * (convert-lead, cascade-close). The boundary is therefore enforced at INVOKE
     * time (`ai.exposed` + ADR-0066 D4 capability gate), and every dispatch is
     * audit-logged. Longer-term direction: an action-level `runAs: 'user'|'system'`
     * mirroring flows (ADR-0049) — tracked in #2849.
     */
    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body extracted to `./action-execution.ts` (D11③ PR-8). */

    /** Thin delegate — body (incl. the zero-tolerance security contract) extracted to `./domains/keys.ts` (D11③ PR-3). */
    async handleKeys(method: string, body: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleKeysRequest(this.domainDeps, method, body, context);
    }

    /**
     * Parse an environment UUID out of a scoped URL path such as
     * `/api/v1/environments/abc-123/data/task` or `/environments/abc-123/meta`.
     * Returns `undefined` when the path does not match the scoped pattern.
     */
    private extractEnvironmentIdFromPath(path: string): string | undefined {
        if (!path) return undefined;
        const m = path.match(/\/environments\/([^/?#]+)/);
        if (!m) return undefined;
        const candidate = m[1];
        // Guard against matching control-plane routes like /cloud/environments.
        // `/environments/<id>` directly nested under the API prefix wins;
        // `/cloud/environments/<id>` is a CRUD endpoint on the control plane.
        if (path.includes('/cloud/environments/')) return undefined;
        return candidate;
    }

    /**
     * Attach the dispatcher's parsing hints for the host's
     * {@link KernelResolver} (ADR-0006 Phase 5).
     *
     * Environment RESOLUTION (hostname / x-environment-id / session /
     * org-default / single-env-default → environment + driver) is owned by
     * the host's resolver — the dispatcher no longer touches an environment
     * registry. What stays here is pure URL parsing (the dispatcher's own
     * routing convention): the scoped-path environment-id candidate and the
     * cleaned route path, both UNVALIDATED.
     */
    private prepareResolverHints(context: HttpProtocolContext, path: string): void {
        context.routePath = path;
        const urlEnvironmentId = this.extractEnvironmentIdFromPath(path)
            ?? context.request?.params?.environmentId;
        if (urlEnvironmentId) context.urlEnvironmentId = String(urlEnvironmentId);
    }

    /**
     * Check whether the authenticated user is a member of
     * `context.environmentId`. Runs after {@link resolveEnvironmentContext}
     * and is a no-op when:
     *
     *   - Membership enforcement is disabled via the constructor.
     *   - The route is control-plane (`/auth/*`, `/cloud/*`, `/health`,
     *     `/discovery`) — already skipped upstream.
     *   - No `environmentId` was resolved (e.g. unscoped legacy routes).
     *   - The project is the well-known system project (bypassed so any
     *     authenticated user can read platform metadata).
     *   - The user's active organization is the platform org (staff).
     *
     * [#32230] Every request is judged against the membership store as it
     * stands: no answer is carried from one request to the next, so a member
     * removed from the environment is refused on their next request, on every
     * replica. A failed check returns a 403 response object that callers
     * should surface directly — no further dispatch happens.
     */
    /**
     * ADR-0069 — returns a 403 response when the resolved session is blocked by
     * an auth-policy gate (expired password / required MFA) on a non-allow-listed
     * path, else null. Mirrors the REST `enforceAuth` seam so REST + dispatcher
     * (MCP) enforce consistently.
     *
     * [#23245 — #13906 decision 2 option B] An ACTIVE gate whose session read
     * fails throws `AuthzStoreUnavailableError('auth_gate', …)`, which leaves
     * `dispatch()` (this call sits above its `try`) and is answered
     * `503 SERVICE_UNAVAILABLE` by the transport's error envelope — the same
     * exit the identity step's and the membership gate's outages take. It used
     * to fail open here: the read's rejection collapsed into "no session", so a
     * session the policy holds was admitted whenever the auth service could not
     * answer, while REST's `computeExecCtx` answered the same window 503.
     *
     * The arms, case for case with the declared-endpoint fallback's
     * `readGatedSessionUser` (`dispatcher-plugin.ts`) and REST's gate block:
     *
     *  - allow-listed path, no `auth` service, or no gate feature active —
     *    including an `isAuthGateActive()` probe that THROWS (a host whose
     *    probe faults never declared a gate) — answers null with no read;
     *  - the gate is active and the request's own session admitted the
     *    principal (`sessionAdmittedPrincipal`) ⇒ the posture decided off the
     *    identity step's read, with no second read: its 403, or null;
     *  - the gate is active and the session API, the header bag or the read
     *    itself fails ⇒ the branded outage, never null;
     *  - the gate is active and the read RESOLVES with no posture (no session,
     *    an API-key or anonymous caller, an un-held user) ⇒ null, admitted;
     *  - the gate is active and the read carries a posture ⇒ the gate's 403.
     *
     * Every other fault keeps the old fail-open: the outer net re-raises only
     * the branded outage (`rethrowAuthzStoreUnavailable`, the shape core
     * prescribes for every seam between the session and a door).
     *
     * [#22773] `method` is the request's: the allow-list's parameterised row
     * (the inbound automation hook) is exempt for `POST` only, and without a
     * method it exempts nothing.
     */
    private async enforceAuthGate(context: any, cleanPath: string, method?: string): Promise<any | null> {
        try {
            if (isAuthGateAllowlisted(cleanPath, method)) return null;
            // [#23287 — ruling C′ item 3] A principal an API KEY admitted is
            // judged by the key's own answer, decided once at the shared
            // key-admission seam: the owner's `account`-scope posture, or none.
            // ⛔ No cookie re-read for it. That re-read is the SESSION's gate;
            // run for a key, it refused the key with whatever posture a cookie
            // sent beside it carried (another credential's, possibly another
            // user's), and it never asked the key's owner at all when no
            // cookie came along.
            const admission = (context as HttpProtocolContext | undefined)?.admission;
            if (admission?.credential === 'api_key') {
                const gate = evaluateAuthGate(admission, cleanPath, method);
                return gate ? this.error(gate.message, 403, { code: gate.code }) : null;
            }
            // [#4127 FINDING, batch 5]
            // `auth` IS contracted, so this `any` is not legitimate.
            // `isAuthGateActive` is implemented (auth-manager.ts) and load-bearing
            // — the whole auth gate turns on it — but IAuthService never declared
            // it. `packages/rest` probes it the same way, so two independent
            // callers agree on a member the contract does not mention.
            // The `auth` the identity step judged this request with
            // (`resolveIdentityAuth`): the gate judges the principal that step
            // resolved, off the same service.
            const authService = await this.resolveIdentityAuth(context);
            if (!authService || typeof authService.isAuthGateActive !== 'function' || !authService.isAuthGateActive()) {
                return null;
            }
            // A principal THIS request's own session read admitted is judged by
            // the posture decided off that same read, recorded by the identity
            // step above (`resolveRequestScope` → `context.admission`). ⛔ No
            // second read for it: one request reads its session once, and the
            // gate and principal resolution share that read. The read already
            // succeeded, so there is no unread session for decision 2 B to
            // refuse. An anonymous request, an OAuth access token (whose session
            // the door established) and an identity step that degraded after
            // the read fall through to the read below, as before.
            const admitted = sessionAdmittedPrincipal(context as HttpProtocolContext | undefined);
            if (admitted) {
                const gate = evaluateAuthGate(admitted, cleanPath, method);
                return gate ? this.error(gate.message, 403, { code: gate.code }) : null;
            }
            // The gate is ACTIVE from here: the session read either answers or
            // is the outage it is (#13906 decision 2 B). ⛔ Never a
            // `.catch(() => undefined)` on it — that converts a THROW into the
            // same `undefined` a gate-less session produces, which is the
            // collapse #23245 repaired.
            // [#24222] Typed as `AuthSessionApi` declares the answer, not `any`.
            let session: SessionRead | null;
            try {
                let api: any = authService.api;
                if (!api && typeof authService.getApi === 'function') api = await authService.getApi();
                // A provider that mounts no session API has no session to hold.
                if (!api?.getSession) return null;
                // Normalize headers to a Web Headers instance for getSession.
                const raw: any = context?.request?.headers;
                let headers: any;
                if (raw && typeof raw.get === 'function') {
                    headers = raw;
                } else if (raw && typeof raw === 'object') {
                    headers = new (globalThis as any).Headers();
                    for (const k of Object.keys(raw)) {
                        const v = raw[k];
                        if (v != null) headers.set(String(k), Array.isArray(v) ? v.join(',') : String(v));
                    }
                } else {
                    // No header bag carries no credential, so no session to hold.
                    return null;
                }
                // [#22258] The in-process session-read rule (`@objectstack/types`):
                // a cookie request reads without renewal, because this door's
                // response never carries a renewed cookie.
                session = await api.getSession(inProcessSessionReadInput(headers));
            } catch (err) {
                throw new AuthzStoreUnavailableError('auth_gate', err);
            }
            const gate = evaluateAuthGate(session?.user, cleanPath, method);
            if (!gate) return null;
            return this.error(gate.message, 403, { code: gate.code });
        } catch (err) {
            // The branded outage above is re-raised; every other fault still
            // fails open — never break dispatch on a gate hiccup.
            rethrowAuthzStoreUnavailable(err);
            return null;
        }
    }

    private async enforceProjectMembership(
        context: HttpProtocolContext,
        path: string,
        method?: string,
    ): Promise<{ status: number; body: any } | null> {
        if (!this.enforceMembership) return null;

        // Control-plane paths — never gated by project membership.
        //
        // [#16263] The membership skip list stops at a SEGMENT BOUNDARY. It
        // was `skipPaths.some(p => path.startsWith(p))`, the same bare
        // `startsWith` the domain registry defaulted to — and it is the same
        // mistake about the same prefix: `/authentication/foo` is not under
        // `/auth`, yet it satisfied `startsWith('/auth')` and was waved past
        // this check.
        //
        // ⚠️ Why this site is repaired ahead of the domain claims even though
        // it is the harder one to make fire: a domain claim that is too wide
        // sends traffic SOMEWHERE WRONG, while a skip list that is too wide
        // sends traffic PAST A CHECK. Nothing claims `/authentication/*`
        // today, so such a request 404s further down before the missing
        // membership check can matter — LATENT, not harmless. It goes live the
        // day any domain claims a path of that shape, and on that day the
        // symptom is a non-member reading a scoped route, not a 404.
        //
        // The boundary is `'/'`, `'?'` or end-of-string, matching the
        // `acceptOAuthAccessToken` spelling in `resolveRequestScope`
        // (`/^…\/mcp(?:[/?]|$)/`). `'?'` is load-bearing rather than
        // decorative: `cleanPath` here has only had a trailing slash stripped,
        // so an adapter that passes the query through in `path` presents
        // `/auth?redirect=…` — skipped before this change, and it must stay
        // skipped. A repair that only accepted `'/'` would newly gate the
        // control plane on membership, which is a WIDER change than the one
        // this card asks for and in the dangerous direction.
        const skipPaths = ['/auth', '/cloud', '/health', '/ready', '/discovery'];
        if (skipPaths.some(p => isPathWithinPrefix(path, p))) return null;

        // Public share-link resolve/messages — the token IS the authorisation,
        // so never gate them on project membership (a signed-in non-member
        // opening a public link must not be 403'd before the token handler runs).
        if (/(^|\/)share-links\/[^/]+\/(resolve|messages)$/.test(path)) return null;

        // [#39920] The calendar feed a calendar app polls — the token IS the
        // authorisation, judged by plugin-auth's feed door, exactly as the
        // self-hosted mount judges it. ⛔ `GET` on the `.ics` path only: the
        // link management doors under `/calendar-feeds` stay checked.
        if ((method ?? '').toUpperCase() === 'GET' && isCalendarFeedReadPath(path)) return null;

        // The ADR-0043 approval action page — the token IS the authorisation
        // as well (#22576; ruling A on #22438, "token-only, aligned with
        // self-hosted"). Measured before this line existed: through
        // `dispatch()` on a multi-tenant host, a SIGNED-IN caller who is not a
        // member of the resolved environment was refused here
        // (`403 PROJECT_MEMBERSHIP_REQUIRED`) before the `/approvals/act`
        // domain could read the token, while an anonymous caller holding the
        // same link reached it — and the self-hosted raw-app mount has no such
        // gate at all. So being signed in made a live link fail.
        //
        // ⛔ EXACTLY the act route: `/approvals/act`, or its environment-scoped
        // spelling (this gate runs BEFORE the scoped-URL strip, and the domain
        // serves both). `/approvals/act/x`, `/approvals/actx`, `/approvals` and
        // every `/approvals/requests/…` route stay checked — the same exact
        // route the ADR-0069 allow-list admits in `packages/core`, and nothing
        // wider. Pinned in `domains/approvals-act.test.ts`.
        if (isApprovalsActPath(path)) return null;

        // The inbound automation hook — the HMAC signature IS the authorisation
        // (#22773; ruling A on #22757, "equal to self-hosted"): the trigger-api
        // service verifies it, and a signed-in caller is judged exactly as an
        // anonymous one, as on the self-hosted raw-app mount, which has no such
        // gate. Without this line a signed-in non-member's post would stop here
        // with `403 PROJECT_MEMBERSHIP_REQUIRED` before the verifier, so
        // something would sit between the allow-list and the verifier.
        //
        // ⛔ EXACTLY the route, `POST` only, read by the one reading the
        // ADR-0069 allow-list row matches through (core's
        // `matchInboundHookRoute`, which also reads the environment-scoped
        // spelling this gate sees). Every other method on the same path is an
        // ordinary `/automation` request — `GET /automation/hooks/runs/:runId`
        // reads a run of a flow named `hooks` — and stays checked. Pinned in
        // `domains/automation-hooks.test.ts`.
        if (matchInboundHookRoute(path, method)) return null;

        return this.judgeEnvironmentMembership(context);
    }

    /**
     * The environment-membership check for a request a host serves OUTSIDE
     * `dispatch()`: the declarative-endpoint step on the dispatcher plugin's
     * fallback seam, which resolves the request through
     * {@link resolveRequestScope} and so owes it the same check `dispatch()`
     * runs after that resolution. A `403 PROJECT_MEMBERSHIP_REQUIRED` answer
     * for a caller who is not a member of the resolved environment, else
     * `null`; off when the host turned the check off.
     *
     * None of `dispatch()`'s path carve-outs apply: they name built-in routes
     * (`/auth`, share links, the approval action page, the inbound hook), and
     * a declared endpoint is none of them, whatever its path spells.
     */
    async environmentMembershipRefusal(
        context: HttpProtocolContext,
    ): Promise<{ status: number; body: any } | null> {
        if (!this.enforceMembership) return null;
        return this.judgeEnvironmentMembership(context);
    }

    /**
     * The membership judgment both checks share: the caller this request
     * resolved, against `sys_environment_member` for `context.environmentId`.
     */
    private async judgeEnvironmentMembership(
        context: HttpProtocolContext,
    ): Promise<{ status: number; body: any } | null> {
        const environmentId = context.environmentId;
        // Unscoped legacy routes fall through, and the system project is always
        // reachable by any authenticated user — asked before any principal is
        // read, through the judgment's own applicability predicate.
        if (!isMembershipJudgedEnvironment(environmentId)) return null;

        // The gate judges the principal this request RESOLVED
        // (`resolveRequestScope`), whichever credential admitted it — a
        // session, an API key or an OAuth access token (with or without a
        // cookie beside it) — in the organization its resolution vetted
        // (`resolveAuthzContext`), the one every other door reads
        // (`resolveActiveOrganizationId`). Which credential that was is the
        // one reading the api-action forward takes too
        // (`admittingCredentialKind`).
        //
        // A signed-in caller is never admitted because the gate could not
        // read its session: the identity step already named the principal, so
        // the gate does not ask the session again for it. An input the gate
        // still needs and cannot read is the outage it is (the membership
        // read below), never "allowed".
        const resolved = context.executionContext;
        if (admittingCredentialKind(context) !== undefined && resolved?.userId) {
            return this.judgeMembershipOf(context, environmentId, resolved.userId, resolved.tenantId);
        }

        // No credential admitted a principal. Read the session; if auth is
        // not wired up, or the read fails, there is no principal to judge and
        // upstream auth decides — tests and single-tenant setups run without
        // auth.
        let userId: string | undefined;
        let sessionUnread = false;
        try {
            // [#4127 batch 4] This read was `authService?.api?.getSession?.(…)`
            // with NO `getApi()` fallback — the only one of the three `.api`
            // readers in the codebase without it (resolve-execution-context and
            // dispatcher-plugin both have it, and their comments explain why:
            // `.api` is the LEGACY direct mount, `getApi()` the lazy-plugin
            // accessor). `plugin-auth` registers `AuthManager` as the `auth`
            // service, and AuthManager has no `.api` at all.
            //
            // So against the shipped auth plugin this resolved to `undefined`,
            // `userId` stayed unset, and the function returned at the
            // "anonymous — upstream auth will decide" line BEFORE ever querying
            // `sys_environment_member`. The project-membership gate did not
            // gate: a signed-in NON-MEMBER passed it, on every deployment with
            // project scoping on, which is where the flag defaults to true.
            // Anonymous callers were still denied elsewhere (#2567/#3963), so
            // this was specifically the signed-in non-member case.
            // The `auth` the identity step judged this request with
            // (`resolveIdentityAuth`): one `auth` per request.
            const authService = await this.resolveIdentityAuth(context);
            const api = authService?.api ?? (typeof authService?.getApi === 'function' ? await authService.getApi() : undefined);
            // [#22258] The in-process session-read rule, as in `enforceAuthGate`.
            // [#24222] Typed as `AuthSessionApi` declares the answer, not `any`.
            const sessionData: SessionRead | null = await api?.getSession?.(inProcessSessionReadInput(context.request?.headers));
            userId = sessionData?.user?.id ?? sessionData?.session?.userId;
        } catch {
            sessionUnread = true;
        }
        if (sessionUnread || !userId) return null; // No principal — upstream auth will decide.

        // A session no credential admission recorded acts in the organization
        // a resolution vetted only when that resolution named the same user.
        const activeOrganizationId = resolved?.userId !== undefined && resolved.userId === userId
            ? resolved.tenantId
            : undefined;
        return this.judgeMembershipOf(context, environmentId, userId, activeOrganizationId);
    }

    /**
     * The membership verdict on one named principal: `userId`, acting in
     * `activeOrganizationId`, against `sys_environment_member` for
     * `environmentId`.
     */
    private async judgeMembershipOf(
        context: HttpProtocolContext,
        environmentId: string,
        userId: string,
        activeOrganizationId: string | undefined,
    ): Promise<{ status: number; body: any } | null> {
        // The verdict is `judgeEnvironmentMembership` in `@objectstack/core`
        // (`security/environment-membership.ts`): the platform-organization
        // pass, the fail-closed read of `sys_environment_member` on EVERY
        // request (#32230: an admission is never reused), the three answers
        // around it (#21941: no engine ⇒ the loud outage; the object not
        // registered ⇒ the gate does not apply; the read throws ⇒ the loud
        // outage) and the refusal. ⛔ None of it is re-spelled here: the REST
        // server asks the same function, and two copies are how two doors of
        // one host come to answer one caller differently. What stays here is
        // this door's own: which engine is the request's, and the envelope.
        const qlService = await this.getObjectQLService(this.requestKernel(context));
        const ql = qlService ?? await this.resolveService(this.requestKernel(context), 'objectql');
        const refusal = await judgeEnvironmentMembershipOf({
            environmentId,
            userId,
            activeOrganizationId,
            engine: ql,
        });
        if (!refusal) return null;

        // [#3842] `PROJECT_MEMBERSHIP_REQUIRED` was parked in `details.type`
        // — the fourth site, and the only one to use that spelling — because
        // `error.code` held the status. It travels as `details.code` now, the
        // one carrier `buildApiError` promotes into `error.code`; the two
        // genuine context fields stay in `details`.
        return this.error(
            refusal.message,
            refusal.status,
            { code: refusal.code, environmentId: refusal.environmentId, userId: refusal.userId },
        );
    }

    /**
     * Generates the discovery JSON response for the API root.
     *
     * Uses the same async `resolveService()` fallback chain that request
     * handlers use, so the reported service status is always consistent
     * with the actual runtime availability.
     */
    async getDiscoveryInfo(prefix: string, context?: HttpProtocolContext) {
        // [#5155] Discovery describes the services of ONE kernel. Served from
        // inside `dispatch()` it describes the request's own environment (the
        // context is threaded through); served straight off the host by an
        // adapter's `/discovery` route or the dispatcher plugin — neither of
        // which resolves a request scope — it describes the HOST. Before this,
        // both cases read a dispatcher field, so a host-level `/discovery`
        // answered with whichever tenant had most recently made a request.
        const kernel = this.requestKernel(context);
        // Resolve all services through the same async fallback chain
        // that request handlers (handleI18n, handleAuth, …) use.
        const [
            authSvc, searchSvc, realtimeSvc, filesSvc,
            analyticsSvc, aiSvc, notificationSvc, i18nSvc,
            protocolSvc, automationSvc, cacheSvc, queueSvc, jobSvc, mcpSvc,
            metadataSvc, dataSvc,
        ] = await Promise.all([
            this.resolveService(kernel, CoreServiceName.enum.auth),
            this.resolveService(kernel, CoreServiceName.enum.search),
            this.resolveService(kernel, CoreServiceName.enum.realtime),
            // Canonical slot since #9683; service-storage registers the
            // deprecated `file-storage` alias as the same instance in v17.
            this.resolveService(kernel, CoreServiceName.enum.storage),
            this.resolveService(kernel, CoreServiceName.enum.analytics),
            this.resolveService(kernel, CoreServiceName.enum.ai),
            this.resolveService(kernel, CoreServiceName.enum.notification),
            this.resolveService(kernel, CoreServiceName.enum.i18n),
            // [#4093] What `/ui` actually reads (domains/ui.ts). The `ui` SLOT
            // is vestigial — nothing in the platform registers it (plugin-dev's
            // shapeless placeholder was its only occupant, now retired), and
            // the domain never consulted it.
            this.resolveService(kernel, 'protocol'),
            this.resolveService(kernel, CoreServiceName.enum.automation),
            this.resolveService(kernel, CoreServiceName.enum.cache),
            this.resolveService(kernel, CoreServiceName.enum.queue),
            this.resolveService(kernel, CoreServiceName.enum.job),
            // Not a CoreServiceName — plugin-mcp registers under the bare
            // 'mcp' key, the same string handleMcpRequest resolves.
            this.resolveService(kernel, 'mcp'),
            // [#4089] Resolved for its self-description alone: the `metadata`
            // slot is reported from what actually fills it, not hardcoded.
            this.resolveService(kernel, CoreServiceName.enum.metadata),
            // [#4130] Same, for the last hardcoded entry in the kernel block.
            this.resolveService(kernel, CoreServiceName.enum.data),
        ]);

        const hasAuth         = !!authSvc;
        // [#4000, #4058] Every service whose HTTP surface is a DISPATCHER DOMAIN
        // mirrors that domain's OWN guard (`isServiceServeable`,
        // service-serveable.ts): a slot filled by a self-declared non-handler
        // takes the same 404/501 an empty slot takes, so advertising the route
        // on mere presence would promise an API that can only fail — the
        // `declared ≠ enforced` failure `hasMcp` below refuses by construction.
        // Same predicate ⇒ same answer. #4000 did this for `analytics` alone;
        // #4058 extended it to the rest of the dispatcher-owned domains.
        //
        // [#4087] `storage` (spelled `file-storage` before #9683) is the one
        // slot here whose surface is NOT a
        // dispatcher domain any more — the `/storage` bridge was retired and
        // service-storage mounts `/api/v1/storage` itself. The predicate still
        // holds, for the same reason and one step removed: `handlerReady` is
        // exactly "does an HTTP handler serve this slot", so an occupant that
        // mounts nothing (plugin-dev's in-memory implementation) must not have
        // `${prefix}/storage` advertised on its behalf.
        //
        // A `degraded` implementation keeps its route: `handlerReady` defaults
        // to `true` for it and its domain keeps serving it (that is the whole
        // point of the `stub` / `degraded` split — see plugin-dev's markers).
        //
        // `*Registered` stays presence-only, for the `services` map alone: a
        // registered stub is reported there as `status: 'stub', handlerReady:
        // false` (D12's honest self-report), which says strictly more than
        // collapsing it to `unavailable` / "install a plugin" would.
        //
        // [#7602] `search` is the one slot that is ONLY ever read this way. It
        // has no dispatcher domain to mirror and no capability to gate (see
        // `capabilities.search` below), so presence — "is the slot filled" —
        // is the whole of what this producer honestly knows about it.
        const analyticsRegistered    = !!analyticsSvc;
        const searchRegistered       = !!searchSvc;
        const filesRegistered        = !!filesSvc;
        const aiRegistered           = !!aiSvc;
        const notificationRegistered = !!notificationSvc;
        const i18nRegistered         = !!i18nSvc;
        const automationRegistered   = !!automationSvc;
        const hasFiles        = isServiceServeable(filesSvc);
        const hasAnalytics    = isServiceServeable(analyticsSvc);
        const hasAi           = isServiceServeable(aiSvc);
        const hasNotification = isServiceServeable(notificationSvc);
        const hasI18n         = isServiceServeable(i18nSvc);
        // Mirrors handleUiRequest's OWN guard byte for byte (domains/ui.ts):
        // it 503s unless a `protocol` service with `getUiView` is resolvable —
        // the `ui` slot never enters that decision. Gating here on slot
        // presence was wrong in both directions: a dev boot with the protocol
        // absent advertised a route that could only 503, and a production boot
        // (nothing fills the vestigial slot) hid a route that serves fine.
        // Same predicate ⇒ same answer (the `hasMcp` pattern below).
        const hasUi           = typeof protocolSvc?.getUiView === 'function';
        const hasAutomation   = isServiceServeable(automationSvc);
        const hasCache        = !!cacheSvc;
        const hasQueue        = !!queueSvc;
        const hasJob          = !!jobSvc;
        // Mirrors handleMcpRequest's OWN guard byte for byte (domains/mcp.ts):
        // it 501s on `!mcp || typeof mcp.handleHttpRequest !== 'function'`, so
        // advertising on mere service presence would still over-promise when a
        // wrong-shaped service is registered. Same predicate ⇒ same answer.
        const hasMcp          = typeof mcpSvc?.handleHttpRequest === 'function';
        // [#14646] The realtime slot's route is the one its OCCUPANT names
        // (`IRealtimeService.getChannelRoute`), because this dispatcher has no
        // `/realtime` branch to mirror and never will under the 2026-09-04
        // ruling — so unlike every predicate above there is no domain guard to
        // read. `undefined` on every host the open framework ships:
        // `service-realtime` is an in-process pub/sub bus and names no channel.
        const realtimeChannelRoute = realtimeSvc ? readChannelRoute(realtimeSvc) : undefined;

        // Routes are only exposed when a plugin provides the service
        const routes = {
                data:          `${prefix}/data`,
                metadata:      `${prefix}/meta`,
                packages:      `${prefix}/packages`,
                auth:          hasAuth ? `${prefix}/auth` : undefined,
                ui:            hasUi ? `${prefix}/ui` : undefined,
                // Not a dispatcher domain since #4087 — this advertises
                // service-storage's own mount. Gate unchanged (see above).
                storage:       hasFiles ? `${prefix}/storage` : undefined,
                analytics:     hasAnalytics ? `${prefix}/analytics` : undefined,
                automation:    hasAutomation ? `${prefix}/automation` : undefined,
                // `workflow` removed (#4451, v17): the slot retired — nothing
                // ever registered it and this dispatcher never had a /workflow
                // branch, so the advertisement could never come true.
                // Advertised only when the occupant names a mounted channel
                // (ADR-0076 D12, #2462): service-realtime is an in-process
                // event bus — this dispatcher has no /realtime branch and no
                // plugin in the open framework mounts one, so an advertised
                // route would 404. [#14646] The hardcoded `undefined` this
                // replaces was right for every host that ships and unfalsifiable
                // for every other: it made "discovery never advertises realtime"
                // indistinguishable from "discovery advertises the realtime that
                // is mounted", which is the difference the fix has to keep. A
                // host that really mounts one must still pass the
                // shouldDenyAnonymous gate (#2567).
                realtime:      realtimeChannelRoute,
                notifications: hasNotification ? `${prefix}/notifications` : undefined,
                ai:            hasAi ? `${prefix}/ai` : undefined,
                i18n:          hasI18n ? `${prefix}/i18n` : undefined,
                // MCP (Streamable HTTP) is a default-on core capability — but
                // "enabled" and "serveable" are two different facts and both
                // must hold. The objectui Integrations page reads this.
                //
                // Service-presence gated like every other optional route above
                // (#3369 / #2698), NOT flag-only (#4024). This used to trust a
                // LOCKSTEP instead: `os serve` auto-loads plugin-mcp from the
                // same `isMcpServerEnabled()` flag, so on that path advertised
                // did imply mounted. But the lockstep is a property of the CLI,
                // not of the dispatcher — an embedder that mounts the dispatcher
                // (or `@objectstack/rest`) without plugin-mcp got `/mcp`
                // advertised here and 501 from handleMcpRequest, which is
                // exactly the `declared ≠ enforced` failure #3369 forbids.
                // Gating on the handler's own predicate makes the invariant hold
                // by construction on every host instead of by convention on one.
                mcp:           isMcpServerEnabled() && hasMcp ? `${prefix}/mcp` : undefined,
        };

        // Build per-service status map
        // handlerReady: true means the dispatcher has a real, bound handler for this route.
        // handlerReady: false means the route is present in the discovery table but may not
        // yet have a concrete implementation or may be served by a stub.
        //
        // Honest capabilities (ADR-0076 D12, #2462): a registered service that
        // self-identifies as a stub / dev fake / degraded fallback (via the
        // `__serviceInfo` marker — the one marker left since #4319 retired the
        // legacy `_dev` alias) is reported with its declared status — never as
        // `available` — so consumers (AI agents, the console) don't mistake a
        // fake capability for a real one.
        const svcAvailable = (route?: string, provider?: string, svc?: unknown) => {
            const self = svc ? readServiceSelfInfo(svc) : undefined;
            if (self) {
                return {
                    enabled: true, status: self.status, handlerReady: self.handlerReady ?? false,
                    route, provider, message: self.message,
                };
            }
            return { enabled: true, status: 'available' as const, handlerReady: true, route, provider };
        };
        // [#4093 follow-up] The remedy comes from the shared provider table
        // (`CORE_SERVICE_PROVIDER`), not from the slot name. `Install a ${name}
        // plugin to enable` named a package that does not exist for `ai`,
        // `search` and `workflow` — nothing implements those slots — and got
        // the name wrong wherever the package is not called after its slot
        // (`notification` is filled by service-messaging). A fix a consumer
        // cannot carry out is worse than no fix named.
        const svcUnavailable = (name: string) => ({
            enabled: false, status: 'unavailable' as const, handlerReady: false,
            message: serviceUnavailableMessage(name),
        });
        // [#4318] Kernel-internal slots (cache/queue/job): their providers
        // mount no HTTP routes, so no route is advertised and `handlerReady`
        // is `false` as a fact, not a proxy — `svcAvailable` would claim a
        // handler that does not exist. An unmarked occupant stays `available`:
        // the slot's contract is in-process, so "no HTTP surface" is not
        // reduced capability (contrast `realtime` below, whose advertised
        // capability IS the missing surface). Message written once in
        // `@objectstack/spec/system` so both discovery builders agree.
        // `fallbackMessage` lets a slot opt out of the shared "Kernel-internal
        // service" wording (#7939): that sentence is true for cache/queue/job
        // — kernel-managed, in-process by construction — but false for a slot
        // whose occupant is an external engine with no dispatcher surface
        // (`search`: Elasticsearch/Meilisearch, per `core-services.zod.ts`'s
        // REMEDY_DETAIL). The shared string still applies wherever it reads
        // true; only the slot that would misdescribe itself with it overrides.
        const svcInProcess = (name: string, svc: unknown, fallbackMessage?: string) => {
            const self = svc ? readServiceSelfInfo(svc) : undefined;
            return {
                enabled: true,
                status: self?.status ?? ('available' as const),
                handlerReady: false,
                message: self?.message ?? fallbackMessage ?? inProcessServiceMessage(name),
            };
        };

        // Self-description of the registered realtime service, if any (D12).
        const realtimeSelf = realtimeSvc ? readServiceSelfInfo(realtimeSvc) : undefined;

        // [#14646] The realtime entry, built here rather than inline below
        // because `capabilities.websockets` is the SAME question and must be
        // the same answer — it is derived from this object further down.
        //
        // `realtime` is the one CHANNEL SLOT (`CHANNEL_SURFACE_SLOTS`,
        // `@objectstack/spec/api`): `enabled` is `isSubscribableChannel`
        // evaluated on the entry a consumer reads — `handlerReady: true` AND a
        // connectable route — not "the slot is filled". Under the old reading
        // this document said `enabled: true` beside "no HTTP/WS realtime
        // surface is mounted", both true, and a console client keying on
        // `enabled` subscribed to nothing and silently lost its bell.
        // Annotated `ServiceInfo` rather than left to inference: the two arms
        // below are structurally different objects (only one carries `route`),
        // and an inferred union of them is not the declared wire shape — a
        // consumer reading `services.realtime.route` off this document would be
        // told the key does not exist.
        const realtimeEntry: ServiceInfo = realtimeSvc
            ? (() => {
                const handlerReady = realtimeChannelRoute !== undefined;
                return {
                    enabled: isSubscribableChannel({ handlerReady, route: realtimeChannelRoute }),
                    // A mounted channel makes an unmarked occupant plainly
                    // `available`; without one the honest report is `degraded`
                    // — for THIS slot the advertised capability IS the missing
                    // surface (contrast the kernel-internal slots, #4318).
                    status: realtimeSelf?.status
                        ?? (handlerReady ? ('available' as const) : ('degraded' as const)),
                    handlerReady,
                    route: realtimeChannelRoute,
                    // The "no surface" sentence is only true while there is no
                    // surface.
                    message: realtimeSelf?.message
                        ?? (handlerReady
                            ? undefined
                            : 'In-process event bus only — no HTTP/WS realtime surface is mounted'),
                };
            })()
            : svcUnavailable('realtime');

        // Self-description of whatever fills the `metadata` slot (D12, #4089).
        const metadataSelf = metadataSvc ? readServiceSelfInfo(metadataSvc) : undefined;

        // [#5672] Comments/chatter are served by the `sys_comment` object via
        // the generic data API (ADR-0052 §5) — `/data/sys_comment` is a
        // dispatcher domain, so this producer really does deliver the
        // capability and must answer it from what it can measure, not with a
        // blanket `false`. `getObjectQLService` is the same accessor the data
        // domain resolves its engine through, so the advertisement and the
        // service agree by construction. Same derivation as `getDiscovery()`,
        // reached through this producer's own kernel face.
        const objectqlSvc = await this.getObjectQLService(kernel);
        const hasComments = !!(objectqlSvc as { registry?: { getObject?: (n: string) => unknown } } | null)
            ?.registry?.getObject?.('sys_comment');

        // [#21046] Which optional `/auth` route families are mounted — the auth
        // service's OWN public-config answer, the object `GET /auth/config`
        // serves, read through the one shared reader both discovery producers
        // call (`readAuthFamilies`, `@objectstack/spec/api`). Nothing here
        // re-derives "is the admin plugin on": a second derivation is how two
        // machine-readable answers about one boot come apart. `undefined` (no
        // auth service, or one that publishes no public config) emits no key.
        const authFamilies = readAuthFamilies(authSvc);

        // Derive locale info from actual i18n service when available
        let locale = { default: 'en', supported: ['en'], timezone: 'UTC' };
        if (hasI18n && i18nSvc) {
            const locales: string[] = typeof i18nSvc.getLocales === 'function'
                ? i18nSvc.getLocales() : [];
            // [#47341] The deployment's default, read as `getDiscovery()` reads
            // it: the Localization setting (or `OS_LOCALIZATION_LOCALE`) when
            // somebody set it, else the app's declared default. This kernel's
            // own settings only, and no organization: discovery is public. A
            // read that fails never costs the answer.
            let defaultLocale = typeof i18nSvc.getDefaultLocale === 'function'
                ? i18nSvc.getDefaultLocale() : 'en';
            const settingsSvc = await this.resolveService(kernel, 'settings');
            try {
                const chosen = await readOrganizationTextLocale(
                    (slot) => (slot === 'settings' ? settingsSvc : slot === 'i18n' ? i18nSvc : undefined),
                    undefined,
                );
                if (chosen) defaultLocale = resolveOfferedLocale(chosen, locales) ?? chosen;
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                console.warn(`[HttpDispatcher] The default language setting could not be read (${reason}), so discovery answers the app's declared default.`);
            }
            locale = {
                default: defaultLocale,
                supported: locales.length > 0 ? locales : [defaultLocale],
                timezone: 'UTC',
            };
        }

        return {
            name: 'ObjectOS',
            // [#10993] Was a hardcoded '1.0.0' literal — the identical defect
            // as `/health`'s `version` (same field name, same "System
            // Identity" contract in `DiscoverySchema`, same artifact-identity
            // purpose), fixed the same way: {@link resolveRuntimeVersion},
            // resolved once at dispatcher construction. See
            // `packages/runtime/src/runtime-version.ts`.
            version: this.runtimeVersion,
            // [#4828] Mapped, not passed through. `DiscoverySchema.environment`
            // is an ENUM (`production|sandbox|development`) and this used to be
            // `getEnv('NODE_ENV', 'development')` raw — so `NODE_ENV=test` (what
            // vitest sets) or `staging` advertised a value outside the declared
            // enum on a machine-readable surface. The mapping table and the
            // reasoning per row live with the enum, in `@objectstack/spec/api`.
            //
            // [#5673] The DEFAULT — what a producer says when the host set no
            // `NODE_ENV` at all — is `production`, per the maintainer's
            // 2026-08-06 ruling, because `environment` is a MACHINE-READABLE
            // field: a client reads it to answer "am I talking to production?"
            // and may skip production warnings or loosen a destructive action's
            // confirmation on the answer. Of the two ways to be wrong, claiming
            // `development` on a real production deployment whose operator
            // forgot the variable is the dangerous one. (Every other reader of
            // that absence already said `production`: `os start` forces
            // `NODE_ENV='production'` when unset, `os serve` resolves its
            // `.env*` cascade for `NODE_ENV || 'production'`, `os doctor`
            // derives the same expression. Discovery was the one surface
            // reading it the other way.)
            //
            // [#5936] That default no longer lives HERE. #5673's ruling put
            // `packages/spec` out of scope, so this producer carried the default
            // at its own call site — and the second producer (`getDiscovery()`
            // in `@objectstack/metadata-protocol`, served by
            // `@objectstack/rest`) went on answering `development` for the unset
            // case, which is the drift the shared mapper was built to prevent
            // (#4828). The 2026-08-07 ruling (direction 1) folded the default
            // into `resolveDiscoveryEnvironment`, so both producers now inherit
            // one decision and the next producer gets it without remembering to
            // copy a line. Pass the operator's value as read; do NOT re-add a
            // local default here or anywhere else.
            //
            // #4828's rule is untouched and is a DIFFERENT rule: a value that IS
            // set but is not a spelling this repo recognises (`qa`, `preview`)
            // still degrades to `development` inside the mapper, so nothing here
            // ever CLAIMS production on a guess. Absence is not a guess — it is
            // the host declining to say, and the conservative answer to that is
            // `production`.
            environment: resolveDiscoveryEnvironment(getEnv('NODE_ENV')),
            routes,
            // [#4828] `endpoints` (a verbatim duplicate of `routes`, commented
            // "Alias for backward compatibility with some clients") and the
            // top-level `features` map are GONE. Neither was ever declared in
            // `DiscoverySchema`; both survived only because the one schema the
            // protocol layer referenced (`GetDiscoveryResponseSchema`) strips
            // unknown keys. Per ADR-0049 enforce-or-remove and the 2026-08-05
            // ruling on #4828:
            //
            // * `endpoints` — REMOVED. A consumer census across `objectstack`,
            //   `objectui` and `cloud` (2026-08-05) found NO reader: this repo's
            //   own SDK resolves routes via `discoveryInfo.routes`
            //   (`packages/client/src/index.ts`), and objectui's only
            //   `.endpoints` reads are its hand-written `SERVICE_ENDPOINT_CATALOG`
            //   (`apps/console/.../useApiDiscovery.ts`), not this payload.
            //   `routes` is the declared, canonical spelling.
            // * `features` — RENAMED to the canonical `capabilities`, which
            //   `DiscoverySchema` has always declared and which this producer
            //   never emitted. That split is the bug: the SDK's
            //   `client.capabilities` getter reads `discoveryInfo.capabilities`,
            //   so against a dispatcher-served host it returned `undefined` for
            //   every flag while the answers sat one key away under `features`.
            //
            // The hierarchical `{ enabled }` shape is what `capabilities`
            // declares (and what the `getDiscovery()` producer already emits),
            // so a client reads ONE shape from either producer.
            //
            // [#5672] …and now the same KEY SET from either producer. #4828
            // stopped at the spelling: both producers emitted `capabilities`,
            // but this one filled `search`/`websockets`/`files`/`analytics`/
            // `ai`/`notifications`/`i18n` while `getDiscovery()` filled
            // `comments`/`automation`/`cron`/`search`/`export`/`chunkedUpload`/
            // `transactionalBatch` — disjoint but for `search`, and legal
            // because `DiscoverySchema.capabilities` was an open record. Ruling
            // A (2026-08-06) closes the vocabulary and requires EVERY key from
            // EVERY producer, with `enabled: false` as the spelling for "this
            // host does not deliver it". The six additions below are the other
            // producer's half, answered from THIS producer's own facts.
            capabilities: {
                // [#7602] Stated `false`, not slot-gated. This dispatcher
                // mounts NO `/search` route — no `route-ledger.ts` entry, no
                // handler, no `routes.search` above — so this face cannot
                // deliver search no matter what fills the `search` slot.
                //
                // It used to read `!!searchSvc`, which was right only by
                // accident: `false` because nothing registers the slot
                // (`CORE_SERVICE_PROVIDER` records `'search': null`). Register
                // any `ISearchService` — precisely what the slot exists for,
                // per `CoreServiceName`'s "Search Engine (Elastic/Meili)" —
                // and this document flipped to `true` while the host still
                // 404s the endpoint, the `declared ≠ enforced` failure #7541
                // closed on the `getDiscovery()` producer.
                //
                // Slot presence was never the right predicate here: `search`
                // is not a dispatcher domain, so the "same predicate ⇒ same
                // answer" rule above (#4000 / #4058) has no domain guard to
                // mirror. Until the dispatcher serves search, the honest
                // answer is a `false` that carries its reasoning — exactly how
                // `websockets` is answered immediately below (ADR-0076 D12,
                // #2462). The slot itself is still reported, honestly and
                // separately, as `services.search`.
                //
                // Re-derive this ONLY when a `/search` domain is actually
                // mounted; then the guard applies and the question answers
                // itself (#7602 option 2).
                search: { enabled: false },
                // [#14646] Derived, not stated. This flag and `services.realtime`
                // answer one question — "is there a channel to subscribe to?"
                // — so it is the shared predicate applied to that very entry,
                // and a host that mounts a transport flips both in one step. A
                // literal `false` beside an entry that said `enabled: true` is
                // not agreement, it is two places to forget. False on every host
                // the open framework ships: a mere in-process realtime service
                // must not advertise websockets (ADR-0076 D12, #2462).
                websockets: { enabled: isSubscribableChannel(realtimeEntry) },
                files: { enabled: hasFiles },
                analytics: { enabled: hasAnalytics },
                ai: { enabled: hasAi },
                notifications: { enabled: hasNotification },
                i18n: { enabled: hasI18n },

                // ── The `getDiscovery()` half (#5672) ─────────────────────────
                // Basis per key, since ruling A's `false` must never be
                // confused with "we did not look":

                // MEASURED: the `sys_comment` object in the registry this
                // dispatcher resolves for its own `/data` domain (see above).
                comments: { enabled: hasComments },
                // MEASURED: the same serveability predicate that gates
                // `routes.automation` — a self-declared stub in the slot
                // advertises neither the route nor the capability.
                automation: { enabled: hasAutomation },
                // MEASURED: the `job` slot. Presence, not serveability, is the
                // right test — job is a kernel-INTERNAL contract with no HTTP
                // surface by design (#4318), so an occupant is the capability.
                cron: { enabled: hasJob },
                // MEASURED: async export is driven by automation or by the
                // queue — the same disjunction `getDiscovery()` uses.
                export: { enabled: hasAutomation || hasQueue },
                // MEASURED: chunked upload rides the storage surface, so
                // it is exactly `files` on this host. Two vocabulary keys with
                // one answer is a fact about the host (one storage surface
                // serving both), not a copy-paste.
                chunkedUpload: { enabled: hasFiles },
                // NOT DELIVERED ⇒ false (ruling A point 3), and this is the one
                // key here that is a genuine "this face does not serve it"
                // rather than a measurement. The atomic cross-object `/batch`
                // route is mounted by `@objectstack/rest`
                // (`registerBatchEndpoints`) — this dispatcher has no batch
                // branch at all: `domains/data.ts` routes only `query` as a
                // custom action, and `callData`'s vestigial `action === 'batch'`
                // arm — unreachable from here, and returning `{ results: [] }`
                // without opening a transaction — was REMOVED under ADR-0049
                // enforce-or-remove (#5856), so `batch` now falls to the same
                // `400 Unknown data action` as any other unhandled action.
                // Nothing about this verdict changed with it: the reason was
                // "this face does not serve `/batch`" both before and after.
                // Answering `engine.transaction`
                // instead would advertise atomicity for an endpoint this host
                // does not serve — the `declared ≠ enforced` lie the flag was
                // introduced (#3298/#1604) to remove. A host that mounts REST
                // gets the honest `true` from the REST producer, which ANDs the
                // runtime verdict with its own `api.enableBatch`.
                transactionalBatch: { enabled: false },
                // The same route's repeat protection, so the same answer.
                idempotentBatch: { enabled: false },
                // DERIVED, from the metadata protocol's own predicate
                // (`hierarchyResolverMounted`: a service under
                // `hierarchy-scope-resolver`, ADR-0057 D1) — the one the
                // publish gate refuses an unenforceable hierarchy scope with
                // and the permission-set adjustment door refuses one with
                // (ADR-0168 R12), so this document and those doors cannot
                // answer one runtime differently. Asked of the `protocol`
                // resolved above, which reads its own kernel's registry, as
                // the `getDiscovery()` producer does. No protocol, or one that
                // cannot answer (`undefined`): `false`.
                hierarchyScopes: {
                    enabled: (protocolSvc as { hierarchyResolverMounted?: () => boolean | undefined } | null | undefined)
                        ?.hierarchyResolverMounted?.() === true,
                },
            },
            services: {
                // Kernel-provided (always served by the protocol implementation)
                // — but the verdict is NOT hardcoded (#4089). Three different
                // implementations fill this slot: MetadataPlugin's
                // sys_metadata-backed manager, the kernel's in-memory fallback
                // (`createMemoryMetadata`) and plugin-dev's dev registry. Only
                // the implementation knows which it is, so read its D12
                // self-description and report that.
                //
                // The hardcode this replaces (`degraded` + "In-memory registry;
                // DB persistence pending") was the mirror image of
                // metadata-protocol's hardcoded `available`: the two builders
                // gave the same slot opposite answers, and each was wrong for
                // half the stacks — this one understated a persisted registry,
                // that one overstated the in-memory fallback.
                //
                // `handlerReady` stays unconditionally true and is not taken
                // from the self-description: it answers "is /meta mounted?",
                // and `handleMetadata` serves that route from the protocol on
                // every host — a degraded service in this slot does not unmount
                // it. (Contrast `realtime` below, where no surface exists at all.)
                metadata:       {
                                    enabled: true,
                                    status: metadataSelf?.status ?? ('available' as const),
                                    handlerReady: true,
                                    route: routes.metadata,
                                    provider: 'kernel',
                                    ...(metadataSelf?.message ? { message: metadataSelf.message } : {}),
                                },
                // [#4130] The last entry in this block that judged itself. It
                // read `available` / `handlerReady: true` unconditionally, and
                // that was true only by a convention outside this file:
                // ObjectQL is the sole producer of the `data` slot, and
                // plugin-dev — whose `data` stub self-declares `stub` (find()
                // returns [], insert() stores nothing) — always loads
                // ObjectQLPlugin as a child, so the stub never reaches the slot.
                // A convention is not a computation: a second producer, or a
                // trimmed dev config, and the hardcode starts lying. Passing the
                // resolved service lets `svcAvailable` derive both fields, and
                // for a real engine (which carries no marker) the result is
                // byte-identical to the hardcode it replaces.
                //
                // Why `handlerReady` is derived here but pinned `true` for
                // `metadata` above: each says what its route actually does.
                // `/meta` answers from the protocol (and a last-resort default
                // type list) whatever fills the metadata slot, so a degraded
                // implementation there does not unmount it. `/data` has no such
                // floor — `callData` needs the `protocol` service or an
                // objectql-shaped one and throws 503 without them — and the only
                // way a stub occupies this slot is a stack where ObjectQL never
                // registered, i.e. exactly the stack where `/data` cannot serve.
                //
                // Deliberate limit: this reports the slot, it does not re-derive
                // serveability from `protocol`/`objectql`. Mirroring that
                // predicate here would read them UNSCOPED (discovery has no
                // environment context), which on a multi-kernel host risks
                // flipping the required data capability to `handlerReady: false`
                // while per-request scoped resolution serves it fine — a worse
                // lie than the one being fixed. The `data` domain does not gate
                // on this slot either (`isServiceServeable` covers the optional
                // domains, #4058 step 2), so nothing routes off this field.
                data:           svcAvailable(routes.data, 'kernel', dataSvc),
                // Plugin-provided — only available when a plugin registers the service
                auth:           hasAuth ? svcAvailable(routes.auth, undefined, authSvc) : svcUnavailable('auth'),
                // [#4000, #4058] Presence-gated, not serveability-gated: a
                // registered stub self-reports as `stub` / `handlerReady: false`
                // here (and carries no `route`, since the matching `routes.*`
                // entry is undefined for it). Collapsing it to `unavailable` /
                // "install a plugin" would say strictly less.
                automation:     automationRegistered ? svcAvailable(routes.automation, undefined, automationSvc) : svcUnavailable('automation'),
                analytics:      analyticsRegistered ? svcAvailable(routes.analytics, undefined, analyticsSvc) : svcUnavailable('analytics'),
                cache:          hasCache ? svcInProcess('cache', cacheSvc) : svcUnavailable('cache'),
                queue:          hasQueue ? svcInProcess('queue', queueSvc) : svcUnavailable('queue'),
                job:            hasJob ? svcInProcess('job', jobSvc) : svcUnavailable('job'),
                // [#4093] Reported from what serves it, like the route above:
                // `/ui` is a dispatcher domain answered by the `protocol`
                // service, so its self-description (none today — MetadataPlugin
                // registers a real shim) is the honest source. The vestigial
                // `ui` slot is not consulted, matching the domain. The
                // unavailable message names the actual remedy — `svcUnavailable`
                // would say "install a ui plugin", and no such plugin exists.
                ui:             hasUi
                                    ? svcAvailable(routes.ui, 'metadata-protocol', protocolSvc)
                                    : {
                                        enabled: false, status: 'unavailable' as const, handlerReady: false,
                                        message: serviceUnavailableMessage('ui'),
                                    },
                // `workflow` entry removed (#4451, v17) with the slot itself —
                // it could only ever report `unavailable`.
                // Honest entry (ADR-0076 D12, #2462): the registered realtime
                // service is an in-process event bus with NO mounted HTTP/WS
                // surface — reported degraded with handlerReady:false (or as
                // the stub it declares itself to be), never as an available
                // HTTP capability with a route that would 404. [#14646] Built
                // above, because `capabilities.websockets` is derived from it.
                realtime:       realtimeEntry,
                // Presence-gated for the same reason `analytics` is (#4058).
                notification:   notificationRegistered ? svcAvailable(routes.notifications, undefined, notificationSvc) : svcUnavailable('notification'),
                ai:             aiRegistered ? svcAvailable(routes.ai, undefined, aiSvc) : svcUnavailable('ai'),
                i18n:           i18nRegistered ? svcAvailable(routes.i18n, undefined, i18nSvc) : svcUnavailable('i18n'),
                // Keyed by the canonical slot (#9683), and mirrored VERBATIM
                // under the deprecated `file-storage` alias key below —
                // existing consumers (objectui's console endpoint catalog)
                // read that key off this document, so it stays until the
                // alias retires at the next major. One slot, two spellings,
                // byte-equal rows.
                storage:        filesRegistered ? svcAvailable(routes.storage, undefined, filesSvc) : svcUnavailable('storage'),
                'file-storage': filesRegistered ? svcAvailable(routes.storage, undefined, filesSvc) : svcUnavailable('storage'),
                // [#7602] Presence-gated, and correctly so: this map reports
                // what is REGISTERED, not what is served. The `route` argument
                // is already `undefined` — no `/search` is advertised on the
                // occupant's behalf — which is the same fact `capabilities
                // .search` states above, said about the slot instead of about
                // the host's HTTP surface.
                //
                // [#7939] But `svcAvailable` was still the wrong builder for a
                // filled slot: it defaults an unmarked occupant to
                // `handlerReady: true`, which this map's own contract (above)
                // reserves for "the dispatcher has a real, bound handler for
                // this route" — and the dispatcher has none for search (no
                // `route-ledger.ts` entry, no branch here, `route` is always
                // `undefined`). That is exactly the contradiction #4318 closed
                // for `cache`/`queue`/`job` with `svcInProcess`; `search` was
                // the one slot of that shape #4318 didn't reach, latent only
                // because no host has ever registered one (`CORE_SERVICE_PROVIDER
                // ['search'] === null`). Fixed the same way, with its own
                // remedy string — see `svcInProcess`'s fallbackMessage note.
                search:         searchRegistered
                                    ? svcInProcess('search', searchSvc, SEARCH_IN_PROCESS_MESSAGE)
                                    : svcUnavailable('search'),
            },
            locale,
            ...(authFamilies ? { authFamilies } : {}),
        };
    }



    /** Thin delegate — body extracted to `./domains/auth.ts` (D11③ PR-7). */
    async handleAuth(path: string, method: string, body: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleAuthRequest(this.domainDeps, path, method, body, context);
    }


    /** Thin delegate — body extracted to `./domains/meta.ts` (D11③ PR-10). */
    async handleMetadata(path: string, context: HttpProtocolContext, method: string = 'GET', body?: any, query?: any): Promise<HttpDispatcherResult> {
        return handleMetadataRequest(this.domainDeps, path, context, method, body, query);
    }

    /** Thin delegate — body extracted to `./domains/data.ts` (D11③ PR-10). */
    async handleData(path: string, method: string, body: any, query: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleDataRequest(this.domainDeps, path, method, body, query, _context);
    }

    /**
     * Handles Analytics requests
     * path: sub-path after /analytics/
     */
    /** Thin delegate — body extracted to `./domains/analytics.ts` (D11③ PR-2). */
    async handleAnalytics(path: string, method: string, body: any, context: HttpProtocolContext, query?: any): Promise<HttpDispatcherResult> {
        return handleAnalyticsRequest(this.domainDeps, path, method, body, context, query);
    }

    /**
     * Handles in-app notification requests (ADR-0030) — the
     * `/api/v1/notifications` surface backed by the messaging service's inbox
     * read API. Reads the L5 `sys_inbox_message` + `sys_notification_receipt`
     * join; mark-read upserts the receipt keyed `(notification_id, user_id,
     * channel:'inbox')`. The routes are `auth: true`, so an authenticated user
     * is required.
     *
     * Routes (path is the sub-path after `/notifications`):
     *   GET  ''          → listInbox    (query: read, type, limit)
     *   POST /read       → markRead     (body: { ids: string[] })
     *   POST /read/all   → markAllRead
     */
    /** Thin delegate — body extracted to `./domains/notifications.ts` (D11③ PR-2). */
    async handleNotification(path: string, method: string, body: any, query: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleNotificationRequest(this.domainDeps, path, method, body, query, context);
    }

    /**
     * Handle the security admin surface (`/security/...`) — ADR-0090 D5/D9
     * suggested audience bindings. A package's `isDefault: true` permission
     * set is an install-time SUGGESTION to bind it to the `everyone` position;
     * these routes let an admin see and resolve those suggestions. The
     * `security` service does the real gating (tenant-admin pre-check, and the
     * confirm write runs under the audience-anchor + delegated-admin gates
     * with the caller's execution context — never auto-bound, never system).
     *
     * Routes:
     *   GET  /security/suggested-bindings?status=&packageId=   → list (reconciles first)
     *   POST /security/suggested-bindings/:id/confirm          → create the anchor binding
     *   POST /security/suggested-bindings/:id/dismiss          → decline the suggestion
     */
    /** Thin delegate — body extracted to `./domains/security.ts` (D11③ PR-2). */
    async handleSecurity(path: string, method: string, _body: any, query: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleSecurityRequest(this.domainDeps, path, method, _body, query, context);
    }

    /**
     * Handles i18n requests
     * path: sub-path after /i18n/
     *
     * Routes:
     *   GET /locales                    → getLocales
     *   GET /translations/:locale       → getTranslations (locale from path)
     *   GET /translations?locale=xx     → getTranslations (locale from query)
     *   GET /labels/:object/:locale     → getFieldLabels  (both from path)
     *   GET /labels/:object?locale=xx   → getFieldLabels  (locale from query)
     */
    /** Thin delegate — body extracted to `./domains/i18n.ts` (D11③ PR-2). */
    async handleI18n(path: string, method: string, query: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleI18nRequest(this.domainDeps, path, method, query, _context);
    }

    /** Thin delegate — body extracted to `./domains/packages.ts` (D11③ PR-5). */
    async handlePackages(path: string, method: string, body: any, query: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handlePackagesRequest(this.domainDeps, path, method, body, query, _context);
    }

    /**
     * Resolve `resolveActiveOrganizationId` — the caller's VETTED active
     * organization: the `tenantId` the identity step wrote onto
     * `context.executionContext` (`resolveRequestScope` →
     * `resolveExecutionContext` → `resolveAuthzContext`), ⛔ never the auth
     * session's `activeOrganizationId` as stored.
     *
     * [#20477] Those are two different values. `resolveAuthzContext`
     * (`@objectstack/core`) VETS the session claim: under a wall-enforcing
     * tenancy posture, a claim naming an organization its owner no longer
     * belongs to is DROPPED, and the request resolves with no active
     * organization (maintainer ruling B on #15409, PR #15794). This source used
     * to call the auth service's `getSession` and return the claim unread, so
     * every door that asked it — the nine `/packages` doors — kept a removed
     * member inside the organization they had left for the rest of the
     * session: its commit history and export were served to them, and their
     * publish-drafts, discard-drafts, revert, rollback, adopt-orphans,
     * duplicate and uninstall ran inside it. Reading the vetted value HERE
     * fixes every caller at once and adds no second vetting path. It is the
     * value `RestServer` scopes a caller by (`ctx.tenantId`), read through the
     * one helper the dispatcher's `/meta` doors already use (#20408), so no
     * transport or domain can answer a different organization for one caller.
     *
     * An admitted API key's organization is its binding, so a key caller is
     * answered that organization here; the session read found no session for a
     * key and answered `undefined`.
     *
     * Returns `undefined` for an anonymous caller, a caller with no active
     * organization, and one whose claim was dropped — one fact to every
     * consumer. Every caller runs after `dispatch()`'s identity step: the
     * `/packages` domain's anonymous-deny floor refuses a context carrying no
     * resolved principal before any of them is reached.
     *
     * Keep the first line naming the method it documents: TSDoc binds a block
     * by POSITION, so deleting a declaration from under its docblock silently
     * re-points the block at the next declaration down (this one once described
     * `resolveCallerUserId`, a sibling deleted with the `/cloud` control plane).
     */
    private async resolveActiveOrganizationId(context: HttpProtocolContext): Promise<string | undefined> {
        return metaCallerOrganizationId(context.executionContext);
    }

    /** Thin delegate — body extracted to `./domains/ui.ts` (D11③ PR-3). */
    async handleUi(path: string, query: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleUiRequest(this.domainDeps, path, query, _context);
    }

    /** Thin delegate — body extracted to `./domains/automation.ts` (D11③ PR-6). */
    async handleAutomation(path: string, method: string, body: any, context: HttpProtocolContext, query?: any): Promise<HttpDispatcherResult> {
        return handleAutomationRequest(this.domainDeps, path, method, body, context, query);
    }

    private getServicesMap(kernel: any): Record<string, any> {
        if (kernel?.services instanceof Map) {
            return Object.fromEntries(kernel.services);
        }
        return kernel?.services || {};
    }

    private async getService(kernel: any, name: CoreServiceName) {
        return this.resolveService(kernel, name);
    }

    /**
     * Resolve any service by name, supporting async factories.
     * Fallback chain: getServiceAsync(scopeId) → getServiceAsync → getService (sync) → context.getService → services map.
     * Only returns when a non-null service is found; otherwise falls through to the next step.
     *
     * The order, by host shape:
     *  - a request with no kernel of its own (single-environment hosts,
     *    SharedProjectPlugin): the SCOPED factory on `defaultKernel` first when
     *    `scopeId` is provided, then `kernel` (which IS `defaultKernel`) for
     *    singleton / legacy services;
     *  - a request a `kernel-resolver` placed on a kernel of its own
     *    (`kernel !== defaultKernel`): that kernel's chain alone, and the host
     *    kernel's scoped lookup after it only for `reach: 'host-fallback'`.
     *
     * [#22944] Why the request's own kernel answers first there: the host kernel's
     * SINGLETONS (`protocol`, `metadata`, `objectql`) answer
     * `getServiceAsync(name, scopeId)` whatever the scope, so asking the host
     * first handed every dispatcher door that passes `context.environmentId`
     * the HOST's data plane: `POST /actions/:object/:action` loaded its subject
     * row from a protocol that registers none of the environment's objects
     * (`OBJECT_NOT_FOUND`, swallowed by `loadActionSubjectRecord`), and
     * answered `404 RECORD_NOT_FOUND` for a row the caller can read. The
     * REST-owned routes never had this — `RestServer.resolveProtocol` takes the
     * environment kernel's own `protocol`. A request with no kernel of its own
     * (single-environment hosts, SharedProjectPlugin) resolves exactly as before.
     *
     * A request with a kernel of its own is served by that kernel alone: the
     * host kernel's scoped lookup is a leg of this chain only where it IS the
     * request kernel's own (no kernel of its own), or where the caller passes
     * `reach: 'host-fallback'` — see {@link ServiceReach}, which names the
     * callers that may and why. Default `'own-kernel'`, so a caller that says
     * nothing never reads a service off another kernel.
     */
    private async resolveService(kernel: any, name: string, scopeId?: string, reach: ServiceReach = 'own-kernel') {
        const ownsKernel = this.ownsKernel(kernel);
        if (ownsKernel && typeof kernel.getServiceAsync === 'function') {
            try {
                const svc = await kernel.getServiceAsync(name, scopeId);
                if (svc != null) return svc;
            } catch {
                // Not on the request's own kernel — fall through to the rest of its own chain
            }
        }
        // Prefer scoped lookup on defaultKernel when scopeId is given (shared-kernel / multi-environment mode).
        // For a request with a kernel of its own this leg reads ANOTHER kernel, so it runs only on an explicit reach.
        if (scopeId && (!ownsKernel || reach === 'host-fallback') && typeof this.defaultKernel.getServiceAsync === 'function') {
            try {
                const svc = await this.defaultKernel.getServiceAsync(name, scopeId);
                if (svc != null) return svc;
            } catch {
                // Not a scoped service — fall through to singleton resolution
            }
        }
        // Prefer async resolution to support factory-based services (e.g. auth, analytics, protocol)
        if (typeof kernel?.getServiceAsync === 'function') {
            try {
                const svc = await kernel.getServiceAsync(name);
                if (svc != null) return svc;
            } catch {
                // Service not registered or async resolution failed — fall through
            }
        }
        if (typeof kernel?.getService === 'function') {
            try {
                const svc = await kernel.getService(name);
                if (svc != null) return svc;
            } catch {
                // Service not registered or sync resolution threw "is async" — fall through
            }
        }
        if (kernel?.context?.getService) {
            try {
                const svc = await kernel.context.getService(name);
                if (svc != null) return svc;
            } catch {
                // Service not registered — fall through
            }
        }
        const services = this.getServicesMap(kernel);
        return services[name];
    }

    /**
     * [#13906 decision 1 A] Resolve a service whose ABSENCE is a supported
     * composition but whose FAILURE is an outage — today the `tenancy` read the
     * identity step feeds `resolveExecutionContext`, and (via
     * {@link DomainHandlerDeps.resolveServiceOrLoud}, #15900) the same read at
     * the two domain gates that decide a `/keys` mint and an install-wide
     * activation write.
     *
     * `resolveService` above is a capability probe: every step of its chain
     * absorbs every rejection and falls through, so a factory that threw and a
     * name nothing registered both come back as `undefined`. That collapse is
     * the defect #13906 repaired one seam over (`rest-server.ts`), and the
     * classification here is the same one, taken from the REGISTRY rather than
     * from message text (#13905):
     *
     *  - branded "never registered" → `undefined`, quiet;
     *  - every other rejection (a factory that threw, a scoped registration
     *    resolved without a scope id, a circular service dependency) →
     *    re-raised unbranded, for the resolver to answer as
     *    `AuthzStoreUnavailableError` (503).
     *
     * The chain order is the probe's: a request with a kernel of its own asks
     * that kernel first, and only that kernel unless the caller passes
     * `reach: 'host-fallback'` ({@link ServiceReach}); a request without one
     * asks the host kernel's scoped lookup and then the host kernel, which are
     * its own. Only what a rejection MEANS differs from the probe. A host with no async accessor
     * (`KernelBase`-shaped, e.g. `LiteKernel`) supports no service factories,
     * so "not registered" is the only fault it can report — it keeps the quiet
     * probe, which is the same classification rather than a second collapse.
     */
    private async resolveServiceOrLoud(kernel: any, name: string, scopeId?: string, reach: ServiceReach = 'own-kernel'): Promise<any> {
        const classified = await this.classifyService(kernel, name, scopeId, reach);
        return classified.outcome === 'resolved' ? classified.value : undefined;
    }

    /**
     * [#16402] The classified lookup itself — the three answers the chain above
     * can reach without a fault, told apart instead of collapsed.
     *
     * ## The defect this replaces
     *
     * The chain used to re-resolve on the request's own kernel WITHOUT the
     * scope id it had just been handed:
     *
     * ```ts
     * const own = await classified(() => kernel.getServiceAsync(name)); // ⛔ no scopeId
     * ```
     *
     * A `ServiceLifecycle.SCOPED` registration resolved without a scope id
     * rejects `Scope ID required for scoped service '<name>'` from
     * `PluginLoader.getService`, unbranded — so a scoped factory that answered
     * `undefined` for THIS scope came back out of here as that rejection, and
     * every door above it (`./domains/keys.ts`, `./domains/activation-gate.ts`
     * and its automation-toggle caller, and the identity step in
     * {@link resolveRequestScope}) rendered it `503 SERVICE_UNAVAILABLE`.
     *
     * ⭐ `packages/core` was telling the TRUTH there — the retry really did give
     * no scope. The retry was the lie, and it is repaired here: the scope the
     * caller handed in travels with EVERY leg, which is what the leg before it
     * and the `resolveService` tail already did. ⛔ The core message is
     * deliberately untouched: it is the correct diagnostic for a caller that
     * genuinely omitted the scope, and that caller must keep receiving it.
     *
     * ## Three states, three answers
     *
     *  - `resolved` — an instance.
     *  - `never-registered` — every registry in the chain answered the BRANDED
     *    "nothing was ever registered under this name" (#13905), or the probe
     *    tail found nothing. The supported no-service composition.
     *  - `no-instance-in-scope` — a registry DID know the name and the read
     *    made in this scope produced no instance. ⚠️ It claims exactly that and
     *    no more: this lookup never reads a registration's lifecycle, so it
     *    does not assert the registration is `SCOPED` — asserting that would be
     *    a second copy of a classification the registry already owns, and a
     *    second thing to drift.
     *
     * A caller that named NO scope is not one of these three: it leaves as the
     * unbranded rejection it always did, so the `Scope ID required …` diagnostic
     * survives for the caller it is actually about.
     *
     * ## Why `no-instance-in-scope` maps to a quiet `undefined` above
     *
     * The two misses are DIFFERENT FACTS with the SAME licence. #13906
     * decision 1 option A governs the posture that could not be READ —
     * 「A posture that could not be READ is not a posture that is ABSENT.」 — and
     * a factory that returns `undefined` for a scope has ANSWERED, not failed:
     * the read happened and it reported no service here. ADR-0093 D4/D5 makes a
     * deployment with no tenancy service the same shape as `single`, and that
     * reading is per-scope for a per-scope registration. Answering it as an
     * outage would keep the manufactured 503 this card is about and merely fix
     * its wording, locking a legitimately service-less environment out of
     * `/keys`, the activation switch and its own identity step.
     *
     * `undefined` is also what absence already means everywhere in this file:
     * `resolveService`'s whole chain tests `svc != null`, and
     * `PluginLoader.getScopedService` hands a factory's `undefined` straight
     * back. Reading that value as a fault would be this lookup overruling the
     * registry.
     *
     * ⛔ The distinction stays off
     * {@link DomainHandlerDeps.resolveServiceOrLoud}: at the doors that read
     * that member both misses license the same answer. A door whose answer
     * differs between them (the `knowledge_source` save doors: "this
     * deployment runs no knowledge service" is false for a scope-relative
     * miss) asks this method, through the optional
     * {@link DomainHandlerDeps.classifyServiceOrLoud}.
     */
    private async classifyService(
        kernel: any,
        name: string,
        scopeId?: string,
        reach: ServiceReach = 'own-kernel',
    ): Promise<ClassifiedServiceLookup> {
        /**
         * One registry read, split three ways. A value is the answer; the
         * BRANDED rejection is "nothing registered"; a registry that knew the
         * name and produced nothing is the scope-relative miss. Every other
         * rejection is a fault and stays loud.
         */
        const read = async (get: () => Promise<any>): Promise<ClassifiedServiceLookup> => {
            let svc: any;
            try {
                svc = await get();
            } catch (err) {
                if (isServiceNotRegisteredError(err)) return { outcome: 'never-registered' };
                throw err;
            }
            if (svc != null) return { outcome: 'resolved', value: svc };
            return scopeId === undefined
                ? { outcome: 'never-registered' }
                : { outcome: 'no-instance-in-scope', scopeId };
        };

        // The more specific miss wins: one registry not knowing the name does
        // not unsay another registry's "known here, no instance in this scope".
        let miss: ClassifiedServiceLookup = { outcome: 'never-registered' };
        const remember = (answer: ClassifiedServiceLookup): void => {
            if (answer.outcome === 'no-instance-in-scope') miss = answer;
        };

        // The host kernel's scoped lookup. For a request with no kernel of its
        // own it is that request's own scoped slot, asked first as it always
        // was; for a request with a kernel of its own it is ANOTHER kernel, so
        // it runs after that kernel, and only on an explicit reach.
        const ownsKernel = this.ownsKernel(kernel);
        const hostScoped = async (): Promise<ClassifiedServiceLookup | undefined> => {
            if (!scopeId || typeof this.defaultKernel.getServiceAsync !== 'function') return undefined;
            const scoped = await read(() => this.defaultKernel.getServiceAsync(name, scopeId));
            if (scoped.outcome === 'resolved') return scoped;
            remember(scoped);
            return undefined;
        };
        const hostReached = !ownsKernel || reach === 'host-fallback';

        if (!ownsKernel) {
            const scoped = await hostScoped();
            if (scoped) return scoped;
        }
        if (typeof kernel?.getServiceAsync === 'function') {
            // ⭐ [#16402] `scopeId` — the whole repair. Dropped here, this leg
            // manufactured `Scope ID required …` for a scope that was supplied.
            const own = await read(() => kernel.getServiceAsync(name, scopeId));
            if (own.outcome === 'resolved') return own;
            remember(own);
            if (ownsKernel && hostReached) {
                const scoped = await hostScoped();
                if (scoped) return scoped;
            }
            return miss;
        }
        if (ownsKernel && hostReached) {
            const scoped = await hostScoped();
            if (scoped) return scoped;
        }
        // A `KernelBase`-shaped host (e.g. `LiteKernel`) supports no service
        // factories, so it has no scoped registrations and "not registered" is
        // the only miss it can produce — the quiet probe, unchanged.
        const probed = await this.resolveService(kernel, name, scopeId, reach);
        return probed != null ? { outcome: 'resolved', value: probed } : miss;
    }

    /**
     * Whether `kernel` is a request kernel of its own: a `kernel-resolver`
     * host placed the request on a kernel that is not this dispatcher's host
     * kernel. Such a request is served by its own kernel alone unless a caller
     * passes `reach: 'host-fallback'` ({@link ServiceReach}).
     */
    private ownsKernel(kernel: any): boolean {
        return kernel != null && kernel !== this.defaultKernel;
    }

    /**
     * The `auth` service a request's identity is judged with, read per caller
     * and never recorded: the identity step's session read and the API-key
     * lifecycle policy admission judges a key by, the authentication gate,
     * the environment-membership check's own session read, the `/keys`
     * signing door (so a key is signed under the policy it is admitted under)
     * and the declarative-endpoint step (so "who is calling" has one answer
     * per request).
     *
     * For a request placed on a kernel of its own, that kernel answers when it
     * registers `auth`; one that is registered and fails to resolve is the
     * authorization-store outage (`503`), ⛔ never answered by another kernel.
     * A request kernel that registers none, or has no instance in the
     * request's scope, is answered by the host kernel's (`ServiceReach` ①);
     * `undefined` when neither does.
     *
     * Any other request (a host with one kernel, or a request no resolver
     * placed) reads exactly as before: the probe chain, where a lookup that
     * faults answers no service. `faultIsOutage` is for the one caller that
     * already answered such a fault as the outage on every host (the signing
     * door's policy read), which keeps it.
     */
    async resolveIdentityAuth(context: HttpProtocolContext, options?: { faultIsOutage?: boolean }): Promise<any> {
        const kernel = this.requestKernel(context);
        if (!this.ownsKernel(kernel) && !options?.faultIsOutage) {
            // No kernel of its own: the host kernel is this request's own.
            return this.resolveService(kernel, 'auth', context.environmentId);
        }
        // The request's own kernel, classified: a fault is the outage, and it
        // is raised before any other kernel is asked.
        let own: ClassifiedServiceLookup;
        try {
            own = await this.classifyService(kernel, 'auth', context.environmentId);
        } catch (err) {
            throw new AuthzStoreUnavailableError('auth', err);
        }
        if (own.outcome === 'resolved') return own.value;
        // A miss: the probe's accessor chain on the request's kernel (the
        // accessors the classified read does not try), then the host kernel's.
        return this.resolveService(kernel, 'auth', context.environmentId, 'host-fallback');
    }

    /**
     * Get the ObjectQL service which provides access to SchemaRegistry.
     * Tries multiple access patterns since kernel structure varies.
     */
    private async getObjectQLService(kernel: any, scopeId?: string, reach: ServiceReach = 'own-kernel'): Promise<IObjectQLEngine | null> {
        // 1. Try via resolveService (handles scoped, async factories, sync, context, and map)
        try {
            const svc = await this.resolveService(kernel, 'objectql', scopeId, reach);
            if (svc?.registry) return svc;
        } catch { /* service not available */ }
        return null;
    }

    /** Thin delegate — body extracted to `./domains/actions.ts` (D11③ PR-9). */
    async handleActions(path: string, method: string, body: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleActionsRequest(this.domainDeps, path, method, body, _context);
    }

    /**
     * A host's own action door over this dispatcher's deps — the REST
     * `/actions` door's sequence for a call that arrived as values
     * (`./action-dispatch.ts#dispatchAction`, the published entry).
     */
    async dispatchHostAction(request: ActionDispatchRequest): Promise<ActionDispatchAnswer> {
        return dispatchActionRequest(this.domainDeps, request, (context, hints) => this.placeHostActionRequest(context, hints));
    }

    /**
     * [#34386] A host's own resume door over this dispatcher's deps — the MCP
     * `resume_run` door's steps for the approval leg of a handed-off resume
     * (`./action-dispatch.ts#dispatchActionResume`, the published entry),
     * placed as {@link dispatchHostAction} places its call.
     */
    async resumeHostActionRun(request: ActionResumeRequest): Promise<ActionDispatchAnswer> {
        return resumeActionRunRequest(this.domainDeps, request, (context, hints) => this.placeHostActionRequest(context, hints));
    }

    /**
     * [#37944] A host's in-process authoring entry over this dispatcher's deps —
     * the MCP draft door's tools as the signed-in person
     * (`./in-process-authoring.ts#createInProcessAuthoringRegistry`,
     * the published entry), placed as {@link dispatchHostAction} places its call.
     */
    async hostAuthoringRegistry(request: InProcessAuthoringRequest): Promise<InProcessAuthoringRegistry> {
        return inProcessAuthoringRegistryRequest(this.domainDeps, request, (context, hints) => this.placeHostActionRequest(context, hints));
    }

    /**
     * [ADR-0109 amendment A10] A host's tool-record door over this
     * dispatcher's deps (`./tool-record-door.ts#dispatchToolRecord`, the
     * published entry), placed as {@link dispatchHostAction} places its call.
     */
    async dispatchHostToolRecord(request: ToolRecordCallRequest): Promise<ActionDispatchAnswer> {
        return dispatchToolRecordRequest(this.domainDeps, request, (context, hints) => this.placeHostActionRequest(context, hints));
    }

    /**
     * [#48181] A host's approval of a handed-off record delete over this
     * dispatcher's deps (`./record-delete-door.ts#dispatchRecordDelete`, the
     * published entry), placed as {@link dispatchHostAction} places its call.
     */
    async dispatchHostRecordDelete(request: RecordDeleteDispatchRequest): Promise<ActionDispatchAnswer> {
        return dispatchRecordDeleteRequest(this.domainDeps, request, (context, hints) => this.placeHostActionRequest(context, hints));
    }

    /**
     * The host action door's resolver hints, written from the call's values
     * rather than parsed from a path: `routePath` is the REST route of the
     * same call (informational, for a resolver's path policy) and
     * `urlEnvironmentId` is the environment the host named, or nothing. No
     * environment hint is ever derived from `routePath`, so the object,
     * namespace or action name a call carries cannot change which
     * environment the resolver reads. Then the shared placement.
     */
    private async placeHostActionRequest(
        context: HttpProtocolContext,
        hints: { routePath: string; environmentId?: string },
    ): Promise<void> {
        context.routePath = hints.routePath;
        if (hints.environmentId) context.urlEnvironmentId = hints.environmentId;
        await this.placeRequestOnKernel(context);
    }

    /** Thin delegate — body extracted to `./domains/ai.ts` (D11③ PR-7). */
    async handleAI(subPath: string, method: string, body: any, query: any, context: HttpProtocolContext): Promise<HttpDispatcherResult> {
        return handleAIRequest(this.domainDeps, subPath, method, body, query, context);
    }

    /** Thin delegate — body extracted to `./domains/share-links.ts` (D11③ PR-4). */
    async handleShareLinks(
        subPath: string,
        method: string,
        body: any,
        query: any,
        context: HttpProtocolContext,
    ): Promise<HttpDispatcherResult> {
        return handleShareLinksRequest(this.domainDeps, subPath, method, body, query, context);
    }

    /**
     * Main Dispatcher Entry Point
     * Routes the request to the appropriate handler based on path and precedence
     */
    async dispatch(method: string, path: string, body: any, query: any, context: HttpProtocolContext, prefix?: string): Promise<HttpDispatcherResult> {
        let cleanPath = path.replace(/\/$/, ''); // Remove trailing slash if present, but strict on clean paths

        // ── The API root IS the discovery route, under a second spelling ──
        // [#17625, the runtime half of #7898's ruling A] The trailing-slash
        // strip above collapses BOTH root spellings the dispatcher accepts —
        // `${prefix}/` (arriving as `'/'`) and `${prefix}` (arriving as `''`,
        // the MSW/base-URL-stripped form) — onto `''`. That empty string then
        // travelled through every cross-cutting stage below as a path that
        // names no route, and only the discovery branch at the foot of this
        // method knew it meant the API root. The gate does not read that
        // branch, so the two disagreed the moment `isAuthGateAllowlisted`
        // stopped exempting a falsy path (#7898): a gated session's
        // `GET ${prefix}/` answered 403 instead of the discovery payload.
        //
        // WHY NORMALISING TO `'/'` IS NOT THE FIX, measured rather than
        // assumed. `isAuthGateAllowlisted('/')` is `false` — `'/'` has no
        // segments, so no `ALLOW_ROUTES` entry can match it — and the
        // discovery branch tests `'/discovery'` or `''`, which `'/'` satisfies
        // neither. `'' → '/'` therefore RELOCATES the 403 rather than removing
        // it; both legs are pinned upstream in
        // `packages/core/src/security/auth-gate.test.ts` ("does not exempt the
        // dispatcher bare-root `cleanPath` — step 2 is #17625").
        //
        // So the root is canonicalised to the route it has always served
        // instead, and the alias stops being a path that nothing recognises.
        // ⛔ This is NOT a tolerance re-added to the allow-list: `packages/core`
        // is untouched, `ALLOW_ROUTES` is unchanged, and the only input whose
        // gate answer moves is the API root — which gains exactly the exemption
        // `/discovery` already had, and gains it by BEING that route. Every
        // other path, empty-but-not-root callers included, is unaffected: a
        // caller that reaches the gate with no path at all is refused at the
        // predicate, and that seam stays core's (`isAuthGateAllowlisted`
        // fail-closed, `shouldDenyAnonymous` declaring the pathless case
        // itself) — ⛔ not re-derived here.
        //
        // ⚠️ One spelling, read from one constant, deliberately: the branch
        // below matches on `DISCOVERY_ROUTE` too, so the canonical form cannot
        // drift from the route it canonicalises to. The branch keeps its `''`
        // arm regardless — the scoped-URL strip further down re-creates `''`
        // for `${prefix}/environments/<id>`, which is a different input class,
        // is gated on its own scoped spelling BEFORE the strip, and is not
        // touched by this card.
        if (cleanPath === '') cleanPath = DISCOVERY_ROUTE;

        // ── Liveness carve-out — the ONE route family that runs no preamble ──
        // [#15910, maintainer ruling 2026-09-06 (decision batch #57), option C,
        // verbatim 「同意」] "Carve liveness out of the identity step. `/health`
        // (liveness) answers 200 whenever the process can serve HTTP, regardless
        // of configuration faults; `/ready` (readiness) keeps returning 503 for
        // the identity/configuration fault so traffic is withheld until the
        // fault is fixed. A configuration fault must never restart a pod that
        // cannot be fixed by restarting."
        //
        // WHAT THIS IS NOT. It is deliberately NOT the fast path the anchored
        // invariant below forbids: nothing here resolves a handler for a route
        // that did not DECLARE itself a liveness probe, so no migrated domain is
        // un-gated and no handler receives an unresolved context it wanted
        // resolved. `/health`'s body reads process-local state only — it is the
        // one handler in this table for which "already-scoped, already-gated" was
        // never part of the contract.
        //
        // WHY THE SET IS DERIVED. `resolveLiveness` is `resolve` plus one field
        // read, so "which routes are liveness" is answered by the live route
        // table through the same matcher that picks the handler. ⛔ Never replace
        // it with an array of liveness paths: a second list of routes drifts from
        // the first one silently, and this repo has paid for that shape more than
        // once. A future liveness route becomes liveness by declaring it at its
        // own registration — the only edit that cannot be forgotten, because it
        // is the same object that makes the route exist.
        //
        // WHY BEFORE THE SCOPED-URL STRIP. `cleanPath` is still environment-
        // scoped here, so `/environments/:id/health` does NOT match and keeps
        // today's behaviour end to end (it resolves its environment, runs both
        // gates, and answers from the same handler — pinned in
        // `http-dispatcher.scoped-url-strip.test.ts`). No orchestrator wires a
        // scoped probe: the liveness surface is the unscoped `${prefix}/health`
        // the dispatcher plugin mounts, and that is exactly the set carved out.
        const livenessRoute = this.domainRegistry.resolveLiveness(cleanPath, method);
        if (livenessRoute) {
            return await livenessRoute.handler({ path: cleanPath, method, body, query }, context);
        }

        // ── Gates run BEFORE any domain body (ADR-0076 D11 step ③) ──
        // Scope resolution plus the two gates below are the dispatcher's half of
        // the D11 contract: a body extracted to `./domains/` receives an
        // already-scoped, already-gated request. Domains add their OWN
        // authorization on top (`/ai`'s declared per-route `auth`, `/keys`'
        // identity gate), but NOTHING downstream re-runs these two — so the
        // ordering is not overhead to optimize away: moving the domain-registry
        // resolve (further down) above these lines would un-gate every migrated
        // domain at once and hand handlers a context whose per-request kernel was
        // never resolved (#5155). Anchored in scripts/adr-anchors/. The one
        // exception is the DECLARED liveness carve-out above, which resolves no
        // route that did not ask to run without a preamble (#15910).
        await this.resolveRequestScope(context, cleanPath);

        // ── ADR-0069 Authentication-policy gate ──
        // Block a gated session (expired password / required MFA) from
        // protected MCP/data routes, mirroring the REST seam. The core
        // allow-list keeps auth + remediation reachable. Skipped (no session
        // lookup) when no gate feature is active. [#22773] The method rides
        // along: the allow-list's inbound-hook row is exempt for `POST` only.
        const authGated = await this.enforceAuthGate(context, cleanPath, method);
        if (authGated) {
            return { handled: true, response: authGated };
        }

        // ── Project Membership Enforcement ──
        // Once the environmentId is known, gate scoped data/meta/AI/automation
        // routes on `sys_environment_member`. Control-plane paths, the system
        // project, and platform-org members bypass this check.
        const forbidden = await this.enforceProjectMembership(context, cleanPath, method);
        if (forbidden) {
            return { handled: true, response: forbidden };
        }

        // Strip the `/environments/:environmentId` prefix so the protocol dispatchers
        // below (meta, data, ui, automation, …) see the same shape whether
        // the caller used host-based routing, `X-Environment-Id`, or a scoped URL.
        //
        // The prefix spelled here MUST stay equal to the one
        // `extractEnvironmentIdFromPath` parses — they are one convention read
        // twice per request, and they had drifted apart. This line matched the
        // pre-ADR-0006 `/projects/` spelling while the hint parser already read
        // `/environments/`, and the consequence was a live routing defect rather
        // than stale prose:
        //
        //   • An environment-scoped URL reached this line UNSTRIPPED, so
        //     `DomainHandlerRegistry` (prefix/segment matching from the head of
        //     the path) matched no domain at all — measured through the real
        //     `@objectstack/hono` catch-all: `GET /api/v1/environments/<id>/data/task`
        //     → 404 ROUTE_NOT_FOUND, against the unscoped `GET /api/v1/data/task`
        //     → the `/data` domain. That catch-all is the ONLY entry that hands
        //     `dispatch()` a still-scoped path; every scoped mount in
        //     `dispatcher-plugin.ts` passes a pre-stripped subpath, which is why
        //     the defect was invisible to the standalone server.
        //   • The legacy spelling was not "still supported" in exchange. Nothing
        //     parses `/projects/<id>`, so stripping it discarded the only place
        //     the environment was named: `/projects/<id>/data/task` was served
        //     with `urlEnvironmentId` undefined — from the host default, not the
        //     environment its own URL named.
        //
        // One spelling, deliberately, and not a two-prefix alternation: ADR-0006
        // D2 retired `project` on the API surface with no aliases, and the
        // published migration checklist (`content/docs/api/environment-routing.mdx`)
        // tells callers to replace `/api/v1/projects/:projectId/...` with
        // `/api/v1/environments/:environmentId/...`.
        const scopedMatch = cleanPath.match(/^\/environments\/[^/]+(\/.*)?$/);
        if (scopedMatch) {
            cleanPath = scopedMatch[1] ?? '';
        }

        try {
        // ── Domain registry (ADR-0076 D11 step ③) ──
        // Domains lifted out of the if-chain below resolve here first;
        // unmigrated domains fall through to the legacy branches. The four
        // seeded prefixes (/health /ready /analytics /i18n) are disjoint from
        // every remaining branch prefix, so consulting the registry first is
        // order-equivalent to their original chain positions.
        const domainRoute = this.domainRegistry.resolve(cleanPath, method);
        if (domainRoute) {
            // [#7450] `return await`, not `return`. In an async function a bare
            // `return <promise>` settles OUTSIDE the enclosing `try`, so a
            // domain handler's rejection never reached the `catch` at the foot
            // of this method — and every domain that can raise an object-gate
            // denial (`/data` first among them) resolves HERE, which made that
            // catch's `PERMISSION_DENIED` branch unreachable in practice. The
            // denial escaped to the Hono catch-all instead, which answered
            // `{ error: { message, code: 403 } }` — a NUMERIC `code`, i.e. the
            // #3842 shape this package's error envelope exists to prevent, and
            // no `PERMISSION_DENIED` for a client to branch on.
            //
            // Awaiting is what makes the ruled 403 contract actually apply on
            // this transport; it must land together with the details allowlist
            // in the catch below, because awaiting ALONE would start shipping
            // the `positions` / `permissionSets` payload the ruling withholds.
            // Non-denial errors are unaffected: the catch rethrows them, so
            // they reach the adapter exactly as before.
            return await domainRoute.handler({ path: cleanPath, method, body, query }, context);
        }

        // 0. Discovery Endpoint (GET /discovery or GET /)
        // Standard route: /discovery (protocol-compliant) — and, since #17625,
        // the spelling the API root arrives here as: `${prefix}` / `${prefix}/`
        // are canonicalised to `DISCOVERY_ROUTE` at the top of `dispatch()`, so
        // the root reaches this branch under the same name the ADR-0069 gate
        // allow-lists instead of as an empty path only this branch understood.
        //
        // The `''` arm is still LIVE and ⛔ must not be deleted as dead: the
        // scoped-URL strip above re-creates `''` from
        // `${prefix}/environments/<id>`, whose gate decision was already taken
        // on its own scoped spelling before the strip ran. That is a different
        // input class from the unscoped root and #17625 deliberately left it
        // exactly as it was.
        if ((cleanPath === DISCOVERY_ROUTE || cleanPath === '') && method === 'GET') {
             const info = await this.getDiscoveryInfo(prefix ?? '', context);
             return {
                 handled: true,
                 response: this.success(info)
             };
        }

        // 0c. Plan-A diagnostics removed; the seed-replay and oauth2/callback
        // probes were temporary debugging tools used during the SSO rollout.

        // 1. System Protocols (Prefix-based)
        // /auth moved to the domain registry (D11 step ③).
        
        // /meta and /data moved to the domain registry (D11 step ③ — the if-chain is now EMPTY of domains).

        // /mcp and /mcp/skill moved to the domain registry (D11 step ③).

        // /keys moved to the domain registry (D11 step ③).

        // /graphql removed — GraphQL is not in the product plan (#2462 follow-on).

        // /storage and /ui moved to the domain registry (D11 step ③).

        // /automation moved to the domain registry (D11 step ③).

        // /actions moved to the domain registry (D11 step ③).

        // /analytics moved to the domain registry (D11 step ③).

        // /notifications and /security moved to the domain registry (D11 step ③).

        // /packages and /i18n moved to the domain registry (D11 step ③).

        // /ai moved to the domain registry (D11 step ③).

        // /share-links moved to the domain registry (D11 step ③).

        // OpenAPI specification — REMOVED in #5093 (#5078), NOT relocated.
        //
        // A `GET /openapi.json` branch used to sit here. It resolved the
        // metadata service and duck-typed a `generateOpenApi` method that no
        // implementation has ever provided — not `MetadataManager`, not
        // `NodeMetadataManager`, not a plugin, not either sibling repo. The
        // only other repo-wide hits for the name are an unrelated boolean
        // config key (`api/ApiDocumentationConfig.generateOpenApi`) and its
        // tests. So the `if` was constant-false on every request ever served.
        //
        // It was dead a second way too, which is what settles the disposition:
        // a real boot (#5078 — showcase, 47 plugins, RestAPI and Dispatcher
        // co-mounted) showed NOTHING routes `/openapi.json` into `dispatch()`
        // at all. `packages/rest` owns and answers it — `rest-server.ts`
        // returned a 355KB OpenAPI 3.1 document with a Host-injected
        // `servers[0]`, 199 expanded paths and two `x-template` markers, every
        // one of them a rest-server fingerprint.
        //
        // Deleted rather than implemented, per ADR-0076 "one route, one owner":
        // a second implementation of a path another package already serves is
        // code `grep` finds and the runtime never runs — the exact input that
        // makes the next reader reason confidently from dead code. The declared
        // endpoints' `summary`/`description` reach the document through the
        // owner's own enrichment pipeline instead (#5040 E6,
        // `packages/rest/src/openapi-endpoints.ts`). Do not re-add a branch
        // here; the ledger row went with it.

        // 2. Metadata-declared custom endpoints (`apis:`) — REMOVED in #4936.
        //
        // A `handleApiEndpoint` branch used to sit here. It resolved the
        // metadata service and called `matchEndpoint` on it — a method NO
        // implementation in this repo has ever provided (`MetadataManager` /
        // `NodeMetadataManager` and every plugin alike), so the branch was
        // `{ handled: false }` on every request ever served. It could not even
        // be reached: the declared paths were never mounted, so a request for
        // one died at Hono's `notFound` long before `dispatch()` saw it.
        //
        // That is precisely the input ADR-0076 "one route, one owner" warns
        // about — code `grep` finds and the runtime never runs, which an agent
        // (or a human) then reasons confidently from. Deleted rather than
        // repaired so the absence is LOUD: a non-empty `apis:` is now rejected
        // at publish/validate with a prescription (`stack.zod.ts`), instead of
        // parsing clean and 404ing at runtime. The executor is being built
        // under #5040 and will re-mount this surface for real.

        // 3. Fallback — return semantic 404 with diagnostic info
        return {
            handled: true,
            response: this.routeNotFound(cleanPath),
        };
        } catch (e) {
            // [#38232] A hook's refusal on a `/data/:object` route is answered
            // HERE, with `RestServer`'s body for it (`mapDataError`), for the
            // reason the NOT NULL arm below states. Thrown on, it reached the
            // Hono exit (`declaredEnvelopeForThrow`), which serves only a
            // registered code: a hook's own code (`OVERLAP`, `CREDIT_LIMIT`)
            // answered `500 INTERNAL_ERROR` with no `userMessage` and no
            // `details.refusals`, and a registered one kept a `userMessage` the
            // REST routes cut at 500 characters. See `dataRouteHookRefusalAnswer`.
            //
            // Asked FIRST, ahead of the PERMISSION_DENIED arm: a hook may declare
            // that registered code in its `refusals` catalogue, and
            // `isPermissionDeniedError` matches on the code, so that arm would
            // take the hook's refusal and answer it with a body `RestServer`
            // does not send for it. The same holds for a hook body that CRASHED
            // with a code set on the native error: `RestServer` answers it the
            // sanitised `500`, so this arm does too. Only a throw a hook body
            // raised is taken here; a denial from anything else reaches that
            // arm exactly as before.
            const routeObject = routeObjectFromPath(cleanPath);
            const hookRefusal = routeObject !== undefined ? dataRouteHookRefusalAnswer(e, routeObject) : undefined;
            if (hookRefusal) {
                const response = this.error(
                    hookRefusal.message, hookRefusal.status, hookRefusal.details, hookRefusal.code, hookRefusal.extra,
                );
                // [#37828] A declared `userMessage` is in the caller's language,
                // so the answer varies by `Accept-Language`, as the Hono exit
                // this arm displaces declared it. The array form is the
                // contract's multi-value one, which the hosts APPEND.
                return {
                    handled: true,
                    response: answerVariesByLanguage(response.body)
                        ? { ...response, headers: { Vary: [LOCALIZED_ANSWER_VARY] } }
                        : response,
                };
            }
            if (isPermissionDeniedError(e)) {
                // [#7450] The denial's `details` does NOT reach the wire.
                //
                // This used to be `{ code: 'PERMISSION_DENIED', ...(e.details ?? {}) }`,
                // and `buildApiError` puts everything that is not the `code` on
                // the wire as `error.details` — so the security gate's
                // `positions` / `permissionSets` (the caller's authorization
                // topology) and its `object` (on a cascade delete, a CHILD the
                // caller never addressed — `cascadeDeleteRelations` re-authorises
                // each one independently) were answered to the browser, while
                // `@objectstack/rest`'s `mapDataError` shipped none of it.
                //
                // Per the 2026-08-11 ruling on #7450 the two transports agree on
                // REST's shape — message + code + the ROUTE-derived object. The
                // object below therefore comes from `cleanPath`, the dispatcher's
                // equivalent of REST's `req.params.object`, and never from
                // `e.details.object`: those are different values on exactly the
                // cascade path that made this a disclosure. See
                // `./security/permission-denied-envelope.ts`.
                const withheld = describeDeniedDiagnostics(e.details);
                if (withheld) {
                    // Dropped from the response, not from the operator's reach.
                    console.warn(`[HttpDispatcher] PERMISSION_DENIED on ${method} ${cleanPath} — ${withheld}`);
                }
                // [#13623] The producer's marked user-facing text rides out —
                // the SECOND door that dropped it. Commit a21d2a9cf repaired the
                // THROW-TRANSPARENT exit (`dispatcher-plugin.errorResponseBase`);
                // a marked denial never reaches that exit, because this catch is
                // not a pure rethrow: it recognises the denial and answers it
                // from here, so the mark was dropped at a different door than the
                // one that card fixed.
                //
                // `declaredUserMessage` is the ONE read every boundary applies
                // (`@objectstack/types`), so this door cannot fork its own
                // answer to "what counts as marked": the sibling
                // {@link errorFromThrown} asks the same rule via
                // `resolveThrownHttpError`, and `@objectstack/rest`'s
                // `mapDataError` — whose 403 branch matches this same denial
                // shape — already carries the field. Parity at the PERMISSION_DENIED
                // 403 is what the 2026-08-11 ruling on #7450 asked of the two
                // transports; before this the dispatcher's 403 was the one that
                // differed.
                //
                // ⛔ This does NOT re-open #7450's disclosure withhold. That
                // ruling is about `error.details` — the gate's `positions` /
                // `permissionSets` / cascade-child `object`, which are
                // SERVER-side diagnostics attached by `plugin-security` and are
                // still dropped above. `userMessage` is the opposite by
                // construction: it exists only because a producer wrote text
                // FOR the caller with no host state in it (an application
                // hook, or a platform refusal carrying static guidance such as
                // the packaged-permission-set lock's); platform and driver
                // diagnostics never set it, and it
                // lands as a declared top-level sibling of `code`/`message`
                // (`ApiErrorSchema.userMessage`), never inside `details`.
                // The mark never moves the status or the `code` (commit 79c46da90).
                const userMessage = declaredUserMessage(e);
                return {
                    handled: true,
                    response: this.error(
                        e.message, 403, permissionDeniedErrorDetails(cleanPath), undefined,
                        userMessage !== undefined ? { userMessage } : undefined,
                    ),
                };
            }
            // [#26031] A driver's NOT NULL refusal that the engine let out (a
            // column no field declares, i.e. drift) is answered HERE, with
            // `RestServer`'s body for it. Thrown on, it reached the Hono exits,
            // which serve only a throw that declares its status and code, and
            // `dispatcher-plugin`'s, which reads the validation shape: both
            // answered `500` where `RestServer` answers
            // `400 VALIDATION_FAILED`. The body is the classification's own
            // NOT NULL arm (`driverNotNullRefusalAnswer`), never a reading of
            // the driver's text here, and its object is the route's, as
            // `RestServer`'s is. Only the `/data/:object` routes ask: they are
            // the routes `RestServer` answers this arm for, and every other
            // throw leaves exactly as before.
            const notNullRefusal = routeObject !== undefined ? driverNotNullRefusalAnswer(e, routeObject) : undefined;
            if (notNullRefusal) {
                const { error: message, ...details } = notNullRefusal.body;
                return { handled: true, response: this.error(String(message), notNullRefusal.status, details) };
            }
            throw e;
        }
    }
}
