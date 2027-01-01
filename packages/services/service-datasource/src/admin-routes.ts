// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
// The authorization floor: the platform's ONE anonymous-deny decision plus the
// ONE identity-and-capability resolution every other HTTP seam reads. Both are
// imported rather than restated — see `requireDatasourceAdmin` below for why a
// local check would be the wrong shape even if it were written correctly.
import {
  resolveAuthzContext,
  isAuthzStoreUnavailableError,
  shouldDenyAnonymous,
  ANONYMOUS_DENY_STATUS,
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  // [#16013] The admission posture read is ONE call now. The shared
  // classification owns #13906 decision 1 option A (branded "never registered"
  // stays quiet, every other rejection is the ADR-0112 outage) and reads the
  // posture IN FORCE off the `tenancy` service (ADR-0093 D4/D5: a deployment
  // REQUESTING `isolated` without the `@objectstack/organizations` runtime is
  // `single` in force). The WIRING fact stays here -- see
  // `resolveAdmissionTenancyPosture` below.
  classifyAdmissionTenancyPosture,
  // [ADR-0131 D3] The posture a `tenancy` service answers, read the same way
  // on a host whose synchronous lookup is the only one it has.
  effectiveTenancyPosture,
  type TenancyPostureSource,
  // ADR-0069 — the authentication-policy gate's ONE decision, called at this
  // family's door on the posture the shared resolver decided for whichever
  // credential admitted the caller (see `requireDatasourceAdmin`), never
  // re-derived here.
  evaluateAuthGate,
  // [#23287, ruling C′ item 3] The auth service's per-user posture
  // computation, handed to the shared key-admission seam.
  userAuthGateSourceOf,
  // [#23367] The API-key lifecycle policy source, and its branded refusal.
  apiKeyLifecyclePolicySourceOf,
  isApiKeyLifecycleRefusalError,
  credentialUseClientFor,
} from '@objectstack/core';
// [ADR-0131 D3 · D12 items 7–8 · D11] The walled refusal every door that writes
// the environment's metadata asks, the `/meta` write doors among them.
import { walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import type { TenancyPosture } from '@objectstack/spec/security';
import type { ErrorCode } from '@objectstack/spec/api';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
// The slots this module resolves, by their declared contracts. Erasing a
// lookup to `any` is banned (#4127/#4176/#4202/#4251) and the ban is right
// here: `IAuthService` is what declares BOTH shapes of the session accessor
// (`api` and the lazy `getApi()`), so the two-step read below is a checked
// expression rather than a pair of guesses — the exact gap the rule's own
// message reports that erasure hiding, on the exact member this guard reads.
import type { IAuthService, IDataEngine, IHttpServer } from '@objectstack/spec/contracts';
// The declared envelope is written in ONE place for the whole platform (#3973).
import { inProcessSessionReadInput, sendOk, sendError } from '@objectstack/types';
import { driverCatalogFor } from './driver-catalog.js';
import { DRIVER_CATALOG_SEGMENT } from './datasource-route-reserved-names.js';
// [#27618] The package's one "no such datasource" refusal: GET answers an
// unknown name in its words, as every other by-name door does.
import { datasourceNotFoundError } from './datasource-admin-service.js';
import { withRefusalDetails } from './datasource-refusal.js';

/**
 * The services these routes dispatch to.
 *
 * Two, not one — which is the whole reason the 503 below is parameterised. The
 * module is *named* after `datasource-admin` and most of it is served by that
 * service, but the three schema-introspection routes are served by
 * `external-datasource`.
 */
type ServiceName = 'datasource-admin' | 'external-datasource';

/**
 * The 400 `error.code` a refusal from each service carries. Both codes are
 * registered in the error-code ledger (ADR-0112 D3,
 * `packages/spec/src/api/error-code-ledger.zod.ts`) under this package.
 *
 * Keyed by `ServiceName` for the same reason `resolve` below takes one (#4225):
 * the code is an attribution — the ledger reads `DATASOURCE_ADMIN_ERROR` as "a
 * refusal from the datasource-admin service" — so it must come from the service
 * the route dispatches to. It did not until #4249: `badRequest` hard-coded
 * `DATASOURCE_ADMIN_ERROR`, so a `no such schema` raised by the
 * external-datasource introspector was reported, machine-readably this time, as
 * a lifecycle refusal from datasource-admin — the same mis-attribution #4225
 * fixed in the 503 `message`, one field over.
 */
const SERVICE_ERROR_CODE: Record<ServiceName, ErrorCode> = {
  'datasource-admin': 'DATASOURCE_ADMIN_ERROR',
  'external-datasource': 'EXTERNAL_DATASOURCE_ERROR',
};

/**
 * Datasource lifecycle REST routes (ADR-0015 Addendum §3.5).
 *
 * Mounted under `/api/v1/datasources`. Every route degrades gracefully
 * (`503 SERVICE_UNAVAILABLE`) when the service *it* needs is not wired in —
 * naming that service rather than the one this module is named after (#4225) —
 * and refusals surface as `400` with the service's message, under the
 * `error.code` registered for the service that refused (#4249):
 * `DATASOURCE_ADMIN_ERROR` or `EXTERNAL_DATASOURCE_ERROR`. A name that resolves
 * no stored datasource is not a refusal: every `datasource-admin` door that
 * takes `:name` answers it `404` `RESOURCE_NOT_FOUND`, the read and the writes
 * alike, and so do `POST /datasources/:name/test` and the two Sync doors,
 * `GET …/remote-tables` and `POST …/object-draft` (see `badRequest`).
 *
 * Served by `datasource-admin`:
 *
 *   GET    /datasources              → listDatasources (provenance + health)
 *   GET    /datasources/:name        → getDatasource (config credential-redacted)
 *   POST   /datasources/test         → testConnection (no persistence)
 *   POST   /datasources              → createDatasource (origin: 'runtime'; body `package`, ADR-0070 D1)
 *   PATCH  /datasources/:name        → updateDatasource (runtime only)
 *   DELETE /datasources/:name        → removeDatasource (runtime only)
 *   POST   /datasources/:name/migrate-credential
 *                                    → migrateCredential (runtime only, #8155)
 *
 * Served by `external-datasource`:
 *
 *   GET    /datasources/:name/remote-tables → listRemoteTables (?schema= filters)
 *   POST   /datasources/:name/test          → testConnection (a SAVED datasource)
 *   POST   /datasources/:name/object-draft  → generateObjectDraft
 *
 * `GET /datasources/drivers` is static metadata and needs neither service.
 *
 * ## Every route above requires the platform-settings capability (#9391, #9593)
 *
 * All eleven — reads, writes and the static catalog alike — answer `401`
 * `UNAUTHENTICATED` to a caller with no resolvable identity and `403`
 * `PERMISSION_DENIED` to a caller who resolves but holds no
 * `manage_platform_settings`, before any service is resolved and before any
 * handler body runs. See `requireDatasourceAdmin` inside the registrar for how
 * both decisions are reached, why they have to be made here rather than
 * inherited from a seam, and why the capability is neither minted nor split.
 *
 * Under the walled tenancy postures the four routes that write a datasource
 * record (create, update, remove, migrate-credential) admit only the platform
 * operator as well, by the walled-catalog verdict the `/meta` write doors ask
 * (see `DATASOURCE_ADMIN_CAPABILITY`).
 *
 * The catalog route is included on purpose. It needs no service and reveals no
 * deployment data, but the family's own route ledger dispositions it
 * `server-only` — as it does every row here; the ledger's `public` disposition
 * exists and is used by nothing in this file — and a family whose floor has one
 * hole is a family whose floor has to be read route by route. Uniform is the
 * property worth having.
 *
 * Request bodies carry the connection draft inline with an optional cleartext
 * `secret` field; the route splits `secret` out so it never reaches the draft
 * the service persists.
 *
 * Every body — both halves — is built by the shared `sendOk` / `sendError`, in
 * the envelope `BaseResponseSchema` declares (#3843, consolidated in #3973).
 *
 * ## What this module emitted before #3843
 *
 * `{ error: '<string>' }` — the shape #3675 had already declared wrong for
 * `service-storage`, with `message` a SIBLING of `error` rather than a field
 * of it:
 *
 *     res.status(400).json({ error: 'datasource_admin_error', message });
 *
 * so a caller reading `body.error.message` got `undefined` here and the real
 * message from the dispatcher — the identical asymmetry #3675 opened on, one
 * layer over. `ObjectStackClient` sniffs several shapes to paper over the
 * difference; that shim is the consumer-side symptom Prime Directive #12 says
 * to cure at the producer.
 *
 * The codes follow ADR-0112, which #3841 settled while #3843 was in review:
 * `error.code` is SCREAMING_SNAKE and `ApiErrorSchema.code` is the closed
 * `ErrorCode` union — which is now also `sendError`'s parameter type, so an
 * unregistered code fails to COMPILE rather than failing a schema parse at
 * runtime (#3973). The old lowercase trio was re-spelled accordingly, and the
 * generic conditions went to the STANDARD catalog rather than becoming
 * registered synonyms of it:
 *
 *   datasource_admin_unavailable → SERVICE_UNAVAILABLE   (standard)
 *   not_found                    → RESOURCE_NOT_FOUND    (standard)
 *   datasource_admin_error       → DATASOURCE_ADMIN_ERROR (registered — a
 *                                  lifecycle/validation refusal specific to
 *                                  this service, so not a standard synonym)
 *
 * #4249 then split the third row in two: `DATASOURCE_ADMIN_ERROR` had been
 * carried verbatim onto the three routes served by `external-datasource`,
 * whose refusals are now the separately registered `EXTERNAL_DATASOURCE_ERROR`
 * — see `SERVICE_ERROR_CODE` above.
 *
 * Which service is unavailable is carried by `message`; the ledger explicitly
 * asks generic conditions to reuse the catalog instead of registering a
 * per-service 503. That puts the whole burden of naming the service on one
 * string — see `resolve` below for how it is kept honest (#4225).
 */
/**
 * Normalize the adapter's request headers to a Web `Headers`.
 *
 * `IHttpServer` hands handlers a plain `Record<string, string>` (the hono
 * adapter builds it from `c.req.header()`), while the session resolver behind
 * `resolveAuthzContext` is better-auth's, which reads a Web `Headers`. A
 * request whose headers are already a `Headers` is passed through untouched —
 * an adapter is free to hand over either.
 *
 * Returns `undefined` for a request carrying no readable headers at all. That
 * is a DENIAL, not a pass: the caller below treats it as "no identity could be
 * read", which is what an anonymous request is.
 */
function toWebHeaders(raw: unknown): Headers | undefined {
  if (raw && typeof (raw as Headers).get === 'function') return raw as Headers;
  if (raw && typeof raw === 'object') {
    const headers = new Headers();
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v == null) continue;
      if (Array.isArray(v)) for (const one of v) headers.append(k, String(one));
      else headers.set(k, String(v));
    }
    return headers;
  }
  return undefined;
}

/**
 * The requester's display language, read the way the REST metadata door and
 * the settings routes read it: the top `Accept-Language` tag, else a string
 * `?locale=`. The console sends its own language as `Accept-Language` on every
 * API call. It picks the language of served words only and authorizes nothing.
 */
function requestLocaleOf(req: { headers?: unknown; query?: Record<string, unknown> } | undefined): string | undefined {
  const preferred = preferredLocaleFromHeader(toWebHeaders(req?.headers)?.get('accept-language'));
  if (preferred) return preferred;
  const query = req?.query?.locale;
  return typeof query === 'string' && query.length > 0 ? query : undefined;
}

/**
 * A `getSession(headers)` bound to the kernel's `auth` service, or `undefined`
 * when this deployment registers none.
 *
 * `undefined` does NOT open the routes. It removes one of the two credential
 * paths `resolveAuthzContext` consults (the better-auth session), leaving the
 * API-key path; a caller presenting neither resolves anonymous and is refused
 * below. A kernel with no auth service simply has no session to present.
 */
function buildGetSession(ctx: PluginContext): ((headers: Headers) => Promise<unknown>) | undefined {
  let authService: IAuthService | undefined;
  try {
    authService = ctx.getService<IAuthService>('auth');
  } catch {
    return undefined;
  }
  if (!authService) return undefined;
  // Narrowed once, outside the closure, so the closure body needs no re-check.
  const service = authService;
  return async (headers: Headers) => {
    // Both accessors are declared on the contract, and reading only the first
    // is a known way to get a silent anonymous: the shipped `plugin-auth`
    // registers an `AuthManager`, which has no `api` member at all, so `api`
    // alone yields `undefined` on every current deployment and the caller
    // reads that as "no session". `getApi()` is the accessor to prefer;
    // `api` is its legacy twin, kept because a provider may still mount it.
    const api = service.api ?? (await service.getApi?.());
    return api?.getSession?.(inProcessSessionReadInput(headers));
  };
}

/**
 * The capability every route in this family demands (#9593).
 *
 * ## Matched, never minted
 *
 * `manage_platform_settings` is the capability the adjacent Setup-admin
 * families already gate on, and three independent measurements converge on it:
 *
 *  - **The sibling settings namespaces.** `@objectstack/service-settings`'s
 *    manifests split into two cohorts. The tenant-facing, cosmetic ones —
 *    `branding`, `company`, `localization` — declare
 *    `readPermission: 'setup.access'` / `writePermission: 'setup.write'`. The
 *    platform-infrastructure ones that carry connection configuration and
 *    credentials — `mail`, `storage`, `sms`, `auth`, `ai`, `knowledge`, and
 *    `packages/objectql`'s lifecycle namespace — declare
 *    `manage_platform_settings` for BOTH. A datasource is a driver plus a DSN
 *    plus a bound `sys_secret`; it belongs to the second cohort by
 *    construction, not by analogy.
 *  - **This plugin's own Setup nav entry.** `datasource-admin-plugin.ts`
 *    contributes `nav_datasources` into the Setup app's `group_integrations`
 *    slot with `requiredPermissions: ['manage_platform_settings']`. The
 *    console door was already gated at this capability while the HTTP door
 *    behind it took any authenticated caller — declared-but-unenforced (Prime
 *    Directive #10) with the declaration and the gap in one package. Gating
 *    here makes declared equal enforced and takes away no console anyone could
 *    already reach.
 *  - **The capability's own definition.** `PLATFORM_CAPABILITIES`
 *    (`packages/spec/src/security/capabilities.ts`) describes it as
 *    "Configure global platform settings (mail, storage, AI, licensing, …) and
 *    platform-only Setup pages" — the class this family is in, named in the
 *    registry rather than inferred here.
 *
 * ## Why there is no read/write split
 *
 * The card leaves the split to measurement, and the measurement says no. The
 * cohort that splits is the cosmetic one; the credential-bearing cohort does
 * not, and its reads are the reason. A read here is not a name list: `GET
 * /datasources/:name` returns the stored connection config — host, port,
 * database, user, `redactedConfigKeys` and the `hasSecret` handle flag — and
 * `GET /:name/remote-tables` returns a live introspection of a remote schema.
 * That is the same class of data `mail`, `storage` and `auth` gate their reads
 * on, and a lower read capability would publish a deployment's connection
 * topology to every authenticated tenant user, which is most of what the write
 * gate is protecting. `GET /drivers` is static and could stand lower, and is
 * held at the same line for the reason the authentication floor gave: a family
 * whose floor has one hole has to be read route by route.
 *
 * ⚠️ The capability is not a platform-admin gate. `admin_full_access` carries
 * `manage_platform_settings` in its `systemPermissions`
 * (`plugin-security/src/objects/default-permission-sets.ts`), so every platform
 * admin holds it already and needs no bypass; a deployment can equally grant it
 * to an operator set that is not a full admin. The capability gate reads the
 * held set only and grants no admission of its own.
 *
 * ## [ADR-0131 D3 · D12 items 7–8 · D11] Under a wall, a datasource write is the platform operator's
 *
 * A datasource is a `datasource` metadata item: a record of the environment's
 * metadata catalog, which carries no organization column and is the same
 * record `PUT /meta/datasource/:name` writes. Under the walled tenancy postures
 * (`isolated`, `group`) every organization shares that catalog, and a write to
 * it is admitted only for the platform operator rung and the engine's own
 * writes. So every route of this family that writes a datasource record —
 * create, update, remove and the credential migration — asks
 * `walledCatalogWriteVerdict` (`@objectstack/metadata-core`) for the type
 * `datasource` after the capability gate, the verdict the `/meta` write doors
 * ask for the same record, and answers its refusal `403 PERMISSION_DENIED`
 * with the verdict's sentence. The verdict is asked, never restated here: it is
 * inert under `single` and when no `tenancy` service is registered, so on
 * those deployments the capability gate decides alone, as before.
 *
 * The routes that write no record do not ask it: the list, the read, the
 * driver catalog, the draft probe (`POST /test`), the saved-datasource probe
 * (`POST /:name/test`), the remote-table listing and the object draft. None of
 * them persists a datasource, and the object draft hands back a definition the
 * caller saves through the `/meta` doors, which ask the verdict themselves.
 */
export const DATASOURCE_ADMIN_CAPABILITY = 'manage_platform_settings';

/**
 * The metadata type a datasource record is stored as, named to the walled
 * verdict by every route that writes one (see {@link DATASOURCE_ADMIN_CAPABILITY}).
 */
const DATASOURCE_METADATA_TYPE = 'datasource';

export function registerDatasourceAdminRoutes(
  server: IHttpServer,
  ctx: PluginContext,
  basePath = '/api/v1',
): void {
  const root = `${basePath}/datasources`;

  /**
   * The authorization floor for this whole family (#9391 authentication, #9593
   * capability). Answers `401 UNAUTHENTICATED` or `403 PERMISSION_DENIED` and
   * returns `true` when the caller must be refused, so every handler opens with
   * `if (await requireDatasourceAdmin(req, res)) return;`.
   *
   * ## One resolution, two decisions — deliberately not two guards
   *
   * The identity and the held capabilities come out of the SAME
   * `resolveAuthzContext` call. Splitting this into an authentication guard
   * followed by a capability guard would resolve the request twice, and two
   * resolutions of one request can disagree — the second read is a fresh set of
   * `sys_*` queries against a store another request may have written in
   * between. One read, then both decisions off that one envelope.
   *
   * The order is fixed: anonymous first. A caller with no identity must be told
   * it has no identity, not that its (empty) capability set is insufficient —
   * the latter is both wrong and a hint that the credential was read and
   * rejected on other grounds.
   *
   * ## Why this module needs its own line at all
   *
   * These routes are mounted straight onto `IHttpServer` from a plugin `init()`
   * — the third mount style this family's route ledger describes — so they pass
   * through neither of the seams that produce the platform's 401s: the REST
   * server's `enforceAuth` (which guards `/data`, `/meta`, `/batch`,
   * `/security/explain`) runs inside `RestServer`'s own handlers, and the
   * dispatcher domains' anonymous floor runs inside the dispatcher. Neither is
   * reachable from here, and neither is a middleware anything could be routed
   * through. The sibling direct-mount registrar in `@objectstack/rest`
   * (`package-routes.ts`) reached the same conclusion and took the same shape
   * for the same reason.
   *
   * ## What is imported rather than restated, and why that matters
   *
   * Two things, and they are the whole point of the fix:
   *
   *  - the DECISION — `shouldDenyAnonymous` (`@objectstack/core`), the one
   *    function every HTTP seam shares, so this family can never drift on who
   *    counts as anonymous. `isSystem` is never settable from the wire, and a
   *    CORS `OPTIONS` preflight passes, both by that function's construction.
   *    No `path` is passed: the control-plane allowlist exists for `/auth`,
   *    `/health`, `/ready` and `/discovery`, and nothing here is one of those.
   *  - the IDENTITY — `resolveAuthzContext` (`@objectstack/core`), the same
   *    resolution `RestServer` and the runtime dispatcher perform. Reading only
   *    a better-auth session here would have been cheaper and WRONG in the
   *    direction that matters: it would refuse a caller presenting a valid
   *    `sys_api_key`, which is a credential this platform admits everywhere
   *    else. Admitting every credential kind the platform admits is what makes
   *    this a floor rather than a second, narrower policy.
   *
   * ## Fail-closed, and where the check sits
   *
   * Anything that throws or resolves to no identity is a refusal — an
   * unresolvable request is anonymous, and there is no fallback that opens the
   * routes. The check also runs BEFORE `resolve()`: an anonymous caller must
   * not learn from a `503` which services this deployment has wired, and a
   * refusal that landed after dispatch would already have performed the write
   * it was refusing.
   *
   * ## The envelope
   *
   * `sendError`, not the flat `ANONYMOUS_DENY_BODY` the `/data` + `/meta`
   * `enforceAuth` seam writes. Both are live and sanctioned (ADR-0112's
   * 2026-07-30 amendment records the flat and wrapped envelopes as the two);
   * every other body in this module goes through the shared `sendOk`/`sendError`
   * and `check:route-envelope` pins it at zero hand-written bodies, so the
   * wrapper is this surface's, while the status, code and message are the
   * shared ones. Same reasoning, same shape, as `package-routes.ts`.
   *
   * The capability refusal takes the STANDARD-catalog code for its status:
   * `403` `PERMISSION_DENIED`, which `HttpStatusErrorCodeMap` names for 403 and
   * `StandardErrorCode` describes as "User lacks required permission".
   * Deliberately NOT `FORBIDDEN`, which the sibling `package-routes.ts` emits:
   * that spelling is a grandfathered pre-gate synonym (ADR-0112 D3's
   * `STANDARD_SYNONYM_WAIVERS`), waived for the three packages already putting
   * it on the wire, and the waiver schema's own words are that it "keeps a WIRE
   * VALUE registered; it does not endorse the spelling for new code". A
   * standard member needs no per-package ledger registration either — the same
   * reason `SERVICE_UNAVAILABLE` and `RESOURCE_NOT_FOUND` appear below while
   * `@objectstack/service-datasource`'s ledger entry lists only its own two
   * registered codes.
   *
   * ## What the message says, and what it withholds
   *
   * The capability's name and nothing else. A refused caller needs to know
   * which grant to ask an administrator for; it must not learn whether the
   * named datasource exists, which services this deployment wired, or anything
   * else it was not entitled to read — which is also why this check, like the
   * anonymous one, runs BEFORE `resolve()` and before any handler body.
   */
  /**
   * [#15350] The EFFECTIVE tenancy posture for THIS door's admission decision.
   *
   * ## What was open
   *
   * `resolveAuthzContext` gates every posture-conditional API-key refusal on a
   * posture its CALLER supplies, and this registrar supplied none — so neither
   * of them ran here:
   *
   *  - `organization_required` — `core/security/api-key.ts`,
   *    `if (!tenantId && tenancyPosture)`;
   *  - `organization_membership_ended` — `core/security/resolve-authz-context.ts`,
   *    `if (keyPrincipal?.tenantId && input.tenancyPosture)`.
   *
   * An API key's `tenantId` is `sys_api_key.active_organization_id` copied
   * verbatim — the caller's own stored claim, never vetted against current
   * membership. These are REAL request headers on the datasource ADMIN routes,
   * so `x-api-key` is accepted; under a wall-enforcing posture a key stamped
   * with an organization its owner has LEFT was therefore ADMITTED here, and
   * the family then gated it on `authz.systemPermissions` alone.
   *
   * ⚠️ Severity, stated as the card states it: this family gates on system
   * capabilities rather than on org-scoped rows, so the immediate consequence
   * is an ADMITTED PRINCIPAL — an ex-member whose grants outlive their
   * membership manages this deployment's datasources — not a cross-organization
   * row read. Less severe than the REST data door (#15256); not correct.
   *
   * ## The classification — #13906 decision 1 option A, no longer written here
   *
   * [#16013] `classifyAdmissionTenancyPosture` (`@objectstack/core`) owns the
   * branded/unbranded decision for every admission seam: never registered ⇒
   * quiet `undefined` (an embedding with no `plugin-auth` is a SUPPORTED
   * composition, and its behaviour here is exactly what it was); every other
   * rejection ⇒ `AuthzStoreUnavailableError` (ADR-0112 `SERVICE_UNAVAILABLE`),
   * because the posture is an authorization INPUT and admission was never
   * DECIDED. ⛔ A `try { … } catch { undefined }` at any seam would re-introduce
   * precisely the permissive-on-failure defect #13906 exists to repair — a
   * FAILURE reading as "this check does not apply" — which is why the decision
   * is one tested function rather than six hand-written copies.
   *
   * The throw is raised inside `requireDatasourceAdmin`'s own `try`, so it
   * takes the relay that block already runs for the identical fault one seam
   * over: `isAuthzStoreUnavailableError(err)` re-raises it rather than
   * laundering an outage into a denial (commit 6a180e42d). Deliberately NOT a new relay.
   *
   * ## Why `getServiceAsync`, and why its ABSENCE is quiet
   *
   * ⚠️ The brand exists only on the ASYNC resolution path: `PluginContext.getService`
   * throws two UNBRANDED plain `Error`s (`… not found` and `… is async - use
   * await`), so the synchronous read this file uses for `objectql` cannot tell
   * the two facts apart and would have to guess. Hence the kernel's async
   * accessor, reached through `getKernel()`.
   *
   * ⚠️ And the accessor's PRESENCE is part of the wiring fact, exactly as on
   * the two sibling seams (`rest-server.ts`, `sharing-plugin.ts`): a
   * `KernelBase`-shaped host (`LiteKernel`) exposes `getKernel()` but has no
   * `getServiceAsync` at all, so dereferencing it would raise an unbranded —
   * therefore LOUD — `TypeError`, turning "this host shape has no async
   * registry" into an outage. Such a host has no service factories either
   * (`registerServiceFactory` throws "not supported"), so absence is the only
   * fault it could report. It keeps the quiet answer, unchanged.
   *
   * ⛔ And that reason is why the RESOLUTION above stays here while the
   * classification moved (#16013): the shared helper is handed an already-
   * decided way to reach the service, never the decision of whether this host
   * shape can be asked at all.
   */
  const resolveAdmissionTenancyPosture = async (): Promise<TenancyPosture | undefined> => {
    const kernel = ctx.getKernel?.() as
      | { getServiceAsync?: <T>(name: string, scopeId?: string) => Promise<T> }
      | undefined;
    if (!kernel || typeof kernel.getServiceAsync !== 'function') return undefined;
    return classifyAdmissionTenancyPosture(() =>
      kernel.getServiceAsync!<TenancyPostureSource>('tenancy'),
    );
  };

  /**
   * [ADR-0131 D3 · D12 items 7–8 · D11] The EFFECTIVE tenancy posture the walled
   * verdict judges a datasource write on.
   *
   * On a host whose kernel has the async accessor it IS the admission posture
   * the floor already resolved (`resolveAdmissionTenancyPosture`), so one read
   * of the `tenancy` service decides both. A host without that accessor
   * (`KernelBase`-shaped) skips the admission read entirely; it registers no
   * service factories, so its synchronous lookup can only fail for a service
   * that is not registered, and that failure reads as the no-`tenancy`
   * composition (`undefined`, inert as `single` is). A registered `tenancy`
   * service on such a host is read and judged.
   */
  const walledVerdictTenancyPosture = (
    admissionPosture: TenancyPosture | undefined,
  ): TenancyPosture | undefined => {
    const kernel = ctx.getKernel?.() as { getServiceAsync?: unknown } | undefined;
    if (kernel && typeof kernel.getServiceAsync === 'function') return admissionPosture;
    try {
      return effectiveTenancyPosture(ctx.getService<TenancyPostureSource>('tenancy'));
    } catch {
      return undefined;
    }
  };

  /**
   * `options.catalogWrite` names the metadata type a route writes. A route that
   * writes a datasource record passes it, and the floor then asks the walled
   * verdict after the capability gate (see {@link DATASOURCE_ADMIN_CAPABILITY}),
   * before `resolve()` and before any handler body, like every refusal above.
   */
  const requireDatasourceAdmin = async (
    req: any,
    res: any,
    options: { catalogWrite?: string } = {},
  ): Promise<boolean> => {
    let userId: string | undefined;
    let systemPermissions: string[] = [];
    // The caller's ADR-0095 posture rung and the deployment's admission
    // posture, off the same resolution as the identity, for the walled verdict.
    let callerPosture: unknown;
    let admissionPosture: TenancyPosture | undefined;
    // [#23287] The resolved context, kept so the ADR-0069 gate is asked about
    // the SAME principal the floor admitted: its `authGate` is the posture the
    // shared resolver decided for whichever credential admitted it — the
    // session's own, or an API key owner's account-scope posture.
    let gateSubject: { authGate?: unknown } | undefined;
    try {
      const headers = toWebHeaders(req?.headers);
      if (headers) {
        // Both lookups happen PER REQUEST, for the same reason `resolve()`
        // below does it: this registrar runs inside a plugin `init()`, and a
        // service resolved there is a boot-instant snapshot of a registry that
        // is still filling. Binding the session resolver at registration time
        // would answer "no auth service" on precisely the deployments that
        // have one but register it later — every session-authenticated caller
        // refused, with nothing in the registry to show for it.
        const getSession = buildGetSession(ctx);
        // `IDataEngine` for both spellings: the resolver reads exactly `find`
        // off this, which is the data plane's own surface, and the same pair
        // is spelled this way where other services resolve the engine. The
        // two names are one registration — `packages/objectql` registers one
        // object under both, two lines apart.
        let ql: IDataEngine | undefined;
        try {
          ql = ctx.getService<IDataEngine>('objectql') ?? ctx.getService<IDataEngine>('data');
        } catch {
          ql = undefined;
        }
        // [#15350] The posture is an authorization INPUT, resolved for THIS
        // door before the resolver runs. Omitting it is what left both
        // posture-conditional API-key refusals unreachable here — see
        // `resolveAdmissionTenancyPosture` above for the classification and for
        // why a quiet `catch` at this seam is the defect, not the fix.
        const tenancyPosture = await resolveAdmissionTenancyPosture();
        admissionPosture = tenancyPosture;
        // [#23287, ruling C′ item 3] Read per request like the two above. A
        // lookup that faults is a kernel with no posture to ask.
        let authService: IAuthService | undefined;
        try {
          authService = ctx.getService<IAuthService>('auth');
        } catch {
          authService = undefined;
        }
        const authz = await resolveAuthzContext({
          ql,
          headers,
          getSession,
          tenancyPosture,
          userAuthGates: userAuthGateSourceOf(authService),
          // [#23367] The API-key lifecycle policy, from the same service.
          apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService),
          // [#31898] Where the request came from, for the `credential_use` row an
          // admitted API key writes; the auth service applies the trust rule.
          client: credentialUseClientFor(authService, { headers, remoteAddress: typeof req?.remoteAddress === 'string' && req.remoteAddress ? req.remoteAddress : undefined }),
        });
        userId = authz.userId;
        gateSubject = authz;
        // The same envelope, read twice. `systemPermissions` is the resolver's
        // aggregate of every permission set the caller holds (user-bound and
        // position-bound alike) — the field `package-routes.ts` and the `/meta`
        // gate read, so this family gates on the platform's capability
        // resolution rather than a second reading of `sys_*`.
        systemPermissions = Array.isArray(authz.systemPermissions) ? authz.systemPermissions : [];
        callerPosture = authz.posture;
      }
    } catch (err) {
      // [commit 6a180e42d] "grants that could not be READ are not grants" was the exact
      // reasoning the 2026-08-30 ruling reverses: an unreadable store licenses
      // no verdict at all, so the outage is re-raised instead of being answered
      // as a denial. Every other fault still fails closed, unchanged.
      if (isAuthzStoreUnavailableError(err)) throw err;
      // [#23367, ruling A] A key its own lifecycle refused (revoked, expired,
      // inactive) is re-raised the same way: it escapes ahead of every route's
      // `try`, and the host's thrown-envelope render answers its declared `403`
      // and registered code with the located message.
      if (isApiKeyLifecycleRefusalError(err)) throw err;
      // Fail closed: an identity that could not be resolved is not an identity.
      userId = undefined;
      systemPermissions = [];
      gateSubject = undefined;
      callerPosture = undefined;
    }
    // ADR-0069 — a session the authentication policy HOLDS (an expired
    // password, enforced MFA not yet enrolled) is gated out of every protected
    // resource until it remediates, and this family is one. Asked FIRST, as
    // REST's `enforceAuth` asks it, so a held caller is told what to remediate
    // whatever it holds: its capabilities are not consulted.
    //
    // No request path is passed. The allow-list exempts remediation and
    // bootstrap routes, and nothing here is one; this registrar's base path is
    // the HOST's argument, so passing it would let a family mounted under an
    // allow-listed prefix inherit an exemption it never declared. An empty
    // path earns no exemption (the predicate is fail-closed on it, #7898), so
    // every held session is refused here, on every route.
    //
    // The refusal is the REST seam's answer — `403` with the gate's own `code`
    // and `message` — written through this family's declared envelope.
    // [#23287, ruling C′ item 3] The posture is the shared resolver's, for
    // whichever credential admitted the caller: a held session's own, or the
    // account-scope posture of an API key's owner. A key whose owner holds
    // only a `credential`-scope posture (password expiry, a forced reset)
    // carries none, and is served.
    const gate = evaluateAuthGate(gateSubject, '');
    if (gate) {
      sendError(res, 403, gate.code as ErrorCode, gate.message);
      return true;
    }
    // `isSystem` is deliberately not read off anything the wire can reach —
    // `ResolvedAuthzContext` has no such field, and inbound HTTP never carries
    // one, so the only way past this line is a resolved caller.
    if (shouldDenyAnonymous({ userId, method: req?.method })) {
      sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
      return true;
    }
    if (!systemPermissions.includes(DATASOURCE_ADMIN_CAPABILITY)) {
      sendError(
        res,
        403,
        'PERMISSION_DENIED',
        `Managing datasources requires the \`${DATASOURCE_ADMIN_CAPABILITY}\` capability.`,
      );
      return true;
    }
    // [ADR-0131 D3 · D12 items 7–8 · D11] A route that writes a datasource
    // record asks the walled verdict for that type, as the `/meta` write doors
    // do for the same record. `isSystem` is not passed: inbound HTTP never
    // carries it, so the verdict's engine admission is unreachable here.
    if (options.catalogWrite !== undefined) {
      const walled = walledCatalogWriteVerdict({
        type: options.catalogWrite,
        tenancyPosture: walledVerdictTenancyPosture(admissionPosture),
        callerPosture,
      });
      if (!walled.allowed) {
        sendError(res, 403, 'PERMISSION_DENIED', walled.message);
        return true;
      }
    }
    return false;
  };


  /**
   * Resolve the service a route dispatches to — or answer
   * `503 SERVICE_UNAVAILABLE` naming THAT service and return `undefined`, which
   * the caller returns on.
   *
   * The name that performs the lookup is the same one that writes the message,
   * so the two cannot disagree. They did until #4225: a single `unavailable`
   * helper hard-coded `datasource-admin` while three routes — `GET
   * /:name/remote-tables`, `POST /:name/test`, `POST /:name/object-draft` —
   * resolve `external-datasource`. An operator whose federation service was
   * unwired got told to go look at `datasource-admin`, which was running fine.
   * Passing the name to the helper instead would have fixed those three; taking
   * it from the lookup is what stops a tenth route reintroducing the mismatch.
   *
   * `method` is the one call the route goes on to make. It is checked here
   * because "the service is registered" and "this route can use it" are not the
   * same fact — a host may wire a partial implementation — and this preserves
   * the per-route capability check the call sites did before.
   */
  const resolve = (res: any, service: ServiceName, method: string): any => {
    let svc: any;
    try {
      svc = ctx.getService<any>(service);
    } catch {
      svc = undefined;
    }
    if (!svc?.[method]) {
      sendError(res, 503, 'SERVICE_UNAVAILABLE', `The ${service} service is not available.`);
      return undefined;
    }
    return svc;
  };

  /**
   * Answer a refusal as `400`, with the code registered for the service the
   * route dispatches to (`SERVICE_ERROR_CODE`) and the service's own message.
   * `service` is the same name the route passed to `resolve` — restating it is
   * what keeps the attribution honest per route (#4249).
   *
   * [#6504] One exception, and it is a relay rather than a new decision: a
   * service that threw an error already carrying the `503`/`SERVICE_UNAVAILABLE`
   * envelope has classified its own refusal as a DEPENDENCY OUTAGE, and 400
   * would tell the caller its request was malformed — the opposite of the
   * truth, and the opposite of "retry this". The only thrower today is
   * `removeDatasource` refusing to delete on a bound-object count it could not
   * take completely. Read off the error rather than special-cased per route, so
   * the next refusal of this class needs no second edit here; both fields are
   * required so an unrelated error carrying a stray `status` cannot re-route
   * itself. `sendError`'s parameter type is the closed `ErrorCode` union, so
   * the code below is checked at compile time rather than trusted from the
   * throw site.
   *
   * A second relay of the same kind: a service that threw the `404` /
   * `RESOURCE_NOT_FOUND` envelope has said the NAME resolves nothing, and is
   * answered exactly as `GET /datasources/:name` answers that name — so an
   * unknown datasource reads the same at every by-name door, and a caller can
   * tell "no such datasource" from "your request was refused". The throwers
   * today are the admin service's `updateDatasource`, `removeDatasource` and
   * `migrateCredential`, and the external service's `testConnection` and the
   * federation guard behind `remote-tables` and `object-draft`, all through
   * the one `datasourceNotFoundError`.
   */
  const badRequest = (res: any, service: ServiceName, err: unknown) => {
    const envelope = err as { code?: unknown; status?: unknown } | null | undefined;
    if (envelope?.status === 503 && envelope?.code === 'SERVICE_UNAVAILABLE') {
      return sendError(res, 503, 'SERVICE_UNAVAILABLE', (err as Error).message);
    }
    if (envelope?.status === 404 && envelope?.code === 'RESOURCE_NOT_FOUND') {
      return sendError(res, 404, 'RESOURCE_NOT_FOUND', (err as Error).message);
    }
    // Another save of the same datasource came first
    // (`datasource-record-save.ts`): nothing is wrong with the request, so it
    // is no `400`, and the `/meta` door answers the same race `409` too.
    if (envelope?.status === 409 && envelope?.code === 'RESOURCE_CONFLICT') {
      return sendError(res, 409, 'RESOURCE_CONFLICT', (err as Error).message);
    }
    // [ADR-0070 D1] The kernel save's package refusal, relayed with its own
    // status and code: a create naming no package, or a package that is not
    // installed and writable. The writable packages it lists ride on
    // `details`, so the Setup form can offer them.
    if (envelope?.status === 422 && envelope?.code === 'WRITABLE_PACKAGE_REQUIRED') {
      const relayed = (err as { details?: unknown } | null | undefined)?.details;
      return sendError(
        res,
        422,
        envelope.code,
        (err as Error).message,
        relayed !== null && typeof relayed === 'object' && !Array.isArray(relayed) ? { details: relayed as Record<string, unknown> } : undefined,
      );
    }
    // [#30444] A refusal that declared this route's own 400 envelope may carry
    // `details` (the bound-object refusal of `removeDatasource`: its reason and
    // the objects' names), relayed as thrown. All three must hold, so a driver
    // error with a stray `details` field keeps answering the bare message.
    const details = (err as { details?: unknown } | null | undefined)?.details;
    if (
      envelope?.status === 400
      && envelope?.code === SERVICE_ERROR_CODE[service]
      && details !== null && typeof details === 'object' && !Array.isArray(details)
    ) {
      return sendError(res, 400, SERVICE_ERROR_CODE[service], (err as Error).message, { details });
    }
    return sendError(res, 400, SERVICE_ERROR_CODE[service], err instanceof Error ? err.message : String(err));
  };

  /** Split an inline `{ secret, ...draft }` body into (draft, secret). */
  const splitSecret = (body: any): { draft: any; secret: any } => {
    const { secret, ...draft } = (body as Record<string, unknown>) ?? {};
    // Accept either a bare string or a `{ value, namespace?, key? }` object.
    const normalised =
      secret == null
        ? undefined
        : typeof secret === 'string'
          ? { value: secret }
          : secret;
    return { draft, secret: normalised };
  };

  // List all datasources with provenance + health. The catch was missing
  // until #4264 — the one route in this module without one, so a backing-store
  // failure surfaced as the adapter's non-envelope 500 instead of the 400 its
  // eight siblings answer.
  server.get(root, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'datasource-admin', 'listDatasources');
    if (!svc) return;
    try {
      const datasources = await svc.listDatasources();
      sendOk(res, { datasources });
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  // Catalog of connection drivers + their JSON-Schema config (drives the
  // Studio connection form). Static metadata — no service dependency, so it
  // is always available even before any datasource-admin service is wired.
  // Its words are served in the requester's language (`driverCatalogFor`).
  server.get(`${root}/${DRIVER_CATALOG_SEGMENT}`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    sendOk(res, { drivers: driverCatalogFor(requestLocaleOf(req)) });
  });

  // Read-only schema introspection for the Studio "sync objects" flow.
  // `GET /datasources/:name/remote-tables` lists the datasource's remote tables;
  // `POST /datasources/:name/object-draft` generates an ObjectStack object
  // definition draft for one table (introspect + type-map, no persistence —
  // the caller creates the object through the normal metadata channel).
  //
  // `?schema=` narrows the listing to one remote schema, and is forwarded here
  // for the same reason #4249 gave the two spellings one FAILURE contract: they
  // are one operation — `IExternalDatasourceService.listRemoteTables`, resolved
  // from the same `external-datasource` slot — reached two ways. Until #7955
  // this handler never read the query, so `?schema=public` came back UNFILTERED:
  // neither the filtered answer nor a refusal, which is the "declared ≠
  // enforced" shape (Prime Directive #10) in its quietest form — the twin one
  // path over honoured the same parameter. The coercion below is copied from
  // that twin (`packages/rest/src/external-datasource-routes.ts`) deliberately,
  // down to what it does with a NON-string: a repeated `?schema=a&schema=b`
  // reaches the handler as an array (the adapter surfaces repeated keys that
  // way), and both spellings drop it to `undefined` — no filter. Whether an
  // unusable query parameter should instead be REFUSED is the ingress-policy
  // question #7606 owns globally; honouring it is correct under either answer,
  // so this route does not pre-empt it.
  //
  // Honouring it can be a refusal: where the driver's introspection names no
  // table's schema (the in-tree SQL driver, every dialect), the service throws
  // rather than answer a list `?schema=` or `external.allowedSchemas` did not
  // narrow, and that throw is the `400 EXTERNAL_DATASOURCE_ERROR` below.
  server.get(`${root}/:name/remote-tables`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'external-datasource', 'listRemoteTables');
    if (!svc) return;
    try {
      const schema = typeof req.query?.schema === 'string' ? req.query.schema : undefined;
      const tables = await svc.listRemoteTables(req.params.name, { schema });
      sendOk(res, { tables });
    } catch (err) {
      badRequest(res, 'external-datasource', err);
    }
  });

  // Test a *saved* datasource by name with a live round-trip (backs the
  // `datasource` `test_connection` action). Distinct from `POST /datasources/test`
  // which probes an unsaved draft carried inline. Registered before the generic
  // `:name` mutation routes.
  // Read one datasource's full detail for the edit form. `config` is redacted
  // of every stored credential — including one embedded in a connection URL —
  // and the response names what was withheld in `redactedConfigKeys`, alongside
  // the `hasSecret` flag for the bound `sys_secret` handle (#8081). Registered
  // after the static `/drivers` route so that literal segment is never captured
  // as a name.
  server.get(`${root}/:name`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'datasource-admin', 'getDatasource');
    if (!svc) return;
    try {
      const datasource = await svc.getDatasource(req.params.name);
      if (!datasource) return sendError(res, 404, 'RESOURCE_NOT_FOUND', datasourceNotFoundError(req.params.name).message);
      sendOk(res, { datasource });
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  server.post(`${root}/:name/test`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'external-datasource', 'testConnection');
    if (!svc) return;
    try {
      const result = await svc.testConnection(req.params.name, { locale: requestLocaleOf(req) });
      sendOk(res, result);
    } catch (err) {
      badRequest(res, 'external-datasource', err);
    }
  });

  // Re-home a SAVED datasource's stored cleartext credential into the secret
  // store (#8155) — the target of the declared `migrate_credential` metadata
  // -type action, and the only door this migration has. Operator-initiated and
  // per-datasource by construction: there is no batch spelling of this route.
  //
  // A row this action cannot re-home safely comes back `200` with
  // `status: 'refused'` and a `reason`/`remedy` pair, NOT a `400`: the datasource
  // is intact and still working, the operator asked a question and got an
  // answer, and nothing about the request was wrong. A 400 here would read as
  // "your call was malformed" for the one outcome the card requires be stated
  // plainly. Genuine refusals — an unknown name, a throwing store — still take
  // the `badRequest` arm below.
  server.post(`${root}/:name/migrate-credential`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res, { catalogWrite: DATASOURCE_METADATA_TYPE })) return;
    const svc = resolve(res, 'datasource-admin', 'migrateCredential');
    if (!svc) return;
    try {
      const result = await svc.migrateCredential(req.params.name);
      sendOk(res, { result });
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  server.post(`${root}/:name/object-draft`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'external-datasource', 'generateObjectDraft');
    if (!svc) return;
    const { table, ...opts } = (req.body as Record<string, unknown>) ?? {};
    if (!table) {
      // Declared like the service's own refusals, so `badRequest` relays its `details.reason`.
      const missing = Object.assign(new Error('Body field "table" is required.'), {
        code: 'EXTERNAL_DATASOURCE_ERROR' as const,
        status: 400 as const,
      });
      return badRequest(res, 'external-datasource', withRefusalDetails(missing, 'table_required'));
    }
    try {
      const draft = await svc.generateObjectDraft(req.params.name, String(table), opts);
      sendOk(res, { draft });
    } catch (err) {
      badRequest(res, 'external-datasource', err);
    }
  });

  // Probe a connection without persisting anything. Registered before the
  // `:name` routes so the literal `test` segment is never captured as a name.
  server.post(`${root}/test`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res)) return;
    const svc = resolve(res, 'datasource-admin', 'testConnection');
    if (!svc) return;
    const { draft, secret } = splitSecret(req.body);
    try {
      const result = await svc.testConnection(draft, secret, { locale: requestLocaleOf(req) });
      sendOk(res, { result });
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  // Create a runtime datasource.
  server.post(root, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res, { catalogWrite: DATASOURCE_METADATA_TYPE })) return;
    const svc = resolve(res, 'datasource-admin', 'createDatasource');
    if (!svc) return;
    const { draft: body, secret } = splitSecret(req.body);
    // [ADR-0070 D1] The package the new datasource is saved into: the body's
    // `package`, read here and never part of the record. Omitted ⇒ the kernel
    // save refuses the create `422 WRITABLE_PACKAGE_REQUIRED`.
    const { package: landing, ...draft } = (body ?? {}) as Record<string, unknown>;
    if (landing !== undefined && (typeof landing !== 'string' || landing.trim() === '')) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        '`package` names the installed, writable package the new datasource is saved in — a non-empty package id.',
      );
      return;
    }
    try {
      const datasource = await svc.createDatasource(draft, secret, landing === undefined ? undefined : { package: landing });
      sendOk(res, { datasource }, 201);
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  // Patch a runtime datasource.
  server.patch(`${root}/:name`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res, { catalogWrite: DATASOURCE_METADATA_TYPE })) return;
    const svc = resolve(res, 'datasource-admin', 'updateDatasource');
    if (!svc) return;
    const { draft, secret } = splitSecret(req.body);
    try {
      const datasource = await svc.updateDatasource(req.params.name, draft, secret);
      sendOk(res, { datasource });
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });

  // Remove a runtime datasource.
  server.delete(`${root}/:name`, async (req: any, res: any) => {
    if (await requireDatasourceAdmin(req, res, { catalogWrite: DATASOURCE_METADATA_TYPE })) return;
    const svc = resolve(res, 'datasource-admin', 'removeDatasource');
    if (!svc) return;
    try {
      await svc.removeDatasource(req.params.name);
      res.status(204).end();
    } catch (err) {
      badRequest(res, 'datasource-admin', err);
    }
  });
}
