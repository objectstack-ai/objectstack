// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Current-user endpoints — `/auth/me/permissions`, `/auth/me/localization` and
 * `/me/apps` — plus the session → `ExecutionContext` resolver and the
 * permission-map shaping they need.
 *
 * ## Why this is its own module (and its own export)
 *
 * These three are the platform's SOLE supply: `packages/rest` and
 * `packages/runtime` register no `/me/*` route at all, the objectui console
 * reads `/auth/me/permissions` for its whole permission layer and
 * `/auth/me/localization` for its regional defaults and the signed-in user's
 * language (#14788 — the ONE read face for that), and `core`'s auth gate
 * allow-lists `/me/apps` + `/me/localization` as endpoints a gated user MUST
 * still reach to bootstrap the remediation UI. #4079 lifted them out from under
 * `registerStandardEndpoints`, which also gated a DUPLICATE `/data` CRUD +
 * discovery surface, so that flag could not take the console down with it. That
 * surface and the flag have since been deleted (#4073); these three are all the
 * plugin serves beyond the socket.
 *
 * That split fixed the flag but left the supply still welded to
 * {@link HonoServerPlugin}: a host that stands up a bare {@link HonoHttpServer}
 * instead of mounting the plugin — which is exactly what cloud's Vercel /
 * serverless entrypoints do, while their `OS_NODE_SERVE=1` sibling mounts the
 * real plugin — got no provider at all, and the console's FLS / `apiOperations`
 * had no server-side answer on that path (cloud#924). Registration is a
 * function of a Hono app plus a service locator, not of owning the socket, so it
 * lives here and both shapes call the same one.
 *
 * {@link registerCurrentUserEndpoints} is idempotent: a host may call it eagerly
 * on its raw app AND mount the plugin, and the plugin's own `kernel:ready`
 * registration then finds the routes present and skips rather than shadowing
 * them with dead duplicates. Registration order is the only route precedence
 * Hono has (first registration wins), and it is load-bearing here — plugin-auth
 * (and cloud's `AuthProxyPlugin`) mount a `/api/v1/auth/*` wildcard that
 * `/auth/me/*` must be registered ahead of to win the match without a wasted
 * round-trip to an auth service that does not implement these paths.
 */

import {
    buildEffectiveFieldPermissions,
    buildEffectiveObjectPermissions,
    servedObjectPermissions,
    registryObjectPackageDisabled,
    engineExternalWriteForbidden,
    IDataEngine,
    resolveLocalizationContext,
    resolveOrganizationLocale,
    resolveRequestExecutionContext,
    rethrowAuthzStoreUnavailable,
    isOutsideEveryOrganization,
    effectiveTenancyPosture,
    type TenancyPostureSource,
    type ApiExposureSchemaLike,
    type ManagedSchemaLike,
    type RequestAuthService,
} from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { MePermissionsAuthenticatedResponse } from '@objectstack/spec/api';
import { preferredLocaleFromHeader, resolveLocaleAmong } from '@objectstack/spec/system';
import { postureEnforcesWall } from '@objectstack/spec/security';
import { FILE_DOWNLOAD_CONTROL_SERVICE, type IFileDownloadControlService } from '@objectstack/spec/contracts';
import {
    OWNERSHIP_QUEUE_SERVICE,
    type IMetadataService,
    type IObjectQLEngine,
    type IOwnershipQueueService,
    type ISecurityService,
    type Logger,
} from '@objectstack/spec/contracts';
import { allowPerfDisclosure, isPerfDisclosurePrincipal } from '@objectstack/observability';
import { ifNoneMatchHits, isMissingTableError, representationEtag, REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
import { APP_OFFER_SERVICE, type IAppOfferService } from '@objectstack/metadata-core';
import { withIdentityRoundLocale, type HeldUserLocale } from './identity-round-locale';
import { appsWithoutProtocol, namedApps } from './me-apps-fallback';
import { closeWithheldFields } from './closed-fields';

/** API prefix these endpoints mount under unless the host overrides it. */
export const DEFAULT_CURRENT_USER_PREFIX = '/api/v1';

/**
 * The service locator + logger the current-user endpoints resolve their answer
 * from. A `PluginContext` satisfies this structurally, so the plugin passes its
 * own context unchanged; a host outside the plugin lifecycle (cloud's
 * serverless entrypoints) passes a thin adapter over its kernel.
 *
 * `getService` may return `undefined` for an absent service — every service
 * these endpoints read is optional, and each read has a defined degraded answer
 * (see the handlers). A locator that THROWS instead is equally accepted: the
 * reads are wrapped, exactly as they were when `PluginContext.getService` (which
 * throws) was the only caller.
 */
export interface CurrentUserEndpointsContext {
    getService<T>(name: string): T | undefined;
    logger?: Partial<Pick<Logger, 'debug' | 'warn'>>;
    /**
     * The kernel this locator reads from. Optional, and used for ONE thing: it
     * is the `defaultKernel` argument the host's `kernel-resolver` seam takes
     * (see {@link resolveRequestContext}). `PluginContext.getKernel` satisfies
     * it; a host adapter should supply it too. Without it a multi-tenant host
     * cannot be asked which kernel owns the request, and these endpoints answer
     * from `getService` — which on such a host is the wrong kernel (#927 is the
     * cloud-side record of that failure), so omitting it is a downgrade, not a
     * neutral choice.
     */
    getKernel?(): unknown;
}

/**
 * Minimal shape of the host's ADR-0006 kernel-resolution seam, as registered
 * under the `kernel-resolver` service name. Structurally the framework's
 * `KernelResolver` (`@objectstack/runtime`), declared here rather than imported
 * so this package keeps no runtime dependency on the dispatcher.
 */
export interface KernelResolverLike {
    resolveKernel(
        context: { request: { headers: unknown }; routePath?: string; environmentId?: string },
        defaultKernel: unknown,
    ): Promise<unknown | undefined> | unknown | undefined;
}

/** Options for {@link registerCurrentUserEndpoints}. */
export interface RegisterCurrentUserEndpointsOptions {
    /**
     * The raw Hono app to register on. Routes go on the raw app (not through
     * `IHttpServer`'s verb methods) because that is where the `/api/v1/auth/*`
     * wildcards they must outrank are mounted.
     */
    rawApp: any;
    /** Service locator + logger — see {@link CurrentUserEndpointsContext}. */
    ctx: CurrentUserEndpointsContext;
    /** API prefix. @default '/api/v1' */
    prefix?: string;
}

/** Body returned when the request's environment kernel cannot be reached. */
const ENVIRONMENT_UNAVAILABLE = {
    error: 'environment_unavailable',
    message: 'The environment serving this request is not available yet. Retry shortly.',
} as const;

/** A locator over an arbitrary kernel, for the per-request resolution below. */
function contextForKernel(kernel: any, from: CurrentUserEndpointsContext): CurrentUserEndpointsContext {
    return {
        // Sync `getService`, like every other read on this surface. Per-environment
        // kernels register `auth` / `objectql` / `metadata` / `security` as
        // INSTANCES rather than async providers, so they are in the service map
        // by the time a request arrives. (`security` is registered in the
        // plugin's `start()` rather than its `init()` — later than the others,
        // still long before any request reaches this file.)
        getService: <T>(name: string): T | undefined => kernel?.getService?.(name) as T | undefined,
        logger: from.logger,
        getKernel: () => kernel,
    };
}

/**
 * Which kernel's services answer THIS request.
 *
 * Single-environment hosts register no `kernel-resolver` and are unchanged: the
 * registration-time locator is the answer. On a MULTI-TENANT host the seam is
 * the whole point — identity lives on the per-environment kernel (cloud's
 * `ArtifactKernelFactory` mounts `AuthPlugin` per environment; its host kernel is
 * a routing shell with no `auth` at all), so resolving against the host kernel
 * reports `{authenticated:false}` for every real caller and the console's
 * permission layer silently falls open. The dispatcher has consulted this seam
 * since ADR-0006 Phase 5; these three endpoints not consulting it was the defect
 * (#927).
 *
 * Resolution is LAZY — the service is read per request, never captured at
 * registration — because a host may register these routes before
 * `kernel.bootstrap()` (to outrank an auth wildcard), which is before the plugin
 * that registers the resolver has run its `init()`.
 *
 * Four outcomes, and the two failure ones are deliberate:
 *   - no resolver (or no `getKernel`) → the registration-time locator.
 *   - a kernel → that kernel's services. THE fix.
 *   - `undefined` → the registration-time locator. That is the seam's contract
 *     for "unscoped / control-plane / single-environment request", and on such a
 *     host the default kernel really is the right answer.
 *   - a throw → **no answer at all**, surfaced as the thrown status when it
 *     carries one (cloud's `KernelWarmingError` is a 503 + `Retry-After`) else
 *     503. Falling back to the default kernel here would hand back a
 *     confidently-wrong `{authenticated:false}`, which the client reads as
 *     "anonymous" and fails OPEN on — strictly worse than a retryable error.
 */
async function resolveRequestContext(
    c: any,
    ctx: CurrentUserEndpointsContext,
    prefix: string,
): Promise<{ ctx: CurrentUserEndpointsContext } | { response: Response }> {
    const resolver = (() => {
        try { return ctx.getService<KernelResolverLike>('kernel-resolver'); } catch { return undefined; }
    })();
    if (typeof resolver?.resolveKernel !== 'function' || typeof ctx.getKernel !== 'function') {
        return { ctx };
    }
    const defaultKernel = ctx.getKernel();
    // `routePath` is the API-prefix-stripped path, matching what the dispatcher
    // hands the resolver — cloud's resolver applies its own path policy to it
    // (control-plane prefixes skip environment resolution).
    const path: string = c.req.path ?? '';
    const routePath = path.startsWith(prefix) ? path.slice(prefix.length) || '/' : path;
    try {
        const resolved = await resolver.resolveKernel(
            { request: { headers: c.req.raw.headers }, routePath },
            defaultKernel,
        );
        if (!resolved || resolved === defaultKernel) return { ctx };
        return { ctx: contextForKernel(resolved, ctx) };
    } catch (err: any) {
        const status = typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode <= 599
            ? err.statusCode
            : 503;
        ctx.logger?.warn?.('[hono] current-user endpoint: environment resolution failed', {
            err: err?.message, code: err?.code, status, routePath,
        });
        if (typeof err?.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
            try { c.header('Retry-After', String(Math.ceil(err.retryAfterSeconds))); } catch { /* best effort */ }
        }
        return { response: c.json(ENVIRONMENT_UNAVAILABLE, status) };
    }
}

/** The three route paths this module owns, under `prefix`. */
export function currentUserRoutePaths(prefix: string = DEFAULT_CURRENT_USER_PREFIX): string[] {
    return [
        `${prefix}/auth/me/permissions`,
        `${prefix}/auth/me/localization`,
        `${prefix}/me/apps`,
    ];
}

/**
 * Whether every path in `paths` is already served by a GET (or `all()`) route on
 * this app — the idempotence predicate.
 *
 * `every`, not `some`: this function registers all three or none, so a partial
 * state can only come from a host mounting its own route at one of these paths.
 * Treating that as "already provided" would silently drop the other two, while
 * re-registering all three leaves the host's earlier registration winning its
 * own path (first registration wins) and supplies the rest.
 */
function allPathsMounted(rawApp: any, paths: readonly string[]): boolean {
    const routes: Array<{ method?: string; path?: string }> = Array.isArray(rawApp?.routes) ? rawApp.routes : [];
    return paths.every((p) =>
        routes.some((r) => {
            if (r?.path !== p) return false;
            const method = String(r?.method ?? '').toUpperCase();
            return method === 'GET' || method === 'ALL';
        }),
    );
}

/**
 * The permission-map folds `/auth/me/permissions` applies — MOVED to
 * `@objectstack/core` (`security/effective-object-permissions.ts`, #18783) so
 * the endpoint and `ISecurityService.getEffectiveObjectPermissions` compute the
 * `objects` map with ONE function ({@link buildEffectiveObjectPermissions})
 * rather than two copies that agree today. Re-exported here under the same
 * names, so importing them from `@objectstack/plugin-hono-server` is unchanged.
 */
export {
    foldWildcardSuperUser,
    clampManagedObjectWrites,
    seedSuperUserRestrictedObjects,
    annotateEffectiveApiOperations,
    type ManagedSchemaLike,
    type ApiExposureSchemaLike,
} from '@objectstack/core';

/**
 * The permission-set fields the two handlers merge out of a resolution.
 *
 * Deliberately looser than the contract's `PermissionSet`: it declares what
 * these two handlers READ, so the merges below stay honest about the columns
 * they depend on while the resolution itself is the plugin's (see
 * {@link permissionSetResolver}).
 */
interface ResolvedPermissionSetLike {
    name?: string;
    objects?: Record<string, unknown>;
    fields?: Record<string, unknown>;
    systemPermissions?: unknown;
    tabPermissions?: unknown;
}

/**
 * The tab visibilities `/auth/me/permissions` and `/me/apps` merge across the
 * caller's sets. The highest rank wins: `hidden` < `default_off` < `visible` <
 * `default_on`, so a set that marks an app `default_on` (its holders'
 * first-landing app, per the maintainer's ruling on #39408 item 2) is not erased by a baseline set that only shows
 * it. The same table as `foldCatalogSetBodies` in `@objectstack/core`.
 */
type MePermissionsTabVisibility = 'visible' | 'hidden' | 'default_on' | 'default_off';

/**
 * The grant half of the `/auth/me/permissions` body on a security-wired stack —
 * every key besides the caller's identity. Every one is REQUIRED, so a caller of
 * {@link mePermissionsBody} cannot drop one without tsc refusing it.
 */
interface MePermissionsGrants {
    positions: string[];
    permissionSets: string[];
    objects: ReturnType<typeof buildEffectiveObjectPermissions>;
    fields: Record<string, { readable: boolean; editable: boolean }>;
    systemPermissions: string[];
    tabPermissions: Record<string, MePermissionsTabVisibility>;
    /** [#28508] See {@link organizationHasAnyQueue}. */
    hasAnyQueue: boolean;
    /** [#34602] See {@link organizationObjectsUsingQueues}; narrowed to readable objects on this body. */
    objectsUsingQueues: string[];
    /** [#44083] See {@link organizationHasSeveralCompanies}. */
    hasSeveralCompanies: boolean;
    /** [#46121] See {@link organizationRestrictsFileDownloads}; `false` is no key on the wire. */
    fileDownloadsRestricted: boolean;
    watermarkedCopiesOffered: boolean;
}

/**
 * [#23047] The CLOSED grant half: every key present and empty. It is what the
 * handler answers when it knows WHO the caller is but could not compute what
 * they hold. `systemPermissions: []` is the load-bearing key: the console reads
 * an ABSENT one as "a deployment predating ADR-0066 — capabilities unknown" and
 * fails OPEN on it (ADR-0066: "unknown is not denied", objectui#4656), so a
 * fault must never answer in that shape. `positions` is empty too rather than
 * the session's: the server vouches for nothing it did not finish computing.
 * Fresh values per call, so no response aliases another.
 */
function closedMePermissionsGrants(): MePermissionsGrants {
    return {
        positions: [], permissionSets: [], objects: {}, fields: {}, systemPermissions: [], tabPermissions: {},
        hasAnyQueue: false, objectsUsingQueues: [], hasSeveralCompanies: false,
        fileDownloadsRestricted: false,
        watermarkedCopiesOffered: false,
    };
}

/**
 * [#28508] The slice of the ownership-queue contract this handler reads: its
 * one "any queue at all?" answer.
 */
type AnyQueueReader = Pick<IOwnershipQueueService, 'hasAnyQueue' | 'objectsUsingQueues'>;

/**
 * [#28508] Does the caller's organization have at least one ownership queue,
 * declared (and not switched off in the activation ledger) or a `sys_queue`
 * row? The console's list toolbar reads this once per session to decide
 * whether its "in a queue" toggle can ever return a row. A member may not read
 * `sys_queue` (the #5491 baseline stays), so the server answers for them, and
 * the boolean is all it discloses: no names, no counts.
 *
 * The answer is the ownership-queue service's, which resolves under system
 * context with the registry-first rule and the ledger in one place. This
 * function only reaches it:
 *
 * - no service registered (no plugin-sharing) ⇒ `false`: with no service, no
 *   record can sit in a queue, so the toggle has nothing to find;
 * - a service without the method ⇒ `false`, for the same reason;
 * - the service throws ⇒ `false`, logged. A queue fault hides one toolbar
 *   toggle; it must not cost the caller the whole permissions body.
 *
 * It never throws.
 */
/** The one protocol member `/me/apps` reads: its served list (`ObjectStackProtocolImplementation.getMetaItems`). */
interface ServedAppLister {
    getMetaItems(request: { type: string }): Promise<{ items?: unknown } | undefined>;
}

/**
 * [#29613, ADR-0146 D8 item 2] The apps the protocol SERVES — the list
 * `GET /meta/app` answers, a `.custom` pair's published override over the
 * base's app — or `undefined` when no protocol service is registered (or it
 * has no list read), and `/me/apps` answers without one
 * ({@link appsWithoutProtocol}).
 *
 * A protocol list read that fails is warned once per request and answered
 * from the registry, the degraded source this endpoint already falls back on;
 * the caller still gets the apps it may enter.
 */
async function servedAppsOf(ctx: CurrentUserEndpointsContext): Promise<unknown[] | undefined> {
    let protocol: ServedAppLister | undefined;
    try { protocol = ctx.getService<ServedAppLister>('protocol'); } catch { return undefined; }
    if (typeof protocol?.getMetaItems !== 'function') return undefined;
    try {
        const answer = await protocol.getMetaItems({ type: 'app' });
        return Array.isArray(answer?.items) ? answer.items : undefined;
    } catch (err: any) {
        ctx.logger?.warn?.('[hono] /me/apps: the protocol app list failed; answering from the registry', { err: err?.message });
        return undefined;
    }
}

/**
 * The apps of `apps` whose menu leaves `caller` something to open, judged by
 * the service `@objectstack/rest` registers ({@link APP_OFFER_SERVICE}).
 *
 * The judge is looked up on `host`, the kernel these routes are registered on,
 * and reads the services of `ctx`, the kernel that owns the request: on a
 * multi-tenant host those are two kernels and only the first mounts REST.
 * Without a judge, or when it fails, nothing is withheld on this ground: every
 * app is still guarded by its own rights, and an empty launcher for everybody
 * would be the worse answer.
 */
async function offeredAppsOf<TApp>(
    host: CurrentUserEndpointsContext,
    ctx: CurrentUserEndpointsContext,
    caller: { userId?: unknown; systemPermissions: string[] },
    apps: TApp[],
): Promise<TApp[]> {
    let judge: IAppOfferService | undefined;
    try { judge = host.getService<IAppOfferService>(APP_OFFER_SERVICE); } catch { return apps; }
    if (typeof judge?.offeredApps !== 'function') return apps;
    try {
        return await judge.offeredApps({
            apps,
            caller,
            resolveService: async (name) => {
                try { return ctx.getService<unknown>(name); } catch { return undefined; }
            },
        });
    } catch (err: any) {
        ctx.logger?.warn?.('[hono] /me/apps: could not tell which apps open something; listing them all', { err: err?.message });
        return apps;
    }
}

async function organizationHasAnyQueue(
    ctx: CurrentUserEndpointsContext,
    organizationId: string | null,
): Promise<boolean> {
    try {
        const service = (() => {
            try { return ctx.getService<Partial<AnyQueueReader>>(OWNERSHIP_QUEUE_SERVICE) ?? null; }
            catch { return null; }
        })();
        // The contract requires the method, but the locator hands back
        // whatever a host registered under the name, which may be an
        // implementation older than the contract: that one answers `false`.
        const hasAnyQueue = service?.hasAnyQueue;
        if (typeof hasAnyQueue !== 'function') return false;
        return (await hasAnyQueue.call(service, organizationId)) === true;
    } catch (err: any) {
        ctx.logger?.warn?.('[hono] /auth/me/permissions: hasAnyQueue could not be resolved — answering false', {
            err: err?.message,
        });
        return false;
    }
}

/**
 * [#34602] The objects of the caller's organization on which the list's "in a
 * queue" filter is offered: an active assignment rule routes the object into a
 * queue (the ownership-queue service's `objectsUsingQueues`; rules only, since
 * ruling 7667253987). The console reads it once per session with
 * `hasAnyQueue`, so the filter shows only where a rule parks records.
 *
 * Asked only when `hasAnyQueue` is true: with no queue no rule can route into
 * one, and an organization without queues pays no read for this. Like
 * {@link organizationHasAnyQueue} it never throws: no service, a service
 * without the method, a throw, or an answer that is not a list of names ⇒
 * `[]`, logged on a throw. A queue fault hides a toolbar filter; it must not
 * cost the caller the permissions body.
 *
 * What it discloses is per object, never per queue: no queue name, no count.
 * The full body narrows it to the objects the caller may read
 * ({@link readableObjectsUsingQueues}).
 *
 * A person outside every organization (`isOutsideEveryOrganization`,
 * `@objectstack/core`: signed in, not system, an empty membership set, not a
 * platform operator) is answered `[]` without asking. With no active
 * organization the service reads environment-wide, and such a person can read
 * no organization's rows: Layer 0 denies them every tenant row under every
 * posture (ADR-0093 D8.1, as amended), so naming an object would disclose
 * other organizations' queues. A context that carries no membership set at all
 * is not judged by that rule and reads as before.
 *
 * Under a walled posture (`isolated`, `group`) any caller with no active
 * organization is answered `[]` too, and the service is never asked with
 * `null`: the environment-wide read would cross the wall the posture states
 * (seat ruling on #34602). Under `single`, or with no `tenancy` service (the
 * same deployment shape), the no-organization read stays environment-wide.
 * See {@link tenancyWallStands}.
 */
async function organizationObjectsUsingQueues(
    ctx: CurrentUserEndpointsContext,
    execCtx: unknown,
    organizationId: string | null,
    hasAnyQueue: boolean,
): Promise<string[]> {
    if (!hasAnyQueue) return [];
    if (isOutsideEveryOrganization(execCtx)) return [];
    if (organizationId === null && tenancyWallStands(ctx, 'objectsUsingQueues answers []')) return [];
    try {
        const service = (() => {
            try { return ctx.getService<Partial<AnyQueueReader>>(OWNERSHIP_QUEUE_SERVICE) ?? null; }
            catch { return null; }
        })();
        const objectsUsingQueues = service?.objectsUsingQueues;
        if (typeof objectsUsingQueues !== 'function') return [];
        const answer: unknown = await objectsUsingQueues.call(service, organizationId);
        if (!Array.isArray(answer)) return [];
        return [...new Set(answer.filter((name): name is string => typeof name === 'string' && name !== ''))].sort();
    } catch (err: any) {
        ctx.logger?.warn?.('[hono] /auth/me/permissions: objectsUsingQueues could not be resolved — answering []', {
            err: err?.message,
        });
        return [];
    }
}

/**
 * [#34602] Does the deployment's effective tenancy posture wall organizations
 * apart (`isolated` or `group`)? Read from the kernel's `tenancy` service the
 * way every walled door reads it (`effectiveTenancyPosture`). No service is the
 * `single` shape: `false`. A service that cannot answer is no posture decided,
 * and for a disclosure that is the walled answer: `true`, logged with the
 * `answer` the caller then gives.
 */
function tenancyWallStands(ctx: CurrentUserEndpointsContext, answer: string): boolean {
    let tenancy: TenancyPostureSource | undefined;
    try { tenancy = ctx.getService<TenancyPostureSource>('tenancy') ?? undefined; } catch { return false; }
    try {
        const posture = effectiveTenancyPosture(tenancy);
        return posture !== undefined && postureEnforcesWall(posture);
    } catch (err: any) {
        ctx.logger?.warn?.(`[hono] /auth/me/permissions: the tenancy posture could not be read — ${answer} with no active organization`, {
            err: err?.message,
        });
        return true;
    }
}

/** [#44083] The unit object, and how many units of kind company it takes to show a record's company. */
const BUSINESS_UNIT_OBJECT = 'sys_business_unit';
const SEVERAL_COMPANIES = 2;

/**
 * [#44083, ADR-0117] Does the caller's organization have a second company? The
 * console reads this once per session to decide whether to show the company a
 * record belongs to (`owning_company_id`): with one company the column would
 * name the same company on every record.
 *
 * Every unit of kind `company` counts, the top one and a switched-off one
 * included, because records can carry each of them: a record made while the top
 * unit was the only company keeps it after a second company is added.
 *
 * Read as the system, because a member's own read of units is an
 * administrator's choice, and pinned to the organization in the filter itself,
 * as the insert's own reads are (`owning-company-stamp.ts`): the driver's scope
 * stands down on a deployment without a wall. A unit with no organization is
 * asked about only by a caller with none. The boolean is all it discloses. ⛔ It
 * is never a permission: nothing is allowed or refused by it. A
 * security-wired body tells it only to a caller who may read units
 * ({@link severalCompaniesForReader}).
 *
 * `false` for a person outside every organization, for a caller with no active
 * organization behind a tenancy wall, with no unit object or table, and,
 * logged, when the read fails: a fault hides a column and must not cost the
 * caller the permissions body. It never throws.
 */
async function organizationHasSeveralCompanies(
    ctx: CurrentUserEndpointsContext,
    ql: IObjectQLEngine | null,
    execCtx: unknown,
    organizationId: string | null,
): Promise<boolean> {
    if (isOutsideEveryOrganization(execCtx)) return false;
    if (organizationId === null && tenancyWallStands(ctx, 'hasSeveralCompanies answers false')) return false;
    try {
        if (!ql?.getSchema?.(BUSINESS_UNIT_OBJECT)) return false;
        const rows = await ql.find(BUSINESS_UNIT_OBJECT, {
            where: { kind: 'company', organization_id: organizationId },
            fields: ['id'],
            limit: SEVERAL_COMPANIES,
            context: { isSystem: true },
        });
        return Array.isArray(rows) && rows.length >= SEVERAL_COMPANIES;
    } catch (err: any) {
        // Registered and never created: it holds no unit, on every request.
        if (isMissingTableError(err, BUSINESS_UNIT_OBJECT)) return false;
        ctx.logger?.warn?.('[hono] /auth/me/permissions: hasSeveralCompanies could not be resolved — answering false', {
            err: err?.message,
        });
        return false;
    }
}

/**
 * [#34602] The disclosure bound of `objectsUsingQueues` on a security-wired
 * body: only objects the caller may read are named, so a member learns nothing
 * about an object the served `objects` map already withholds from them.
 */
function readableObjectsUsingQueues(
    names: readonly string[],
    objects: Record<string, { allowRead?: unknown } | undefined>,
): string[] {
    return names.filter((name) => objects[name]?.allowRead === true);
}

/**
 * [#46121] Whether the caller's organization restricts who may download a
 * file. `false` where no file-download-control service is registered. A failed
 * read answers `true`: the console then asks each file's own door before it
 * offers a download, so a fault costs a request and never draws a button that
 * leads to a refusal. Never throws.
 */
async function organizationRestrictsFileDownloads(
    ctx: CurrentUserEndpointsContext,
    organizationId: string | null,
): Promise<boolean> {
    let control: IFileDownloadControlService | undefined;
    try { control = ctx.getService<IFileDownloadControlService>(FILE_DOWNLOAD_CONTROL_SERVICE); } catch { return false; }
    if (!control) return false;
    try {
        return await control.isRestricted(organizationId ? { organizationId } : {});
    } catch (err: any) {
        ctx.logger?.warn?.('[hono] /auth/me/permissions: fileDownloadsRestricted could not be resolved — answering true', {
            err: err?.message,
        });
        return true;
    }
}

/**
 * [#46319] Whether the caller's organization offers the watermarked copy of a
 * file. `false` where no service makes one, and on a failed read: the storage
 * door offers none then either. Never throws.
 */
async function organizationOffersWatermarkedCopies(
    ctx: CurrentUserEndpointsContext,
    organizationId: string | null,
): Promise<boolean> {
    try {
        const control = ctx.getService<IFileDownloadControlService>(FILE_DOWNLOAD_CONTROL_SERVICE);
        return (await control?.watermarkedCopy?.isOffered(organizationId ? { organizationId } : {})) === true;
    } catch (err: any) {
        ctx.logger?.debug?.('[hono] /auth/me/permissions: watermarkedCopiesOffered could not be resolved — answering false', {
            err: err?.message,
        });
        return false;
    }
}

/**
 * [#44083] The disclosure bound of `hasSeveralCompanies` on a security-wired
 * body: a caller who may not read units, as an external member may not, is not
 * told that a second company exists. Showing them the column would name no
 * company anyway.
 */
function severalCompaniesForReader(
    several: boolean,
    objects: Record<string, { allowRead?: unknown } | undefined>,
): boolean {
    return several && objects[BUSINESS_UNIT_OBJECT]?.allowRead === true;
}

/**
 * [#23047] The ONE builder of the authenticated `/auth/me/permissions` body on a
 * security-wired stack. The success path hands it the computed grants, the
 * handler's outer `catch` hands it {@link closedMePermissionsGrants}, so the two
 * answers cannot disagree on which keys exist. It reads nothing but its two
 * arguments, and the identity is captured before the handler's `try`, so the
 * `catch` cannot throw again inside it.
 *
 * Not used by the deliberate degraded branch (no SecurityPlugin, or no metadata
 * service): that body omits `systemPermissions` and `tabPermissions` ON PURPOSE,
 * because there the server enforces nothing either and "unknown" is the truth.
 */
function mePermissionsBody(
    identity: { userId: string; tenantId: string | null },
    grants: MePermissionsGrants,
): MePermissionsAuthenticatedResponse {
    return {
        authenticated: true as const,
        userId: identity.userId,
        tenantId: identity.tenantId,
        positions: grants.positions,
        permissionSets: grants.permissionSets,
        objects: grants.objects,
        fields: grants.fields,
        systemPermissions: grants.systemPermissions,
        tabPermissions: grants.tabPermissions,
        hasAnyQueue: grants.hasAnyQueue,
        objectsUsingQueues: grants.objectsUsingQueues,
        hasSeveralCompanies: grants.hasSeveralCompanies,
        ...(grants.fileDownloadsRestricted ? { fileDownloadsRestricted: true } : {}),
        ...(grants.watermarkedCopiesOffered ? { watermarkedCopiesOffered: true } : {}),
    };
}

/** The published `security` service, or `null` where none is registered. */
function securityServiceOf(
    ctx: { getService: <T>(name: string) => T | undefined },
): Partial<ISecurityService> | null {
    try { return ctx.getService<Partial<ISecurityService>>('security') ?? null; }
    catch { return null; }
}

/**
 * [#7616] The ONE permission-set resolution both handlers below use —
 * `ISecurityService.resolvePermissionSetsForContext`, reached through the
 * `security` service. Returns `null` when no such resolver is registered.
 *
 * ## Why a delegation, and not the local resolution this replaces
 *
 * This file used to resolve the caller's sets itself, twice: composing the
 * requested names (positions ∪ explicit sets ∪ the deployment baseline),
 * building its own `sys_permission_set` DB loader, and calling the evaluator
 * directly. That made one rule THREE copies — the enforcement path's, and one
 * per endpoint — and it drifted three times, each divergence found only after
 * it reached a user:
 *
 * - **#7608** — both endpoints kept the fallback CLIFF the additive ADR-0090 D5
 *   baseline abolishes, so a member who received their FIRST grant went from
 *   2 apps to 1 on `/me/apps` while the data plane kept their baseline;
 * - **#7555** — an app-declared `isDefault` set DISPLACED `member_default`
 *   here rather than composing with it;
 * - **#6334** — the grant aggregation missed `sys_user_position` /
 *   `sys_position_permission_set` entirely (closed by delegating to
 *   `resolveUserAuthzGrants`; this is that precedent extended one step).
 *
 * The contract's own header states the rule this restores: a consumer that
 * re-derives these answers locally "will drift the moment the enforcement path
 * changes. Ask this service instead."
 *
 * ## Two absences, and only ONE of them was dropped
 *
 * - **A SecurityPlugin too old to carry the method** — GONE. The method ships
 *   in `@objectstack/spec@17.0.0`, so a floor carrying it can be assumed and
 *   the local copy that stood in for it is deleted outright rather than kept
 *   as a third path.
 * - **No SecurityPlugin at all** — KEPT, and it is why this returns `null`
 *   rather than throwing. The plugin is OPTIONAL in the stacks these endpoints
 *   serve and each handler has a defined degraded answer for its absence, so
 *   the resolution is reached through the SERVICE LOCATOR and never through a
 *   package import. Delegating must not turn an optional dependency into a
 *   runtime one.
 *
 * The contract declares the method OPTIONAL, so the narrowing below is what the
 * TYPE demands too — the unguarded call does not compile.
 *
 * ## What "absent" now means, precisely
 *
 * The degraded branches used to key on `security.permissions`, which the
 * contract names an implementation internal ("deliberately NOT part of this
 * contract"). They key on the published service instead, and that is a real
 * difference in ONE state: SecurityPlugin registers `security.permissions` in
 * `init()`, but the `security` service only in `start()` — which RETURNS EARLY
 * when the engine cannot take middleware. A stack in that state has no security
 * middleware registered at all, so the data plane enforces NOTHING; the
 * degraded branch's own premise ("matches server behaviour when SecurityPlugin
 * isn't registered") is satisfied there, while the previous answer — a
 * restrictive map computed against enforcement that does not exist — was the
 * console-hides-what-the-API-allows false NEGATIVE #7608 is about.
 */
function permissionSetResolver(
    ctx: { getService: <T>(name: string) => T | undefined },
): ((context: ExecutionContext) => Promise<ResolvedPermissionSetLike[]>) | null {
    const security = securityServiceOf(ctx);
    const resolve = security?.resolvePermissionSetsForContext;
    if (typeof resolve !== 'function') return null;
    return (context) => resolve.call(security, context);
}

/**
 * Build the session → `ExecutionContext` resolver the current-user endpoints
 * need.
 *
 * Extracted from `registerDiscoveryAndCrudEndpoints` when these endpoints
 * stopped being gated on `registerStandardEndpoints` (#4073), so the two groups
 * would agree on who the caller is. That surface has since been deleted and
 * these endpoints are the only remaining caller — kept as a named export
 * because the serverless host path (cloud#924) composes it directly.
 *
 * ## It resolves the SESSION only; every grant comes from the ONE resolver (#6334)
 *
 * This used to re-read the grant tables itself — `sys_member` +
 * `sys_user_permission_set`, and nothing else. It never read `sys_user_position`
 * / `sys_position_permission_set`, so a permission set bound to a POSITION (the
 * ADR-0090 D3 distribution mechanism — showcase grants every persona that way)
 * was invisible here: `/auth/me/permissions` answered `positions: []` and
 * withheld that set's `systemPermissions`, while the data plane — which runs on
 * SecurityPlugin's middleware over the canonical chain — granted the same
 * action. objectui's four `useCapabilityGate` surfaces (ADR-0066 D4) read
 * exactly this endpoint, so a user who genuinely HELD the capability had the
 * button hidden: the failure direction the fail-open design names as the worse
 * one. Same shape as the REST copy that once silently dropped `sys_user_role`,
 * which is the drift `resolveAuthzContext` was extracted to end.
 *
 * A second, quieter half of the same divergence: the hand-rolled envelope
 * published membership roles under `roles`, while `ExecutionContext` — and every
 * reader in this file — calls that field `positions` (ADR-0090 D3, "formerly
 * `roles`"). So the endpoint's `positions` was ALWAYS `[]` and the resolved role
 * names never reached `resolvePermissionSets` either, independently of the
 * position tables.
 *
 * So ALL grant aggregation delegates to the canonical resolver.
 * `sys_user_position` (null org = global, active-org match, ADR-0091 validity
 * windows), the implicit `everyone` position (ADR-0090 D5),
 * `sys_position_permission_set`, `mapMembershipRole` normalization, the
 * platform-admin derivation and the `ai_seat` synthesis arrive with it instead
 * of being re-implemented — one copy fewer to drift. [#24061] It runs inside
 * `resolveAuthzContext`'s request-scoped grants memo (`request-grants-memo.ts`):
 * the session read's `customSession` hook (plugin-auth) resolves the same
 * principal's grants, and the memo serves this face that resolution instead of
 * issuing every grant read twice per request. The memo closes when the call
 * settles and serves only while no write has started or landed on the engine,
 * so a revocation inside the request is still read fresh. No API-key door is
 * opened.
 *
 * ## The one request-to-context composition (ruling records 6227928430 and 6257816853)
 *
 * The steps around that resolver — reading the session, the anonymous entry,
 * the ADR-0069 gate and the envelope assembly — are not composed here. This
 * face calls `resolveRequestExecutionContext` (`@objectstack/core`), the one
 * composition every platform door calls, and states its differences as that
 * function's named parameters (see the call below). It reads who a session
 * names the way every door does: a session read that carries `session.userId`
 * and no `user.id` names that user. What stays here are this door's facts:
 * the per-request service reads, the kernel the request is resolved against
 * ({@link resolveRequestContext}, which picks the locator this resolver is
 * built over), and the fail-closed `catch`.
 */
export function makeExecutionContextResolver(
    ctx: CurrentUserEndpointsContext,
): (c: any) => Promise<ExecutionContext | undefined> {
    /**
     * The data engine, or `undefined` when the slot is unclaimed. GUARDED: the
     * locator's contract permits `getService` to THROW for an absent slot (the
     * kernel's does), and an engine-less stack must still resolve the SESSION —
     * a multi-tenant environment kernel carrying `auth` but no `objectql`
     * answers `{authenticated:true}` with empty grants, never a fake anonymous
     * (cloud#927). The composition accepts `undefined` and yields an
     * empty-but-valid envelope, so the guard is all this needs.
     */
    const getObjectQL = (): IDataEngine | undefined => {
        try { return ctx.getService<IDataEngine>('objectql'); } catch { return undefined; }
    };
    const resolveCtx = async (c: any): Promise<ExecutionContext | undefined> => {
        try {
            // Read per request, from the kernel that owns the request. A locator
            // that THROWS for an absent `auth` slot lands in the `catch` below,
            // which answers no context; an absent one is handed on as
            // `undefined`, and `sessionApi: 'required'` admits nobody for it.
            const authService = ctx.getService<RequestAuthService>('auth');
            // THE delegation (#6334), ONE resolution per request (#24061), and
            // the one composition (ruling record 6227928430, letter A; ruling
            // record 6257816853, slice 5 letter A). This face's differences,
            // each a named parameter of the composition:
            //
            //  - `anonymous: 'fail-closed'` (commit f586f1a89, the ruled
            //    Option A): a sessionless request yields no context, and all
            //    three handlers answer their own no-session body. The guest
            //    entry would convert those into an authorization evaluation
            //    over a guest envelope, which is not these faces' semantics.
            //  - `credentials: 'session-only'`: this face never opened an
            //    API-key door, so no key is extracted and no admission runs.
            //  - `sessionApi: 'required'`: with no auth service, or one
            //    exposing no session read, this face authenticates nobody.
            //  - `session: 'request'`: [#22258] the in-process session-read
            //    rule. These routes answer with their own response, so a
            //    renewal here would move the session's expiry while its renewed
            //    cookie is discarded. A request carrying a session cookie reads
            //    without renewal; a bearer-only request renews as before.
            //  - `tenancy: undefined`: no posture is read, so the session's
            //    claimed organization stands as the session made it, exactly as
            //    this face has always read `activeOrganizationId`.
            //  - `oauth: undefined`: this face resolves its principal from the
            //    better-auth SESSION and opens no OAuth 2.1 door:
            //    `acceptOAuthAccessToken` is set by the `/mcp` dispatch path
            //    alone, on a resolver this one does not call. So `principalKind`
            //    here is 'human' unconditionally, and `onBehalfOf` /
            //    `oauthScopes` are not representable — pinned in
            //    `current-user-endpoints-execution-context-envelope.test.ts`, so
            //    acquiring such a door turns that pin red rather than silently
            //    making an absent `principalKind` mean something new.
            //  - `localization: 'withhold'`, `requestLocale: undefined`: #15387
            //    moved this surface's `locale` / `timezone` / `currency` to the
            //    ENDPOINT, which reads the cascade itself
            //    (`resolveCurrentUserLocalization`); resolving it here too would
            //    add a `sys_setting` read to every request to all three routes
            //    and give the localization endpoint two readings of one cascade
            //    to keep in agreement.
            //  - `accessToken: 'withhold'`: the same stance the REST face takes;
            //    surfacing the session bearer to hooks on a second transport is
            //    a product decision, not a refactor.
            //  - `authGate: 'withhold'`: its consumer reads it off the envelope
            //    at the REST seam (`RestServer.enforceAuth`); nothing on these
            //    three routes does, and `core/security/auth-gate.ts` allow-lists
            //    `/me/apps` + `/me/localization` as endpoints a GATED user must
            //    still reach, so carrying it here would be an unread copy on a
            //    surface whose whole point is that the gate does not close it.
            //  - `onAdmission: undefined`: nothing here needs a word about
            //    which credential admitted the caller.
            //
            // Never throws for a missing engine or an absent table — an
            // empty-but-valid envelope (cloud#927); a permission-store read that
            // FAILS raises, and the `catch` below re-raises that outage.
            const context = await resolveRequestExecutionContext({
                headers: c.req.raw.headers,
                ql: getObjectQL(),
                authService,
                tenancy: undefined,
                anonymous: 'fail-closed',
                authGate: 'withhold',
                credentials: 'session-only',
                sessionApi: 'required',
                session: 'request',
                localization: 'withhold',
                requestLocale: undefined,
                accessToken: 'withhold',
                oauth: undefined,
                onAdmission: undefined,
                // [#31898] `'session-only'` reads no API key, so no `credential_use` row is
                // written here and no transport is handed.
                transport: undefined,
            });
            if (!context) return undefined;
            // [#2408 / #3361] Open the per-request `Server-Timing` disclosure
            // gate for an admin/service principal — the standalone-surface analog
            // of the runtime dispatcher's `timedResolveExecutionContext`. The rung
            // is not re-derived here: `context.posture` IS the authoritative
            // derivation (ADR-0095 D2/D3 — from held capability grants, never a
            // better-auth role), so this surface and the dispatcher hand the
            // shared predicate the same value. A no-op when perf-tuning is off
            // (no ambient gate).
            if (isPerfDisclosurePrincipal(context)) {
                allowPerfDisclosure();
            }
            return context;
        } catch (err) {
            // [commit 6a180e42d — maintainer ruling 2026-08-30, quoted verbatim
            // in the header of core's `authz-store-unavailable.test.ts`] Fail
            // closed, with ONE exception: an authorization store that could
            // not be read is an outage, not an anonymous caller. The
            // composition propagates it, and it is re-raised to the host's
            // error seam — `503 SERVICE_UNAVAILABLE` on `HonoHttpServer` —
            // instead of answering `{ authenticated: false }` or
            // `{ apps: [] }`, bodies byte-identical to a signed-out caller's.
            // Every other fault still answers no context, the composition's
            // own propagated rejections included (an auth service whose
            // `getApi()` rejects).
            return rethrowAuthzStoreUnavailable(err);
        }
    };
    return resolveCtx;
}

/** The `sys_user` column that carries the user's own stated language (#13881). */
const SYS_USER_LOCALE_FIELD = 'locale';

/**
 * The column's OWN shape rule(s) for `sys_user.locale`, read off the
 * registered object exactly as objectql's rule validator will apply them on a
 * write (`format` rule → `new RegExp(rule.regex)`, no flags). This is
 * deliberately NOT a second locale parser: the one spelling of "what a locale
 * looks like" is the `locale_bcp47_shape` rule declared on the object
 * (`@objectstack/platform-objects`, pinned byte-equal to service-messaging's
 * read-side `LOCALE_TAG_SHAPE`), and this surface evaluates that declaration
 * rather than restating it. A rule objectql would skip as malformed is skipped
 * here too — the acceptance below can only ever be a SUBSET of the write
 * side's.
 */
function sysUserLocaleShapeRules(ql: unknown): RegExp[] {
    let schema: { validations?: unknown } | undefined;
    try {
        const getSchema = (ql as { getSchema?: (name: string) => unknown } | undefined)?.getSchema;
        schema = typeof getSchema === 'function' ? (getSchema.call(ql, 'sys_user') as typeof schema) : undefined;
    } catch {
        return [];
    }
    const rules = Array.isArray(schema?.validations) ? (schema.validations as Array<Record<string, unknown>>) : [];
    const out: RegExp[] = [];
    for (const rule of rules) {
        if (rule?.type !== 'format' || rule?.field !== SYS_USER_LOCALE_FIELD || typeof rule?.regex !== 'string') continue;
        try { out.push(new RegExp(rule.regex)); } catch { /* objectql fail-opens a malformed rule; unusable as a shape here */ }
    }
    return out;
}

/**
 * Rung 1 of {@link resolveSignedInUserLocale}: the caller's own stored
 * `sys_user.locale`, or `undefined` for every shape that cannot name a
 * language — no engine, no row, no value, a value that fails the column's own
 * shape rule, or a registry that declares no shape rule at all (then the value
 * is UNVERIFIABLE, and unverifiable falls through rather than being trusted:
 * the same fail direction as an unset column — the ruling's "malformed ⇒ next
 * rung", never "malformed ⇒ served").
 *
 * The row is read under a SYSTEM context by the caller's own id — the shape
 * `resolveUserAuthzGrants` already uses for the identical row (its `tryFind`),
 * and what plugin-auth's stored-locale reader does for a recipient: a
 * user-context read here would route the caller's own identity row through
 * the `org_user_ids` RLS wall for the one column the caller is entitled to see
 * about themselves. Never throws — a failed read is logged and falls through;
 * the language is a courtesy, the answer is not.
 *
 * [#42403] `held` is the column as this request's own identity round read it
 * ({@link withIdentityRoundLocale}). It is judged by the same rule and stands in
 * for the read; without it (`undefined`: the round read no such row) the row is
 * read here.
 */
async function storedSignedInUserLocale(
    ql: unknown,
    userId: string,
    logger: CurrentUserEndpointsContext['logger'],
    held?: HeldUserLocale,
): Promise<string | undefined> {
    const find = (ql as { find?: (object: string, opts: unknown) => Promise<unknown> } | undefined)?.find;
    if (typeof find !== 'function') return undefined;
    const rules = sysUserLocaleShapeRules(ql);
    if (rules.length === 0) {
        logger?.debug?.('[hono] /auth/me/localization: sys_user declares no locale shape rule — stored locale not read', { userId });
        return undefined;
    }
    let raw = held?.value;
    if (!held) {
        try {
            let rows = await find.call(ql, 'sys_user', {
                where: { id: userId },
                limit: 1,
                context: { isSystem: true },
            });
            if (rows && typeof rows === 'object' && 'value' in rows) rows = (rows as { value: unknown }).value;
            const row = Array.isArray(rows) ? (rows[0] as { locale?: unknown } | undefined) : undefined;
            raw = row?.[SYS_USER_LOCALE_FIELD];
        } catch (err: any) {
            logger?.warn?.('[hono] /auth/me/localization: sys_user read failed — stored locale skipped', { err: err?.message, userId });
            return undefined;
        }
    }
    if (typeof raw !== 'string') return undefined;
    const value = raw.trim();
    if (!value) return undefined;
    return rules.every((re) => re.test(value)) ? value : undefined;
}

/** Input of {@link resolveCurrentUserLocalization} and {@link resolveSignedInUserLocale}. */
export interface ResolveSignedInUserLocaleInput {
    /** The locator of the kernel that OWNS the request (see `withRequestContext`). */
    ctx: CurrentUserEndpointsContext;
    /** The signed-in user — this surface never resolves a language for an anonymous caller. */
    userId: string;
    /** Active org/tenant, for the deployment-default cascade. */
    tenantId?: string;
    /** The request's raw `Accept-Language` header value, if any. */
    acceptLanguage?: string | null;
}

/** Everything `/auth/me/localization` answers a signed-in caller. */
interface CurrentUserLocalization {
    /**
     * The reference currency, or `undefined` when the deployment configures
     * none. The ONE value here with no floor, deliberately: a deployment that
     * has stated no currency has none, and inventing one would be a WRONG
     * answer where `undefined` is merely a missing one (the renderer's
     * documented degradation is a plain number).
     */
    currency?: string;
    /** The signed-in user's language. Always a string — rung 3 has a floor. */
    locale: string;
    /** The reference time zone. Always a string — the cascade's floor is `UTC`. */
    timezone: string;
    /**
     * [#47387] The organization's own language: `localization.locale` when
     * somebody set it, else the app's `i18n.defaultLocale`. Not `locale`, which
     * is the caller's. The console opens a new language-tagged record on it.
     * `undefined` when neither names one or the setting cannot be read: a guess
     * would be offered as the organization's choice.
     */
    organizationLocale?: string;
}

/**
 * The endpoint's whole answer, resolved from ONE reading of the deployment
 * cascade (#15387).
 *
 * `locale` keeps the three rungs of #14788 (maintainer ruling 2026-09-03,
 * option D), with the order the maintainer ruled for a user with no personal
 * language inside rungs 2 and 3 (#34392, ruling 6915665005 on #33985:
 * `sys_user.locale` → the browser's language when the app lists it → the
 * organization's `localization.locale` → the app's `i18n.defaultLocale` →
 * `en`):
 *
 *   1. `sys_user.locale` when set and shaped like the column's own rule says
 *      ({@link storedSignedInUserLocale});
 *   2. the request's `Accept-Language` preference — the SAME parse REST and
 *      the runtime dispatcher feed `execCtx.locale` from
 *      (`preferredLocaleFromHeader`, #3957), so this surface and a rejection
 *      message cannot disagree about what the request asked for — when the
 *      app lists that language ({@link requestedServedLocale}), answered in
 *      the app's own spelling;
 *   3. the deployment default: the organization's `localization.locale` when
 *      somebody SET it, else the app's declared `i18n.defaultLocale` — the
 *      platform's one reader of that ladder, `resolveOrganizationLocale`
 *      ({@link organizationDefaultLocale}) — else the cascade
 *      `execCtx.locale` already derives from on the dispatcher
 *      (`resolveLocalizationContext`: `localization.locale` settings → tenant
 *      `sys_setting` rows → `en-US`), which is its floor.
 *
 * Why rungs 2 and 3 read the app's list and the setting's source (#34392):
 * the request's language used to answer whatever the app ships, and rung 3
 * answered the settings cascade, whose untouched value is the manifest's
 * built-in `en-US` placeholder. The Console states a language on every read,
 * so rung 3 never answered it, and an organization that set 中文 in Setup →
 * Localization never decided the language of a member who had chosen none.
 * The auth mail reads the same deployment default the same way (a request's
 * language only when the platform ships it, then `localization.locale` →
 * `i18n.defaultLocale`, ruling 2026-09-02 in plugin-auth's `auth-manager.ts`).
 *
 * `currency` and `timezone` come off that same cascade reading, which is the
 * repair #15387 names: they used to be read off the request
 * `ExecutionContext`, and the resolver serving THIS surface
 * ({@link makeExecutionContextResolver}) never carried them (it withholds the
 * localization) — so the endpoint answered `null` for both to every
 * authenticated caller, whatever the `localization` settings said. The
 * dispatcher's shared assembler fills them from this very function
 * (`core/security/assemble-execution-context.ts` ⇒ `resolveLocalizationContext`),
 * so reading the cascade here makes the two faces agree by construction
 * instead of by comment.
 *
 * ONE reading, not two: rungs 1–2 no longer short-circuit it, because
 * `currency` / `timezone` are needed whichever rung answers the language. That
 * is one `sys_setting` read added to the requests where the caller's own
 * column or header already decided the locale, and it replaces the second
 * reading the obvious alternative (resolve again for the other two values)
 * would have cost on every request. The two answers it needs are
 * INDEPENDENT — the caller's identity row and the deployment's settings — and
 * the reads it issues for them run concurrently: the console races this
 * endpoint against a 500 ms budget on a device's first visit (objectui
 * `seedTenantLanguage`), so a needless serial round-trip here is a language
 * flash there. [#42403] For the same reason the row is read here only when
 * this request's identity round did not already read it (`held`). Neither read throws by its own
 * documented contract, which is what makes the concurrent form safe.
 */
async function resolveCurrentUserLocalization(
    input: ResolveSignedInUserLocaleInput,
    held?: HeldUserLocale,
): Promise<CurrentUserLocalization> {
    const { ctx, userId, tenantId } = input;
    const ql = (() => {
        try { return ctx.getService<IDataEngine>('objectql'); } catch { return undefined; }
    })();
    const settings = (() => {
        try { return ctx.getService<unknown>('settings'); } catch { return undefined; }
    })();
    const i18n = (() => {
        try { return ctx.getService<unknown>('i18n'); } catch { return undefined; }
    })();
    // Rung 2 needs no read. The organization's language is always asked for: the
    // answer carries it as `organizationLocale` whichever rung decides `locale`
    // (#47387), and it goes beside the other two reads, not after them (the
    // console races this endpoint on a first visit).
    const requested = requestedServedLocale(input.acceptLanguage, i18n);
    const [stored, deployment, organization] = await Promise.all([
        storedSignedInUserLocale(ql, userId, ctx.logger, held),
        resolveLocalizationContext({ ql, settings, organizationId: tenantId, userId }),
        organizationDefaultLocale(settings, i18n, tenantId, ctx.logger),
    ]);
    return {
        currency: deployment.currency,
        locale: stored ?? requested ?? organization ?? deployment.locale,
        timezone: deployment.timezone,
        organizationLocale: organization,
    };
}

/**
 * The locales the app lists — what discovery serves as `locale.supported`
 * (`i18n.getLocales()`, else the declared default alone) — or `undefined`
 * when there is no `i18n` service to ask, or it answers neither.
 */
function servedLocales(i18n: unknown): string[] | undefined {
    const service = i18n as { getLocales?: unknown; getDefaultLocale?: unknown } | null | undefined;
    if (!service || typeof service !== 'object') return undefined;
    const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
    try {
        const listed = typeof service.getLocales === 'function'
            ? (service.getLocales as () => unknown).call(service)
            : undefined;
        const locales = Array.isArray(listed) ? listed.filter(text) : [];
        if (locales.length > 0) return locales;
        const declared = typeof service.getDefaultLocale === 'function'
            ? (service.getDefaultLocale as () => unknown).call(service)
            : undefined;
        return text(declared) ? [declared] : undefined;
    } catch {
        // Best-effort, as every reader of the i18n service probes it.
        return undefined;
    }
}

/**
 * Rung 2 (#34392): the request's top `Accept-Language` tag when the app lists
 * that language, in the app's own spelling — the platform's one locale
 * ladder, `resolveLocaleAmong`, the matcher the Console reads the browser's
 * language through (`ja` → `ja-JP`, `en-US` → `en`, `es-MX` → `es-ES`). A
 * language the app does not ship is no answer here, so the deployment default
 * decides instead of a language with no translations.
 *
 * With no `i18n` service there is no list to match against, and the tag
 * answers as it always did: nothing here can say the app does not ship it.
 */
function requestedServedLocale(acceptLanguage: string | null | undefined, i18n: unknown): string | undefined {
    const requested = preferredLocaleFromHeader(acceptLanguage);
    if (!requested) return undefined;
    const served = servedLocales(i18n);
    return served ? resolveLocaleAmong(requested, served) : requested;
}

/**
 * Rung 3's first two steps (#34392): the organization's `localization.locale`
 * when somebody SET it, else the app's declared `i18n.defaultLocale`
 * (`resolveOrganizationLocale`, `@objectstack/core`, the one reader of that
 * ladder). `undefined` sends the caller to the cascade's answer, which is its
 * floor.
 *
 * A host with no `settings` service is left to that cascade too: its direct
 * read of the organization's `sys_setting` row IS the organization's setting
 * there, and nothing tells that row from the `en-US` floor, so ranking the
 * app's default above it could hide a language an admin set. A settings read
 * that fails is a courtesy lost, never a failed answer — and it is not
 * answered with the app's default either, since the organization's choice may
 * exist: the cascade, which falls back to the organization's own row, decides.
 */
async function organizationDefaultLocale(
    settings: unknown,
    i18n: unknown,
    tenantId: string | undefined,
    logger: CurrentUserEndpointsContext['logger'],
): Promise<string | undefined> {
    if (!settings || typeof (settings as { get?: unknown }).get !== 'function') return undefined;
    try {
        return (await resolveOrganizationLocale({ settings, i18n, organizationId: tenantId }))?.locale;
    } catch (err: any) {
        logger?.warn?.('[hono] /auth/me/localization: organization language read failed — the deployment cascade answers', { err: err?.message, tenantId });
        return undefined;
    }
}

/**
 * The signed-in user's language — the ONE read face (#14788), the `locale`
 * rung of {@link resolveCurrentUserLocalization} on its own.
 *
 * Always answers a string for an authenticated caller: rung 3 has a floor.
 * Exported for the serverless host path that composes the resolver directly
 * (cloud#924) and for the pin that asserts the precedence. Its ANSWER is
 * unchanged by #15387; what changed underneath is that the deployment cascade
 * is now read even when rung 1 or 2 wins (see above). #34392 changed it: a
 * requested language the app does not list no longer answers, and the
 * organization's setting, then the app's declared default, rank above the
 * cascade's `en-US` placeholder.
 */
export async function resolveSignedInUserLocale(input: ResolveSignedInUserLocaleInput): Promise<string> {
    return (await resolveCurrentUserLocalization(input)).locale;
}

/**
 * Register the current-user endpoints — `/auth/me/permissions`,
 * `/auth/me/localization` and `/me/apps` — on `rawApp`.
 *
 * When {@link HonoServerPlugin} drives this, it is UNCONDITIONAL — and these are
 * now the only routes it mounts beyond the socket itself.
 *
 * They used to ride on the `registerStandardEndpoints` flag alongside a raw
 * `/data` CRUD + discovery surface, one flag over two opposite things (#4073).
 * That surface was DUPLICATE supply and has been deleted; these three are the
 * opposite and could not be. Nothing else in the platform mounts them:
 * `packages/rest` and `packages/runtime` register no `/me/*` route at all, the
 * console reads `/auth/me/permissions` for its whole permission layer and
 * `/auth/me/localization` for regional defaults, and
 * `core/security/auth-gate.ts` allow-lists `/me/apps` + `/me/localization` as
 * endpoints a gated user MUST still reach to bootstrap the remediation UI. The
 * split (#4144) had to land before the deletion for exactly that reason.
 *
 * IDEMPOTENT: returns `false` and registers nothing when all three paths are
 * already served. That is what lets a host call this eagerly on its own raw app
 * AND mount the plugin — the plugin's `kernel:ready` registration then finds them
 * present and skips, instead of shadowing the host's routes with dead
 * duplicates (cloud#924).
 */
export function registerCurrentUserEndpoints(
    options: RegisterCurrentUserEndpointsOptions,
): boolean {
    const { rawApp, ctx, prefix = DEFAULT_CURRENT_USER_PREFIX } = options;
    const paths = currentUserRoutePaths(prefix);
    if (allPathsMounted(rawApp, paths)) {
        ctx.logger?.debug?.('Current-user endpoints already registered — skipping', { prefix });
        return false;
    }
    /** The registration-time locator, where a handler's own `ctx` is the request's. */
    const hostCtx = ctx;
    /**
     * Wrap a handler so it runs against the kernel that OWNS the request.
     *
     * The handler's `ctx` parameter deliberately shadows the registration-time
     * locator: every `ctx.getService(...)` in the bodies below then reads the
     * per-request kernel on a multi-tenant host and the same kernel as before on
     * a single-environment one, with no per-read plumbing to keep in sync. Same
     * for `resolveCtx` — the caller's identity must be resolved from the kernel
     * that owns the session, not the routing shell in front of it.
     */
    const withRequestContext = (
        handler: (
            c: any,
            ctx: CurrentUserEndpointsContext,
            resolveCtx: ReturnType<typeof makeExecutionContextResolver>,
        ) => Promise<Response>,
    ) => async (c: any): Promise<Response> => {
        const resolution = await resolveRequestContext(c, ctx, prefix);
        if ('response' in resolution) return resolution.response;
        return handler(c, resolution.ctx, makeExecutionContextResolver(resolution.ctx));
    };

    // Effective permissions for the current user — single aggregation
    // endpoint that resolves session → roles → permission sets → merged
    // field/object permissions. Frontend Field-Level Security (FLS)
    // consumes this to gate form fields / list columns without having
    // to replicate the server's role+permission-set resolution and
    // most-permissive merge logic.
    //
    // Response shape (designed to mirror @object-ui/permissions
    // expectations — see `PermissionSet` in @objectstack/spec):
    //   {
    //     userId, tenantId, roles, permissionSets,
    //     objects: Record<objectName, { allowCreate, allowRead, ... }>,
    //     fields:  Record<"object.field", { readable, editable }>,
    //   }
    //
    // Returns `{authenticated:false}` (200) when no session is
    // present, so the frontend can distinguish anon from error.
    rawApp.get(`${prefix}/auth/me/permissions`, withRequestContext(async (c, ctx, resolveCtx) => {
        const execCtx = await resolveCtx(c);
        if (!execCtx?.userId) {
            return c.json({ authenticated: false });
        }
        // Captured BEFORE the `try`: the closed body the outer `catch` answers is
        // built from this alone (see {@link mePermissionsBody}).
        const identity = { userId: execCtx.userId, tenantId: execCtx.tenantId ?? null };
        try {
            // [#4093] Guarded, not bare: `getService` THROWS on an
            // unregistered slot, and an unclaimed one is the ordinary state of
            // a stack without SecurityPlugin. Bare, it landed in the outer
            // catch — same fail-open body, but logged as
            // "/auth/me/permissions failed", which reads as a fault on every
            // console navigation instead of the deliberate degraded branch
            // right below.
            const metadata = (() => {
                try { return ctx.getService<IMetadataService>('metadata') ?? null; } catch { return null; }
            })();
            // [#7616] The resolution is the plugin's, reached through the
            // published contract; `null` is SecurityPlugin's absence. See
            // {@link permissionSetResolver} for which absence this drops and
            // which it keeps.
            const resolvePermissionSets = permissionSetResolver(ctx);
            // Read for the registry/schema lookups the merge annotations below
            // need — no longer for a permission-set DB loader of our own.
            const ql = (() => {
                try { return ctx.getService<IObjectQLEngine>('objectql') ?? null; }
                catch { return null; }
            })();
            // The `!metadata` half of this guard is UNCHANGED and deliberate:
            // it is not the resolver's input any more (the plugin supplies its
            // own), but a stack with no metadata service degraded here before
            // and must keep degrading here, or this becomes a second behaviour
            // change riding on the delegation.
            // [#28508] Asked on every authenticated branch, the degraded one
            // included: whether the organization has a queue does not depend on
            // SecurityPlugin. Never throws (see {@link organizationHasAnyQueue}).
            const hasAnyQueue = await organizationHasAnyQueue(ctx, identity.tenantId);
            // [#34602] Same posture: asked on every authenticated branch, only
            // when there is a queue at all, and never throws.
            const objectsUsingQueues = await organizationObjectsUsingQueues(ctx, execCtx, identity.tenantId, hasAnyQueue);
            // [#44083] Same posture. One small read, on a request made once per session.
            const hasSeveralCompanies = await organizationHasSeveralCompanies(ctx, ql, execCtx, identity.tenantId);
            if (!resolvePermissionSets || !metadata) {
                // Auth resolved but security plugin isn't wired — emit
                // an empty-but-authenticated body so the frontend can
                // fail-open with full access (matches server behaviour
                // when SecurityPlugin isn't registered).
                return c.json({
                    authenticated: true,
                    userId: execCtx.userId,
                    tenantId: execCtx.tenantId ?? null,
                    positions: execCtx.positions ?? [],
                    permissionSets: execCtx.permissions ?? [],
                    objects: {},
                    fields: {},
                    hasAnyQueue,
                    // Not narrowed: this body serves no `objects` map to narrow
                    // by, and the server enforces no object grant here either.
                    // `hasSeveralCompanies` likewise.
                    objectsUsingQueues,
                    hasSeveralCompanies,
                });
            }
            // [#7616] The caller's sets, resolved ONCE by the owner of the
            // rule: positions expanded, the ADR-0090 D5 baseline applied
            // ADDITIVELY (never as a `resolved.length === 0` cliff), the D10
            // agent-principal rule honoured, deactivated `sys_permission_set`
            // rows dropped — all of it the enforcement path's own answer rather
            // than this file's re-derivation of it.
            //
            // Fails CLOSED on a throw, as the contract requires: no sets merge
            // to no access, which is what the body below then reports.
            const resolved: ResolvedPermissionSetLike[] = await resolvePermissionSets(execCtx)
                .catch(() => []);
            // Most-permissive merge of `fields` across all resolved
            // permission sets — same semantics as
            // PermissionEvaluator.getFieldPermissions but for ALL
            // objects in a single pass, from the one function that reads a
            // field entry's vote (`fieldPermissionVote`, `@objectstack/core`).
            // [Ruling of record 6408558941] This endpoint holds no row, so a
            // row-conditioned entry (`when`) is reported as its lock: the
            // console never advertises an edit the write gate refuses.
            // (`objects` is merged below, by the one function the security
            // service answers from.)
            const fields = buildEffectiveFieldPermissions(resolved);
            const systemPermissions = new Set<string>();
            const tabRank: Record<string, number> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };
            const tabPermissions: Record<string, MePermissionsTabVisibility> = {};
            for (const ps of resolved) {
                if (Array.isArray(ps?.systemPermissions)) {
                    for (const sp of ps.systemPermissions) {
                        if (typeof sp === 'string') systemPermissions.add(sp);
                    }
                }
                if (ps?.tabPermissions && typeof ps.tabPermissions === 'object') {
                    for (const [app, val] of Object.entries(ps.tabPermissions as Record<string, unknown>)) {
                        if (typeof val !== 'string' || !(val in tabRank)) continue;
                        const cur = tabPermissions[app];
                        if (!cur || tabRank[val] > tabRank[cur]) {
                            tabPermissions[app] = val as MePermissionsTabVisibility;
                        }
                    }
                }
            }
            // [#18783] The `objects` slot is the EFFECTIVE object-permission
            // map, and it is computed by the ONE function
            // `ISecurityService.getEffectiveObjectPermissions` answers from —
            // so what the console is told here and the map the server's own
            // `current_user.can()` reads are the same answer, byte for byte,
            // for the same sets, but for the one derivation the served slot
            // adds: [ruling of record 6755714726] `allowTransfer` follows edit
            // (`servedObjectPermissions`). The merge → seed → fold → clamp →
            // annotate order, and why each step exists (ADR-0124 D1/D4,
            // ADR-0092 D2, #3391, #18990), is documented once, on
            // `buildEffectiveObjectPermissions` in `@objectstack/core`.
            const objects = servedObjectPermissions(buildEffectiveObjectPermissions(resolved, {
                // The contract's registry view returns `unknown[]` (schema
                // shape is engine-local); narrow to the slice the seed reads.
                allSchemas: () => ql?.registry?.getAllObjects?.() as ApiExposureSchemaLike[] | undefined,
                schemaOf: (name) =>
                    ql?.getSchema?.(name) as (ManagedSchemaLike & ApiExposureSchemaLike) | undefined,
                // [#28877] The data plane's own predicate: a disabled package's
                // objects leave the map, as the data plane refuses them.
                isObjectPackageDisabled: registryObjectPackageDisabled(ql?.registry),
                // [#30370] The external write gate's own verdict: a read-only
                // external object is served no write, as the data plane
                // refuses every one.
                isExternalWriteForbidden: engineExternalWriteForbidden(ql),
                // [ADR-0066 D3/⑤] The caller's own capabilities: the map
                // withholds what an object's `requiredPermissions` refuse them.
                heldCapabilities: systemPermissions,
                logger: ctx.logger,
            }));
            // [#46825] A field the caller may not read is closed, by the judge
            // that masks the served definition; who is told which name is in
            // {@link closeWithheldFields}. After `objects`, which says what the
            // caller may read at all.
            await closeWithheldFields({
                fields,
                objects,
                context: execCtx,
                security: securityServiceOf(ctx),
                schemaOf: (name) => ql?.getSchema?.(name) as { fields?: unknown } | undefined,
                logger: ctx.logger,
            });
            // Spread into a literal ON PURPOSE, here and in the `catch`: the
            // route-envelope gate counts only object-literal bodies and reads a
            // bare call as a RELAYED one, so `c.json(mePermissionsBody(…))`
            // would hide two bodies this file builds from its ruled
            // `unenveloped` count (scripts/check-route-envelope.mjs).
            return c.json({ ...mePermissionsBody(identity, {
                positions: execCtx.positions ?? [],
                permissionSets: resolved.map((p: any) => p?.name).filter(Boolean),
                objects,
                fields,
                systemPermissions: Array.from(systemPermissions),
                tabPermissions,
                hasAnyQueue,
                objectsUsingQueues: readableObjectsUsingQueues(objectsUsingQueues, objects as Record<string, { allowRead?: unknown } | undefined>),
                hasSeveralCompanies: severalCompaniesForReader(hasSeveralCompanies, objects as Record<string, { allowRead?: unknown } | undefined>),
                fileDownloadsRestricted: await organizationRestrictsFileDownloads(ctx, identity.tenantId),
                watermarkedCopiesOffered: await organizationOffersWatermarkedCopies(ctx, identity.tenantId),
            }) });
        } catch (err: any) {
            ctx.logger?.warn?.('[hono] /auth/me/permissions failed', { err: err?.message });
            // [#23047] The same event, for the caller, as the resolver throwing
            // above: the server failed to compute the answer. So it answers the
            // same CLOSED shape, `systemPermissions: []` included, and never the
            // degraded branch's open one (`systemPermissions` absent), which the
            // console reads as "capabilities unknown" and fails open on.
            return c.json({ ...mePermissionsBody(identity, closedMePermissionsGrants()) });
        }
    }));

    // GET /me/localization — the resolved regional defaults (currency /
    // timezone) for the current request's tenant plus the signed-in user's
    // language (`locale`), exposed to EVERY authenticated user. The
    // `localization` SETTINGS are gated to `setup.access`, but the resolved
    // defaults are needed by every renderer to format currency/dates/numbers —
    // so they are surfaced here without that gate.
    //
    // [#14788] `locale` is the ONE read face for "this user's language"
    // (maintainer ruling 2026-09-03, option D, which also retired the dead
    // `SessionUser.language` on the session contract). It resolves, in order:
    //   1. the user's own `sys_user.locale` when set — a user-stated
    //      preference since the 2026-09-03 ruling on the column (#14787 B),
    //      accepted only when it passes the column's OWN shape rule;
    //   2. the request's `Accept-Language` preference, when the app lists
    //      that language (#34392);
    //   3. the deployment default: the organization's `localization.locale`
    //      when set, else the app's `i18n.defaultLocale` (#34392), else the
    //      same cascade that feeds `execCtx.locale` on the dispatcher.
    //
    // [#15387] All three come from {@link resolveCurrentUserLocalization} —
    // ONE reading of that same cascade. `currency` / `timezone` used to be read
    // off `execCtx` instead, citing ADR-0053; the resolver this surface uses
    // ({@link makeExecutionContextResolver}) never carried them, so the
    // endpoint answered `null` for both to every authenticated caller no matter
    // what the deployment had configured. The `?? null` on `currency` is not
    // that fallback returning: it is the cascade's own shape, which gives
    // `timezone` a floor and `currency` none.
    //
    // [#42403] The identity round usually reads the caller's `sys_user` row
    // itself; the route answers rung 1 from that reading instead of asking the
    // store for the same row one round later ({@link withIdentityRoundLocale}).
    rawApp.get(`${prefix}/auth/me/localization`, withRequestContext(async (c, ctx, resolveCtx) => {
        const engine = (() => {
            try { return ctx.getService<IDataEngine>('objectql'); } catch { return undefined; }
        })();
        const { result: execCtx, localeOf } = await withIdentityRoundLocale(engine, () => resolveCtx(c));
        if (!execCtx?.userId) {
            return c.json({ authenticated: false });
        }
        const localization = await resolveCurrentUserLocalization({
            ctx,
            userId: execCtx.userId,
            tenantId: execCtx.tenantId ?? undefined,
            acceptLanguage: c.req.raw?.headers?.get?.('accept-language') ?? undefined,
        }, localeOf(execCtx.userId));
        const body = {
            authenticated: true,
            currency: localization.currency ?? null,
            locale: localization.locale,
            timezone: localization.timezone,
            organizationLocale: localization.organizationLocale ?? null,
        };
        // [#27627] Read by every renderer on every load, and per caller (the
        // user's own `locale`, their tenant's defaults): `private, no-cache`
        // under the weak validator of THIS caller's body, `304` when the
        // caller already holds it. Only the signed-in answer is validated —
        // the signed-out one above is a fixed body nothing needs to revalidate.
        const etag = representationEtag(body);
        c.header('Cache-Control', REVALIDATE_PRIVATE_CACHE_CONTROL);
        c.header('Vary', 'Accept-Language');
        c.header('ETag', etag);
        if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) return c.body(null, 304);
        // Sent as a literal, not as `body`: `check:route-envelope` counts the
        // bare bodies this file builds at the call site, and this one is still
        // built here (the `const` exists only so the validator hashes it).
        return c.json({ ...body });
    }));

    // GET /me/apps — list apps the current user is allowed to enter.
    // The candidates are the protocol's SERVED list (`getMetaItems`, what
    // `GET /meta/app` serves, nav contributions merged, a `.custom` package's
    // published override in its base's place) whenever a protocol service
    // answers ({@link servedAppsOf}). Where none does, they are the engine
    // registry's apps — runtime `registerApp()` puts them there, and reading
    // `metadata.list('app')` alone returned [] for every principal (#2752) —
    // and then the metadata service's for what the registry does not hold
    // ({@link appsWithoutProtocol}). An app is its name AND its package, so
    // two packages that hold one name are two entries, each naming its
    // package in `_packageId` as `GET /meta/app` does. Filters, on each entry:
    //   1. AppSchema.requiredPermissions ⊆ ctx.systemPermissions
    //   2. ctx.tabPermissions[app.name] !== 'hidden'
    //   3. the app's menu leaves the caller something to open, or they
    //      administer the environment ({@link offeredAppsOf})
    // Anonymous users get an empty array. When SecurityPlugin is absent
    // we fail-open and return every app (matches server behaviour).
    rawApp.get(`${prefix}/me/apps`, withRequestContext(async (c, ctx, resolveCtx) => {
        const execCtx = await resolveCtx(c);
        if (!execCtx?.userId) return c.json({ apps: [] });
        try {
            // [#43337] The served list is the whole answer: the metadata
            // service holds what the booted artifact shipped, a disabled
            // package's app included, so nothing is merged over it. Only
            // where no protocol answers are the registry and the metadata
            // service read ({@link appsWithoutProtocol}).
            const served = await servedAppsOf(ctx);
            const candidates = served !== undefined ? namedApps(served) : await appsWithoutProtocol(ctx);
            // Resolve the caller's effective capability/tab surface the
            // same way /auth/me/permissions does — resolveCtx() carries
            // neither systemPermissions nor tabPermissions, so filtering
            // on execCtx fields silently gated EVERY requiredPermissions
            // app away from everyone, including the platform admin.
            const sysPerms = new Set<string>(execCtx.systemPermissions ?? []);
            const tabs: Record<string, string> = { ...((execCtx as any).tabPermissions ?? {}) };
            let failOpen = true;
            try {
                // [#7616] The SAME resolution `/auth/me/permissions` uses, from
                // the same owner. What stays local is only the PROJECTION —
                // this surface reads capabilities and tabs off the resolved
                // sets, that one merges objects and fields — which is exactly
                // the split the contract keeps ("the merge semantics stay with
                // the CALLER, deliberately: two consumers legitimately project
                // different subsets of the same sets"). The narrower COLUMN
                // set this handler's own DB loader used to fetch was never the
                // projection: the columns it dropped are read by nobody here,
                // so loading the sets whole changes what is in memory and
                // nothing that reaches the wire.
                const resolvePermissionSets = permissionSetResolver(ctx);
                failOpen = !resolvePermissionSets;
                if (resolvePermissionSets) {
                    const resolved: ResolvedPermissionSetLike[] =
                        await resolvePermissionSets(execCtx).catch(() => []);
                    const tabRank: Record<string, number> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };
                    for (const ps of resolved) {
                        for (const sp of (Array.isArray(ps?.systemPermissions) ? ps.systemPermissions : [])) {
                            if (typeof sp === 'string') sysPerms.add(sp);
                        }
                        if (ps?.tabPermissions && typeof ps.tabPermissions === 'object') {
                            for (const [app, val] of Object.entries(ps.tabPermissions as Record<string, unknown>)) {
                                if (typeof val !== 'string' || !(val in tabRank)) continue;
                                const cur = tabs[app];
                                if (!cur || tabRank[val] > (tabRank[cur] ?? -1)) tabs[app] = val;
                            }
                        }
                    }
                }
            } catch { failOpen = true; }
            // [#43362] Each app is judged on its own, never folded by name
            // first: an app the caller may not open hides no other one.
            // `tabPermissions` names apps, so a `hidden` tab hides every app
            // of its name.
            const apps = candidates.filter((app) => {
                if (tabs[app.name] === 'hidden') return false;
                if (failOpen) return true;
                const req: string[] = Array.isArray(app.requiredPermissions) ? app.requiredPermissions : [];
                return req.every((p) => sysPerms.has(p));
            });
            const caller = { ...execCtx, systemPermissions: [...sysPerms] };
            return c.json({ apps: failOpen ? apps : await offeredAppsOf(hostCtx, ctx, caller, apps) });
        } catch (err: any) {
            ctx.logger?.warn?.('[hono] /me/apps failed', { err: err?.message });
            return c.json({ apps: [] });
        }
    }));
    ctx.logger?.debug?.('Registered current-user endpoints', { prefix });
    return true;
}
