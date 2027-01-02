/**
 * Marketplace REST helper.
 *
 * Thin fetch wrapper around the tenant runtime's marketplace proxy
 * (`/api/v1/marketplace/*`). The proxy forwards to the configured
 * cloud control plane (`OS_CLOUD_URL`) — only browse endpoints are
 * exposed. Install is performed against the cloud action endpoint
 * directly (via `installPackage()` below), which requires the user
 * to have a cloud session.
 *
 * See:
 *   cloud/packages/service-cloud/src/routes/marketplace.ts
 *   framework/packages/runtime/src/cloud/marketplace-proxy-plugin.ts
 */

import { getCloudBase } from '../../runtime-config.js';
import { forgetPackageListReads } from '../../views/studio-design/packages-io.js';
import { TokenStorage, createAuthenticatedFetch } from '@object-ui/auth';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
const API_BASE = `${SERVER_URL}/api/v1/marketplace`;

/**
 * The console's authenticated fetch — the stored bearer token beside the
 * session cookie — for the calls to THIS runtime's own server: the local
 * install ledger (`/marketplace/install-local*`), the same-origin
 * `/cloud-connection/*` routes, and the control plane's own install and
 * installed-state routes when this runtime IS the control plane. ⛔ Never for
 * a request to the cloud control plane's own origin (`getCloudBase()`), which
 * must not see this runtime's bearer; the browse calls keep
 * `credentials: 'omit'` in {@link call}.
 */
function serverFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/**
 * Attach the Bearer token to same-origin `/api/v1/cloud-connection/*` calls.
 *
 * objectui authenticates with a Bearer token (better-auth, stored in
 * localStorage by `@object-ui/auth` and normally injected by the app's
 * `createAuthenticatedFetch` wrapper). These marketplace routes use raw
 * `fetch()` and so bypass that wrapper — relying on `credentials: 'include'`
 * (the session cookie) alone is NOT enough on a tenant runtime: after
 * platform SSO the env's session cookie is not reliably presented, so the
 * cloud-connection route's `resolveEnvSession` finds no session and returns
 * 401 "Sign in to this environment." even though the user is signed in.
 * Injecting the Bearer (which the server's `getSession` accepts) fixes it.
 * `credentials: 'include'` is kept so the cookie still rides along when set.
 */
function withEnvAuth(headers: Record<string, string>): Record<string, string> {
  const token = TokenStorage.get();
  return token ? { ...headers, Authorization: `Bearer ${token}` } : headers;
}

/**
 * Read a code + human message out of a failed cloud response, whichever dialect
 * it arrived in.
 *
 * The routes behind this file (`service-cloud`) answer failures in two shapes,
 * and are mid-conversion from one to the other (cloud#944):
 *
 *   { success: false, error: '<message>' }              today, via `fail()`
 *   { success: false, error: { code, message } }        the declared envelope
 *
 * Seven call sites in this file each hand-rolled their own read of that, in
 * four different ways, and the spread was not harmless:
 *
 *   - two read `payload?.error` bare, with no nested fallback. Once the
 *     producer converts, those receive an OBJECT where the surrounding type
 *     declares `error?: string` — and an object handed to a toast as a React
 *     child crashes the page. That is objectstack#3913's exact symptom, which
 *     `interpretActionResponse` already exists to prevent on the actions route.
 *   - two read only the nested form, so against a server shipping TODAY they
 *     find nothing and degrade a real explanation into a bare status code.
 *
 * So this is not only preparation for the conversion — it fixes messages that
 * are already being swallowed. One function, so the next reader has one place
 * to look and the next route has nothing to hand-roll.
 *
 * The `typeof … === 'string'` guard is what makes it safe to hand the result
 * straight to a `string` field: an unexpected shape degrades to the code rather
 * than travelling onward as an object.
 */
export function readApiError(
  payload: any,
  res: { status: number; statusText: string },
): { code: string; message: string } {
  const code = payload?.error?.code ?? payload?.code ?? `HTTP_${res.status}`;
  const raw =
    payload?.error?.message   // the declared envelope
    ?? payload?.error         // `fail()`'s bare string
    ?? payload?.message       // a few routes put the text here
    ?? res.statusText;
  return { code: String(code), message: typeof raw === 'string' ? raw : String(code) };
}

/**
 * Per-locale overrides for translatable package fields. Mirrors
 * `PackageTranslation` from @objectstack/spec/cloud — duplicated here
 * to avoid pulling the spec package into the app-shell bundle.
 * See framework/packages/spec/src/cloud/package.zod.ts.
 */
export interface MarketplacePackageTranslation {
  displayName?: string;
  description?: string;
  readme?: string;
  tagline?: string;
  screenshotCaptions?: Record<string, string>;
}

export type MarketplacePackageTranslations = Record<string, MarketplacePackageTranslation>;

export interface MarketplacePackageSummary {
  id: string;
  manifest_id: string;
  display_name: string;
  description?: string | null;
  /**
   * The marketplace taxonomy (`@objectstack/spec/marketplace`), as the catalog
   * row's snake_case columns: `businessFunctions` (1–3, the first is primary),
   * `industries` (0–3), `solutionType` and `maturity`. Absent on a catalog
   * that does not serve the taxonomy yet, and then every facet hides.
   * `marketplaceTaxonomy.ts` reads them.
   */
  business_functions?: readonly MarketplaceBusinessFunction[] | null;
  industries?: readonly MarketplaceIndustry[] | null;
  solution_type?: MarketplaceSolutionType | null;
  maturity?: PackageMaturity | null;
  tags?: string | null;
  icon_url?: string | null;
  homepage_url?: string | null;
  license?: string | null;
  publisher?: string | null;
  is_starter?: boolean;
  created_at?: string;
  updated_at?: string;
  /**
   * Locale-keyed overrides for display_name / description / readme.
   * Optional on the wire: older control planes / older runtimes may not
   * project this column yet. UI should fall back to the base field.
   */
  translations?: MarketplacePackageTranslations | null;
  latest_version: MarketplacePackageVersion | null;
}

export interface MarketplacePackageDetail extends MarketplacePackageSummary {
  readme?: string | null;
}

/**
 * Structured permission grants a plugin requests (ADR-0025 §3.2).
 *
 * Owned by `@objectstack/spec/kernel` — the local copy was member-for-member
 * identical, which is exactly the copy that silently rots the day the spec adds
 * a grant kind (objectstack#4115).
 */
export type { PluginPermissions } from '@objectstack/spec/kernel';

/**
 * Trust / isolation tier a plugin runs under (ADR-0025 §3.6).
 *
 * Owned by `@objectstack/spec/kernel`'s `PluginRuntimeSchema`
 * (`z.enum(['node', 'sandbox', 'worker'])`) — the same reasoning as
 * `PluginPermissions` above, and the same defect one field over: this was
 * declared `string` here, i.e. looser than the contract the producer validates
 * against, and the looseness leaked a raw wire value onto the trust-tier badge
 * of the panel that grants code execution (objectui#3846).
 */
export type { PluginRuntime } from '@objectstack/spec/kernel';

import type { InstallMode, MetadataLock, PluginPermissions, PluginRuntime } from '@objectstack/spec/kernel';
import { INSTALL_MODES, isPlainRecord } from '@objectstack/spec/browser-safe';
import type {
  MarketplaceBusinessFunction,
  MarketplaceIndustry,
  MarketplaceSolutionType,
  PackageMaturity,
} from '@objectstack/spec/marketplace';
import type { ProtocolCheckSkipped } from './protocolCheckSkipped.js';

/** One address an installed app opens to callers who are not signed in, as the install door lists it (objectstack#43415). */
export interface OpenAddress {
  /** What answers at the address: an endpoint, or a public form, whose `path` is the page it is filled in on. */
  kind: 'endpoint' | 'form';
  method: string;
  path: string;
  /** The endpoint's or form's own name, and the package that ships it. */
  name: string;
  packageId: string;
  /** On the answer to an upgrade: the version it replaced had not opened this one. */
  new?: true;
}

/** The server's closed shape (`PlatformUnmet` in `@objectstack/metadata-core`). */
export interface PlatformUnmet {
  platformVersion: string;
  /** Each package of the app whose range is not met. */
  unmet: ReadonlyArray<{ packageId: string; requiredRange: string }>;
  /** The release to upgrade to; absent when no newer one would do. */
  minimumVersion?: string;
}

export interface MarketplacePackageVersion {
  id: string;
  version: string;
  status?: string;
  is_prerelease?: boolean;
  published_at?: string | null;
  // Human-authored "what changed in this version" notes (ADR-0010 version
  // lifecycle / UX#6). Distinct from the package-level description; shown per
  // version in the detail page's version history.
  release_notes?: string | null;
  listing_status?: string;
  reviewed_at?: string | null;

  // Plugin distribution disclosure (ADR-0025 PD4 §3.11). Present only for
  // code-bearing versions; the control plane exposes verification STATUS,
  // never the raw signatures.
  artifact_kind?: string;
  /** True when this version carries executable code (a `plugin` artifact). */
  contains_code?: boolean;
  /** Trust tier the plugin runs under — the spec's closed three-member enum. */
  runtime?: PluginRuntime;
  /** Dependency packaging: 'bundled' | 'manifest-deps'. */
  packaging?: string;
  /** Structured permission set the plugin asks the installer to grant. */
  permissions?: PluginPermissions | null;
  /** Compatibility ranges ({ platform, protocol }). */
  engines?: { platform?: string; protocol?: string } | null;
  /**
   * This server's verdict on those ranges: what its install door would answer,
   * with the refusal's code, and with the versions when the release is what does
   * not fit (`OS_PLATFORM_INCOMPATIBLE`). Absent when it did not judge the version (no range, or a server that serves no verdict),
   * which is never "fits". Of the range alone: the install door's dry run also
   * judges the content. The answer for one package carries it too, on each of
   * its versions (objectstack#47392). `packages/cloud-connection/src/marketplace-row-verdict.ts`
   * makes it.
   */
  protocol_check?:
    | { compatible: true }
    | { compatible: false; code: string; platformVersion?: string; requiredRange?: string; minimumVersion?: string };
  /** Whether the artifact carries a verified publisher signature. */
  signed?: boolean;
  /** Whether the marketplace counter-signed (reviewed + approved) this version. */
  platform_verified?: boolean;

  /**
   * The languages this version ships, measured by the control plane when the
   * version was published (never authored): the locales that carry text, the
   * default first, as the app declares them (`zh-CN`). `null` on a version
   * published before the measurement — "no language information", never
   * "English only". Absent on a catalog that does not serve it yet, and then
   * nothing is drawn. `MarketplaceLanguages.tsx` reads it.
   */
  supported_locales?: readonly string[] | null;
  /**
   * How much of the app each language translates, from the same measurement:
   * `coverage_percent` is `translated / expected_keys`, rounded to one decimal.
   * `null` and absent read as `supported_locales` does.
   */
  locale_coverage?: MarketplaceLocaleCoverage | null;
  /**
   * The existing objects this version extends (its `objectExtensions`),
   * measured by the control plane when the version was published, never
   * authored. `[]` = it extends nothing. `null` = not measured: "could not
   * read what this package extends", ⛔ never "extends nothing". Platform
   * (`sys_*`) targets come first. Absent on a catalog that does not serve it
   * yet; then the install surfaces read the served manifest instead
   * (`InstallPreview.objectExtensions`, `installPreview.ts`). `ObjectExtensionDisclosure`
   * draws it.
   */
  object_extensions?: readonly MarketplaceObjectExtension[] | null;
}

/** One object a version extends (`MarketplacePackageVersion.object_extensions`). */
export interface MarketplaceObjectExtension {
  /** The extended object's name (the extension's `extend`). */
  object: string;
  /** True for a platform (`sys_*`) object. */
  platform: boolean;
  /** Fields it adds or redeclares; a redeclared field replaces the owner's definition. */
  fields: readonly string[];
  /** Owner fields whose display it patches (`fieldPatches`). */
  field_patches: readonly string[];
  /** Validation rules it adds or replaces by name (`(unnamed)` for an unnamed rule). */
  validations: readonly string[];
  /** How many indexes it adds. */
  indexes: number;
  /** Whether it overrides the object's label, plural label or description. */
  relabels: boolean;
}

/** A version's measured translation coverage (`MarketplacePackageVersion.locale_coverage`). */
export interface MarketplaceLocaleCoverage {
  default_locale: string;
  expected_keys: number;
  locales: readonly { locale: string; translated: number; coverage_percent: number }[];
}

export interface MarketplaceListResponse {
  items: MarketplacePackageSummary[];
  total: number;
  limit: number;
  offset: number;
  /**
   * The catalog's facet counts under the current query. The console reads
   * only `languages` (`readLanguageCounts`, `MarketplaceFacetFilters.tsx`):
   * the taxonomy facets offer the spec's whole vocabulary instead. Absent on
   * a catalog that does not count, and on the runtime's public-snapshot path.
   */
  facets?: MarketplaceFacetCounts | null;
}

/**
 * One facet's counts as the catalog serves them: only values with a count
 * above zero, most listings first, then by value. Each facet's counts apply
 * every other filter and the search text, but not that facet's own selection.
 */
export type MarketplaceFacetCount = { value: string; count: number };

export interface MarketplaceFacetCounts {
  business_functions?: readonly MarketplaceFacetCount[];
  industries?: readonly MarketplaceFacetCount[];
  solution_types?: readonly MarketplaceFacetCount[];
  /** Counted on each listing's latest approved release's `supported_locales`. */
  languages?: readonly MarketplaceFacetCount[];
}

export interface MarketplaceDetailResponse {
  package: MarketplacePackageDetail;
  versions: MarketplacePackageVersion[];
}

/**
 * A browse request. A failure the server ANSWERED rejects with an `Error` that
 * carries the response's `status` and `code`; a request no server answered (a
 * network failure, a CORS refusal, an abort) rejects with whatever `fetch`
 * threw, which has no `status`. `MarketplacePage` tells the two apart by that
 * member, because only the second is a question of being online
 * (objectui#11688). Exported for the browse reads kept in their own modules
 * (`startScenarios.ts`), so every one of them reads a failure the same way.
 */
export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'omit',
    headers: { 'Accept': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  // Read once, as text. A hop in front of the control plane that is not an
  // ObjectStack route (an egress proxy, a gateway) refuses in `text/plain`,
  // the runtime's proxy forwards that body verbatim, and the text IS the
  // cause: "Host not in allowlist: cloud.objectos.ai". Parsing straight to
  // JSON threw it away and left the bare status text ("Forbidden") to show
  // (objectui#11688).
  const body = await res.text().catch(() => '');
  let payload: any = null;
  try { payload = body ? JSON.parse(body) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const { code, message } = readApiError(payload, res);
    const plainText =
      payload === null && (res.headers.get('content-type') ?? '').toLowerCase().startsWith('text/plain')
        ? body.trim()
        : '';
    const err = new Error(plainText || message);
    (err as any).code = code;
    (err as any).status = res.status;
    throw err;
  }
  // Cloud helpers return `{ success: true, data: ... }`; unwrap when present.
  return (payload?.data ?? payload) as T;
}

/**
 * One read of the catalog list: the search text, the taxonomy filters and the
 * page window, as `GET /api/v1/marketplace/packages` takes them.
 *
 * The filter keys are `MarketplaceSearchRequestSchema`'s
 * (`@objectstack/spec/marketplace`): `businessFunctions`, `industries` and
 * `solutionTypes` (plural, each a list) and `maturity` (one value). The server
 * applies them OR inside one facet and AND across them, before it pages.
 */
export interface MarketplaceListParams {
  q?: string;
  limit?: number;
  offset?: number;
  businessFunctions?: readonly MarketplaceBusinessFunction[];
  industries?: readonly MarketplaceIndustry[];
  solutionTypes?: readonly MarketplaceSolutionType[];
  /**
   * The languages facet: listings whose latest approved release ships any of
   * these locales, in the spelling the catalog's own counts serve them
   * (`facets.languages[].value`, e.g. `zh-CN`). Not a spec vocabulary: the
   * values are the catalog's, read off its answer.
   */
  languages?: readonly string[];
  maturity?: PackageMaturity;
}

/** The list-valued filters, each sent as one comma-joined parameter. */
const LIST_FILTERS = ['businessFunctions', 'industries', 'solutionTypes', 'languages'] as const;

/**
 * Read one page of the catalog. A list filter goes out as ONE comma-joined
 * parameter (`?businessFunctions=sales,marketing`), and a filter that selects
 * nothing is left out rather than sent empty: the door refuses an empty facet,
 * a repeated facet key and the retired `category` with 400 `VALIDATION_ERROR`,
 * and this read sends none of the three.
 */
export async function listMarketplacePackages(params: MarketplaceListParams = {}): Promise<MarketplaceListResponse> {
  const usp = new URLSearchParams();
  if (params.q) usp.set('q', params.q);
  for (const key of LIST_FILTERS) {
    const values = params[key];
    if (values && values.length > 0) usp.set(key, values.join(','));
  }
  if (params.maturity) usp.set('maturity', params.maturity);
  if (params.limit != null) usp.set('limit', String(params.limit));
  if (params.offset != null) usp.set('offset', String(params.offset));
  const qs = usp.toString();
  return call<MarketplaceListResponse>(`/packages${qs ? `?${qs}` : ''}`);
}

export async function getMarketplacePackage(id: string): Promise<MarketplaceDetailResponse> {
  return call<MarketplaceDetailResponse>(`/packages/${encodeURIComponent(id)}`);
}

/**
 * How a package is installed (ADR-0131 D6): `managed` registers it as code
 * that receives its upgrades; `unmanaged` copies its metadata once into the
 * environment as the environment's own, which follows no upgrade.
 *
 * The spec's `InstallMode`: the values install-local takes as `installMode`
 * (`POST /api/v1/marketplace/install-local`) and the hosted install takes as
 * `install_mode` ({@link installPackage}).
 */
export type LocalInstallMode = InstallMode;

/** Every install mode, in the spec's order, which the package page lists. */
const LOCAL_INSTALL_MODES: readonly LocalInstallMode[] = INSTALL_MODES;

/**
 * The install modes a package version's manifest declares: its `installModes`
 * key, read from the manifest install-local itself fetches and judges
 * (`GET /packages/:id/versions/:versionId/manifest`; install-local installs
 * `latest` when it is given no version, and so does the package page).
 *
 * The key is read where the door reads it: a compiled artifact nests its
 * manifest under `manifest:`, a flat package body carries it at the top.
 *
 * - `undefined` when the manifest declares no `installModes`. ⛔ Absence is
 *   not resolved to a default here: what it means is the door's answer, and
 *   the page sends no `installMode` for it.
 * - `undefined` too for a declaration the spec refuses (not a non-empty list
 *   of the two modes). The door refuses that package whatever mode is sent
 *   (`PLUGIN_MANIFEST_INVALID`), so the page offers no choice the door would
 *   refuse, and shows the door's own message.
 * - Otherwise each declared mode once: a mode named twice changes nothing
 *   (the spec's reading of the key).
 */
export function declaredInstallModesOf(body: unknown): readonly LocalInstallMode[] | undefined {
  if (!isPlainRecord(body)) return undefined;
  const declared = (isPlainRecord(body.manifest) ? body.manifest : body).installModes;
  if (!Array.isArray(declared) || declared.length === 0) return undefined;
  if (!declared.every((m) => (LOCAL_INSTALL_MODES as readonly unknown[]).includes(m))) return undefined;
  return LOCAL_INSTALL_MODES.filter((m) => declared.includes(m));
}

/** {@link declaredInstallModesOf} the manifest a package version serves. */
export async function getDeclaredInstallModes(
  packageId: string,
  versionId = 'latest',
): Promise<readonly LocalInstallMode[] | undefined> {
  return declaredInstallModesOf(await getServedPackageBody(packageId, versionId));
}

/**
 * The package body a version's manifest answer carries (`data.manifest`): the
 * body install-local fetches and installs when it is given this package and
 * version. The package page reads it ONCE, for the install modes it declares
 * and for what the install will add (objectstack#30325, `installPreview.ts`).
 */
export async function getServedPackageBody(packageId: string, versionId = 'latest'): Promise<unknown> {
  const data = await call<{ manifest?: unknown } | null>(
    `/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(versionId)}/manifest`,
  );
  return data?.manifest;
}

/**
 * Install a package into an environment by calling the cloud's
 * `install_package` action **directly** (not via the proxy). Requires the
 * caller's browser to have a valid cloud session cookie — typically
 * because the user has signed into cloud at least once and the cookie
 * domain covers this origin. When that's not the case the call fails
 * with 401; the UI can then surface a "Sign in on cloud" link.
 *
 * `cloudBaseUrl` is supplied by the server at boot via
 * `/api/v1/runtime/config` (see `runtime-config.ts`); we read it through
 * `getCloudBase()` rather than hardcoding `VITE_CLOUD_URL` or sniffing
 * `window.location.hostname`. When the runtime *is* the cloud,
 * `getCloudBase()` returns `''` and we fall back to same-origin.
 */

export interface InstallResponse {
  installation?: { id: string; environment_id: string; package_id: string; version: string };
  message?: string;
  /**
   * objectstack#43811 — the addresses the installed app opens to callers who
   * are not signed in, as the environment answered the control plane. Omitted
   * when there is none; `null` when they were not read, which is also the
   * answer while the environment has not taken the version up yet.
   */
  openAddresses?: OpenAddress[] | null;
  [k: string]: any;
}

export async function installPackage(input: {
  packageId: string;
  environmentId: string;
  /**
   * objectstack#48215 — the version to install, sent as `version` on both
   * doors and only when set. Absent, the control plane installs the latest
   * release, so an app with pre-releases only needs it (`prereleaseOffer.ts`).
   */
  version?: string;
  seedSampleData?: boolean;
  /**
   * ADR-0131 D6 — sent as `install_mode` only when set; the control plane
   * judges it against the package's `installModes`. Absent, the request is the
   * one every install sent before the mode existed, and the control plane's
   * default stands.
   */
  installMode?: LocalInstallMode;
  /**
   * objectstack#32040 — the namespace an UNMANAGED copy takes, sent as
   * `target_namespace` on the hosted route only, and only beside
   * `installMode: 'unmanaged'`: the route refuses it beside a managed install
   * (a managed install is never renamed). Blank or absent sends no key, and
   * the control plane's own default stands.
   */
  targetNamespace?: string;
  /**
   * The schema upgrade verdict's finding-set token (`schemaUpgradePlan.ts`),
   * sent as `confirm_schema_upgrade` on both doors (the tenant-runtime door
   * forwards it to the control plane, objectstack#39149), and only when set:
   * it confirms exactly the findings the dialog showed. Absent, the request is
   * the one every install sent before it.
   */
  confirmSchemaUpgrade?: string;
  /**
   * The access findings' token (`installConfirmations.ts`), sent as
   * `confirm_access_upgrade` on both doors as `confirmSchemaUpgrade` is
   * (objectstack#42663), and only when set.
   */
  confirmAccessUpgrade?: string;
}): Promise<InstallResponse> {
  const cloudBase = getCloudBase();
  const withVersion = input.version ? { version: input.version } : {};
  const withMode = input.installMode ? { install_mode: input.installMode } : {};
  const withConfirm = {
    ...(input.confirmSchemaUpgrade ? { confirm_schema_upgrade: input.confirmSchemaUpgrade } : {}),
    ...(input.confirmAccessUpgrade ? { confirm_access_upgrade: input.confirmAccessUpgrade } : {}),
  };
  const namespace = input.installMode === 'unmanaged' ? input.targetNamespace?.trim() : undefined;
  const withNamespace = namespace ? { target_namespace: namespace } : {};

  // ── In-environment (tenant runtime) path ──────────────────────────────
  // When `getCloudBase()` is non-empty we're a *tenant runtime* (e.g.
  // crm.objectos.app) whose marketplace browses a *separate* cloud origin.
  // POSTing the install straight to `${cloudBase}/api/v1/actions/...` is a
  // cross-origin, credentialed request that the browser blocks with
  // "Failed to fetch" (no CORS allowance + cross-site cookie). Instead we
  // call the SAME-ORIGIN `/api/v1/cloud-connection/install` route that the
  // cloud-owned runtime plugin mounts: it authorizes via the environment's
  // own session and forwards to cloud server-to-server (no CORS, no leaked
  // cross-site cookie). The target environment is the current one, resolved
  // by hostname on the server. See
  // docs/design/cloud-account-binding-marketplace-install.md (cloud repo).
  if (cloudBase) {
    // objectstack#29119 — the install lands in THIS environment, so its
    // package list reads from before it are forgotten however it ends.
    const res = await serverFetch(`/api/v1/cloud-connection/install`, {
      method: 'POST',
      credentials: 'include',
      headers: withEnvAuth({ 'Accept': 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        package_id: input.packageId,
        seed_sample_data: !!input.seedSampleData,
        ...withVersion,
        ...withMode,
        ...withNamespace,
        ...withConfirm,
      }),
    }).finally(forgetPackageListReads);
    let payload: any = null;
    try { payload = await res.json(); } catch { /* empty */ }
    if (!res.ok || payload?.success === false) {
      const { code, message } = readApiError(payload, res);
      const err = new Error(typeof message === 'string' ? message : `${code}`);
      (err as any).code = code;
      (err as any).status = res.status;
      // The refusal's facts ride along, as on install-local: the page draws
      // `DEPENDENCY_MISSING` from them (`dependencyMissing.ts`), and a schema
      // upgrade refusal's findings and token, which the door relays as the
      // control plane answered them (`schemaUpgradePlan.ts`).
      if (payload?.error?.details !== undefined) (err as any).details = payload.error.details;
      throw err;
    }
    return (payload?.data ?? payload) as InstallResponse;
  }

  // ── Cloud control-plane path (runtime IS cloud) ───────────────────────
  // Same-origin direct call to the install action.
  const base = SERVER_URL;
  const res = await serverFetch(`${base}/api/v1/actions/sys_package/install_package`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recordId: input.packageId,
      params: {
        environment_id: input.environmentId,
        seed_sample_data: !!input.seedSampleData,
        ...withVersion,
        ...withMode,
        ...withConfirm,
      },
    }),
  });
  let payload: any = null;
  try { payload = await res.json(); } catch { /* empty */ }
  // A server older than objectstack#3913 reports a failed install action as
  // HTTP 200 `{success: true, data: {success: false, error}}` — checking only
  // `res.ok` reported a package as installed when it was not. Current servers
  // answer with a real status, which `!res.ok` catches first.
  const inner = payload?.data;
  const innerFailed = !!inner && typeof inner === 'object' && inner.success === false;
  if (!res.ok || innerFailed) {
    // The inner branch reads a DIFFERENT object — the 200-with-`data.success:
    // false` shape above — so it stays hand-read; only the outer one is shared.
    const outer = readApiError(payload, res);
    const code = payload?.code ?? outer.code;
    const message = innerFailed ? (inner.error ?? res.statusText) : outer.message;
    const err = new Error(typeof message === 'string' ? message : `${code}`);
    (err as any).code = code;
    (err as any).status = res.status;
    // The refusal's facts ride along, as on the in-environment path: a schema
    // upgrade refusal carries its findings and token there (`schemaUpgradePlan.ts`).
    if (!innerFailed && payload?.error?.details !== undefined) Object.assign(err, { details: payload.error.details });
    throw err;
  }
  return (payload?.data ?? payload) as InstallResponse;
}

/**
 * objectstack#32040 — the namespace the control plane would give an UNMANAGED
 * copy of this package in this environment: the hosted install dialog's
 * editable default.
 *
 * Read through the same-origin `GET /api/v1/cloud-connection/install-namespace
 * ?package_id=` route (objectstack#32083), with the same auth as
 * {@link installPackage}. The route relays the control plane's answer as it
 * came; the namespace is `data.target_namespace`, the field the control plane
 * answers (beside `app_code`, `customer_code` and the ids) and the shape the
 * route's preservation pin relays (`cloud-connection-plugin.test.ts`). It is
 * the same name the hosted install request sends the chosen namespace back as.
 *
 * `null` is "no default": `503 CLOUD_UNCONFIGURED`, `502
 * EXTERNAL_SERVICE_ERROR`, any other refusal, an unreachable route, or an
 * answer with no string there. The dialog then leaves the field empty and a
 * typed name still installs; it never shows a guessed namespace.
 */
export async function getInstallNamespace(packageId: string): Promise<string | null> {
  if (!packageId) return null;
  try {
    const res = await serverFetch(
      `/api/v1/cloud-connection/install-namespace?package_id=${encodeURIComponent(packageId)}`,
      { credentials: 'include', headers: withEnvAuth({ 'Accept': 'application/json' }) },
    );
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => null)) as { success?: unknown; data?: { target_namespace?: unknown } } | null;
    if (payload?.success === false) return null;
    const namespace = payload?.data?.target_namespace;
    return typeof namespace === 'string' && namespace.trim() !== '' ? namespace.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Helper: list environments visible to the current cloud user (active
 * organisation). Used to populate the install dialog's environment picker.
 * Calls cloud directly — same auth model as `installPackage`.
 */
export interface CloudEnvironment {
  id: string;
  display_name?: string;
  hostname?: string;
  organization_id?: string;
  plan?: string;
  status?: string;
}

export async function listCloudEnvironments(): Promise<CloudEnvironment[]> {
  const base = getCloudBase() || SERVER_URL;
  const res = await fetch(`${base}/api/v1/data/sys_environment?limit=200`, {
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) {
    const err = new Error(`HTTP_${res.status}`);
    (err as any).status = res.status;
    throw err;
  }
  const payload: any = await res.json().catch(() => ({}));
  // Cloud's data API returns `{ object, records, total, hasMore }`.
  // We keep `data` / `items` as fallbacks for older builds.
  const rows = payload?.records ?? payload?.data ?? payload?.items ?? payload ?? [];
  return Array.isArray(rows) ? (rows as CloudEnvironment[]) : [];
}

/**
 * List orgs in which the current cloud user has an `owner` or `admin`
 * role on `sys_member`. Used to filter the install dialog's env picker
 * — only envs whose `organization_id` is in this set are installable
 * (the backend enforces the same gate; this is the UX mirror).
 *
 * Returns an empty set on 401 / network failure so the install dialog
 * can render a clean "no installable environments" state.
 *
 * Hardening: we *always* re-filter rows by the caller's session
 * `user_id` because the data API currently returns sys_member rows
 * without per-caller scoping. Without this, the dialog would pick up
 * every org in the system and offer their envs as install targets.
 */
export async function listInstallableOrgIds(): Promise<Set<string>> {
  const base = getCloudBase() || SERVER_URL;
  let meId: string | null = null;
  try {
    const meRes = await fetch(`${base}/api/v1/auth/get-session`, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
    });
    if (meRes.ok) {
      const meBody: any = await meRes.json().catch(() => ({}));
      meId = meBody?.user?.id ?? null;
    }
  } catch {
    /* fall through — meId stays null and we return empty set */
  }
  if (!meId) return new Set();

  const url = `${base}/api/v1/data/sys_member?limit=200`;
  // Assigned in the try below before the read; the only fall-through path is a
  // successful fetch (both the !ok branch and the catch return early).
  let payload: any;
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
    });
    if (!res.ok) return new Set();
    payload = await res.json().catch(() => ({}));
  } catch {
    return new Set();
  }
  const rows: any[] = payload?.records ?? payload?.data ?? payload?.items ?? payload ?? [];
  if (!Array.isArray(rows)) return new Set();
  const ids = new Set<string>();
  for (const row of rows) {
    const rowUserId = String(row?.user_id ?? row?.userId ?? '');
    if (rowUserId !== meId) continue;
    const role = String(row?.role ?? '').toLowerCase();
    const orgId = row?.organization_id ?? row?.organizationId;
    if (orgId && (role === 'owner' || role === 'admin')) {
      ids.add(String(orgId));
    }
  }
  return ids;
}

/**
 * The upstream control plane's front door — the cloud base URL the RUNTIME
 * told us about (`/api/v1/runtime/config` → `cloudUrl`), with NO path appended.
 * `''` when this runtime has no upstream cloud, which callers MUST read as
 * "render no link at all".
 *
 * ## Why nothing is appended (objectui#7253)
 *
 * This used to compose `${base}/apps/cloud-control/sys_environment` (upgrade)
 * and `${base}/apps/cloud-control/sys_package/<id>` (install). Both were dead:
 * on the rig the upgrade CTA landed on the control plane's API 404,
 * `{"success":false,"error":{"code":"ENDPOINT_NOT_FOUND"}}`. The composition
 * guessed THREE control-plane-owned facts and got all three wrong —
 *
 *   - the console's MOUNT: the SPA is served under `/_console/`, injected by
 *     the host; a path starting at the origin hits the API router instead.
 *   - the app SLUG: the Cloud app's `name` is `cloud_control`, not
 *     `cloud-control`.
 *   - the ROUTE: the plan/billing entry is a Page, not the `sys_environment`
 *     object list.
 *
 * None of these are knowable from a tenant runtime: they are properties of the
 * deployment that serves the CONTROL PLANE's console, and the only thing the
 * runtime config tells us about it is its origin. Composing them here is the
 * same class of guess whichever page we aim at, so this returns the origin and
 * stops. That origin is a real destination: the console mount claims `/` and
 * 302s to `/_console/` (objectos-runtime `mountConsoleStatic`, `rootRedirect`
 * default on), landing the user in the Cloud app whose nav carries Billing.
 *
 * ⛔ Do NOT re-add a path here "temporarily". The durable fix is a
 * control-plane-DECLARED URL, one that arrives from cloud page metadata — the
 * way the since-retired `cloud:onboarding-next` widget received its
 * `environmentsRoute` (objectui#12954). Until the control plane publishes an
 * equivalent for the tenant SPA (reported alongside this fix), the origin is
 * the most specific target we are entitled to name.
 *
 * The former `|| 'https://cloud.objectos.app'` default is gone with it: a
 * runtime with no upstream cloud has no control plane to send anyone to, and
 * bouncing a self-hosted or air-gapped user to the vendor's SaaS is a worse
 * answer than showing no link.
 */
export function cloudConsoleUrl(): string {
  return getCloudBase();
}

/**
 * Look up whether a package is already installed in the given environment.
 * Returns the installed version string when an `enabled=true` row exists,
 * or `null` when no install row is found.
 *
 * Used by `MarketplacePackagePage` to flip the primary CTA from
 * "Install to Cloud" → "Installed" on initial render — without it, the
 * button keeps inviting users to install a package that's already
 * installed and the install call surfaces a confusing "already exists"
 * error.
 */
export interface CloudInstallationInfo {
  installationId: string;
  version: string;
  withSampleData: boolean;
  /** objectstack#43811 — as on {@link InstallResponse}: omitted when there is none, `null` when they were not read. */
  openAddresses?: OpenAddress[] | null;
}

/** The answer's `openAddresses`, its `null` kept apart from an answer without the key. */
function openAddressesIn(data: { openAddresses?: OpenAddress[] | null }): Pick<CloudInstallationInfo, 'openAddresses'> {
  return data.openAddresses === undefined ? {} : { openAddresses: data.openAddresses };
}

export async function getCloudInstalledVersion(
  packageId: string,
  environmentId: string,
): Promise<string | null> {
  const info = await getCloudInstallationInfo(packageId, environmentId);
  return info ? info.version : null;
}

/**
 * Richer companion to {@link getCloudInstalledVersion}. Returns the
 * full installation handle (id, version, sample-data flag) so the
 * Marketplace UI can render reseed / purge actions.
 *
 * objectstack#39881 — given the listing's `manifestId`, an unmanaged copy the
 * environment holds answers `{ copy }` (see {@link getCloudInstallState});
 * without it, only a MANAGED installation answers, and a copy reads `null` as
 * it always did.
 */
export async function getCloudInstallationInfo(
  packageId: string,
  environmentId: string,
): Promise<CloudInstallationInfo | null>;
export async function getCloudInstallationInfo(
  packageId: string,
  environmentId: string,
  manifestId: string,
): Promise<CloudInstallationInfo | { copy: CloudUnmanagedCopyInfo } | null>;
export async function getCloudInstallationInfo(
  packageId: string,
  environmentId: string,
  manifestId?: string,
): Promise<CloudInstallationInfo | { copy: CloudUnmanagedCopyInfo } | null> {
  const state = await getCloudInstallState(packageId, environmentId, manifestId);
  if (state.managed) return state.managed;
  return manifestId !== undefined && state.copy ? { copy: state.copy } : null;
}

/**
 * objectstack#39881 — an unmanaged copy (ADR-0131 D6) of the listed package
 * that the environment holds: the environment's own base under another id
 * (`packageId`, where its app lives), copied from `version`. It is no package
 * installation — the control plane keeps no row of it, and it follows no
 * upgrade — so it carries no installation id and no update.
 */
export interface CloudUnmanagedCopyInfo {
  packageId: string;
  version?: string;
}

/** What the environment holds of one listed package: a managed installation, an unmanaged copy, or neither. */
export interface CloudInstallState {
  managed: CloudInstallationInfo | null;
  copy: CloudUnmanagedCopyInfo | null;
}

/**
 * The installed state of one listed package, in one read.
 *
 * `manifestId` (the listing's `manifest_id`) is what an unmanaged copy is
 * recorded under; the route's `packageId` can be the marketplace record id,
 * so the tenant probe is sent both. Only a hosted environment's tenant probe
 * (`/cloud-connection/installation`) can answer a copy: the control plane's
 * own console reads its installation rows, and a copy has none.
 */
export async function getCloudInstallState(
  packageId: string,
  environmentId: string,
  manifestId?: string,
): Promise<CloudInstallState> {
  const none: CloudInstallState = { managed: null, copy: null };
  if (!packageId) return none;

  // ── In-environment (tenant runtime) path ──────────────────────────────
  // When `getCloudBase()` is non-empty we're a tenant runtime browsing a
  // *separate* cloud origin. A direct `${cloudBase}/api/v1/data/...` read is
  // a cross-origin, cross-site-cookie request the browser blocks — the exact
  // reason `installPackage()` routes through the same-origin proxy. Mirror it
  // here: the cloud-owned runtime plugin's `/cloud-connection/installation`
  // route resolves the env by hostname and queries the control plane
  // server-to-server. Without this, the "Installed" CTA never flips and an
  // already-installed package keeps inviting another install.
  const cloudBase = getCloudBase();
  if (cloudBase) {
    try {
      const manifestParam = manifestId && manifestId !== packageId
        ? `&manifest_id=${encodeURIComponent(manifestId)}`
        : '';
      const res = await serverFetch(
        `/api/v1/cloud-connection/installation?package_id=${encodeURIComponent(packageId)}${manifestParam}`,
        { credentials: 'include', headers: withEnvAuth({ 'Accept': 'application/json' }) },
      );
      if (!res.ok) return none;
      const payload: any = await res.json().catch(() => ({}));
      const data: any = payload?.data ?? payload ?? {};
      if (!data.installed) return none;
      if (data.installMode === 'unmanaged') {
        const base = typeof data.copy?.packageId === 'string' ? data.copy.packageId.trim() : '';
        if (!base) return none;
        return {
          managed: null,
          copy: {
            packageId: base,
            ...(typeof data.copy.version === 'string' && data.copy.version ? { version: data.copy.version } : {}),
          },
        };
      }
      return {
        managed: {
          installationId: String(data.installationId ?? ''),
          version: String(data.version ?? 'installed'),
          withSampleData: data.withSampleData === true,
          ...openAddressesIn(data),
        },
        copy: null,
      };
    } catch {
      return none;
    }
  }

  // ── Cloud control-plane path (runtime IS cloud) ───────────────────────
  // Use the dedicated installed-state route, NOT the generic
  // `/api/v1/data/sys_package_installation`. The control plane does not expose
  // sys_package_installation rows through the generic data API (the row exists
  // but the read returns empty), and that row carries `package_version_id`, not
  // a version string. The dedicated route reads the control DB directly and
  // resolves the human-readable version — and now enforces org membership for
  // user-mode callers. Same response shape as the tenant proxy above.
  if (!environmentId) return none;
  const base = SERVER_URL;
  try {
    const res = await serverFetch(
      `${base}/api/v1/cloud/environments/${encodeURIComponent(environmentId)}/installations/${encodeURIComponent(packageId)}`,
      { credentials: 'include', headers: { 'Accept': 'application/json' } },
    );
    if (!res.ok) return none;
    const payload: any = await res.json().catch(() => ({}));
    const data: any = payload?.data ?? payload ?? {};
    if (!data.installed) return none;
    return {
      managed: {
        installationId: String(data.installationId ?? ''),
        version: String(data.version ?? 'installed'),
        withSampleData: data.withSampleData === true,
        ...openAddressesIn(data),
      },
      copy: null,
    };
  } catch {
    return none;
  }
}

/**
 * The outcome of a cloud sample-data action. A refusal carries its error
 * `code` beside the `error` text (objectui#10432).
 *
 * The text alone is not enough. In the 5xx band the control plane withholds
 * the producer's sentence (cloud#1145), so `error` holds the generic constant
 * there, and `code` is the one member that still says which fault occurred.
 * cloud#2072 relies on exactly that: a control plane with no environment
 * kernels refuses re-seed / purge with HTTP 500 and
 * `ENVIRONMENT_KERNEL_UNAVAILABLE`, a composition fact the caller must not
 * offer to retry, while `INTERNAL_ERROR` stays the retryable fault.
 *
 * `code` is absent when no response arrived (a network error, or a missing
 * installation id refused before the request).
 */
export interface SampleDataActionResult {
  ok: boolean;
  error?: string;
  code?: string;
}

/** POST /api/v1/cloud/installations/:id/reseed-sample-data */
export async function reseedSampleData(installationId: string): Promise<SampleDataActionResult> {
  if (!installationId) return { ok: false, error: 'installation id required' };
  const base = getCloudBase() || SERVER_URL;
  try {
    const res = await fetch(`${base}/api/v1/cloud/installations/${encodeURIComponent(installationId)}/reseed-sample-data`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: '{}',
    });
    const payload: any = await res.json().catch(() => ({}));
    if (!res.ok || payload?.success === false) {
      const { code, message } = readApiError(payload, res);
      return { ok: false, error: message, code };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

/**
 * POST /api/v1/cloud/installations/:id/purge-sample-data
 *
 * `kept` is the control plane's count of the sample rows it left in place, in
 * the self-hosted purge's shape: present only when rows stayed. A control plane
 * that predates it never sends one.
 */
export async function purgeSampleData(
  installationId: string,
): Promise<SampleDataActionResult & { deleted?: number; kept?: KeptSampleRows }> {
  if (!installationId) return { ok: false, error: 'installation id required' };
  const base = getCloudBase() || SERVER_URL;
  try {
    const res = await fetch(`${base}/api/v1/cloud/installations/${encodeURIComponent(installationId)}/purge-sample-data`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: '{}',
    });
    const payload: any = await res.json().catch(() => ({}));
    if (!res.ok || payload?.success === false) {
      const { code, message } = readApiError(payload, res);
      return { ok: false, error: message, code };
    }
    const kept = payload?.data?.kept;
    return {
      ok: true,
      deleted: Number(payload?.data?.deleted ?? 0),
      ...(typeof kept?.count === 'number' ? { kept: kept as KeptSampleRows } : {}),
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

// ────────────────────────────────────────────────────────────────────
// Local install (this runtime's kernel — not a cloud environment)
// ────────────────────────────────────────────────────────────────────
//
// Architecturally distinct from cloud install:
//   - Single target = the local kernel; no env picker.
//   - Same-origin POST against the local runtime (no CORS).
//   - Local AuthPlugin session is sufficient — no cloud account required.
//   - Manifest is cached on disk so the app keeps working offline.
//
// Backend: framework/packages/runtime/src/cloud/marketplace-install-local-plugin.ts

/**
 * The marker the install-local listing puts on an entry this runtime's startup
 * rehydrate refused to load. CLOSED on the server (`NotLoadedMarker` in
 * `@objectstack/cloud-connection`): exactly one of these two arms, each with
 * exactly these members.
 *
 * - {@link LocalInstallNotLoadedProtocol}: the package targets a protocol range
 *   this runtime does not support (objectstack#21822, served since
 *   `@objectstack/*` 17.7.0).
 * - {@link LocalInstallNotLoadedRefused}: the engine refused the package's
 *   register (objectstack#31566): `code` is the refusal's ADR-0112 code and
 *   `message` the engine's own sentence, the one the boot logs.
 *
 * Read the reason through `notLoadedReason` (`MarketplaceRowActions.tsx`),
 * the one reader both Installed Apps and the package page draw.
 */
export type LocalInstallNotLoaded = LocalInstallNotLoadedProtocol | LocalInstallNotLoadedRefused;

/** The protocol arm: `requiredRange` is the range the package declares (the same `requiredRange` the install door's 422 carries in `error.details`). */
export interface LocalInstallNotLoadedProtocol {
  code: 'OS_PROTOCOL_INCOMPATIBLE';
  requiredRange: string;
}

/**
 * The register-refusal arm. `code` is typed `string` because the engine's
 * refusal codes are open to this console: it names a code it has no sentence
 * for instead of hiding the row. `message` is server text, drawn as text.
 */
export interface LocalInstallNotLoadedRefused {
  code: string;
  message: string;
}

/**
 * One item of `GET /api/v1/marketplace/install-local` (`listLocalInstalls`), and
 * the shape `listInstalledPackages` maps the control plane's rows into.
 *
 * Two members are absent by the server's rule, never `false` or `null`:
 *   - `installedBy` for a caller without `manage_metadata` (a narrowed caller);
 *   - `withSampleData` on an entry carrying `notLoaded`, which stands IN PLACE
 *     of it: the listing reads no rows of a package the runtime did not load.
 */
export interface LocalInstallEntry {
  packageId: string;
  versionId: string;
  manifestId: string;
  version: string;
  installedAt: string;
  installedBy?: string | null;
  /** Whether the bundled seed datasets are currently loaded in the local
   *  kernel DB. True after install (with seed) or reseed; false after purge. */
  withSampleData?: boolean;
  /** Present only when this runtime refused to load the package at startup
   *  (objectui#11645). The entry is still installed: Uninstall and a
   *  compatible re-install act on it. */
  notLoaded?: LocalInstallNotLoaded;
  /**
   * objectstack#47767 — present when the app runs here and declares an
   * ObjectStack release (`engines.platform`) this system does not run, as after
   * the platform moved under it. Read with `readPlatformUnmet`.
   */
  platformUnmet?: PlatformUnmet;
  /**
   * objectstack#39798 — present when the package is installed and its sample
   * data was deliberately not loaded, while this scope holds none of its rows:
   * `restored` after a restart restored the app into an empty database,
   * `earlier-sample-data` after an install held its load over an earlier
   * install's rows. The page says so and offers the load.
   */
  sampleDataNotLoaded?: LocalSampleDataNotLoaded;
  /** objectstack#43415 — the addresses the app opens now to callers who are not signed in. Omitted when there is none; `null` when they could not be read. */
  openAddresses?: OpenAddress[] | null;
  /** Present only on a control-plane row ({@link listInstalledPackages}) that
   *  was uninstalled: the control plane's uninstall is a soft disable that
   *  keeps the installation row (its consent record and sample-data state)
   *  and lists it with `status: 'disabled'` / `enabled: false`. Such a row is
   *  NOT installed: nothing of it is served, and the install door re-enables
   *  the same row. The install-local listing never carries it. */
  disabled?: true;
}

/**
 * objectstack#39798 — the sample rows an earlier install left, as the install
 * door counted them: `count` is the number clearing them deletes, and `kept`
 * the ones that stay ({@link KeptSampleRows}, objectstack#43160). The rows that
 * are here are the two together.
 */
export interface EarlierSampleData {
  count: number;
  /** Present only when rows would stay. */
  kept?: KeptSampleRows;
  /** The languages (dataset `locale` tags) they were found in; empty when none is known. */
  locales: string[];
}

/** objectstack#39798 — why an installed package's sample data is not loaded. */
export interface LocalSampleDataNotLoaded {
  reason: 'restored' | 'earlier-sample-data';
  count?: number;
  locales?: string[];
}

/** A `managed` install-local answer: the package registered as code. */
export interface LocalManagedInstallResult {
  /** Never sent on a managed answer: only the `unmanaged` answer names its mode. */
  installMode?: never;
  manifestId: string;
  version: string;
  versionId: string;
  installedAt: string;
  hotLoaded: boolean;
  upgradedFrom: string | null;
  note?: string;
  /**
   * The door's sentence for the package's connector credentials that still
   * need an administrator (objectstack#27237), present only when one does. The
   * credential step shows it where the credential listing cannot be read here,
   * as under a walled tenancy posture, which this sentence names the remedy for.
   */
  credentialNote?: string;
  /**
   * Present only when the install door's protocol handshake admitted the
   * package WITHOUT checking its range (objectstack#30326): it declares no
   * `engines.protocol`, or one the runtime cannot read. Omitted when checked.
   */
  protocolCheckSkipped?: ProtocolCheckSkipped;
  /** objectstack#43415 — the addresses the app opens to callers who are not signed in. Omitted when there is none; `null` when they could not be read. */
  openAddresses?: OpenAddress[] | null;
  /** What the door warns of about an install that succeeded; read by rule (`closedSetsOf`, `./closedSets.ts`; `missingCapabilitiesOf`, `./missingCapabilities.ts`; `FlowAddressesNote`). */
  advisories?: Array<{ rule: string; severity: 'info' | 'warning'; message: string; [key: string]: unknown }>;
  /** The install's sample-data report ({@link LocalInstallSeeded}). */
  seeded?: LocalInstallSeeded;
}

/**
 * What an install-local answer's `seeded` says about the package's sample
 * data: `inline` when this install ran the package's seed datasets now, with
 * the per-record counts of that run; `skipped` (with its `reason`) when it ran
 * none, as on a package that bundles no datasets or on a copy, which loads
 * metadata only; `refused` (with its sentence in `reason`) when a walled
 * deployment's session named no active organization to seed into. `replayer`
 * is in the door's declared vocabulary and carries no counts.
 *
 * `skipped` inside an `inline` run counts records the run did not write: their
 * row was already in the database (a reinstall over live sample data), or a
 * person deleted it after an earlier load and the load keeps it out. So
 * `inserted + updated` is what this run wrote, and `inserted + updated +
 * skipped` is at most the number of sample records the app now holds.
 *
 * The run's failures: `errors` counts the loader's problems, each a record
 * that did not load or a link between records left empty; `errorList` names
 * each one (`message`), and `errorSample` is the first one's message.
 */
export interface LocalInstallSeeded {
  mode: 'inline' | 'replayer' | 'skipped' | 'refused';
  /**
   * objectstack#39798 — on `skipped` with `reason: 'earlier-sample-data'`: an
   * install that asked found rows an earlier install left and loaded nothing.
   */
  earlierSampleData?: EarlierSampleData;
  inserted?: number;
  updated?: number;
  skipped?: number;
  errors?: number;
  reason?: string;
  errorSample?: string;
  errorList?: LocalInstallSeedProblem[];
  /**
   * objectstack#39681 — the run by object ({@link LocalInstallSeededObject}).
   * Absent from a runtime that predates it; the counts above still add up the
   * whole run.
   */
  objects?: LocalInstallSeededObject[];
}

/**
 * One object's share of an `inline` seed run (objectstack#39681): whether the
 * package defines the object (`inPackage: false` is a platform object, such as
 * the timeline's `sys_activity`, whose rows are not the package's records and
 * are not what the sample-data count and the clear count), what it wrote, and
 * why each skipped row was not written: already there and left as it is
 * (`existing`), removed by a person after an earlier load (`withdrawn`), held
 * back because this app's sample data was removed (`heldBack`), or an update
 * whose record was not found (`noRowToUpdate`).
 */
export interface LocalInstallSeededObject {
  object: string;
  inPackage: boolean;
  inserted: number;
  updated: number;
  existing: number;
  withdrawn: number;
  /** objectstack#48121 — absent from a runtime that predates it, which counts these rows as `withdrawn`. */
  heldBack?: number;
  noRowToUpdate: number;
  errors: number;
  /**
   * objectstack#48059 — `false`: rows of datasets the package declares as no
   * sample data (`sample: false`). An object seeded both ways has an entry for
   * each. Absent for sample rows.
   */
  sample?: false;
}

/**
 * objectstack#39681 — the language an install now would load locale-scoped
 * sample data in, and which rung chose it: the organization's language
 * setting, the installing user's language, or the app's declared default.
 * `null`: no rung answers, so every dataset loads.
 */
export interface SeedLocalePreview {
  locale: string | null;
  source: 'organization-setting' | 'user' | 'app-default' | null;
}

/**
 * `GET /api/v1/marketplace/install-local/seed-locale` — asked by the install
 * confirm before the install, with the package's declared default locale
 * (`appDefaultLocale`), so it can name the language. The runtime answers from
 * the install's own resolver. `null` when the answer could not be read (an
 * older runtime, a refusal, a failed read): the confirm then names no language.
 */
export async function getSeedLocalePreview(appDefaultLocale: string | undefined): Promise<SeedLocalePreview | null> {
  try {
    const qs = appDefaultLocale ? `?appDefaultLocale=${encodeURIComponent(appDefaultLocale)}` : '';
    const res = await serverFetch(`${API_BASE}/install-local/seed-locale${qs}`, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
    });
    if (!res.ok) return null;
    const payload: any = await res.json().catch(() => ({}));
    const data: any = payload?.data;
    if (!data || typeof data !== 'object') return null;
    const source = data.source;
    return {
      locale: typeof data.locale === 'string' && data.locale.length > 0 ? data.locale : null,
      source: source === 'organization-setting' || source === 'user' || source === 'app-default' ? source : null,
    };
  } catch {
    return null;
  }
}

/** One problem of a seed run: the loader's reference-resolution error, as the install answer carries it. */
export interface LocalInstallSeedProblem {
  sourceObject?: string;
  field?: string;
  recordIndex?: number;
  message?: string;
}

/**
 * One protection lock an `unmanaged` copy dropped: the item, the lock the
 * package shipped on it, and the package's reason verbatim. The console's
 * reading of one entry of the install door's `strippedLocks` answer; only
 * `lock` is typed from the spec, whose answer shape this package's resolved
 * `@objectstack/spec` does not declare.
 */
export interface LocalInstallStrippedLock {
  type: string;
  name: string;
  lock: Exclude<MetadataLock, 'none'>;
  reason?: string;
}

/**
 * The `unmanaged` install-local answer (ADR-0131 D6): the package's metadata
 * copied once into a new writable base, `targetPackageId`. Nothing is
 * registered under the package's own id, so the install-local listing does not
 * list it. `strippedLocks` is every lock the copy dropped; empty when the
 * package locked nothing.
 */
export interface LocalUnmanagedInstallResult {
  installMode: 'unmanaged';
  manifestId: string;
  version: string;
  versionId: string;
  installedAt: string;
  installedFrom: { packageId: string; version?: string };
  targetPackageId: string;
  namespace: string;
  copiedCount: number;
  copied: Array<{ type: string; name: string }>;
  strippedLocks: LocalInstallStrippedLock[];
  note?: string;
  /** As on the managed answer ({@link LocalManagedInstallResult.protocolCheckSkipped}). */
  protocolCheckSkipped?: ProtocolCheckSkipped;
  /** As on the managed answer ({@link LocalManagedInstallResult.advisories}). */
  advisories?: LocalManagedInstallResult['advisories'];
  /** `skipped` when the package bundles sample data: a copy loads none of it. */
  seeded?: LocalInstallSeeded;
}

export type LocalInstallResult = LocalManagedInstallResult | LocalUnmanagedInstallResult;

/**
 * Org-scoped catalog (ADR-0007 step ②). The caller's own organization's
 * packages (visibility org/private) — discoverable + installable from inside
 * the environment via the same-origin /cloud-connection/org-packages proxy,
 * distinct from the public marketplace browse. `connected: false` → not
 * cloud-bound (self-hosted), so there is no org catalog to show.
 */
export interface OrgPackageSummary {
  id: string;
  manifest_id: string;
  display_name: string;
  description?: string | null;
  category?: string | null;
  icon_url?: string | null;
  visibility?: string;
  /**
   * The listing's per-locale copy, as on {@link MarketplacePackageSummary}
   * (objectstack#40900). Absent on a control plane that does not serve it yet,
   * `null` for a package that ships none: both read the base fields.
   */
  translations?: MarketplacePackageTranslations | null;
  latest_version?: string | null;
  /**
   * The newest pre-release of an app that has no release yet
   * (objectstack#48431). Absent for an app with a release, and on a control
   * plane that does not serve it yet.
   */
  latest_prerelease?: Pick<MarketplacePackageVersion, 'id' | 'version' | 'is_prerelease'> | null;
}
export interface OrgPackagesResult {
  connected: boolean;
  items: OrgPackageSummary[];
}
export async function listOrgPackages(): Promise<OrgPackagesResult> {
  try {
    const res = await serverFetch(`${SERVER_URL}/api/v1/cloud-connection/org-packages`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { connected: false, items: [] };
    const payload: any = await res.json().catch(() => ({}));
    const data: any = payload?.data ?? {};
    const items: OrgPackageSummary[] = Array.isArray(data.items) ? data.items : [];
    return { connected: data.connected === true, items };
  } catch {
    return { connected: false, items: [] };
  }
}

/**
 * `POST /install-local`. `installMode` is sent only when the caller names one
 * (ADR-0131 D6); absent, the door applies its own default. A refusal rejects
 * with the envelope's own `message`, its `code`, `status` and `details` beside
 * it — the install-mode refusals included (`INSTALL_MODE_NOT_PERMITTED`,
 * `UNMANAGED_INSTALL_WALLED_POSTURE`, `RESOURCE_CONFLICT`), and
 * `DEPENDENCY_MISSING`, whose `details` the page draws.
 *
 * The first overload is the door's own rule for a request that names no mode:
 * it installs managed and answers the managed shape, as every install did
 * before the mode existed.
 *
 * `confirmSchemaUpgrade` is the finding-set token of the door's own
 * `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` refusal (`schemaUpgradeRefusalOf`),
 * sent only when set: it confirms exactly the findings that refusal listed
 * (objectstack#39149). Absent, the request is the one every install sent.
 * `confirmAccessUpgrade` (the access refusal's finding-set token) and
 * `confirmGlobalUniques` (the unique-scope refusal's finding ids) answer the
 * door's two other confirmations the same way, each sent only when set
 * (`installConfirmations.ts`, objectstack#39183).
 *
 * `earlierSampleData: 'ask'` (objectstack#39798, sent only when set) asks the
 * door to hold a first install's sample load when rows an earlier install of
 * the package left are still here: the answer's `seeded.earlierSampleData`
 * then carries their counts and languages, and the page asks the installer what
 * to do with them. Absent, the door keeps them and loads beside them.
 *
 * `progressId` (objectstack#40908, sent only when set) is a fresh id of the
 * caller's making: while this request is open, `getInstallLocalProgress`
 * reads the phase the install has reached under it (`./installLocalProgress.ts`).
 */
export function installLocal(input: {
  packageId: string;
  versionId?: string;
  installMode?: undefined;
  confirmSchemaUpgrade?: string;
  confirmAccessUpgrade?: string;
  confirmGlobalUniques?: string[];
  earlierSampleData?: 'ask' | 'keep';
  progressId?: string;
}): Promise<LocalManagedInstallResult>;
export function installLocal(input: {
  packageId: string;
  versionId?: string;
  installMode?: LocalInstallMode;
  confirmSchemaUpgrade?: string;
  confirmAccessUpgrade?: string;
  confirmGlobalUniques?: string[];
  earlierSampleData?: 'ask' | 'keep';
  progressId?: string;
}): Promise<LocalInstallResult>;
export async function installLocal(input: {
  packageId: string;
  versionId?: string;
  installMode?: LocalInstallMode;
  confirmSchemaUpgrade?: string;
  confirmAccessUpgrade?: string;
  confirmGlobalUniques?: string[];
  earlierSampleData?: 'ask' | 'keep';
  progressId?: string;
}): Promise<LocalInstallResult> {
  // objectstack#29119 — an install changes this environment's package list.
  return (await postInstallLocal({
    packageId: input.packageId,
    ...(input.versionId ? { versionId: input.versionId } : {}),
    ...(input.installMode ? { installMode: input.installMode } : {}),
    ...(input.confirmSchemaUpgrade ? { confirmSchemaUpgrade: input.confirmSchemaUpgrade } : {}),
    ...(input.confirmAccessUpgrade ? { confirmAccessUpgrade: input.confirmAccessUpgrade } : {}),
    ...(input.confirmGlobalUniques && input.confirmGlobalUniques.length > 0 ? { confirmGlobalUniques: input.confirmGlobalUniques } : {}),
    ...(input.earlierSampleData ? { earlierSampleData: input.earlierSampleData } : {}),
    ...(input.progressId ? { progressId: input.progressId } : {}),
  }).finally(forgetPackageListReads)) as LocalInstallResult;
}

/**
 * The install door's dry run of a package's latest release, or of the version
 * `versionId` names (objectstack#47392, objectstack#48215):
 * the door fetches and judges the version, answers every refusal that says it
 * cannot be installed at all, and installs and writes nothing. Resolves when it
 * raised none; rejects as {@link installLocal} does, `code`, `status` and
 * `details` on the error. The plan it answers is not read here.
 */
export async function dryRunInstallLocal(packageId: string, versionId?: string): Promise<void> {
  await postInstallLocal({ packageId, ...(versionId ? { versionId } : {}), dryRun: true });
}

/** `POST /api/v1/marketplace/install-local`: the answer's `data`, or the refusal thrown. */
async function postInstallLocal(body: Record<string, unknown>): Promise<unknown> {
  const res = await serverFetch(`${API_BASE}/install-local`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let payload: any = null;
  try { payload = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const { code, message } = readApiError(payload, res);
    const err = new Error(typeof message === 'string' ? message : `${code}`);
    (err as any).code = code;
    (err as any).status = res.status;
    // The refusal's facts ride along for a page that draws them — the
    // `DEPENDENCY_MISSING` entries (ADR-0141 D2, `dependencyMissing.ts`), and
    // a confirmation refusal's findings and token (`installConfirmations.ts`).
    if (payload?.error?.details !== undefined) (err as any).details = payload.error.details;
    throw err;
  }
  return payload?.data ?? payload;
}

/**
 * `GET /api/v1/marketplace/install-local`, strictly: a failed request or an
 * answer with no `items` array throws instead of reading as "nothing
 * installed". The Packages page lists the marketplace installs from this
 * (objectui#12675): an empty answer would silently drop the rows of the
 * installs the runtime did not load, and the actions of the ones it did.
 * The page's Source column does not read it: since objectui#12790 it reads
 * each row's served `source`.
 */
export async function fetchLocalInstalls(): Promise<LocalInstallEntry[]> {
  const res = await serverFetch(`${API_BASE}/install-local`, {
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(readApiError(payload, res).message);
  const items = payload?.data?.items ?? payload?.items;
  if (!Array.isArray(items)) {
    throw new Error(`GET ${API_BASE}/install-local answered without an items list.`);
  }
  return items as LocalInstallEntry[];
}

/**
 * {@link fetchLocalInstalls}, with any failure read as an empty list.
 * `onUnread` hears of that failure, for a reader that must tell "nothing is
 * installed" from "it could not be read".
 */
export async function listLocalInstalls(onUnread?: (error: unknown) => void): Promise<LocalInstallEntry[]> {
  try {
    return await fetchLocalInstalls();
  } catch (e) {
    onUnread?.(e);
    return [];
  }
}

/** What this runtime says of a package it loaded: its own name and description, and whether it is enabled. */
export interface RunningPackage {
  id: string;
  name?: string;
  description?: string;
  enabled: boolean;
}

/**
 * One package as this runtime loaded it (`GET /api/v1/packages/:id`), or `null`
 * when it holds none under that id or the read failed: the reader then draws
 * the id alone.
 */
export async function getRunningPackage(manifestId: string): Promise<RunningPackage | null> {
  try {
    const res = await serverFetch(`/api/v1/packages/${encodeURIComponent(manifestId)}`, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
    });
    if (!res.ok) return null;
    const payload: any = await res.json();
    const row: any = payload?.data ?? payload;
    if (!row?.manifest) return null;
    const { name, description } = row.manifest;
    return {
      id: manifestId,
      ...(typeof name === 'string' && name.trim() ? { name } : {}),
      ...(typeof description === 'string' && description.trim() ? { description } : {}),
      enabled: row.enabled !== false && row.status !== 'disabled',
    };
  } catch {
    return null;
  }
}

/**
 * Cloud-managed installed list (ADR-0007 step ①).
 *
 * For a cloud-connected environment, the authoritative "what's installed"
 * lives in the control plane's `sys_package_installation`, NOT the runtime's
 * local `.objectstack/installed-packages/` cache. A tenant SPA can't read the
 * control plane cross-origin, so the env's own runtime proxies it at the
 * same-origin `/api/v1/cloud-connection/installed` route. This surfaces
 * packages installed via ANY path (CLI `--env --install`, marketplace, REST).
 *
 * `connected: false` means this runtime is self-hosted / not cloud-bound — its
 * installs are the ones {@link listLocalInstalls} lists. A connected one can
 * hold local installs too, which this list does not name.
 *
 * `items` is every row the control plane lists, a soft-uninstalled one
 * included: that one carries `disabled` ({@link LocalInstallEntry.disabled})
 * and is not installed, so a reader that counts installs skips it.
 */
export interface InstalledPackagesResult {
  connected: boolean;
  items: LocalInstallEntry[];
}

export async function listInstalledPackages(): Promise<InstalledPackagesResult> {
  try {
    const res = await serverFetch(`${SERVER_URL}/api/v1/cloud-connection/installed`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { connected: false, items: [] };
    const payload: any = await res.json().catch(() => ({}));
    const data: any = payload?.data ?? {};
    const pkgs: any[] = Array.isArray(data.packages) ? data.packages : [];
    const items: LocalInstallEntry[] = pkgs.map((p) => {
      const manifestId = String(p.packageId ?? p.package_id ?? '');
      return {
        packageId: manifestId,
        versionId: String(p.package_version_id ?? ''),
        manifestId,
        version: String(p.version ?? 'installed'),
        installedAt: String(p.installed_at ?? p.installedAt ?? ''),
        installedBy: (p.installed_by ?? p.installedBy ?? null) as string | null,
        withSampleData: p.with_sample_data === true || p.withSampleData === true,
        // The control plane lists a soft-uninstalled row too. Its `status`
        // and `enabled` both say so, and either one marks the row disabled.
        ...(p.status === 'disabled' || p.enabled === false ? { disabled: true as const } : {}),
      };
    });
    return { connected: data.connected === true, items };
  } catch {
    return { connected: false, items: [] };
  }
}

/**
 * An entry of {@link readMarketplaceInstalls}, with the list it was read from:
 * `cloud` = the control plane's (a cloud-connected environment: installs by any
 * path, managed there); `local` = this runtime's install-local ledger, whose
 * installs this runtime's own doors act on.
 */
export interface MarketplaceInstall extends LocalInstallEntry {
  listSource: 'cloud' | 'local';
}

export interface MarketplaceInstalls {
  items: MarketplaceInstall[];
  /**
   * Set only on a cloud-connected environment whose install-local ledger could
   * not be read: `items` then lacks the apps only this runtime installed.
   */
  localListUnread: boolean;
}

/**
 * What the marketplace slice lists as installed — the read the Installed Apps
 * list made, now what the Packages page's marketplace rows act on: their
 * Details and Uninstall, and the rows of installs the runtime did not load
 * (objectui#12675). It names no registry row's Source; the page reads the
 * served `source` for that (objectui#12790).
 *
 * Both lists are read, since a cloud-connected environment can also hold apps
 * installed on the runtime itself, from a file for one, and the control plane
 * lists none of those (objectstack#45138). An app on both is one entry, the
 * control plane's. A soft-uninstalled control-plane row is not installed: it
 * makes no entry, and hides no local one.
 *
 * Neither list's failure hides the other's entries. An unreadable control-plane
 * list reads as not connected, or as connected with no rows when it was the
 * runtime that could not read it ({@link listInstalledPackages}); an unreadable
 * ledger is `localListUnread`, and throws where the ledger is the only list.
 */
export async function readMarketplaceInstalls(): Promise<MarketplaceInstalls> {
  const [cloud, local] = await Promise.all([
    listInstalledPackages(),
    fetchLocalInstalls().then(
      (items) => ({ items, failure: null }),
      (failure: unknown) => ({ items: [] as LocalInstallEntry[], failure }),
    ),
  ]);
  if (!cloud.connected && local.failure !== null) throw local.failure;
  const installs = new Map<string, MarketplaceInstall>();
  for (const entry of local.items) installs.set(entry.manifestId, { ...entry, listSource: 'local' });
  if (cloud.connected) {
    for (const entry of cloud.items) {
      if (!entry.disabled) installs.set(entry.manifestId, { ...entry, listSource: 'cloud' });
    }
  }
  return { items: [...installs.values()], localListUnread: local.failure !== null };
}

export async function uninstallLocal(manifestId: string): Promise<void> {
  // objectstack#29119 — an uninstall changes this environment's package list.
  const res = await serverFetch(`${API_BASE}/install-local/${encodeURIComponent(manifestId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  }).finally(forgetPackageListReads);
  if (!res.ok) {
    const payload: any = await res.json().catch(() => ({}));
    throw new Error(readApiError(payload, res).message);
  }
}

/**
 * The rows a purge leaves in place, because deleting them would delete a record
 * the seed did not create or because a record that stays requires them
 * (objectstack#43160), or because nothing shows whether they are sample data at
 * all (`unclear`, objectstack#47862). `count` is their sum.
 */
export interface KeptSampleRows {
  count: number;
  holdingRecords: number;
  needed: number;
  /** objectstack#48121 — why the `unclear` rows are: the audit log could not be read, or the server keeps none. */
  auditLogUnread?: boolean;
  /** Absent when there is none, and from a runtime that does not tell. */
  unclear?: number;
  /** Sample rows somebody changed: a hosted environment keeps them (objectstack#48217), a server of one's own does not. */
  edited?: number;
}

export interface LocalSampleDataResult {
  manifestId: string;
  inserted?: number;
  updated?: number;
  deleted?: number;
  skipped?: number;
  errors?: number;
  /** A purge only, and only when rows stayed. */
  kept?: KeptSampleRows;
  withSampleData: boolean;
}

/** The one sender of a sample-data action, for the door under `base`. A refusal throws, with its `code` and its `status`. */
async function postSampleAction(base: string, manifestId: string, action: 'reseed' | 'purge'): Promise<LocalSampleDataResult> {
  const path = action === 'reseed' ? 'reseed-sample-data' : 'purge-sample-data';
  const res = await serverFetch(`${base}/${encodeURIComponent(manifestId)}/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = payload?.error?.message ?? res.statusText;
    const err = new Error(typeof message === 'string' ? message : `HTTP_${res.status}`);
    (err as any).code = payload?.error?.code ?? `HTTP_${res.status}`;
    (err as any).status = res.status;
    throw err;
  }
  return (payload?.data ?? payload) as LocalSampleDataResult;
}

export function reseedLocalSampleData(manifestId: string): Promise<LocalSampleDataResult> {
  return postSampleAction(`${API_BASE}/install-local`, manifestId, 'reseed');
}

export function purgeLocalSampleData(manifestId: string): Promise<LocalSampleDataResult> {
  return postSampleAction(`${API_BASE}/install-local`, manifestId, 'purge');
}

/**
 * `GET /api/v1/marketplace/install-local/:manifestId/sample-data`
 * (objectstack#30616): how many of a local install's sample rows a purge
 * would delete right now, counted with the purge's own matcher and keep-rules,
 * so a page reached after a reload can still say it. `unidentified` are seed
 * records the purge would report and leave in place. `kept` is the rows it
 * would leave because records people added depend on them; absent when none.
 */
export interface LocalSampleDataCount extends SampleDataCount {
  unidentified: number;
}

/** What a purge of one app's sample data would do now: what both doors' counts have in common. */
export interface SampleDataCount {
  manifestId: string;
  count: number;
  kept?: KeptSampleRows;
}

/** {@link LocalSampleDataCount}, or `null` when the count could not be read (refused, failed, or no count in the answer). */
export function countLocalSampleData(manifestId: string): Promise<LocalSampleDataCount | null> {
  return readSampleDataCount(`${API_BASE}/install-local`, manifestId);
}

/** The one reader of a sample-data count, for the door under `base`. */
async function readSampleDataCount(base: string, manifestId: string): Promise<LocalSampleDataCount | null> {
  try {
    const res = await serverFetch(`${base}/${encodeURIComponent(manifestId)}/sample-data`, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
    });
    if (!res.ok) return null;
    const payload: any = await res.json().catch(() => ({}));
    const data: any = payload?.data ?? payload;
    if (typeof data?.count !== 'number' || !Number.isInteger(data.count) || data.count < 0) return null;
    return {
      manifestId,
      count: data.count,
      unidentified: typeof data.unidentified === 'number' ? data.unidentified : 0,
      ...(typeof data.kept?.count === 'number' ? { kept: data.kept as KeptSampleRows } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * objectstack#48217 — the same two calls on a hosted environment, on the
 * environment's own origin. They take the app's manifest id, or the base id of
 * an unmanaged copy. An older environment answers the count `404`, or a page
 * of HTML: `null`, and the page offers no purge.
 */
const HOSTED_SAMPLE_DATA = '/api/v1/cloud-connection/installed';

/** {@link SampleDataCount} of a hosted environment's app, or `null` when it gave none. */
export function countHostedSampleData(manifestId: string): Promise<SampleDataCount | null> {
  return readSampleDataCount(HOSTED_SAMPLE_DATA, manifestId);
}

/**
 * Why a hosted purge gave no numbers. `denied` and `notReady` deleted nothing;
 * `unknown` is every other failure, where some rows may be gone.
 */
export type HostedPurgeRefusal = 'denied' | 'notReady' | 'unknown';

/** Purge the sample data of a hosted environment's app. Sent once: a failure is never retried here. */
export async function purgeHostedSampleData(
  manifestId: string,
): Promise<({ ok: true } & Pick<LocalSampleDataResult, 'deleted' | 'errors' | 'kept'>) | { ok: false; refused: HostedPurgeRefusal }> {
  try {
    const { deleted, errors, kept } = await postSampleAction(HOSTED_SAMPLE_DATA, manifestId, 'purge');
    return typeof deleted === 'number' ? { ok: true, deleted, errors, kept } : { ok: false, refused: 'unknown' };
  } catch (err: any) {
    const denied = err?.status === 401 || err?.status === 403;
    const notReady = err?.code === 'SERVICE_UNAVAILABLE' || err?.code === 'RESOURCE_NOT_FOUND';
    return { ok: false, refused: denied ? 'denied' : notReady ? 'notReady' : 'unknown' };
  }
}
