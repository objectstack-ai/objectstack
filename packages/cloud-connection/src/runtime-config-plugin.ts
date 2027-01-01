// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * RuntimeConfigPlugin
 *
 * Serves `GET /api/v1/runtime/config` (and the legacy alias
 * `GET /api/v1/studio/runtime-config`) so the Console / Studio SPA can learn
 * the upstream cloud URL and capability flags **at boot time**, instead of
 * sniffing `window.location.hostname` or reading Vite-time env vars.
 *
 * Response shape:
 *
 *   {
 *     cloudUrl: string,            // base URL of the upstream cloud ('' = same origin)
 *     upgradeUrl?: string,         // absolute URL of the control plane's upgrade / billing entry — absent unless declared (#14514)
 *     cloudHomeUrl?: string,       // absolute URL of the control plane's console home page — absent unless declared (#34622)
 *     mapStyleUrl?: string,        // the deployment's default map style (OS_CONSOLE_MAP_STYLE_URL) — absent unless set (#26001)
 *     singleEnvironment: boolean,
 *     codeProject: boolean,        // started from a project's objectstack.config.ts — observed (#41119)
 *     defaultOrgId?, defaultEnvironmentId?,   // multi-tenant, per-hostname
 *     features: { installLocal, marketplace, deploymentNotice, aiStudio, autoPublishAiBuilds, ... },
 *     branding: { productName, productShortName, stage?, logoUrl, faviconUrl, brandColor, pwaDescription, pwaThemeColor,
 *                 saved: { productName, logoUrl } },   // which of the two came from the Branding settings (#44786)
 *     telemetry: { errorReporting?: { dsn, sendDefaultPii, environment?, tracesSampleRate, replaysOnErrorSampleRate } }
 *   }
 *
 * ## `upgradeUrl` — the control plane's upgrade entry is published, not derived (#14514)
 *
 * The tenant Console offers an "upgrade" exit when the AI quota guardrail
 * refuses a turn. It used to COMPOSE the target from `cloudUrl` plus a guessed
 * console mount, app slug and page route — three facts owned by whoever
 * deploys the control plane — and missed all three, landing on the control
 * plane's API 404. The control plane's own two call sites did not even agree
 * on the spelling, which settles it: a consumer in another repo cannot derive
 * what the producer cannot keep to one dialect. Maintainer ruling 2026-09-02
 * (cloud#1850, option A): this payload carries the ABSOLUTE URL, the host that
 * owns the page declares it, and the Console renders a link only when the key
 * is present.
 *
 * Optional and default-absent — the same shape as `branding.stage` below: a
 * runtime that says nothing serves no key, never `''` or a guessed default,
 * because a vanilla `objectstack dev`, a self-hosted box and an air-gapped
 * deployment have no billing page to point at. Declared, it passes through
 * VERBATIM. The one thing enforced is that it is absolute (`http:` /
 * `https:`): the Console opens it from the TENANT origin, so a relative path —
 * the control plane's own current `upgrade_url` dialect — would resolve against
 * the tenant runtime and recreate the guessed-path 404 this key removes.
 * Refused loudly at mount, never coerced, like every other knob in this file.
 * Host option only, no env var: the value belongs to the distribution whose
 * control plane serves the page, and the cloud subclass fills it.
 *
 * ## `mapStyleUrl` — the deployment's default map style, from the operator (#26001)
 *
 * A map view that names no `mapStyle` falls back to a built-in style on a
 * public demo host, which an intranet deployment cannot reach. The operator
 * names the deployment's own style document in `OS_CONSOLE_MAP_STYLE_URL`, and
 * this door serves it, verbatim, as the top-level `mapStyleUrl`. Operator env
 * only (ruling A on #26001): no host option, no Setup setting, no spec key,
 * because the CLI's Console mount allows the same URL's origin in the Console
 * document's `connect-src`, and widening that policy is the operator's act
 * alone. Both hold the value to one contract (`console-map-style.ts` says
 * how, and where the two readers are pinned to the same verdict).
 *
 * Default-absent, the same shape as `branding.stage`: unset or empty serves no
 * key. A value that is not an absolute `https:` URL on a host name refuses the
 * boot from `start()`, naming the variable, rather than being warned about and
 * dropped: the Console mount refuses the same value, and a map style that is
 * silently not served is the grey map this key exists to remove.
 *
 * ## `branding` — the Branding settings, then the deployment's own (#24766)
 *
 * Three fields read the `branding` settings namespace on EVERY request, so a
 * save in Setup → Branding shows on the console's and the sign-in page's next
 * load (the maintainer's ruling B′):
 *
 *   productName ← branding.workspace_name
 *   logoUrl     ← branding.logo_url
 *   brandColor  ← branding.accent_color
 *
 * A value somebody set (any `source` but `'default'`: saved in Setup, or
 * pinned by the settings layer's own `OS_BRANDING_*` override) wins. A key
 * nobody set falls back to the deployment's branding exactly as before — the
 * host's constructor option, then `OS_PRODUCT_NAME` / `OS_LOGO_URL` /
 * `OS_BRAND_COLOR`, then the built-in default — so the settings layer's
 * manifest default is never served. `logoUrl` has one more source, between the
 * setting and the host's option: the host's per-request
 * `resolveDefaultLogoUrl` (#41467, `runtime-config-default-logo.ts`), for a
 * host whose one plugin serves many environments. The derived fields follow
 * the served values unless configured themselves: `productShortName` and
 * `pwaDescription` the name, `pwaThemeColor` the colour. `brandColor` keeps
 * its one meaning: the console's browser and installed-app theme colour,
 * beside each app's own `AppBranding` colours, with no precedence between
 * them.
 *
 * ⛔ The settings read brings no tenant data to this anonymous door under a
 * walled posture. The settings service offers the namespace only where no
 * organization wall stands (`service-settings`' `UNWALLED_ONLY_NAMESPACES`),
 * and this door reads it only when the service lists it — absent, there is
 * nothing to read and no setting is served. Present, the read names no
 * organization, which under `single` resolves the deployment's one
 * organization, the same read `plugin-auth` makes for `workspace_name`. This
 * plugin resolves no organization from the request before sign-in. A host's
 * `resolveDefaultLogoUrl` may, on any posture: that is the host's decision to
 * publish that logo, and the option says the answer is public.
 *
 * Where the settings are read: the kernel this plugin is mounted on, or, for
 * a host whose one plugin serves many environments, the services the host
 * names per request (`resolveBrandingServices`, #43846,
 * `runtime-config-branding-services.ts`). The rules above hold for whichever
 * service answers: an environment's own wall withholds its own namespace.
 *
 * A read that fails is not this door's failure: the deployment's branding is
 * served and one `warn` names the cause, so the sign-in page never 500s over a
 * settings outage.
 *
 * ## `branding.stage` — a documented knob that this runtime never sent (#9252)
 *
 * The Console's `PreviewBadge` reads `branding.stage` to decide whether to show
 * its "Preview" / "Beta" chip, and objectui's app-shell README states the
 * operator interface in as many words: *"Operators set it with
 * `OS_PRODUCT_STAGE` or `new RuntimeConfigPlugin({ stage })`"*. Neither half
 * existed. Measured on `main` with a control before this change (the control is
 * what makes the zeros a reading rather than a broken search):
 *
 *   OS_PRODUCT_STAGE, repo-wide                  0 hits
 *   branding.stage / PlatformStage, cloud repo   0 hits
 *   control: OS_PRODUCT_NAME, cloud repo         9 hits
 *
 * So `OS_PRODUCT_STAGE=ga objectstack dev` left the badge up, and the card's
 * guess that "the knob is honored only by the cloud distribution" was wrong in
 * the operator's favour: **no** distribution honoured it. Emitting the key is
 * restoration of an already-declared contract, not a new surface.
 *
 * It is resolved HERE and not threaded in from the CLI, which is the one design
 * choice in this fix worth stating. Both halves of the documented interface name
 * this plugin, every sibling branding key already resolves `config.X ?? OS_X`
 * in this constructor, and — decisively — the card's own repro
 * (`examples/app-showcase`) constructs its **own** `RuntimeConfigPlugin` in
 * `objectstack.config.ts`, which takes precedence over the CLI's by plugin name.
 * A value threaded through `Serve.RUNTIME_CONFIG_OPTIONS` would therefore have
 * left the reported repro still broken, and made every other host responsible
 * for remembering one more passthrough — the every-host-must-remember failure
 * `features.installLocal` above was already demoted for.
 *
 * The value space is CLOSED (`preview` | `beta` | `ga`), mirroring the
 * `PlatformStage` union the Console branches on. An unrecognised value is
 * refused and reported at mount time rather than forwarded: the SPA would
 * discard it anyway (its own `isPlatformStage` guard keeps the current stage on
 * a malformed payload), so a passthrough would recreate this bug's exact shape —
 * an operator setting the knob, nothing happening, nothing said. Unset stays
 * **absent**: no `stage` key at all, never an empty string or a guessed default,
 * so the Console keeps applying its own documented `'preview'` default and
 * nothing that works today changes.
 *
 * ## `telemetry.errorReporting` — the client error-reporting SOURCE (#12681)
 *
 * Upstream half of cloud#1508 (p0/security): an air-gapped on-prem EE Console
 * was measured sending 14 Sentry envelopes per session to `sentry.io` carrying
 * IP + User-Agent PII, with no way to turn it off. The first fix (#10805)
 * served a runtime PERMISSION and left the SOURCE build-time, which closed the
 * leak and opened a different hole. The maintainer named it on 2026-08-27,
 * verbatim and untranslated:
 *
 * > 「我是一个开发平台呀，我的用户并不会去构建我的前端，我理解这种应该在服务端传进去。」
 *
 * ObjectStack's users consume a PREBUILT console and cannot set a build-time
 * key, so under the two-key gate a self-hosting operator could not enable
 * client error reporting at all. The DSN therefore moves here, and the
 * permission boolean it replaces is REMOVED rather than paralleled — no dual
 * spelling, per the startup-stage no-gradualism rule.
 *
 * Three properties, and each is a decision rather than a detail — see
 * `telemetry-posture.ts` for the full reasoning:
 *
 *  1. **The DSN's presence IS the grant.** No second boolean. Two knobs in two
 *     places produced two silent dead states ("permission on, no DSN" / "DSN
 *     in, permission off") that are indistinguishable from the browser; one
 *     knob cannot disagree with itself. Fail-closed survives the collapse for
 *     free: absence of a source is not a value that can be misread, so an
 *     older runtime, a third-party host, a 404, a network error and a
 *     malformed body all carry no DSN and therefore deny.
 *  2. **Denied on EVERY posture until configured**, not only on the air-gapped
 *     one. An internet-connected on-prem EE box runs the SAME build artifact
 *     as the hosted console, so nothing in the bundle distinguishes them and
 *     its customer has equally never heard of Sentry. A universal opt-in
 *     satisfies "air-gap defaults off" strictly, and satisfies it without
 *     having to identify the posture correctly — which matters, because a
 *     posture predicate that is wrong in the ALLOW direction is this defect
 *     class exactly.
 *  3. **A declared-off control plane REFUSES to serve the DSN** — see
 *     {@link declinesControlPlane}. That is the one place
 *     the posture is load-bearing rather than decorative.
 *
 * ## Where the deployment posture is read from, since there was no signal
 *
 * Triage flagged this as uninvestigated and the ruling handed it here. There
 * is no general deployment-posture signal in this repo, and the two nearest
 * candidates are both a different axis: `OS_TENANCY_POSTURE`
 * (`single | group | isolated`, ADR-0105) is about organization walls, and
 * `OS_MODE` (`standalone | cloud`) is a kernel boot mode read only inside the
 * CLI, defaulting to `standalone` for every `objectstack dev`.
 *
 * What DOES exist is exactly one network-posture declaration, and it is
 * already this package's: the `OS_CLOUD_URL` decline spellings, whose contract
 * the README states in as many words — *"`OS_CLOUD_URL=off` disables every
 * remote call; air-gapped installs keep working via inline manifests"*. It is
 * the right signal precisely because the air-gapped operator ALREADY sets it
 * without being told: measured and recorded in `cli/commands/serve.ts`, the EE
 * image's compose file reads `OS_CLOUD_URL: ${OS_CLOUD_URL:-off}`, so `off` is
 * not an unusual choice on that posture but the SHIPPED DEFAULT. A new
 * `OS_DEPLOYMENT_POSTURE` var would have failed the ruling's actual
 * requirement — zero configuration — by requiring the operator to learn it
 * exists.
 *
 * So no posture source is introduced. What is introduced is one operator
 * configuration (`OS_TELEMETRY_CLIENT_ERROR_REPORTING_DSN` and the closed set
 * of knobs that travel with it), and the existing decline declaration is
 * honoured as a ceiling on it.
 *
 * ## Feature seam (open-core boundary — cloud ADR-0012)
 *
 * This open package owns the **mechanism**: serve a per-request `features`
 * map to the SPA. It does NOT own the **catalog or policy** — which feature
 * keys exist and which billing plan unlocks them is a distribution concern
 * and must never be enumerated here (that would bleed commercial/pricing
 * policy into the open framework).
 *
 * Hosts inject policy via {@link RuntimeConfigPluginConfig.resolveFeatures}: it
 * receives an opaque environment token (the cloud distribution passes the plan
 * string) and returns an **open-ended** map of feature flags that is merged
 * verbatim into `features`. The framework neither names nor knows those keys —
 * e.g. the cloud distribution returns `customDomain` / `sso` from its plan
 * entitlements without any framework change. A self-hosted / vanilla
 * deployment omits the hook and gets static, config-driven flags.
 *
 * `aiStudio` / `autoPublishAiBuilds` are the framework's own non-commercial
 * mechanism defaults (ADR-0005: AI authoring is an all-plan capability gated
 * by cost, not a paid tier), so they keep first-class config knobs here.
 *
 * ## `features.marketplace` is DERIVED, not declared (#8356)
 *
 * It used to be the literal `true`, so every runtime mounting this plugin told
 * the Console the catalog was browsable — including one where
 * `MarketplaceProxyPlugin` was never mounted because no control plane
 * resolved. The affordance rendered; the runtime could not serve it. That is
 * the same declared-is-not-enforced shape as #8343, one key over, and it is
 * why #8343 mounts install-local ALONE on a cloud-less runtime rather than
 * also mounting this plugin: reporting install-local truthfully would have
 * cost a false browse claim.
 *
 * The flag is now read off what is really mounted — see
 * {@link hasMarketplaceBrowseMount} for the seam and why it is that one. A
 * config knob was rejected on the record (#8343 ACCEPT, 2026-08-13): it
 * repeats one layer up the every-host-must-remember failure that propagated
 * the original defect into the EE image, where both the host config and this
 * package's README kept a hand-maintained flag out of step with their own
 * mounting.
 *
 * ## `features.installLocal` is DERIVED too, with the option kept as a CEILING (#8388)
 *
 * #8356 derived `marketplace` and stopped there, leaving two keys in one
 * object answered by different rules — one observed, one declared. The
 * declared one was the constructor's `installLocal`, and it is the key #8343
 * actually measured wrong on a real customer deployment: `installLocal: true`
 * in the served payload with
 * `GET/POST /api/v1/marketplace/install-local -> 404 {"error":"Not found"}`
 * behind it. The #8343 ruling's reasoning — a hand-maintained boolean makes
 * every host responsible for keeping the flag in step with its own mounting,
 * and hosts measurably do not — transfers to this key unchanged; it is simply
 * the one the ruling was not asked about.
 *
 * The `installLocal` constructor option is **kept** (hosts pass it today), but
 * it is now a **ceiling, not a source**:
 *
 *   omitted / `true`  -> the derived observation governs
 *   `false`           -> `false`, even where the plugin IS mounted (opt-out)
 *
 * A ceiling rather than a plain override because the plain override would have
 * left the measured defect standing: the CLI's own `RUNTIME_CONFIG_OPTIONS`
 * passes `installLocal: true` unconditionally, so honouring `true` upward
 * would keep "declared `true`, route 404s" reachable on the exact product path
 * #8343 reported — the derivation would be inert precisely where it is needed.
 * Nothing is lost: a host on an adapter whose routes cannot be observed still
 * states the capability through `resolveFeatures`, which merges over this base
 * exactly as it does for `marketplace`.
 */

import {
    resolveRequestExecutionContext,
    type IDataEngine,
    type Plugin,
    type PluginContext,
    type RequestAuthService,
} from '@objectstack/core';
import { allowPerfDisclosure, isPerfDisclosurePrincipal } from '@objectstack/observability';
import { ifNoneMatchHits, representationEtag, REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
import { resolveCloudUrl, isControlPlaneDeclined } from './cloud-url.js';
import {
    CLIENT_ERROR_REPORTING_DSN_ENV,
    CLIENT_ERROR_REPORTING_PII_ENV,
    CLIENT_ERROR_REPORTING_ENVIRONMENT_ENV,
    CLIENT_ERROR_REPORTING_TRACES_RATE_ENV,
    CLIENT_ERROR_REPORTING_REPLAY_RATE_ENV,
    readClientErrorReportingConfig,
    redactDsn,
    type ClientErrorReportingConfig,
    type RuntimeTelemetryPosture,
    type TelemetryRefusal,
} from './telemetry-posture.js';
import type { IHttpServer } from '@objectstack/spec/contracts';
import { readConsoleMapStyleUrl } from './console-map-style.js';
import { isCodeProjectDeployment } from './runtime-config-code-project.js';
import { DefaultLogo, type DefaultLogoUrlResolver } from './runtime-config-default-logo.js';
import {
    RequestBrandingServices,
    hostBrandingServices,
    type BrandingServicesResolver,
} from './runtime-config-branding-services.js';

/**
 * [#27627] Answer `body` under the weak validator of exactly what is served
 * (`representationEtag`, `@objectstack/types`), `private, no-cache`, and a
 * bodiless `304` when the request's `If-None-Match` already names it. The
 * payload is decided per HOST (each subdomain resolves its own environment)
 * and read per request (a Branding save shows on the next load), both inside
 * the hashed bytes, so a revalidation sees either change at once. `private`,
 * not `public`: the host-to-environment resolution and the saved branding are
 * this deployment's, and nothing here asks a shared cache to hold them.
 */
function sendRevalidated(c: any, body: Record<string, unknown>): Response {
    const etag = representationEtag(body);
    const headers = { 'Cache-Control': REVALIDATE_PRIVATE_CACHE_CONTROL, ETag: etag };
    if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) return c.body(null, 304, headers);
    // Sent as a literal, not as `body`: `check:route-envelope` counts this
    // route's one bare payload at the call site, and the payload is still built
    // by this plugin (the parameter exists only so the validator hashes it).
    return c.json({ ...body }, 200, headers);
}

/**
 * [#27627] Resolve this request's caller and, for an admin or service
 * principal, open the per-request `Server-Timing` disclosure gate — the same
 * predicate (`isPerfDisclosurePrincipal`, over the resolved `posture`) every
 * other door hands its caller to. The composition is the current-user
 * endpoints' own (`plugin-hono-server` `current-user-endpoints.ts`): a
 * sessionless request resolves nobody, and no API-key door is opened.
 *
 * Best-effort by design, and that is the whole difference from those doors:
 * the answer never depends on the caller, so a resolution that fails — an
 * authorization store outage included — only leaves the gate closed. A no-op
 * when no request opened a gate (perf-tuning off).
 */
async function openTimingGateForAdmin(ctx: PluginContext, headers: Headers): Promise<void> {
    const service = <T>(name: string): T | undefined => {
        try { return ctx.getService<T>(name); } catch { return undefined; }
    };
    try {
        const context = await resolveRequestExecutionContext({
            headers,
            ql: service<IDataEngine>('objectql'),
            authService: service<RequestAuthService>('auth'),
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
        if (context && isPerfDisclosurePrincipal(context)) allowPerfDisclosure();
    } catch {
        // The gate stays closed; the payload is served unchanged.
    }
}

/**
 * The `env-registry` slot's hostname resolvers — see the call site for both
 * spellings. Async by contract: the consumer awaits the result, and declaring
 * it `unknown` would only have moved the erasure one line down.
 */
interface EnvRegistrySurface {
    resolveByHostname?(hostname: string): Promise<any>;
    resolveHostname?(hostname: string): Promise<any>;
}

/** The settings namespace three `branding` fields read (#24766). */
const BRANDING_SETTINGS_NAMESPACE = 'branding';

/** Which `branding` settings key each served field reads (#24766, ruling B′). */
const BRANDING_SETTINGS_KEYS = {
    productName: 'workspace_name',
    logoUrl: 'logo_url',
    brandColor: 'accent_color',
} as const;

type SettingsBrandedField = keyof typeof BRANDING_SETTINGS_KEYS;

/** The served fields a saved Branding setting supplied, each only when one was set. */
type SavedBranding = Partial<Record<SettingsBrandedField, string>>;

/**
 * The marketplace HTTP namespace, and the one sub-path inside it that is NOT
 * a browse surface.
 *
 * These literals are deliberately NOT imported from `marketplace-proxy-plugin`
 * / `marketplace-install-local-plugin` — the derivations must also see a
 * surface this package never mounted (see {@link hasMarketplaceBrowseMount}),
 * so keying them on a provider module would narrow them back to one provider.
 * The coupling to each plugin's own spelling is instead pinned by test: both
 * positive directions mount the REAL plugin onto the same app rather than
 * hand-spelling its route, so a change to either prefix fails there rather
 * than silently flipping a flag to `false`.
 *
 * `MARKETPLACE_INSTALL_LOCAL_PREFIX` is the **one** definition of "what
 * install-local is", read in opposite directions by the two predicates below:
 * negatively by browse (#8356 excludes it) and positively by install-local
 * (#8388 requires it). That single constant is the part that genuinely has to
 * be shared — it is what makes it impossible for the two flags to both claim,
 * or both disown, the same route if the prefix ever moves.
 */
const MARKETPLACE_API_PREFIX = '/api/v1/marketplace';
const MARKETPLACE_INSTALL_LOCAL_PREFIX = `${MARKETPLACE_API_PREFIX}/install-local`;

/**
 * Does this registered route pattern mount a marketplace BROWSE surface?
 *
 * `/api/v1/marketplace/install-local` is excluded on purpose. It is the
 * offline install half, mounted precisely on the runtimes that have no
 * catalog, and counting it as browse would recreate this bug's mirror image:
 * #8343's cloud-less deployment reporting a capability whose route 404s.
 * Patterns outside the namespace (`/api/v1/*` middleware, an SPA `/*`
 * catch-all) are not evidence of anything and never match.
 */
function isMarketplaceBrowsePattern(pattern: string): boolean {
    if (pattern.startsWith(MARKETPLACE_INSTALL_LOCAL_PREFIX)) return false;
    if (!pattern.startsWith(MARKETPLACE_API_PREFIX)) return false;
    // `/api/v1/marketplaceish/...` is somebody else's namespace.
    const rest = pattern.slice(MARKETPLACE_API_PREFIX.length);
    return rest === '' || rest.startsWith('/');
}

/**
 * Is a marketplace browse surface actually mounted on the app serving this
 * response? (#8356)
 *
 * ## Why the raw app's route table, and not any of the alternatives
 *
 * Measured on `main`, not assumed — the card proposed reading a kernel
 * registration and there is none:
 *
 *  - **`MarketplaceProxyPlugin` registers no service.** Its `init` says so in
 *    as many words ("No services registered — pure HTTP wiring during
 *    `start()`"); it announces itself only by mounting
 *    `${MARKETPLACE_API_PREFIX}/*` on the raw app. So there is nothing on the
 *    kernel to look up, and adding a registration purely to read it back
 *    would be a mechanism invented for its own observation rather than a fix.
 *  - **`IHttpServer.getMountedRoutes()` / `resolveMountedRoute()` cannot see
 *    it.** Both are scoped to routes registered through the adapter's own
 *    verb methods — "routes an adapter mounts on its framework-native handle
 *    behind `getRawApp` are outside this table by construction" (the contract's
 *    own words, `packages/spec/src/contracts/http-server.ts`), and
 *    `resolveMountedRoute` filters the live router's verdict back through that
 *    same ledger. The proxy mounts through `getRawApp()`, so the adapter
 *    ledger reports nothing for it.
 *  - **A proxy-specific signal would under-report.** The ObjectOS Cloud
 *    control plane serves `/api/v1/marketplace/packages*` NATIVELY (its own
 *    route module), with no proxy anywhere; the flag's documented meaning in
 *    that distribution is already "`/api/v1/marketplace/*` is reachable
 *    (proxy or native)". Reading the route table is what makes one derivation
 *    true for both.
 *
 * The raw app's route ledger is the union of everything registered on it —
 * adapter verb methods and framework-native `getRawApp()` mounts alike — so it
 * answers exactly the question the flag claims to answer. Read per request:
 * plugin `start()` order across `kernel:ready` hooks is not guaranteed, and by
 * request time every hook has run.
 *
 * ## When it cannot be observed
 *
 * An adapter whose raw app exposes no route ledger returns `false` — do not
 * claim a capability you could not verify; claiming it unverified is the
 * defect. A host on such an adapter that KNOWS browse is live states it
 * through the `resolveFeatures` seam, which still merges over this base.
 */
function hasMarketplaceBrowseMount(rawApp: unknown): boolean {
    return someRoutePattern(rawApp, isMarketplaceBrowsePattern);
}

/**
 * Does this registered route pattern mount the offline INSTALL-LOCAL surface?
 * (#8388)
 *
 * Sibling of {@link isMarketplaceBrowsePattern}, not a reuse of it: browse
 * subtracts these paths by design, so no single predicate can answer both
 * questions. What the two share is the prefix constant, so "what counts as
 * install-local" has one definition rather than two that can drift apart.
 *
 * `MarketplaceInstallLocalPlugin` mounts the bare prefix plus `/:manifestId`
 * sub-paths, so a segment boundary — not a bare `startsWith` — decides
 * membership: `…/install-local` and `…/install-local/anything` count,
 * `…/install-locality` does not. That is deliberately one notch stricter than
 * browse's exclusion, which subtracts every `startsWith` match. The asymmetry
 * is in the safe direction for both keys: a near-miss spelling is claimed by
 * neither flag, which is under-reporting, and under-reporting is the failure
 * mode this whole family of fixes chose over the alternative. Tightening
 * browse's exclusion to match would be a behaviour change to #8356's key and
 * is not this card's to make.
 */
function isMarketplaceInstallLocalPattern(pattern: string): boolean {
    if (!pattern.startsWith(MARKETPLACE_INSTALL_LOCAL_PREFIX)) return false;
    const rest = pattern.slice(MARKETPLACE_INSTALL_LOCAL_PREFIX.length);
    return rest === '' || rest.startsWith('/');
}

/**
 * Is an install-local surface actually mounted on the app serving this
 * response? (#8388)
 *
 * Every word of {@link hasMarketplaceBrowseMount}'s reasoning about *why the
 * raw app's route table* applies here too, and one of them applies harder:
 * `MarketplaceInstallLocalPlugin` also registers no service to look up — it
 * announces itself only by mounting its routes on the raw app — so the route
 * ledger is again the only place the question has an answer. Read per request
 * for the same reason: `kernel:ready` hook order is not guaranteed, and by
 * request time every hook has run.
 *
 * Unobservable adapter ⇒ `false`, same as browse: do not claim a capability
 * you could not verify. That is not a regression against the old constructor
 * flag — claiming it unverified IS #8343's measured defect. A host that knows
 * better says so through `resolveFeatures`.
 */
function hasMarketplaceInstallLocalMount(rawApp: unknown): boolean {
    return someRoutePattern(rawApp, isMarketplaceInstallLocalPattern);
}

/**
 * The route-ledger read both derivations share.
 *
 * This — not the predicates — is the genuinely common mechanism: locate the
 * raw app's `routes` ledger, refuse to answer when there is none, and test
 * every registered pattern. The predicates stay separate because they answer
 * different questions about the same ledger.
 */
function someRoutePattern(rawApp: unknown, matches: (pattern: string) => boolean): boolean {
    const routes = (rawApp as { routes?: unknown } | null | undefined)?.routes;
    if (!Array.isArray(routes)) return false;
    return routes.some((route) => {
        const pattern = (route as { path?: unknown } | null | undefined)?.path;
        return typeof pattern === 'string' && matches(pattern);
    });
}

/**
 * The kernel service the settings plugin registers its deployment-notice door
 * under when it mounts the settings routes with one (`@objectstack/service-settings`
 * `DEPLOYMENT_NOTICE_SERVICE`). Spelled here rather than imported, as the
 * marketplace prefixes above are: this package does not depend on the settings
 * one. The coupling is pinned by test, which mounts the REAL settings plugin.
 */
const DEPLOYMENT_NOTICE_SERVICE = 'settings.deployment-notice';

/**
 * Does this host serve the deployment notice (`GET /api/settings/deployment/notice`)?
 *
 * Observed, never declared, and read per request: the settings plugin
 * registers its door when it mounts the routes at `kernel:ready`. A host that
 * mounts the settings routes itself, with no door, answers that route `503`,
 * and its route table is the same as a host that serves it, so the route
 * table cannot answer this; the door's registration can. The Console asks the
 * notice only where this is true (an older runtime that serves no key keeps
 * asking, as it always has).
 */
function hasDeploymentNoticeDoor(ctx: PluginContext): boolean {
    try {
        return ctx.getService<unknown>(DEPLOYMENT_NOTICE_SERVICE) != null;
    } catch {
        return false;
    }
}


/**
 * Did this deployment declare that it has no control plane? (#10805)
 *
 * BOTH doors are asked, and the env one is not redundant: the CLI hands
 * `controlPlaneUrl: ''` to this plugin on its cloud-connected arm AND on its
 * air-gapped arm (`Serve.RUNTIME_CONFIG_OPTIONS`, measured on `main`), so on
 * the product path the constructor argument carries no posture information at
 * all and only `OS_CLOUD_URL` does. A host that instead spells the decline in
 * its own argument is caught by the first call.
 *
 * The correspondence with the CLI's own arm selection is exact rather than
 * approximate, which is what makes this a sound posture read:
 * `resolveCloudUrl()` maps an unset env var to the PUBLIC default (truthy), so
 * the offline arm is taken if and only if `OS_CLOUD_URL` is one of the decline
 * spellings — the same condition this asks about.
 *
 * ⛔ A module-level function and NOT a static method, which it was for one
 * commit. Referencing the class from inside its own body makes esbuild rename
 * it (`class _RuntimeConfigPlugin { … }; RuntimeConfigPlugin = _…`), and
 * `RuntimeConfigPlugin.name` is load-bearing in the BUILT artifact: the CLI's
 * host-precedence detection reads `p?.constructor?.name` against
 * `Serve.RUNTIME_CONFIG_IDENTITIES`, so the rename silently stops recognising
 * a host's own mount. Caught by that drift pin, not by review.
 */
function declinesControlPlane(explicit: string | undefined): boolean {
    return isControlPlaneDeclined(explicit) || isControlPlaneDeclined();
}

/**
 * Product lifecycle stage — drives the Console's top-bar preview/beta chip
 * (#9252).
 *
 * A CLOSED set, not free text, because the consumer BRANCHES on the value:
 * `PreviewBadge` renders "Preview" for `preview`, "Beta" for `beta`, and
 * nothing at all for `ga`. This union is the server-side mirror of the
 * `PlatformStage` union in objectui's `app-shell/src/runtime-config.ts`; the
 * two are pinned together by the operator-facing documentation in its README
 * rather than by an import, since neither repo depends on the other here.
 *
 * There is deliberately no `'preview'` default on this side — see
 * {@link RuntimeConfigPluginConfig.stage}.
 */
export type PlatformStage = 'preview' | 'beta' | 'ga';

/** The accepted spellings, in the order the diagnostic lists them. */
const PLATFORM_STAGES: readonly PlatformStage[] = ['preview', 'beta', 'ga'];

/**
 * Narrow an operator-supplied string to the closed stage set.
 *
 * Exact match against the trimmed value — no case folding, no synonyms. A
 * near-miss (`GA`, `general-availability`) is REFUSED and reported, not
 * guessed: silently coercing it would fossilize a second spelling of a
 * documented key, and this file's whole subject is a knob that appeared to work
 * while doing nothing.
 */
function asPlatformStage(value: string | undefined): PlatformStage | undefined {
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    return (PLATFORM_STAGES as readonly string[]).includes(trimmed)
        ? (trimmed as PlatformStage)
        : undefined;
}

/**
 * Is this host-supplied upgrade entry an ABSOLUTE http(s) URL? (#14514)
 *
 * The parse decides only whether the value is forwarded at all; the value
 * itself is served verbatim, never re-serialised, so what the host declared
 * is byte-for-byte what the Console opens. Anything the WHATWG parser cannot
 * resolve without a base (a relative path, a bare host) and any scheme other
 * than http(s) — this string is rendered as a link in every browser that
 * loads the Console — is refused.
 */
function isAbsoluteHttpUrl(value: string): boolean {
    let parsed: URL;
    try { parsed = new URL(value); } catch { return false; }
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

/**
 * Feature-flag overrides a host's distribution policy can derive per request.
 *
 * Open-ended on purpose: the framework's own flags (`aiStudio`,
 * `autoPublishAiBuilds`) are named, but a distribution may return **any**
 * additional boolean keys (commercial tiering, white-label toggles, …) and
 * they pass through to the SPA untouched. The framework does not enumerate
 * the distribution's feature catalog.
 */
export interface RuntimeFeatureOverrides {
    /** Whether the SPA should surface AI-driven metadata authoring. */
    aiStudio?: boolean;
    /** Whether AI-built apps auto-publish in the author's own environment. */
    autoPublishAiBuilds?: boolean;
    /** Distribution-specific flags pass through opaquely (e.g. customDomain, sso). */
    [feature: string]: boolean | undefined;
}

/** @deprecated billing-vocab name; use {@link RuntimeFeatureOverrides}. */
export type RuntimeConfigPlanFeatures = RuntimeFeatureOverrides;

export interface RuntimeConfigPluginConfig {
    /**
     * Upstream cloud base URL. Falls back to `resolveCloudUrl()` (reads
     * `OS_CLOUD_URL` / built-in default) when omitted. Pass an explicit
     * empty string to keep marketplace and install requests on this origin:
     * the constructor serves `cloudUrl: ''` without calling the resolver, and
     * that is all `''` says. The runtime may serve the catalog itself or
     * proxy a control plane it does not name — the CLI's cloud-connected
     * `os serve` passes `''` while its marketplace proxy forwards to the
     * control plane `resolveCloudUrl()` answers (objectui#11726) — so read
     * `''` neither as "this runtime is the cloud" nor as "there is no
     * upstream". A runtime with no control plane says so with a decline
     * spelling (`'off'` / `'none'` / `'local'` / `'disabled'`), here or in
     * `OS_CLOUD_URL`.
     */
    controlPlaneUrl?: string;
    /**
     * Absolute URL of the control plane's upgrade / billing entry, served
     * verbatim as the top-level `upgradeUrl` key beside `cloudUrl` (#14514).
     *
     * The tenant Console offers an "upgrade" exit when the AI quota guardrail
     * refuses a turn. It used to compose the target from `cloudUrl` plus a
     * guessed console mount, app slug and route — three facts that belong to
     * whoever deploys the control plane — and missed all three (a 404 on the
     * control plane's API router). The destination is therefore declared here
     * by the host that owns it, and the Console renders the link only when
     * the key is present.
     *
     * ⛔ Default **absent**: unset serves no `upgradeUrl` key at all, never an
     * empty string or a guessed default. A vanilla `objectstack dev`, a
     * self-hosted box and an air-gapped deployment have no billing page, and
     * the Console already reads "no key" as "no link". Empty / whitespace-only
     * reads as unset (absent, silent).
     *
     * ⛔ Must be ABSOLUTE (`http:` / `https:`). A relative path such as
     * `/settings/billing` is refused and named at mount time, never forwarded:
     * the Console opens this URL from the TENANT origin, where a relative path
     * would resolve against the tenant runtime and recreate exactly the
     * guessed-path 404 this key exists to remove.
     *
     * Host option only — no env var. The value belongs to the distribution
     * whose control plane serves the page; the cloud subclass fills it.
     */
    upgradeUrl?: string;
    /**
     * Absolute URL of the control plane's console home page, served verbatim
     * as the top-level `cloudHomeUrl` key beside `cloudUrl` and `upgradeUrl`
     * (#34622).
     *
     * The tenant Console's marketplace offers an "Open on Cloud" exit when it
     * cannot list the caller's cloud environments. Without this key it opens
     * `cloudUrl` itself — the control plane's origin, whose landing may route
     * a signed-in user straight back into the environment they came from. The
     * page that IS the control plane's console home belongs to whoever deploys
     * it, so it is declared here by that host, exactly as `upgradeUrl` is
     * (maintainer ruling cloud#1850, option A's shape), and the Console opens
     * it when the key is present.
     *
     * ⛔ Default **absent**: unset serves no `cloudHomeUrl` key at all, never an
     * empty string or a guessed default. A vanilla `objectstack dev`, a
     * self-hosted box and an air-gapped deployment have no control-plane
     * console, and the Console reads "no key" as "keep today's link".
     * Empty / whitespace-only reads as unset (absent, silent).
     *
     * ⛔ Must be ABSOLUTE (`http:` / `https:`). A relative path such as
     * `/_console` is refused and named at mount time, never forwarded: the
     * Console opens this URL from the TENANT origin, where a relative path
     * would resolve against the tenant runtime instead of the control plane.
     *
     * Host option only — no env var. The value belongs to the distribution
     * whose control plane serves the page; the cloud subclass fills it.
     */
    cloudHomeUrl?: string;
    /**
     * CEILING for the `features.installLocal` flag — no longer its source
     * (#8388).
     *
     * The flag is derived from whether an install-local surface is really
     * mounted on the app serving the response. This option can only lower that
     * answer:
     *
     *   - omitted or `true` — report what is mounted (the default, and what
     *     every host passing `installLocal: true` today already meant);
     *   - `false` — report `false` even where the plugin IS mounted, for a
     *     host that wants the affordance hidden.
     *
     * It deliberately cannot raise the answer: `true` on a runtime with no
     * install-local route is #8343's measured defect (a capability whose route
     * 404s), and re-admitting it here would make the derivation inert on the
     * CLI's own path, which passes `installLocal: true` unconditionally. A host
     * whose adapter exposes no route table, but which knows install-local is
     * live, declares it through {@link resolveFeatures} — that hook still
     * merges over this base, exactly as it does for `marketplace`.
     */
    installLocal?: boolean;
    /**
     * Override the `features.aiStudio` flag — whether the SPA should surface
     * AI-driven metadata authoring ("online development") affordances.
     * Default: true (the actual authoring capability is still gated
     * server-side; set false to force-hide the authoring UI).
     */
    aiStudio?: boolean;
    /**
     * Report this runtime as a single-environment deployment (CLI
     * `objectstack dev` / `os serve`). Defaults to `false` for
     * multi-tenant deployments.
     */
    singleEnvironment?: boolean;
    /**
     * Product name shown in browser title, splash screen, and other
     * client chrome. Operators can override per-deployment (white-label,
     * regional rebrands). Falls back to `OS_PRODUCT_NAME` env var, then
     * to the default `'ObjectOS'`. A saved `branding.workspace_name`
     * setting outranks all three, read per request (#24766).
     */
    productName?: string;
    /** Short product name (PWA shortName, compact spots). Defaults to productName. */
    productShortName?: string;
    /**
     * Product lifecycle stage driving the Console's preview/beta chip (#9252).
     * Falls back to the `OS_PRODUCT_STAGE` env var; set `'ga'` to hide the
     * badge. Both spellings are the ones objectui's app-shell README already
     * documents to operators.
     *
     * ⛔ Unset means **unset**: the response then carries no `stage` key at all,
     * rather than an empty string or a default invented here. The Console
     * already owns the documented default (`'preview'` until a server says
     * otherwise), so guessing one on this side would be this card's own defect
     * pointing the other way — a consumer misreading a missing thing, except
     * the server would be the one asserting it.
     *
     * An unrecognised value (env typo, or a JS host outside this type) is
     * refused and warned about at mount time — never forwarded.
     */
    stage?: PlatformStage;
    /**
     * Absolute or relative URL for the product logo. Falls back to OS_LOGO_URL env var.
     * A saved `branding.logo_url` setting outranks both, read per request (#24766),
     * and so does an answer from {@link resolveDefaultLogoUrl}.
     */
    logoUrl?: string;
    /**
     * The default logo for ONE request, for a host whose single plugin serves
     * many environments and so cannot name their logos in `logoUrl` (#41467).
     *
     * Asked on each request that has no Branding logo to serve; its answer
     * outranks `logoUrl` and `OS_LOGO_URL`. `undefined` (or an empty string)
     * means "no logo for this request" and falls through to them, unlogged.
     *
     * ⛔ Only an absolute `https:` URL is served. Anything else (a relative
     * path, `http:`, `data:`, `javascript:`) is refused and a throw is caught:
     * the deployment's own logo is served, and each of the two is logged once
     * per process.
     *
     * ⛔ The route is ANONYMOUS and the answer reaches the sign-in page and
     * link previews: answer only a logo anyone may see. Every console load
     * waits for it, so a host that looks the logo up remotely caches it and
     * bounds the wait.
     */
    resolveDefaultLogoUrl?: DefaultLogoUrlResolver;
    /**
     * The services ONE request's saved Branding is read from, for a host whose
     * single plugin serves many environments, each saving its Branding on a
     * kernel of its own (#43846): that environment's `settings` service, and
     * as `logoDoor` its `settings.branding-logo-door` service. Without
     * `logoDoor` an uploaded logo is served as saved, a storage path no
     * signed-out visitor can open.
     *
     * Omitted, both come from the kernel this plugin is mounted on.
     *
     * Asked once per request. `undefined`, an answer without `settings`, and a
     * throw all mean "nothing saved for this request": the deployment's
     * branding is served ({@link resolveDefaultLogoUrl} included). ⛔ The
     * mounting kernel's own settings are then never read. A throw and a failed
     * settings read are each logged once per process.
     *
     * ⛔ The route is ANONYMOUS: answer only the environment the request's
     * hostname names. Every console load waits for the answer, so a host that
     * would have to start an environment to answer returns `undefined` or
     * bounds the wait.
     */
    resolveBrandingServices?: BrandingServicesResolver;
    /** Absolute or relative URL for the favicon. Falls back to OS_FAVICON_URL env var. */
    faviconUrl?: string;
    /**
     * Primary brand hex color (e.g. '#2563EB'). Falls back to OS_BRAND_COLOR env var.
     * A saved `branding.accent_color` setting outranks both, read per request (#24766).
     */
    brandColor?: string;
    /** PWA manifest description. Falls back to OS_PWA_DESCRIPTION env var. Default: "<productName> — runtime console". */
    pwaDescription?: string;
    /** PWA theme color hex. Falls back to OS_PWA_THEME_COLOR env var. Default: brandColor or '#2563eb'. */
    pwaThemeColor?: string;
    /**
     * The Console's client error-reporting sink and the closed set of knobs
     * that travel with it (#12681). Each field falls back to its own env var:
     * `OS_TELEMETRY_CLIENT_ERROR_REPORTING_DSN` and siblings.
     *
     * ⛔ Default **absent**, on every posture. A deployment that says nothing
     * sends nothing, and the operator who has never heard of Sentry needs no
     * configuration to be safe.
     *
     * **Presence of the `dsn` IS the grant** — there is no separate permission
     * boolean (the #10805 one was removed by this card, not paralleled). A
     * runtime that serves a DSN is asking for reports; a runtime that serves
     * none is not.
     *
     * Precedence is **per field**, matching every branding key above: an
     * explicit value here wins, the env var fills the rest. Whole-object
     * replacement was rejected — a host passing only `sendDefaultPii` would
     * silently discard the operator's `..._DSN`, which is the class of quiet
     * two-knob failure this card exists to delete.
     *
     * ⛔ Nothing is served on a runtime that declared its control plane off
     * (`OS_CLOUD_URL=off` / `none` / `local` / `disabled`). That declaration
     * IS a runtime declining outbound calls, and a declining runtime wins.
     * Refused loudly at mount time, never silently.
     *
     * ⛔ A malformed DSN is refused, never coerced — see
     * `telemetry-posture.ts` for what "malformed" means and why a bad sample
     * rate only takes down itself while a bad DSN takes down the block.
     */
    clientErrorReporting?: {
        dsn?: string;
        sendDefaultPii?: boolean;
        environment?: string;
        tracesSampleRate?: number;
        replaysOnErrorSampleRate?: number;
    };
    /**
     * Distribution feature-policy hook (open-core seam — cloud ADR-0012).
     * Called with `undefined` for the static default (no environment resolved
     * / no token known) and with an opaque environment token (the cloud
     * distribution passes the plan string) once hostname resolution provides
     * one. Returned flags are merged verbatim into `features` — arbitrary keys
     * pass through. Omitted keys keep the static config defaults; when the hook
     * itself is omitted, flags are purely config-driven. The framework does NOT
     * know the distribution's feature catalog or pricing.
     */
    resolveFeatures?: (token: string | undefined) => RuntimeFeatureOverrides;
    /**
     * @deprecated billing-vocab name; use {@link resolveFeatures}. Still
     * honoured when `resolveFeatures` is absent so existing hosts keep working.
     */
    resolvePlanFeatures?: (plan: string | undefined) => RuntimeFeatureOverrides;
}

export class RuntimeConfigPlugin implements Plugin {
    readonly name = 'com.objectstack.runtime.runtime-config';
    readonly version = '1.0.0';

    private readonly cloudUrl: string;
    /**
     * `false` only when the host explicitly opted out — see the config option.
     * Named for what it now is (a bound on the derived answer) rather than for
     * the answer itself, so a future edit cannot mistake it for the source.
     */
    private readonly installLocalCeiling: boolean;
    private readonly aiStudio: boolean;
    private readonly singleEnvironment: boolean;
    /**
     * The deployment's product name — host option, `OS_PRODUCT_NAME`, then
     * `'ObjectOS'`. Served when no Branding setting names one (#24766).
     */
    private readonly productName: string;
    /**
     * The configured short name (host option or `OS_PRODUCT_SHORT_NAME`), or
     * `undefined` to derive it from the product name actually served.
     */
    private readonly configuredShortName: string | undefined;
    /** Resolved stage, or `undefined` for "send no key" (unset or refused). */
    private readonly stage: PlatformStage | undefined;
    /**
     * The rejected spelling, kept only so `start()` can name it once. Holding
     * it — rather than warning from the constructor — is what the route-ledger
     * diagnostic below already does: the constructor has no logger, and a
     * silently dropped operator knob is exactly the thing that must not be
     * invisible from the SPA end.
     */
    private readonly refusedStage: string | undefined;
    /** The declared upgrade entry, or `undefined` for "send no key" (unset or refused). */
    private readonly upgradeUrl: string | undefined;
    /** The refused spelling, kept so `start()` can name it once — same reason as `refusedStage`. */
    private readonly refusedUpgradeUrl: string | undefined;
    /** The declared console home page, or `undefined` for "send no key" (unset or refused). */
    private readonly cloudHomeUrl: string | undefined;
    /** The refused spelling, kept so `start()` can name it once — same reason as `refusedStage`. */
    private readonly refusedCloudHomeUrl: string | undefined;
    /**
     * The deployment's default map style (`OS_CONSOLE_MAP_STYLE_URL`), or
     * `undefined` for "send no key". Read in `start()`, which refuses a bad
     * value: a throw from the constructor would be caught by a host's wiring
     * and turn into a missing door instead of a refused boot.
     */
    private mapStyleUrl: string | undefined;
    /** The deployment's logo (host option, then `OS_LOGO_URL`); a Branding setting outranks it. */
    private readonly logoUrl: string | undefined;
    /** The host's per-request logo, asked between the Branding setting and `logoUrl` (#41467). */
    private readonly defaultLogo: DefaultLogo | undefined;
    /** The host's per-request Branding services; `undefined` reads the mounting kernel's (#43846). */
    private readonly brandingServices: RequestBrandingServices | undefined;
    private readonly faviconUrl: string | undefined;
    /** The deployment's brand colour (host option, then `OS_BRAND_COLOR`); a Branding setting outranks it. */
    private readonly brandColor: string | undefined;
    /** Configured (host option or env), or `undefined` to derive from the served product name. */
    private readonly configuredPwaDescription: string | undefined;
    /** Configured (host option or env), or `undefined` to derive from the served brand colour. */
    private readonly configuredPwaThemeColor: string | undefined;
    /**
     * Whether the last Branding settings read failed and was reported — one
     * `warn` per run of failures, not one per request.
     */
    private reportedBrandingReadFailure = false;
    /**
     * The resolved sink served as `telemetry.errorReporting`, or `undefined`
     * for "serve no block" — unset, refused, or lowered by the posture.
     */
    private readonly clientErrorReporting: ClientErrorReportingConfig | undefined;
    /** Every knob the operator got wrong, kept so `start()` can name them once. */
    private readonly telemetryRefusals: readonly TelemetryRefusal[];
    /** The DSN (redacted) that the declined control plane took away, if any. */
    private readonly telemetryDsnRefusedByPosture: string | undefined;
    private readonly resolveFeatures?: (token: string | undefined) => RuntimeFeatureOverrides;

    constructor(config: RuntimeConfigPluginConfig = {}) {
        // An explicit empty string means "stay on this origin" — bypass the
        // resolver which would otherwise fall back to the default cloud URL.
        this.cloudUrl = config.controlPlaneUrl === ''
            ? ''
            : (resolveCloudUrl(config.controlPlaneUrl) ?? '');
        // `!== false`, not `!!` — an omitted option must not read as an opt-out
        // now that the flag is derived; only an explicit `false` lowers it.
        this.installLocalCeiling = config.installLocal !== false;
        this.aiStudio = config.aiStudio !== false; // default true (override-to-hide)
        this.singleEnvironment = !!config.singleEnvironment;
        // Prefer the plan-agnostic seam; fall back to the deprecated alias.
        this.resolveFeatures = config.resolveFeatures ?? config.resolvePlanFeatures;
        const envName = (typeof process !== 'undefined' ? process.env?.OS_PRODUCT_NAME : undefined)?.trim();
        const envShort = (typeof process !== 'undefined' ? process.env?.OS_PRODUCT_SHORT_NAME : undefined)?.trim();
        this.productName = (config.productName ?? envName ?? 'ObjectOS').trim() || 'ObjectOS';
        this.configuredShortName = config.productShortName ?? envShort;
        // Same precedence as every branding key above — the HOST's explicit
        // option wins, the env var is the operator's fallback — but resolved
        // through the closed set, so an unrecognised spelling from either door
        // becomes "no key" plus one diagnostic rather than an out-of-contract
        // value the Console would silently discard.
        const envStage = (typeof process !== 'undefined' ? process.env?.OS_PRODUCT_STAGE : undefined)?.trim();
        const requestedStage = config.stage ?? (envStage || undefined);
        this.stage = asPlatformStage(requestedStage);
        this.refusedStage = this.stage === undefined ? requestedStage : undefined;
        // Upgrade / billing entry (#14514). Empty reads as unset; anything
        // actually said that is not an absolute http(s) URL is refused and
        // named at mount, never forwarded. Verbatim on acceptance — the
        // original string, not the parser's re-serialisation.
        const requestedUpgradeUrl = typeof config.upgradeUrl === 'string' && config.upgradeUrl.trim() !== ''
            ? config.upgradeUrl
            : undefined;
        this.upgradeUrl = requestedUpgradeUrl !== undefined && isAbsoluteHttpUrl(requestedUpgradeUrl)
            ? requestedUpgradeUrl
            : undefined;
        this.refusedUpgradeUrl = requestedUpgradeUrl !== undefined && this.upgradeUrl === undefined
            ? requestedUpgradeUrl
            : undefined;
        // Control-plane console home page (#34622): the same contract as
        // `upgradeUrl` above — empty reads as unset, a value that is not an
        // absolute http(s) URL is refused and named at mount, an accepted one
        // is kept verbatim.
        const requestedCloudHomeUrl = typeof config.cloudHomeUrl === 'string' && config.cloudHomeUrl.trim() !== ''
            ? config.cloudHomeUrl
            : undefined;
        this.cloudHomeUrl = requestedCloudHomeUrl !== undefined && isAbsoluteHttpUrl(requestedCloudHomeUrl)
            ? requestedCloudHomeUrl
            : undefined;
        this.refusedCloudHomeUrl = requestedCloudHomeUrl !== undefined && this.cloudHomeUrl === undefined
            ? requestedCloudHomeUrl
            : undefined;
        const envLogoUrl = (typeof process !== 'undefined' ? process.env?.OS_LOGO_URL : undefined)?.trim();
        const envFaviconUrl = (typeof process !== 'undefined' ? process.env?.OS_FAVICON_URL : undefined)?.trim();
        const envBrandColor = (typeof process !== 'undefined' ? process.env?.OS_BRAND_COLOR : undefined)?.trim();
        const envPwaDescription = (typeof process !== 'undefined' ? process.env?.OS_PWA_DESCRIPTION : undefined)?.trim();
        const envPwaThemeColor = (typeof process !== 'undefined' ? process.env?.OS_PWA_THEME_COLOR : undefined)?.trim();
        this.logoUrl = config.logoUrl ?? envLogoUrl;
        this.defaultLogo = config.resolveDefaultLogoUrl ? new DefaultLogo(config.resolveDefaultLogoUrl) : undefined;
        this.brandingServices = config.resolveBrandingServices
            ? new RequestBrandingServices(config.resolveBrandingServices)
            : undefined;
        this.faviconUrl = config.faviconUrl ?? envFaviconUrl;
        this.brandColor = config.brandColor ?? envBrandColor;
        // The two derived defaults are computed per request (`brandingBlock`),
        // from the name and colour actually served (#24766).
        this.configuredPwaDescription = config.pwaDescription ?? envPwaDescription;
        this.configuredPwaThemeColor = config.pwaThemeColor ?? envPwaThemeColor;

        // Client error reporting (#12681). Same precedence as every branding
        // key above — the HOST's explicit option wins, the env var is the
        // operator's fallback — applied PER FIELD, and resolved through one
        // validating reader so a host option and an env var cannot be believed
        // on different terms. The BASE is "no block" rather than a default
        // value, and the posture can only take away.
        const env = (name: string): string | undefined =>
            typeof process !== 'undefined' ? process.env?.[name] : undefined;
        const telemetryConfig = config.clientErrorReporting;
        const reading = readClientErrorReportingConfig({
            dsn: telemetryConfig?.dsn ?? env(CLIENT_ERROR_REPORTING_DSN_ENV),
            sendDefaultPii: telemetryConfig?.sendDefaultPii ?? env(CLIENT_ERROR_REPORTING_PII_ENV),
            environment: telemetryConfig?.environment ?? env(CLIENT_ERROR_REPORTING_ENVIRONMENT_ENV),
            tracesSampleRate:
                telemetryConfig?.tracesSampleRate ?? env(CLIENT_ERROR_REPORTING_TRACES_RATE_ENV),
            replaysOnErrorSampleRate:
                telemetryConfig?.replaysOnErrorSampleRate ?? env(CLIENT_ERROR_REPORTING_REPLAY_RATE_ENV),
        });
        this.telemetryRefusals = reading.refusals;
        const declined = declinesControlPlane(config.controlPlaneUrl);
        this.clientErrorReporting = declined ? undefined : reading.config;
        // Only worth a diagnostic when something was actually taken away.
        this.telemetryDsnRefusedByPosture = declined && reading.config
            ? redactDsn(reading.config.dsn)
            : undefined;
    }

    init = async (_ctx: PluginContext): Promise<void> => {};

    start = async (ctx: PluginContext): Promise<void> => {
        // Before anything is mounted, so a refused value fails this plugin's
        // start and with it the boot (#26001).
        this.mapStyleUrl = readConsoleMapStyleUrl(typeof process !== 'undefined' ? process.env : {});
        ctx.hook('kernel:ready', async () => {
            // [#4251] Read canonical-first with a REAL per-name fallback:
            // `getService` THROWS for an empty slot, so a single try around
            // `canonical ?? alias` never reaches the alias — the shape the old
            // alias-first read had too, meaning its fallback never once fired.
            const readServer = (name: string): IHttpServer | undefined => {
                try { return ctx.getService<IHttpServer>(name); } catch { return undefined; }
            };
            // Canonical first — see marketplace-proxy-plugin.
            const httpServer = readServer('http.server') ?? readServer('http-server');
            if (!httpServer) {
                ctx.logger?.warn?.('[RuntimeConfigPlugin] http-server not available — runtime/config not mounted');
                return;
            }
            if (typeof httpServer.getRawApp !== 'function') {
                ctx.logger?.warn?.('[RuntimeConfigPlugin] http-server missing getRawApp() — runtime/config not mounted');
                return;
            }
            const rawApp = httpServer.getRawApp();

            // Diagnosable once at mount time rather than per request: an
            // adapter with no observable route ledger makes BOTH derived flags
            // report false for the whole process, and a silently downgraded
            // capability flag is hard to trace from the SPA end. See
            // hasMarketplaceBrowseMount() / hasMarketplaceInstallLocalMount().
            if (!Array.isArray((rawApp as { routes?: unknown } | null | undefined)?.routes)) {
                ctx.logger?.warn?.(
                    '[RuntimeConfigPlugin] raw app exposes no route table — features.marketplace and '
                    + 'features.installLocal will report false (a mounted browse or install-local surface cannot '
                    + 'be observed here). Declare them via resolveFeatures if this runtime does serve them.',
                );
            }

            // An operator who set OS_PRODUCT_STAGE (or a JS host that passed
            // `stage`) to something outside the closed set gets told here,
            // naming what was refused and what is accepted. `warn`, not
            // `error`: this is a FUNCTIONAL degradation — the badge visibly
            // stays up and the next person to look finds out — with nothing
            // claimed-persisted going missing behind it.
            if (this.refusedStage !== undefined) {
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] ignoring unrecognised product stage ${JSON.stringify(this.refusedStage)} `
                    + `(OS_PRODUCT_STAGE / the \`stage\` option) — branding.stage will be omitted and the Console `
                    + `keeps its default preview badge. Accepted values: ${PLATFORM_STAGES.join(', ')}.`,
                );
            }

            // A host that declared an upgrade entry the Console could not
            // safely open (#14514) — a relative path, or a non-http scheme.
            // Same shape as the stage refusal above: they meant to configure
            // something, it was refused rather than coerced, and the
            // consequence (no upgrade link rendered) must not be silent.
            if (this.refusedUpgradeUrl !== undefined) {
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] ignoring upgradeUrl ${JSON.stringify(this.refusedUpgradeUrl)} `
                    + `(the \`upgradeUrl\` option): it must be an absolute http(s) URL — the Console opens it `
                    + `from the tenant origin, so a relative path would resolve against the wrong host. `
                    + `No upgradeUrl key is served and the Console renders no upgrade link.`,
                );
            }

            // The same refusal for the control plane's console home page
            // (#34622): declared, refused rather than coerced, and named once.
            if (this.refusedCloudHomeUrl !== undefined) {
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] ignoring cloudHomeUrl ${JSON.stringify(this.refusedCloudHomeUrl)} `
                    + `(the \`cloudHomeUrl\` option): it must be an absolute http(s) URL — the Console opens it `
                    + `from the tenant origin, so a relative path would resolve against the wrong host. `
                    + `No cloudHomeUrl key is served and the Console's "Open on Cloud" link keeps its default target.`,
                );
            }

            // Telemetry knobs the operator got wrong (#12681). Same shape and
            // same reason as the stage refusal above: they meant to CONFIGURE
            // something, the value was not understood, and it was refused
            // rather than coerced. Every refusal lands on the safer value, so
            // this is `warn` — but it must not be silent, or the operator
            // reads a console with no error reporting and no explanation.
            //
            // One line per refusal, each naming the env var, what was said and
            // what is accepted, because an operator who mis-set two knobs has
            // two things to fix and hearing about one is how the second stays
            // hidden.
            for (const refusal of this.telemetryRefusals) {
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] ignoring unrecognised telemetry value `
                    + `${JSON.stringify(refusal.value)} (${refusal.env}) — ${refusal.consequence}. `
                    + `Accepted: ${refusal.accepted}.`,
                );
            }

            // A well-formed DSN overruled by the deployment's own declaration
            // (#12681). This is the copied-env-file shape cloud#1508 reported:
            // a hosted configuration landing on an air-gapped box. The DSN
            // loses — a runtime that declined outbound calls has declined this
            // one too — and `warn` rather than silence because the operator's
            // explicit configuration is the thing being refused.
            if (this.telemetryDsnRefusedByPosture !== undefined) {
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] refusing to serve the client error-reporting DSN `
                    + `${JSON.stringify(this.telemetryDsnRefusedByPosture)} `
                    + `(${CLIENT_ERROR_REPORTING_DSN_ENV} / the \`clientErrorReporting\` option): this runtime `
                    + `declared its control plane off via OS_CLOUD_URL, which disables every remote call. `
                    + `No telemetry.errorReporting block is served and the Console sends no error reports. `
                    + `Point OS_CLOUD_URL at a control plane if this deployment is not air-gapped.`,
                );
            }

            // A multi-tenant runtime serves many subdomains, each mapped to
            // one environment. Telling the SPA *which* environment it is
            // attached to (per-request) lets the App Marketplace skip the
            // env-picker dialog and install directly into "this" env — the
            // operator's domain already identifies it.
            //
            // Hostname → env is resolved by the same registry the per-env
            // kernel router uses (env-registry). Falls back to the static
            // payload when the host doesn't map to any env (e.g. a marketing
            // root or a CLI-served single-env runtime).
            // [#4251] `env-registry` has no written contract, so the two
            // hostname resolvers this reads are declared here rather than
            // erased. Both spellings are probed below because the slot has two
            // providers that disagree — declaring them is what makes that
            // disagreement visible instead of a pair of `?.` guesses.
            let envRegistry: EnvRegistrySurface | null = null;
            try { envRegistry = ctx.getService<EnvRegistrySurface>('env-registry') ?? null; }
            catch { /* not mounted (file/CLI mode) */ }

            // Merge the distribution's feature overrides over the static base.
            // Arbitrary keys returned by the host pass through verbatim — the
            // framework does not enumerate the distribution's feature catalog.
            const featuresFor = (
                token: string | undefined,
                base: Record<string, boolean>,
            ): Record<string, boolean> => {
                const derived = this.resolveFeatures?.(token);
                if (!derived) return { ...base };
                const out: Record<string, boolean> = { ...base };
                for (const [k, v] of Object.entries(derived)) {
                    if (typeof v === 'boolean') out[k] = v;
                }
                return out;
            };

            const handler = async (c: any) => {
                // [#27627] Open the per-request `Server-Timing` gate for an
                // admin, as every other door does once it has resolved its
                // caller. This route serves everyone anonymously and resolves
                // nobody, so without this an admin's `X-OS-Debug-Timing` was
                // the one request in the API that never got its timing. The
                // caller is resolved ONLY when that header is sent: an
                // ordinary load pays no session read, and the answer below
                // never depends on who asked.
                if (c.req.header('x-os-debug-timing')) await openTimingGateForAdmin(ctx, c.req.raw.headers);
                const rawHost = c.req.header('host') ?? '';
                const host = rawHost.split(':')[0].toLowerCase().trim();
                let defaultEnvironmentId: string | undefined;
                let defaultOrgId: string | undefined;
                let resolvedSingleEnv = this.singleEnvironment;
                // Static defaults: config-driven, optionally shaped by the
                // host's policy hook for the "no token known" case.
                let features = featuresFor(undefined, { aiStudio: this.aiStudio, autoPublishAiBuilds: false });
                // EnvironmentDriverRegistry exposes `resolveByHostname()`;
                // older code paths used `resolveHostname()` on the client.
                // Accept either so production runtimes don't silently no-op
                // and leave the SPA showing the env picker.
                const resolveFn: ((h: string) => Promise<any>) | null =
                    typeof envRegistry?.resolveByHostname === 'function'
                        ? envRegistry.resolveByHostname.bind(envRegistry)
                        : typeof envRegistry?.resolveHostname === 'function'
                            ? envRegistry.resolveHostname.bind(envRegistry)
                            : null;
                if (resolveFn && host) {
                    try {
                        const resolved = await resolveFn(host);
                        if (resolved?.environmentId) {
                            defaultEnvironmentId = String(resolved.environmentId);
                            const orgId = resolved.organizationId ?? resolved.organization_id;
                            if (orgId) defaultOrgId = String(orgId);
                            // Each subdomain is one environment from the
                            // operator's POV: surface as single-environment
                            // so the SPA hides multi-env affordances.
                            resolvedSingleEnv = true;
                            // Distribution-derived features — only an explicit
                            // non-empty token re-runs the policy hook.
                            if (typeof resolved.plan === 'string' && resolved.plan.trim() !== '') {
                                features = featuresFor(resolved.plan, features);
                            }
                        }
                    } catch {
                        // Resolver failures are non-fatal — fall through
                        // to the static payload so /runtime/config never
                        // 500s. Worst case the SPA shows its env picker.
                    }
                }
                // Read per request (#24766): a Branding save shows on the
                // next load, with no restart. The host's per-request logo is
                // asked only when no Branding logo is served (#41467).
                const savedBranding = await this.readSavedBranding(ctx, c);
                const defaultLogoUrl = savedBranding.logoUrl === undefined
                    ? await this.defaultLogo?.resolve(c, ctx.logger)
                    : undefined;
                return sendRevalidated(c, {
                    cloudUrl: this.cloudUrl,
                    // Declared by the host, never derived (#14514). Spread,
                    // not `upgradeUrl: this.upgradeUrl`, for the same reason
                    // as `branding.stage` below: the contract is asserted on
                    // KEY PRESENCE and the Console reads "no key" as "no
                    // link", so a present-and-undefined property must never
                    // reach a non-JSON consumer or a test.
                    ...(this.upgradeUrl !== undefined ? { upgradeUrl: this.upgradeUrl } : {}),
                    // Declared by the host, never derived (#34622); spread for
                    // the same key-presence reason.
                    ...(this.cloudHomeUrl !== undefined ? { cloudHomeUrl: this.cloudHomeUrl } : {}),
                    // The operator's default map style (#26001); spread for
                    // the same key-presence reason.
                    ...(this.mapStyleUrl !== undefined ? { mapStyleUrl: this.mapStyleUrl } : {}),
                    singleEnvironment: resolvedSingleEnv,
                    // Observed from the composition (#41119), never a host
                    // option: see `runtime-config-code-project.ts`.
                    codeProject: isCodeProjectDeployment(ctx),
                    defaultOrgId,
                    defaultEnvironmentId,
                    features: {
                        // Observed, not declared (#8388) — the constructor
                        // option survives only as a ceiling, so a host cannot
                        // announce an install route it never mounted (#8343's
                        // measured symptom) but can still opt out of one it
                        // did.
                        installLocal: this.installLocalCeiling && hasMarketplaceInstallLocalMount(rawApp),
                        // Observed, not declared (#8356) — re-read per request
                        // because it is a property of the app, not of this
                        // plugin's config. A host's resolveFeatures still
                        // merges over it, same as every other base flag.
                        marketplace: hasMarketplaceBrowseMount(rawApp),
                        // aiStudio + autoPublishAiBuilds + any distribution keys.
                        ...features,
                        // Observed from the composition, and after the host's
                        // keys so no policy hook can claim a notice the host
                        // does not serve, nor withhold one it does.
                        deploymentNotice: hasDeploymentNoticeDoor(ctx),
                    },
                    branding: this.brandingBlock(savedBranding, defaultLogoUrl),
                    // Its OWN namespace, deliberately not a member of
                    // `features` (#12681). That map is open-ended and a host's
                    // `resolveFeatures` hook merges arbitrary keys into it
                    // verbatim, so a distribution could hand out a telemetry
                    // sink from code whose subject is billing tiers. A
                    // security-bearing configuration has exactly one author.
                    // Pinned in runtime-config-telemetry.test.ts.
                    //
                    // The `telemetry` block itself is ALWAYS present, unlike
                    // `branding.stage` above; `errorReporting` inside it is
                    // present only when a DSN resolved. That pair is what one
                    // curl has to distinguish: `{"telemetry":{}}` is "this
                    // runtime knows the key and has no DSN", while no
                    // `telemetry` key at all is "this payload did not come
                    // from a runtime that knows it" (older ObjectStack, third
                    // party, 404, network error). Both deny; only one of them
                    // is something the operator can fix here.
                    telemetry: {
                        ...(this.clientErrorReporting !== undefined
                            ? { errorReporting: this.clientErrorReporting }
                            : {}),
                    } satisfies RuntimeTelemetryPosture,
                });
            };
            rawApp.get('/api/v1/runtime/config', handler);
            // Legacy alias for older Studio bundles.
            rawApp.get('/api/v1/studio/runtime-config', handler);
        });
    };

    /**
     * The served `branding` block: each settings-backed field from `saved` when
     * a Branding setting supplied it, else the deployment's own value (for the
     * logo, the host's per-request `defaultLogoUrl` first); the derived fields
     * follow what is served unless configured themselves.
     */
    private brandingBlock(saved: SavedBranding, defaultLogoUrl: string | undefined) {
        const productName = saved.productName ?? this.productName;
        const brandColor = saved.brandColor ?? this.brandColor;
        return {
            productName,
            productShortName: (this.configuredShortName ?? productName).trim() || productName,
            // Spread, not `stage: this.stage` — the sibling keys
            // below may serialize as `undefined` (JSON.stringify
            // drops them) but this one is asserted on by KEY
            // PRESENCE, so it must never exist as a
            // present-and-undefined property on the object handed
            // to a non-JSON consumer or a test.
            ...(this.stage !== undefined ? { stage: this.stage } : {}),
            logoUrl: saved.logoUrl ?? defaultLogoUrl ?? this.logoUrl,
            faviconUrl: this.faviconUrl,
            brandColor,
            pwaDescription: this.configuredPwaDescription ?? `${productName} — runtime console`,
            pwaThemeColor: this.configuredPwaThemeColor ?? brandColor ?? '#2563eb',
            // Which of the two served values a Branding setting supplied. A
            // public form draws only those, never the deployment's own name on
            // a customer's page (objectstack#44786).
            saved: { productName: saved.productName !== undefined, logoUrl: saved.logoUrl !== undefined },
        };
    }

    /**
     * The Branding settings somebody set, for this request (#24766).
     *
     * Read from the mounting kernel's services, or from those the host names
     * for this request (`resolveBrandingServices`, #43846).
     *
     * Empty — the deployment's branding is served — when there is no `settings`
     * service, when it does not list the `branding` namespace (it withholds it
     * under a walled posture, so nothing tenant-owned can reach this anonymous
     * door), when no key was set (`source: 'default'`: the manifest default is
     * the settings page's, never this door's), and when the read fails. Only
     * the keys the registered manifest declares are asked for: `getMany`
     * refuses a whole batch over one undeclared key.
     *
     * The read names no organization. Under `single` that resolves the one
     * organization's row; it is the read `plugin-auth` already makes for
     * `workspace_name`.
     */
    private async readSavedBranding(ctx: PluginContext, c?: any): Promise<SavedBranding> {
        // Asked once, before either service is used: both belong to one environment (#43846).
        const { settings, logoDoor } = this.brandingServices
            ? await this.brandingServices.resolve(c, ctx.logger)
            : hostBrandingServices(ctx);
        if (typeof settings?.listManifests !== 'function' || typeof settings.getMany !== 'function') return {};
        try {
            const manifest = settings.listManifests().find((m) => m?.namespace === BRANDING_SETTINGS_NAMESPACE);
            if (!manifest) return {};
            const declared = new Set((manifest.specifiers ?? []).map((s) => s?.key));
            const fields = (Object.keys(BRANDING_SETTINGS_KEYS) as SettingsBrandedField[])
                .filter((field) => declared.has(BRANDING_SETTINGS_KEYS[field]));
            if (fields.length === 0) return {};
            const resolved = await settings.getMany(
                BRANDING_SETTINGS_NAMESPACE,
                fields.map((field) => BRANDING_SETTINGS_KEYS[field]),
                {},
            );
            const saved: SavedBranding = {};
            for (const field of fields) {
                const entry = resolved?.[BRANDING_SETTINGS_KEYS[field]];
                if (!entry || entry.source === 'default') continue;
                const value = typeof entry.value === 'string' ? entry.value.trim() : '';
                if (value !== '') saved[field] = value;
            }
            // An uploaded logo is a private storage file no anonymous reader
            // may open: hand out the settings plugin's anonymous logo door
            // instead (`branding-logo-door.ts`, `@objectstack/service-settings`),
            // absolute at the origin this request addressed. The door serves a
            // stored file only when the person who saved the setting uploaded
            // it; for a value it does not serve (`null`) no logo is handed
            // out, so the deployment's own is. No door on this kernel: the
            // value is served as saved.
            if (saved.logoUrl !== undefined && c) {
                let origin: string | undefined;
                try {
                    const url = new URL(c.req.url);
                    const forwarded = String(c.req.header('x-forwarded-proto') ?? '').split(',')[0].trim().toLowerCase();
                    origin = `${forwarded === 'http' || forwarded === 'https' ? `${forwarded}:` : url.protocol}//${url.host}`;
                } catch { origin = undefined; }
                let address: string | null | undefined;
                if (origin && typeof logoDoor?.publicAddress === 'function') {
                    // A door that cannot answer hands out no stored logo.
                    try { address = await logoDoor.publicAddress(saved.logoUrl, origin); } catch { address = null; }
                }
                if (address === null) delete saved.logoUrl;
                else if (address !== undefined) saved.logoUrl = address;
            }
            this.reportedBrandingReadFailure = false;
            return saved;
        } catch (err: any) {
            // A functional degradation, so `warn`: the sign-in page shows the
            // deployment's branding, visibly, and nothing claimed-persisted is
            // lost. Once per run of failures — this door answers every page load
            // — or once per process where the host names the services.
            if (this.brandingServices) {
                this.brandingServices.reportReadFailure(err, ctx.logger);
            } else if (!this.reportedBrandingReadFailure) {
                this.reportedBrandingReadFailure = true;
                ctx.logger?.warn?.(
                    `[RuntimeConfigPlugin] could not read the Branding settings (${err?.message ?? err}) — `
                    + 'runtime/config serves the deployment branding (the host options, OS_PRODUCT_NAME / '
                    + 'OS_LOGO_URL / OS_BRAND_COLOR) until a read succeeds.',
                );
            }
            return {};
        }
    }
}
