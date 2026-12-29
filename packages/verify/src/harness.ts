// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify — boot harness.
//
// Boots a real ObjectStack app **in-process** against an in-memory SQLite
// database, wired with the same service plugins `objectstack dev` loads, and
// exposes the live HTTP surface via Hono's request-injection (no port, no
// sockets — CI-stable). A verifier then exercises the app exactly as a browser
// client would: sign in, hit `/api/v1/...`, assert on real responses.
//
// Why in-process + real HTTP: a whole class of regressions only surfaces when
// the real engine + strategies + services + REST context run together — each
// layer can be individually correct (and individually mocked in unit tests) yet
// break at the seams (e.g. timezone date-bucketing across analytics strategy,
// in-memory aggregation, and the REST execution context). This harness runs the
// integrated stack so those breaks are observable.
//
// Posture: development / in-memory. `NODE_ENV` is forced to `development` so the
// auth plugin's dev-admin bootstrap provisions a known, loginable admin (mirrors
// `objectstack dev`). This is a verification harness: its own database is the
// in-memory one it creates here, and it never touches the host's key custody
// either: it seals under a data key held in this process's memory only (see
// `harnessCryptoProvider`). With `databaseDriver: 'postgres'` that database is
// a schema it creates on the PostgreSQL server the caller names, and drops at
// `stop()` (`./postgres-store.ts`).
//
// Datasources the app DECLARES are connected the way `objectstack dev`
// connects them (ADR-0062 D1/D2, the datasource-connection service below), so
// a read of an object bound to one reaches that datasource, and so does a
// write the APP makes there: its seed, or a hook or flow of its own that
// writes such an object when one of verify's writes fires it. Verify's own
// writes never reach an object on an EXTERNAL datasource: every derived write
// family leaves it out and reports it "not exercised", whatever its write gate
// says (`deriveCrudCases`, `derive.ts`).
//
// A declared MANAGED datasource (or one that declares no `schemaMode`) is NOT
// connected to the database it names. Ruling A of the composition rule
// (`bootStack`, #22301) already swaps the app's own default store for an
// ephemeral one; the same swap covers every declared managed store on an
// engine the platform ships, `mongodb` included: verify's driver factory
// builds it as a fresh in-memory store (`managed-datasource-stand-in.ts`), so
// every write that reaches it — verify's derived writes, a REST create, the
// app's seed, hooks and flows — lands in memory and dies with the kernel, and
// its objects are exercised by every derived family. A managed datasource on a
// driver id the platform does not ship (a plugin's) cannot be stood in: the
// plugin registers its own driver, which the boot would then write through, so
// `bootStack` refuses to boot while one is declared, naming the datasource and
// the driver id, before it composes anything. The same holds by NAME: a
// plugin that registers a driver under a managed datasource's name would be
// kept by the connection service whatever driver id the datasource declares,
// so a guard started before every other plugin refuses that boot too, and,
// for a driver registered after that, the engine's `registerDriver` refuses
// any driver under that name verify's factory did not build while verify's
// stand-in does not hold the name (once it does, the engine keeps it and
// discards the newcomer, and the boot runs on the stand-in). There is no
// switch around either refusal. Only the local flow run refuses a write to any object routed away
// from the default store (`flow-run.ts`).
// `verify.external-datasource-no-writes.test.ts` pins the external half and
// `verify.managed-datasource-stand-in.test.ts` the managed one.

import { randomBytes } from 'node:crypto';
import { resolve as resolvePath } from 'node:path';
import {
  ObjectKernel,
  AppPlugin,
  DefaultDatasourcePlugin,
  createDispatcherPlugin,
  isHttpUrl,
  loadArtifactBundle,
  readSeedSettlement,
  StoredPullJobsPlugin,
} from '@objectstack/runtime';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import type { DemoStaffParsed } from '@objectstack/spec/system';
import { MULTI_COMPANY_GATE_SERVICE, type IMultiCompanyGate } from '@objectstack/spec/contracts';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SettingsServicePlugin, LocalCryptoProvider } from '@objectstack/service-settings';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { MetadataPlugin } from '@objectstack/metadata';
import { AuditPlugin } from '@objectstack/plugin-audit';
// Node-only subpath (#4700). Optional packages supplied by the app under
// verification — `@objectstack/organizations` above all — must be resolved from
// THAT app, not from `packages/verify`'s own realpath inside this workspace.
import { createHostImporter, hostImportFailureKind } from '@objectstack/types/node';
import { materializeStackPlugin, resolveCapabilityArgument, type PluginContext } from '@objectstack/core';
import { createHandle, type VerifyHandle } from './handle.js';
import {
  createManagedDatasourceDriverGuard,
  createManagedStandInLedger,
  createVerifyDatasourceDriverFactory,
  unstandableManagedDatasourceRefusal,
  unstandableManagedDatasources,
} from './managed-datasource-stand-in.js';
import { resolvePostgresStore, type PostgresStore } from './postgres-store.js';
import { constructServedProviders } from './required-providers.js';
import { registryLevelFor, resolveBootLogLevel, scopeRegistryLogLevel } from './boot-log-level.js';

/** A Hono app exposes `.request(path, init)` returning a standard `Response`. */
interface InjectableApp {
  request(input: string, init?: RequestInit): Promise<Response>;
}

/**
 * [#5261] Stand-in for the `@objectstack/organizations` runtime, mounted by
 * `bootStack({ multiTenant: 'posture-only' })`.
 *
 * ⚠️ Why a stand-in and not the real package: since ADR-0132 that runtime is
 * OPEN CORE — Apache-2.0, published on npm — so "it is closed-source" is no
 * longer the reason and has not been since #16215. What keeps it out of here is
 * ADR-0132's entitlement boundary: no framework package may DECLARE
 * `@objectstack/organizations` (`no-framework-dependents.pin.test.ts`, its
 * mechanical half — "Apps declare it; packages do not"), so `packages/verify`
 * cannot depend on it and a bare import from here does not resolve it. The proof
 * that the REAL plugin walls tenants lives in cloud's `security-enterprise`
 * multi-org integration test.
 *
 * It registers the `org-scoping` service and nothing else. That single fact is
 * what the open core reads to decide whether a REQUESTED organization wall can
 * actually stand (`TenancyService.probeIsolation` → `posture` / `degraded`,
 * ADR-0093 D5), so registering it turns a degraded deployment into a
 * non-degraded `isolated` one from every consumer's point of view.
 *
 * The stand-in itself stamps nothing and scopes nothing, and since ADR-0131 it
 * does not need to: the organization wall is open-core code that keys on the
 * POSTURE this stand-in makes true (D8 one predicate, D11 postures differ only
 * in enforcement). The engine lands an insert in the caller's active
 * organization (`ObjectQL#driverWriteTarget`), the SQL driver fills an absent
 * `organization_id` from it (`SqlDriver#injectTenantOnInsert`), and reads are
 * scoped by the one Layer 0 verdict (`computeTenantLayer0Verdict`,
 * `packages/core/src/security/tenant-layer0-verdict.ts`), which walls whenever
 * `postureEnforcesWall` holds. See `BootOptions.multiTenant` for what that
 * walls and what the stand-in still does not give a fixture.
 *
 * `supportedPostures` is declared (ADR-0105 D12) so the stand-in entitles what
 * the real runtime entitles.
 */
class SimulatedOrgScopingPlugin {
  readonly name = 'com.objectstack.verify.simulated-org-scoping';
  readonly version = '1.0.0';
  readonly type = 'standard';
  readonly providesServices = ['org-scoping'];
  readonly supportedPostures = ['isolated'] as const;
  async init(ctx: any): Promise<void> {
    ctx.registerService('org-scoping', this);
  }
}

/**
 * [ADR-0117 D9] Stand-in for a distribution's `multi-company-gate`, mounted by
 * `bootStack({ companies: 'any-number' })`: no limit, for every organization.
 *
 * ⛔ Not exported. It exists only where a test's own code asks `bootStack` for
 * it, so no environment variable, setting or metadata of a deployment reaches it.
 */
class SimulatedMultiCompanyGatePlugin {
  readonly name = 'com.objectstack.verify.simulated-multi-company-gate';
  readonly version = '1.0.0';
  readonly type = 'standard';
  readonly providesServices = [MULTI_COMPANY_GATE_SERVICE];
  async init(ctx: any): Promise<void> {
    const gate: IMultiCompanyGate = { companiesAllowed: () => ({ allowed: 'unlimited' }) };
    ctx.registerService(MULTI_COMPANY_GATE_SERVICE, gate);
    ctx.logger?.warn?.('verify: a stand-in answers how many companies an organization may have (any number). For tests only.');
  }
}

const API_PREFIX = '/api/v1';
const DEFAULT_ADMIN_EMAIL = 'admin@objectos.ai';
const DEFAULT_ADMIN_PASSWORD = 'admin123';

/**
 * The enterprise multi-org runtime this harness mounts under `multiTenant: true`
 * — the one and only subject `bootStack` resolves from the host app, and the
 * default of {@link BootOptions.organizationsPackage}.
 *
 * Exported for the host-resolution suite's premise case, which pins this value
 * so a test seam can never quietly become the production subject. ⛔ Deliberately
 * NOT re-exported from `./index.ts`: it is not part of this package's published
 * API.
 */
export const ORGANIZATIONS_PKG = '@objectstack/organizations';

/** This process's harness data key provider; created on the first boot, never persisted. */
let processCryptoProvider: LocalCryptoProvider | undefined;

/**
 * [#21499] The one crypto provider every `bootStack` in this process hands to
 * the settings service and to the engine.
 *
 * ## Why not the default provider
 *
 * `SettingsServicePlugin` handed no `cryptoProvider`, and a bare
 * `new LocalCryptoProvider()`, both resolve a data key the way a SERVER does:
 * `OS_SECRET_KEY`, then the dev env key, then the key file in the key home —
 * and, in the development posture `bootStack` forces, with none of those they
 * MINT the key file so the next restart reuses it. That is right for
 * `os serve`. For this harness it was an undeclared side effect on key
 * custody: `os verify` is a one-shot command that seals nothing it keeps, yet
 * it left a key file behind that the next development-posture process on that
 * host adopted and sealed real secrets under. And where the host already HAD
 * a key, the harness sealed its throwaway fixtures under the host's real key —
 * reading key material it never needed.
 *
 * ## Why not "read an existing key, or refuse" (the CLI's one-shot shape)
 *
 * The harness seals AND opens secrets in its own database — `secret` fields,
 * encrypted settings — so a provider that refuses on a keyless host would
 * break exactly what the harness exists to exercise.
 *
 * ## What it is
 *
 * A `LocalCryptoProvider` over an explicit random key: no env read, no key
 * file read, no write anywhere. ⛔ The key never leaves this process's memory.
 * It is the PROCESS's key, not the boot's, so two boots over one
 * `BootOptions.databaseFile` — the harness's restart — open each other's
 * secrets, as a real host's stable key would let them. Pinned by
 * `harness.key-custody.test.ts`.
 */
function harnessCryptoProvider(): LocalCryptoProvider {
  processCryptoProvider ??= new LocalCryptoProvider({ key: randomBytes(32) });
  return processCryptoProvider;
}

/**
 * [ADR-0154 D2, D6; seat ruling 6884540128 item 4] Hand {@link harnessCryptoProvider}
 * — the one provider settings and the engine get — to an `AuditPlugin` this
 * boot mounts: a caller's `extraPlugins` entry, a stack `plugins` entry, or the
 * provider `requires: ['audit']` constructs. Its sealer then seals, and expires
 * sealed rows, under the boot's own key, as `objectstack serve` hands its host
 * provider over. ⛔ Never a bare `new LocalCryptoProvider()`, which would read
 * the host key or mint a key file (#21499 custody). Only an instance of the
 * real class is handed anything, and only one composed with no provider of its
 * own (`adoptHostCryptoProvider` decides that); anything else is untouched.
 */
function handHarnessCryptoToAuditPlugin(plugin: unknown, provider: LocalCryptoProvider): void {
  if (plugin instanceof AuditPlugin) plugin.adoptHostCryptoProvider(() => provider, { armSealer: true });
}

/** This process's auth signing secret; created on the first boot, never persisted. */
let processAuthSecret: string | undefined;

/**
 * [#32154] The auth signing secret every `bootStack` in this process hands to
 * `AuthPlugin` when the caller passes no `authSecret`: 32 random bytes,
 * base64url-encoded (43 characters).
 *
 * It replaced a fixed 25-character string, which better-auth reported on every
 * boot outside a test runner as both shorter than 32 characters and
 * low-entropy: two `WARN [better-auth]` lines per boot, four per `os verify`
 * run (it boots twice), on a run that had passed. A verifier that prints
 * warnings about its own setup teaches its reader to skip warnings.
 *
 * It is the PROCESS's secret, not the boot's, for the reason
 * {@link harnessCryptoProvider}'s key is: better-auth signs and encrypts with
 * it, and two boots over one `BootOptions.databaseFile` (the harness's restart)
 * must accept each other's sessions, as a real host's stable secret lets them.
 * ⛔ It never leaves this process's memory: nothing is read from the
 * environment and nothing is written. Exported for its pin
 * (`harness.quiet-boot.test.ts`); ⛔ not re-exported from `./index.ts`.
 */
export function harnessAuthSecret(): string {
  processAuthSecret ??= randomBytes(32).toString('base64url');
  return processAuthSecret;
}

/**
 * A booted stack: the HTTP surface (`api` / `raw` / `signIn` / `signUp` /
 * `apiAs`) plus the in-process handle (`hooks` / `validate` / `flows` /
 * `actions` / `automation` / `seed` / `rows` / `observeWrites` / `metadata` /
 * `tenancy` / `contextFor`) on the same kernel — see `./handle.ts` for what
 * each method is a facade over.
 */
export interface VerifyStack extends VerifyHandle {
  /** The booted kernel — for direct service calls when bypassing HTTP is intentional. */
  kernel: ObjectKernel;
  /** Inject an HTTP request through the real Hono app (no socket). Path is relative to `/api/v1`. */
  api(path: string, init?: RequestInit): Promise<Response>;
  /** Inject a request at an absolute path (e.g. `/api/settings/...`). */
  raw(path: string, init?: RequestInit): Promise<Response>;
  /** Sign in through the real auth route; returns a bearer token. Defaults to the dev admin. */
  signIn(email?: string, password?: string): Promise<string>;
  /** Sign up a NEW user through the real auth route; returns their bearer token.
   *  The first user is the seeded dev admin, so a fresh sign-up is a plain member
   *  (no roles/grants) — exactly what RLS cross-owner proofs need. */
  signUp(email: string, password?: string, name?: string): Promise<string>;
  /** Convenience: an authed JSON request relative to `/api/v1`. */
  apiAs(token: string, method: string, path: string, body?: unknown): Promise<Response>;
  /** Tear down the kernel (close DB / HTTP handles). */
  stop(): Promise<void>;
}

export interface BootOptions {
  /** Override the dev admin credentials the harness signs in with. */
  admin?: { email: string; password: string };
  /** Override the auth signing secret. Defaults to a random secret held in this process's memory. */
  authSecret?: string;
  /**
   * Override the SecurityPlugin instance. Pass a `new SecurityPlugin({...})`
   * to carry a custom `fallbackPermissionSet` / extra permission sets — this
   * is how an owner-isolated RLS fixture makes a fresh member fall back to a
   * permission set that carries `RLS.ownerPolicy(...)` instead of the
   * platform's `member_default`.
   *
   * **Default (since #7001): the app's own declared default profile** —
   * `new SecurityPlugin(appSecurityPluginOptions(config))`, i.e. the permission
   * set the config marks `isDefault: true`, wired exactly as `objectstack
   * serve` wires it. A config declaring no such set is unaffected: the
   * resolution yields `undefined` and the plugin keeps deriving its own default
   * (`member_default`) from the built-in sets.
   *
   * A plugin passed here wins WHOLE — the harness never merges the app's
   * declared default into it. An instance arrives carrying its own constructor
   * options, and silently rewriting one of them would be a second, worse
   * surprise than the one #7001 fixed. So this is also the explicit opt-out:
   * a suite that deliberately wants the vanilla platform baseline over an app
   * that declares a default asks for it with `security: new SecurityPlugin()`.
   */
  security?: SecurityPlugin;
  /**
   * Override the AnalyticsServicePlugin instance. Defaults to the instance
   * `objectstack serve` constructs for the app — `new AnalyticsServicePlugin({
   * cubes })` with the app's `analyticsCubes` (the top level, then its legacy
   * `cubes` spelling, then each package body's; `resolveCapabilityArgument`,
   * `@objectstack/core`, #22301) — which auto-bridges `getReadScope` to the
   * `security` service. An instance passed here wins whole: it is not handed
   * the app's cubes.
   *
   * The reason to override is to prove ADR-0021 D-C's SECOND belt in isolation
   * (#3602): pass `new AnalyticsServicePlugin({ getReadScope: () => undefined })`
   * to switch the analytics-layer scoping OFF, leaving only the ExecutionContext
   * the bridge hands `engine.aggregate` — i.e. the engine's own RLS middleware.
   * A gate booted that way fails if the second belt ever stops carrying its own
   * weight, which no assertion against the fully-wired stack can detect.
   */
  analytics?: AnalyticsServicePlugin;
  /**
   * Boot multi-tenant: register enterprise `@objectstack/organizations` plugin BEFORE the
   * SecurityPlugin so the wildcard `organization_id` RLS policies that ship in
   * the default permission sets actually apply (SecurityPlugin probes the
   * `org-scoping` service once at start and otherwise STRIPS them — see
   * `collectRLSPolicies`). This exercises the org-scoped isolation real apps
   * rely on, rather than the single-tenant default where every tenant policy is
   * stripped and a member sees every row. Default `false`.
   *
   * Also REQUESTS the `isolated` tenancy posture (ADR-0105 D1) for the boot,
   * unless the caller already set `OS_TENANCY_POSTURE` — mounting the plugin
   * entitles a walled posture but no longer activates one by itself.
   *
   * ## `'posture-only'` — a stand-in for the `org-scoping` service
   *
   * `multiTenant: 'posture-only'` boots the same shape but registers a built-in
   * stand-in for the `org-scoping` service instead of requiring the enterprise
   * package that no framework package may declare (ADR-0132's entitlement
   * boundary). The `tenancy` service then resolves a real, NON-DEGRADED
   * `isolated` posture, which is what posture-gated seams key on — above all
   * `POST /auth/organization/create`, which since #5261 refuses whenever the
   * EFFECTIVE posture has no organization wall.
   *
   * ### What it walls
   *
   * The open core's organization wall. Since ADR-0131 that wall keys on the
   * posture in force, not on which package registered the service (D8: one
   * predicate, computed once; D11: postures differ only in enforcement):
   *
   *  - **Insert.** The engine lands a write in the caller's active organization
   *    in every posture (`ObjectQL#driverWriteTarget`), and the SQL driver
   *    fills an absent `organization_id` from it
   *    (`SqlDriver#injectTenantOnInsert`). A row a member of organization A
   *    creates is stamped A.
   *  - **Read.** Layer 0 (`computeTenantLayer0Filter`, plugin-security) and the
   *    driver scope the engine threads (`SqlDriver#applyTenantScope`) project one
   *    verdict, `computeTenantLayer0Verdict`
   *    (`packages/core/src/security/tenant-layer0-verdict.ts`), which walls
   *    whenever `postureEnforcesWall` holds: `organization_id = active org`
   *    under `isolated`. SecurityPlugin
   *    keeps the shipped tenant RLS policies instead of stripping them.
   *
   * So a fixture that asserts one organization cannot read another's rows CAN
   * boot this way and assert something. It must still MEASURE the wall rather
   * than assume it — read the other organization's row and see it hidden, read
   * its own and see it served, and check the stamped `organization_id` — as the
   * precondition case of
   * `packages/qa/dogfood/test/create-caller-id-collision-walled.dogfood.test.ts`
   * does. Without that, a later assertion may be comparing two visible rows.
   *
   * ### What it does NOT give a fixture
   *
   * The stand-in registers the service and nothing else, so what the real
   * `@objectstack/organizations` runtime does BESIDES making the posture true
   * is absent. When one of these is the subject, use `multiTenant: true` with
   * that package installed (those gates skip in this repo — see
   * `packages/qa/dogfood/test/enterprise-organizations.ts`):
   *
   *  - **No default-organization bootstrap.** The open bootstrap abstains under
   *    every walled posture (cloud ADR-0081 D1), so the harness admin resolves
   *    org-less. A fixture mints its own organizations
   *    (`POST /auth/organization/create`, then `set-active`), and `orgContext`
   *    refuses to compose with this mode.
   *  - **No per-organization seed replay.** A new organization starts empty;
   *    the app's seed datasets are not replayed into it.
   *  - **No walled membership-policy gate.** The real runtime refuses a walled
   *    boot whose membership policy is undeclared
   *    (`assertWalledMembershipPolicyDeclared`); the stand-in does not ask.
   *  - **No deployment declarations on the service** (`platformGlobalObjects`,
   *    `suppressUnboundedOrgAdminGrant`); their readers see them as absent.
   *  - **The SQL driver only.** `databaseDriver: 'memory'` refuses a walled
   *    posture (`assertSingleTenantPosture`, driver-memory), so the wall is
   *    measured on the default `sqlite-wasm` driver.
   *
   * It was built for `org-create-default-team` (#3624: better-auth's
   * default-team insert must not 500), where the wall is the PRECONDITION of
   * the route under test. Before #5261 that fixture opened the route by
   * flipping `OS_MULTI_ORG_ENABLED` after boot and leaning on the gate's live
   * env read; the gate now reads the tenancy service, so the honest way to open
   * it is to simulate the deployment that legitimately has it open.
   */
  multiTenant?: boolean | 'posture-only';
  /**
   * How many companies (business units of kind `company`, the top unit of a
   * group left out) one organization of this stack may have. Without it the
   * stack is what the open framework is: one, and the second is refused with
   * `403 COMPANY_LIMIT_REACHED` (ADR-0117 D9).
   *
   * `'any-number'` registers a stand-in under the `multi-company-gate` service
   * that sets no limit, for a fixture whose organization has several. It is
   * there before the app's seed data is written. A suite that tests the limit
   * itself registers its own answer through {@link BootOptions.extraPlugins}
   * instead.
   */
  companies?: 'any-number';
  /**
   * ASSERT that the harness admin is bound to an organization, so the execution
   * context every request of theirs resolves CARRIES an `organizationId` — and
   * refuse the boot when it is not. Default `false`.
   *
   * [ADR-0131 D3] The bind itself is no longer opt-in: every `single` boot has
   * the Default Organization (`AuthPlugin.start()` creates it before the seeds
   * load), the membership reconciler makes every sign-up its member, and the
   * owner bind makes the platform admin its owner — the production shape
   * `objectstack dev` / `serve` boot, which `bootStack` boots too. The
   * `session.create.before` hook stamps that organization onto the session as
   * `activeOrganizationId`, the ONE wire field `resolveAuthzContext` reads into
   * `tenantId` → `ExecutionContext`. This flag adds the vacuity guard below:
   * a fixture whose subject IS the org-bound caller fails loudly at boot if a
   * future composition stops binding, instead of asserting nothing.
   *
   * ## What the bound caller buys
   *
   * Application-level `organization_id`-scoped READS engage their filter,
   * because they read the org id off the resolved context directly. Before
   * #7762, no fixture in the open core could reach that branch over HTTP:
   * `bootStack`'s admin resolved org-less, so a filtered read returned
   * whatever the UNfiltered one did and a test asserting on the difference
   * asserted nothing. `sys_sharing_rule` listing (#7676),
   * `sys_business_unit` approver expansion (#3807) and `sys_metadata`
   * pending-draft listing are the same shape.
   *
   * ## ⛔ It performs NO tenant isolation whatsoever
   *
   * A bound caller is not an organization wall. With no `org-scoping` service
   * registered — and nothing here registers one — the posture stays `single`,
   * where the Layer 0 verdict walls nothing (`postureEnforcesWall`, ADR-0131
   * D8, D11) and `SecurityPlugin` STRIPS the wildcard `organization_id` RLS
   * policies that ship in the default permission sets (`collectRLSPolicies`).
   * So a fixture asserting "tenant B cannot read tenant A's rows" on a
   * `single` boot asserts nothing and passes.
   *
   * A cross-tenant fixture needs a WALLED posture, which this flag never
   * requests: `multiTenant: 'posture-only'` (the open core's wall, measured as
   * the `multiTenant` doc block above says) or `multiTenant: true` with the
   * real `@objectstack/organizations` installed.
   *
   * The tenancy POSTURE is likewise untouched, and that is not an accident of
   * this implementation but a property of the seam: `TenancyService`'s
   * `probeIsolation` is `() => !!ctx.getService('org-scoping')`
   * (`plugin-auth/src/auth-plugin.ts`), so the effective posture derives from
   * SERVICE REGISTRATION only and reads nothing about what any context
   * carries. `harness.org-context.test.ts` pins `posture` and `degraded`
   * identical with the flag off vs on.
   *
   * ## Composition with `multiTenant`: it does NOT compose — the boot REFUSES
   *
   * `bootStack(app, { orgContext: true, multiTenant: … })` throws, for both
   * spellings, rather than booting something that silently means less than it
   * reads:
   *
   *  - with `multiTenant: true`, the enterprise `@objectstack/organizations`
   *    package OWNS the org bootstrap and already binds the admin — this flag
   *    would assert on a second owner's invariant;
   *  - with `multiTenant: 'posture-only'`, it would assert something that
   *    cannot hold. That mode requests the `isolated` posture, and the open
   *    default-org bootstrap deliberately abstains under every WALLED posture
   *    (`postureEnforcesWall`, cloud ADR-0081 D1) — the open package never
   *    bootstraps an organization for a deployment whose multi-organization
   *    runtime it does not provide. The admin resolves org-less there.
   *
   * A posture-gated seam that ALSO needs an org-bound caller therefore has no
   * harness answer today; it needs the real enterprise package.
   */
  orgContext?: boolean;
  /**
   * Root directory of the **host app** being verified — the one whose
   * `node_modules` carries the optional packages it declares (currently the
   * enterprise `@objectstack/organizations` that `multiTenant` needs).
   *
   * Defaults to `process.cwd()`, which is where `objectstack verify` already
   * reads `objectstack.config.ts` from. Set it when booting an app that is not
   * the current working directory — a programmatic harness verifying several
   * apps in one process, or a test fixture on a temp path.
   *
   * [#22301] It is also the app's root in the two places `objectstack serve`
   * anchors at the directory holding `objectstack.config.ts`: the `packageRoot`
   * the automation service is handed (whether the app's `requires` names
   * `automation` or {@link BootOptions.automation} asks for it), which is where
   * a declarative connector's package-relative file ref is read from; and the
   * root a string entry of the app's own `plugins` array is resolved from. A
   * suite whose working directory is not the app's directory passes the app's
   * directory here — otherwise such a file ref resolves against the working
   * directory, and the boot refuses the connector loudly, as `serve` would
   * from the wrong root.
   *
   * Exists because Node ESM resolves a bare `import()` against the importer's
   * own realpath: without a host anchor, `packages/verify` can only ever see the
   * framework's own `node_modules`, so an app-installed package was invisible no
   * matter what the app declared (#4700, same defect class as cloud#1013).
   */
  hostRoot?: string;
  /**
   * [#22301] Boot the app from its COMPILED artifact, the `objectstack.json`
   * that `objectstack build` writes, instead of from the configuration's
   * source. A path, resolved against {@link BootOptions.hostRoot} (so
   * `'dist/objectstack.json'` names the app's own build), or an `http(s)://`
   * URL.
   *
   * ## Why
   *
   * The build lowers each inline hook `handler` and action `target` it can
   * into a metadata-only `body`, and the body is what a deployment runs: in
   * the runtime's QuickJS sandbox, against the sandbox's `ctx`. A source boot
   * runs the function in-process, against the host's `ctx`. The two can
   * disagree: a handler can pass every in-process test and throw once lowered,
   * or refuse with a different error. Only a boot of the artifact shows it.
   * With this option every door on the stack (`hooks.run`, `actions.run`,
   * `api`, …) runs what the build shipped, and a refusal is what the
   * body-only path answers: the sandbox's `SandboxError`, not the function's
   * own error.
   *
   * ## What it boots
   *
   * The artifact is read by the runtime's own artifact loader
   * (`loadArtifactBundle`, `@objectstack/runtime`, with the options
   * `createStandaloneStack` reads it with) and mounted as the app, the bundle
   * `AppPlugin` binds, seeds and serves, in the slot the configuration takes
   * on a source boot. `AppPlugin` binds a hook's `body` ahead of its
   * `handler`, through the same sandbox runner on every artifact boot. A
   * local artifact gets its `objectstack-runtime.*.mjs` merged, as every
   * local artifact boot merges it, so a callable the build could NOT lower
   * still runs in-process from it, as under `objectstack start`. A remote
   * artifact never gets it. `objectstack build --strict-body` refuses such a
   * callable at build time, which makes the artifact body-only.
   *
   * Everything else is still composed from `config`, by the one composition
   * rule (see {@link bootStack}): its `requires`, its own `plugins`, its
   * declared default profile, its datasources. `objectstack serve <config>`
   * composes the same way, from the configuration module, with the compiled
   * artifact as the app. So `config` is the configuration the artifact was
   * built from, and the boot refuses an artifact that names another app
   * (`RESOURCE_CONFLICT`, `status: 409`). An artifact that cannot be loaded
   * is refused too (`RESOURCE_NOT_FOUND`, `status: 404`), never replaced by
   * the source. A stale artifact boots stale bodies: build before the run.
   *
   * [#36274] The `metadata` slot is the door `objectstack dev` composes for
   * an artifact: a `MetadataPlugin` that loads this same file, ahead of the
   * app, which then leaves the four security collections to it
   * (`securityMetadataRegistrar: 'artifact-door'`). So the metadata service
   * holds each object as its own package wrote it, the copy a seed reads on
   * `os dev`, and a field another package adds through `objectExtensions`
   * is in the engine's folded schema only. A `MetadataPlugin` in
   * {@link BootOptions.extraPlugins} takes the door's place.
   *
   * ⛔ Nothing is lowered here. The build's lowering lives in
   * `@objectstack/cli`, which depends on this package, so the caller builds
   * the artifact and this boot reads it.
   *
   * ⛔ An artifact carries no `onEnable`. For a configuration that mounts no
   * plugin instance, `objectstack serve <config>` grafts the module's
   * `onEnable` onto the artifact's bundle (a `@objectstack/cli` rule this
   * package cannot import), and an artifact-only deployment has none. So a
   * configuration carrying one is refused (`INVALID_REQUEST`, `status: 400`)
   * rather than booted without it.
   */
  artifact?: string;
  /**
   * Register `@objectstack/service-automation` so authored flows execute against
   * the real stack. The plugin seeds the built-in node executors and, at start(),
   * pulls every flow in the app config from the ObjectQL registry and registers
   * it — so `POST /api/v1/automation/:name/trigger` actually runs the flow's
   * nodes. Without this the dispatcher's automation routes resolve no `automation`
   * service and flow execution is unreachable. Opt-in (like `multiTenant`) so the
   * default boot stays lean for apps that don't exercise flows. Default `false`.
   *
   * Boots the plugin's OWN default (`suspendedRunStore: 'auto'` — persist to
   * `sys_automation_run` when an ObjectQL engine is present), so this layer
   * exercises the same assembly a real deployment gets. It used to hardcode
   * `'memory'`, which made the durable path **structurally unreachable** from
   * every dogfood/e2e fixture (#4470): engine-side persistence was unit-tested
   * against a fake table and the approval chain was e2e-tested wholly in
   * memory, while the ASSEMBLY between them — is the object registered, is the
   * table created, is the store actually attached — was covered by nothing.
   * #4420 grew in exactly that gap.
   *
   * Pass `{ suspendedRunStore: 'memory' }` to opt a fixture back out.
   *
   * [#22301] An app that DECLARES `requires: ['automation']` gets the service
   * without this option, as it does under `objectstack serve` (see
   * `./required-providers.ts`). Set it anyway for an app that does not declare
   * it, or for the `suspendedRunStore` choice above: with it set, this option's
   * instance is the one the boot keeps. Either way the service is handed
   * {@link BootOptions.hostRoot} as its `packageRoot`.
   */
  automation?: boolean | { suspendedRunStore?: 'auto' | 'memory' };
  /**
   * Back the in-process SQLite database with a FILE instead of `:memory:`.
   *
   * The default in-memory database dies with the kernel, which makes one
   * question unaskable in this harness: does state written by one process
   * survive into the next? Point two sequential `bootStack` calls at the same
   * path and the second is a genuine COLD BOOT over the first's data — the
   * restart a durable suspended run has to survive (ADR-0019). Callers own the
   * file's lifetime (create it under a temp dir, delete it after).
   *
   * **`stop()` is the durability boundary.** When it returns, everything
   * committed before it is on disk: the kernel shutdown runs the datasource
   * plugin's `destroy()` → `disconnect()` → the driver's final flush. Nothing
   * else is needed — no explicit flush, no sleep — and a cold boot that finds
   * tables but no rows is a driver bug, not a fixture that forgot to wait
   * (which is exactly what #4518 turned out to be).
   */
  databaseFile?: string;
  /**
   * The default datasource's driver. Default `'sqlite-wasm'` — the pure-JS
   * in-memory SQLite this harness has always booted, and the driver a real
   * `objectstack dev` uses.
   *
   * `'memory'` boots `@objectstack/driver-memory` instead, which is the OTHER
   * half of a two-driver equivalence measurement: the two drivers reach the
   * analytics service through DIFFERENT strategies (`NativeSQLStrategy` compiles
   * raw SQL on a SQL driver; the memory driver cannot run raw SQL, so the query
   * falls through to `ObjectQLStrategy` and the engine's middleware). A gate
   * that asserts the two doors reach ONE verdict cannot be written against one
   * driver — asking on `sqlite-wasm` alone is exactly how the strategies were
   * allowed to disagree about the security boundary.
   *
   * ⛔ It is NOT a general "run any fixture on memory" switch. The memory driver
   * does not implement every SQL behaviour this harness's other gates depend
   * on; use it where the DRIVER is the variable under test.
   *
   * `'postgres'` boots on the PostgreSQL server {@link BootOptions.databaseUrl}
   * names, which is then required. It is the engine for a test about
   * several users acting at the same moment: the other two run writers one
   * after another, so a test for overselling is green on them whether the app
   * is right or wrong. The tables live in a schema of this boot's own, which
   * `stop()` drops, as a failed boot does; a process that ends without `stop()`
   * leaves its `os_verify_…` schema behind. Everything else is as on the
   * default engine: the in-process handle, the in-memory stand-ins for the
   * managed datasources the app declares, and the in-memory knowledge store.
   */
  databaseDriver?: 'sqlite-wasm' | 'memory' | 'postgres';
  /**
   * The PostgreSQL database of `databaseDriver: 'postgres'`, as
   * `postgres://user:password@host:5432/database`. Refused with any other
   * driver. The URL names the host and the database itself: no environment
   * variable is read in its place.
   *
   * The database must be empty, and the role must be allowed to create a schema
   * in it. One that holds a table, view or sequence is refused
   * (`RESOURCE_CONFLICT`, `status: 409`), so a URL that names a real database
   * by mistake is never written to. The `os_verify_…` schemas of other boots
   * do not count, so many test files can share one database.
   */
  databaseUrl?: string;
  /**
   * Extra plugins to register between the app/service pairs and the
   * SecurityPlugin — the slot where `objectstack dev` auto-loads optional
   * service pairs the lean harness omits (e.g. `StorageServicePlugin` +
   * `AuditPlugin` for the attachments surface). Registered in array order.
   * Default `[]`.
   *
   * [#22301] Not for what `objectstack serve` composes from the configuration:
   * the boot mounts the providers the app's `requires` names and the always-on
   * slate `serve` mounts for every app, each built from the app's configuration
   * by `serve`'s rules (see `./required-providers.ts`), and the plugins in the
   * app's own `plugins` array, by `serve`'s rule for an entry
   * (`materializeStackPlugin`, `@objectstack/core`). A plugin here TAKES
   * PRECEDENCE over both, by identity:
   *
   *  - over a provider it IS (exact `name` or class name, `serve`'s "an
   *    explicit instance wins" rule) — the capability is skipped whole, so a
   *    suite that needs a provider configured its own way (a storage root, a
   *    mail transport) passes its instance here;
   *  - over an entry of the app's `plugins` array that has the same `name`,
   *    the identity the kernel registers a plugin under — that entry is not
   *    mounted, and this instance is the one the boot keeps.
   *
   * So a suite that needs one of those configured its own way passes it here.
   *
   * [#36274] A `MetadataPlugin` (`@objectstack/metadata`) here is the one
   * exception to the slot: it is registered in the `metadata` slot, ahead of
   * the app, where `objectstack dev` registers its artifact door, so one that
   * loads an artifact has loaded it before the app's inline seed reads the
   * metadata service. The harness then composes no `MetadataPlugin` of its own.
   *
   * {@link BootOptions.security} and {@link BootOptions.analytics} take
   * precedence over an app plugin of the same `name` the same way.
   */
  extraPlugins?: unknown[];
  /**
   * The specifier `multiTenant: true` resolves from the host app. Defaults to
   * the real subject, {@link ORGANIZATIONS_PKG}; ⛔ production callers never
   * pass it.
   *
   * ## Why it exists (#17911, the same repair #16539 / #16552 landed)
   *
   * Every verdict this boot path reaches is a statement about what a host root
   * HAS and, just as load-bearing, what it has NOT got. Until ADR-0132 / #16215
   * the second half came free: `@objectstack/organizations` was cloud-private,
   * so a temp host that declared it and did not install it was unresolvable by
   * construction. It is a tracked workspace package now; pnpm's hoisted store
   * carries it and every `pnpm exec`-launched runner (vitest's bin shim
   * included) exports a `NODE_PATH` that reaches that store. From then on a
   * "declared, not installed" fixture's verdict was a function of whether an
   * unrelated package had been BUILT — green on CI, whose test graph never
   * builds it, red on any tree that had run a full local build.
   *
   * The visible half of that is a false red. The half that matters is the quiet
   * one: a fixture whose subject is reachable is no longer deciding what the
   * host root has, and nothing says so. So a case that needs the absence to be
   * a property of ITS OWN directory hands in a name this workspace can never
   * contain (`@fixture/*`) and proves the absence rather than assuming it — and
   * no workspace name is safe from becoming one.
   *
   * ⛔ It does NOT rename the package in the operator-facing sentence: the error
   * this boot throws names {@link ORGANIZATIONS_PKG} literally, because in every
   * production boot that is the subject. Only the specifier moves.
   */
  organizationsPackage?: string;
}

/** One entry of the app's own `plugins` array, resolved, and how a refusal names it. */
interface AppPluginEntry {
  plugin: unknown;
  label: string;
}

/** A plugin's registered `name` — the identity the kernel keys it by. */
function registeredName(plugin: unknown): string | undefined {
  const name = (plugin as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

/**
 * [#22301] The plugins of the app's own `plugins` array, each resolved by
 * `objectstack serve`'s rule for an entry (`materializeStackPlugin`,
 * `@objectstack/core`: a string is a package specifier, a plain bundle is
 * wrapped into `AppPlugin`, an instance is itself), minus every entry whose
 * `name` a caller-handed instance already has — that instance takes precedence
 * (see BootOptions.extraPlugins).
 *
 * `name` is the precedence key because it is the kernel's identity for a
 * plugin: two plugins with different names both run, and of two with one name
 * the kernel keeps one. A class-name match is deliberately NOT used here —
 * every bundle entry becomes an `AppPlugin`, so a caller's own `AppPlugin`
 * would silently drop every bundle the app declares.
 *
 * Reads the top-level `plugins` only, as `serve` does; `devPlugins` is the
 * `objectstack dev`-only addition `serve` does not mount, and is not read.
 */
async function resolveAppPlugins(
  config: unknown,
  opts: { hostRoot: string; callerInstances: readonly unknown[] },
): Promise<AppPluginEntry[]> {
  const declared = (config as { plugins?: unknown } | null | undefined)?.plugins;
  // Absent (or `null`) is no plugins, as `serve`'s `config.plugins || []` reads it.
  if (declared === undefined || declared === null) return [];
  if (!Array.isArray(declared)) {
    throw new Error(
      `verify: the configuration's \`plugins\` is ${typeof declared}, not an array, so bootStack cannot mount it ` +
        'the way objectstack serve mounts the plugins an app declares. Declare `plugins` as an array of plugin ' +
        'instances, bundles or package names.',
    );
  }
  const callerNames = new Set(
    opts.callerInstances.map(registeredName).filter((n): n is string => n !== undefined),
  );
  let importer: ((specifier: string) => Promise<unknown>) | undefined;
  const resolved: AppPluginEntry[] = [];
  for (const [index, entry] of declared.entries()) {
    const at = typeof entry === 'string' ? `plugins[${index}] ('${entry}')` : `plugins[${index}]`;
    let plugin: unknown;
    try {
      plugin = await materializeStackPlugin(entry, {
        importSpecifier: (specifier) => {
          // Host-anchored, as `serve` loads an app-declared package (the
          // `multiTenant` import below uses the same helper the same way).
          importer ??= createHostImporter(opts.hostRoot, {
            fallbackImport: (s) => import(/* webpackIgnore: true */ s),
          });
          return importer(specifier);
        },
        wrapBundle: (bundle) => new AppPlugin(bundle as any),
      });
    } catch (e) {
      throw new Error(
        `verify: the app's ${at} could not be loaded: ${(e as Error).message}. bootStack mounts the plugins of ` +
          "the app's own `plugins` array as `objectstack serve` does, and does not boot on without one. A package " +
          `name resolves from the app's root, BootOptions.hostRoot (${opts.hostRoot}): declare and install it ` +
          "there, or pass the app's directory as hostRoot. A relative path never resolves from the app " +
          '(`serve` refuses it); write a package name or an absolute URL.',
      );
    }
    const name = registeredName(plugin);
    if (name !== undefined && callerNames.has(name)) continue;
    resolved.push({ plugin, label: name !== undefined ? `${at} '${name}'` : at });
  }
  return resolved;
}

/**
 * [#22301] Configurations with a live `bootStack` kernel in this process, and
 * the app-plugin instances those kernels mounted — the instance rule's two
 * keys (see {@link bootStack}). Weak, so a configuration nobody holds any more
 * is never kept alive by having booted once.
 */
const LIVE_CONFIGURATIONS = new WeakSet<object>();
const LIVE_APP_PLUGINS = new WeakSet<object>();

/** How a configuration names itself in a refusal: its manifest id, else its name. */
function configurationLabel(config: unknown): string {
  const id = appIdOf(config);
  return id !== undefined ? `'${id}'` : '(no manifest id)';
}

/** The app id a configuration or an artifact names: its manifest id, else its id, else its name. */
function appIdOf(stack: unknown): string | undefined {
  const c = stack as { manifest?: { id?: unknown }; name?: unknown; id?: unknown } | null | undefined;
  const id = c?.manifest?.id ?? c?.id ?? c?.name;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** A refusal of the boot call itself, in the ADR-0112 shape (`code` + `status`) a test asserts on. */
function bootRefusal(message: string, code: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

/**
 * [#22301] The compiled artifact `BootOptions.artifact` names, as the
 * runtime's own artifact loader hands it back: the bundle the boot mounts as
 * the app in place of `config`. Refuses, before anything is booted, an
 * artifact the loader cannot read, one that names another app than `config`,
 * and a `config` carrying an `onEnable` no artifact carries (see
 * BootOptions.artifact for each).
 */
async function loadCompiledArtifact(
  artifact: unknown,
  config: unknown,
  hostRoot: string,
): Promise<{ bundle: Record<string, unknown>; location: string }> {
  if (typeof artifact !== 'string' || artifact.trim() === '') {
    throw bootRefusal(
      `verify: BootOptions.artifact must name a compiled artifact (a path or an http(s):// URL), not ` +
        `${JSON.stringify(artifact)}.`,
      'INVALID_REQUEST',
      400,
    );
  }
  if (typeof (config as { onEnable?: unknown } | null | undefined)?.onEnable === 'function') {
    throw bootRefusal(
      `verify: configuration ${configurationLabel(config)} carries an \`onEnable\`, and BootOptions.artifact ` +
        'boots the compiled artifact, which carries none. An artifact-only deployment never runs it, and ' +
        '`objectstack serve <config>` grafts it from the configuration module, a rule this package cannot ' +
        'import. Pass the configuration without `onEnable` to test what the artifact runs, or boot the ' +
        'source configuration to test `onEnable`.',
      'INVALID_REQUEST',
      400,
    );
  }
  // Every artifact boot reads it this way (`createStandaloneStack`): a local
  // file has its runtime module merged, a remote one never does.
  const location = isHttpUrl(artifact) ? artifact : resolvePath(hostRoot, artifact);
  const bundle: unknown = await loadArtifactBundle(location, { tag: '[verify]', unwrapEnvelope: true });
  if (bundle === null || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw bootRefusal(
      `verify: BootOptions.artifact names ${location}, and no compiled artifact could be loaded from it (the ` +
        "loader's own line above says whether it is absent or unreadable). Build it first: `objectstack build` " +
        "in the app's root writes dist/objectstack.json. A relative path resolves against BootOptions.hostRoot " +
        `(${hostRoot}). The boot does not fall back to the source configuration.`,
      'RESOURCE_NOT_FOUND',
      404,
    );
  }
  const want = appIdOf(config);
  const got = appIdOf(bundle);
  if (want !== undefined && got !== want) {
    throw bootRefusal(
      `verify: the artifact at ${location} is app ${got === undefined ? '(no manifest id)' : `'${got}'`}, and ` +
        `the configuration it was handed with is app '${want}'. BootOptions.artifact boots the artifact built ` +
        'from that configuration, which composes the rest of the stack. Build this configuration, or pass the ' +
        'configuration this artifact was built from.',
      'RESOURCE_CONFLICT',
      409,
    );
  }
  return { bundle: bundle as Record<string, unknown>, location };
}

/** Whether a plugin is `@objectstack/metadata`'s `MetadataPlugin`, by its registered name or its class name. */
function isMetadataPlugin(plugin: unknown): boolean {
  return (
    registeredName(plugin) === 'com.objectstack.metadata' ||
    (plugin as { constructor?: { name?: unknown } } | null | undefined)?.constructor?.name === 'MetadataPlugin'
  );
}

/**
 * The instance rule's refusal — the ADR-0112 shape (`code` + `status`) a test
 * asserts on, with `RESOURCE_CONFLICT` from the standard catalog: the
 * configuration is held by a live kernel, and the second boot conflicts with it.
 */
function instanceRuleRefusal(message: string): Error {
  return Object.assign(new Error(message), { code: 'RESOURCE_CONFLICT', status: 409 });
}

// [#22301] Three remedies, and the third is spelled by a measurement: a boot
// keeps live references into the configuration's nested definitions (the
// registry stores each object as a shallow copy whose field definitions are
// the authored objects — `@objectstack/objectql` `registry.ts`,
// `definition: { ...schema, name: fqn }`; and the engine's `registerApp` writes
// `objDef.name` into a map-form `objects` entry in place). So a `{ ...config }`
// spread is NOT a configuration of its own, and the remedy names building it
// again instead.
const INSTANCE_RULE_REMEDY =
  'stop() the live stack before booting this configuration again; or share it: bootStackOnce(config, opts) ' +
  'hands every caller with the same config and options object the one boot; or, to keep two stacks live at ' +
  'once, boot the second on a configuration of its own, BUILT AGAIN (call its builder once more, or import a ' +
  'fresh module instance of it), never a `{ ...config }` copy, which shares the nested definitions and plugin ' +
  'instances a live boot holds.';

/** One boot's hold on its configuration and on the app-plugin instances it mounts. */
interface ConfigurationClaim {
  /** Hold these app-plugin instances too; refuses one another live kernel already mounted. */
  holdAppPlugins(entries: ReadonlyArray<{ plugin: unknown; label: string }>): void;
  /** Let go of everything held. Idempotent. */
  release(): void;
}

/**
 * Claim `config` for one live kernel, or refuse — synchronously, before the
 * boot awaits anything, so two boots started together are refused too.
 */
function claimConfiguration(config: unknown): ConfigurationClaim {
  const key = config !== null && typeof config === 'object' ? (config as object) : undefined;
  if (key && LIVE_CONFIGURATIONS.has(key)) {
    throw instanceRuleRefusal(
      `verify: configuration ${configurationLabel(config)} already has a live bootStack kernel in this process. ` +
        'One configuration supports one live kernel at a time: the plugins in its own `plugins` array are ' +
        'module-level instances, and a live kernel holds references into its nested definitions, so a second ' +
        'kernel would share both. ' +
        INSTANCE_RULE_REMEDY,
    );
  }
  if (key) LIVE_CONFIGURATIONS.add(key);
  const heldPlugins: object[] = [];
  let released = false;
  return {
    holdAppPlugins(entries) {
      for (const { plugin, label } of entries) {
        if (plugin === null || typeof plugin !== 'object') continue;
        if (LIVE_APP_PLUGINS.has(plugin)) {
          throw instanceRuleRefusal(
            `verify: the app's ${label} is already mounted by another live bootStack kernel in this process — ` +
              `configuration ${configurationLabel(config)} is a copy of one that is booted, and a copy carries ` +
              'the same plugin instances. One configuration supports one live kernel at a time. ' +
              INSTANCE_RULE_REMEDY,
          );
        }
      }
      for (const { plugin } of entries) {
        if (plugin === null || typeof plugin !== 'object') continue;
        LIVE_APP_PLUGINS.add(plugin);
        heldPlugins.push(plugin);
      }
    },
    release() {
      if (released) return;
      released = true;
      if (key) LIVE_CONFIGURATIONS.delete(key);
      for (const plugin of heldPlugins) LIVE_APP_PLUGINS.delete(plugin);
    },
  };
}

/**
 * Boot an app config in-process and return a live verification stack.
 *
 * `config` is `defineStack` output, which is what an app's configuration
 * module exports and what `objectstack verify` loads: a raw object literal is
 * not parsed here, so it registers its fields as authored, without the spec's
 * parse defaults (an `autonumber` that authors no `unique` gets no unique
 * scope and no index).
 *
 * `NODE_ENV` is forced to `development` so the auth plugin's dev-admin
 * bootstrap provisions a known, loginable admin (mirrors `objectstack dev`).
 *
 * ## What it composes — one composition rule (#22301, ruling A)
 *
 * For one configuration, what `objectstack serve` composes from it: the
 * harness's service set, its `metadata` slot held by the artifact-less
 * `MetadataPlugin` (`@objectstack/metadata`) `serve` composes for a host
 * configuration, so a declared `apis` endpoint is matched as `serve` matches
 * it (a `MetadataPlugin` in {@link BootOptions.extraPlugins}, registered in
 * that slot ahead of the app, or one in the app's `plugins` takes its place;
 * with {@link BootOptions.artifact}, the `MetadataPlugin` that loads the
 * artifact, as `objectstack dev` composes it); the providers `serve` mounts for it — the ones the
 * app's `requires` names and the always-on slate `serve` mounts for every app
 * (`queue`, `job`, `cache`, `settings`, `email`, `storage`, `sms`, `sharing`,
 * `messaging`, `analytics`, `package-registry`), each built from the app's
 * configuration the way `serve` builds it: the app's `analyticsCubes`, its
 * `email` / `sms` blocks with the `OS_EMAIL_*` / `OS_SMS_*` environment over
 * them, the `OS_STORAGE_LOCAL_ROOT` storage root (`./required-providers.ts`);
 * the accounts its `demoStaff` declares, created before the seed that names
 * them (a multi-tenant boot creates none, and runs no inline seed);
 * and the plugins in the app's own `plugins` array, by `serve`'s rule for an
 * entry — with {@link BootOptions.extraPlugins} taking precedence by
 * identity, and every app-relative path anchored to
 * {@link BootOptions.hostRoot}. A provider or an entry of that array that
 * cannot be built, loaded or registered fails the boot, with its remedy. There
 * is no switch: an app's tests boot what the app declares, so a plugin the app
 * forgot to declare, or a mail configuration no transport can deliver
 * through, fails in its tests the way it would in production.
 *
 * Not composed here, because they are decisions about a server PROCESS rather
 * than about the configuration: `serve`'s MCP endpoint (`OS_MCP_SERVER_ENABLED`)
 * and its pinyin search (`OS_SEARCH_PINYIN_ENABLED`, which `serve` stamps from
 * the stack's locales). A suite that exercises either passes the provider in
 * {@link BootOptions.extraPlugins}.
 *
 * ### The app: the configuration, or the artifact built from it
 *
 * By default the app this boot mounts is `config` itself, so a hook's inline
 * `handler` runs in-process. {@link BootOptions.artifact} mounts the compiled
 * artifact `objectstack build` wrote from `config` in its place, read by the
 * runtime's own artifact loader, so each hook and action runs the `body` the
 * build lowered it to, in the runtime's sandbox, as a deployment runs it. The
 * composition above is read from `config` either way.
 *
 * ### Offline CI: `OS_CLOUD_URL=off`
 *
 * An app whose `plugins` array wires marketplace-facing plugins (the
 * `@objectstack/cloud-connection` set) gets them mounted here, as `serve`
 * mounts them, and their marketplace routes reach the control plane they are
 * pointed at — by default the public ObjectStack catalog. A suite that must
 * stay offline sets `OS_CLOUD_URL=off` in its environment before the
 * configuration module is imported: a configuration that reads the URL with
 * `resolveCloudUrl()` (`@objectstack/cloud-connection`) then declines the
 * marketplace, the same switch a fully-offline `serve` uses.
 * `packages/qa/dogfood` sets it in its vitest config.
 *
 * ## The seed is in when it returns (#45202)
 *
 * However long the app's seed takes, the stack returned holds all of it: a seed
 * past the budget a server gives it goes on while the kernel starts, and the
 * boot waits for it at its end, saying so once in the log. It has no limit of
 * its own; the caller's (a test's timeout) ends it. A seed that drops rows is
 * reported by the seeder and by `readSeedOutcome`, and does not fail the boot.
 *
 * ## The instance rule: one live kernel per configuration, per process
 *
 * A second `bootStack` of the SAME configuration object while the first is
 * still live is refused with `RESOURCE_CONFLICT` (`status: 409`), so the
 * module-level plugin instances in its `plugins` array are never mounted by two
 * kernels at once. A copy of a booted configuration (`{ ...config }`) is
 * refused the same way when it carries an app-plugin instance a live kernel
 * mounted. Live means from the call until `stop()` resolves, or until the boot
 * fails. Booting again after `stop()` is fine, and {@link bootStackOnce}
 * shares one boot among callers instead of starting a second.
 *
 * A suite that needs two stacks of one app live at once (two postures, two
 * option sets) boots the second on a configuration of its own, BUILT AGAIN —
 * its builder called once more, or a fresh module instance of the module that
 * exports it. A `{ ...config }` spread is not one: a live boot holds references
 * into the configuration's nested definitions as well as its plugin instances.
 */
export async function bootStack(
  config: any,
  opts: BootOptions = {},
): Promise<VerifyStack> {
  const postgres = resolvePostgresStore(opts);
  const claim = claimConfiguration(config);
  try {
    return await bootClaimed(config, opts, claim, postgres);
  } catch (e) {
    try {
      await postgres?.drop();
    } catch (dropError) {
      // The boot's own error is the answer; the schema left behind is named beside it.
      console.error((dropError as Error).message);
    }
    claim.release();
    throw e;
  }
}

/**
 * The hooks, actions and jobs whose `handler` is a function the build bundles
 * into a `body` (#13718). The kernel runs no such function: an action and a job
 * would do nothing, and a hook would run here, outside the sandbox and without
 * its capability list, and pass a test that the shipped app fails.
 */
function unbundledHandlers(config: any): string[] {
  const list = (value: unknown): any[] =>
    (Array.isArray(value) ? value : Object.values(value ?? {})).filter((item) => item && typeof item === 'object');
  const found = new Set<string>();
  const add = (slot: string, items: unknown): void => {
    for (const item of list(items)) {
      if (typeof item.handler !== 'function' || item.body !== undefined) continue;
      if (slot !== 'hook' || item.capabilities !== undefined) found.add(`${slot} '${item.name}'`);
    }
  };
  for (const stack of [config, ...list(config?.packages).map((entry) => entry.manifest)]) {
    add('hook', stack?.hooks);
    add('job', stack?.jobs);
    add('action', stack?.actions);
    for (const object of list(stack?.objects)) add('action', object.actions);
  }
  return [...found];
}

/** How often {@link seedsLanded} reads the kernel again while it waits. */
const SEED_WAIT_TICK_MS = 250;
/** How long {@link seedsLanded} gives the `app:seeded` handlers once every row is in. */
const SEED_FOLLOW_UP_MS = 10_000;

/**
 * Wait until every seed this boot started has landed (#45202).
 *
 * `AppPlugin` races an app's inline seed against a budget and past it lets the
 * kernel start, with the seed going on in the background. A server wants that;
 * a test that got the stack then would read a seed with its last rows missing.
 * So the boot goes on past the budget here too, and this waits at its end.
 *
 * What it reads is the kernel's `seed-settlement` tally, never the rows: only a
 * source still writing is waited for, so a boot with no seed, a seed inside its
 * budget and a suppressed one (multi-tenant) all return at once, and several
 * sources are waited for together. A seed that fails settles as well; its report
 * stays the seeder's own.
 *
 * Settling is not yet the end: the platform hands the seeded rows to their owner
 * and binds seeded members on `app:seeded`. The handler added here is the last
 * of that hook's, so it runs when those have finished. One that throws ends the
 * hook before it, which is why that part of the wait has a limit.
 *
 * There is no limit on the seed itself: the log says once what the boot waits
 * for, and the caller's own limit (a test's timeout) ends it. A kernel that
 * stops meanwhile will not finish its seed, so the boot fails with that reason.
 */
async function seedsLanded(kernel: ObjectKernel, label: string): Promise<void> {
  const writing = () => readSeedSettlement(kernel)?.inFlight ?? 0;
  if (writing() === 0) return;
  const { context } = kernel as unknown as { context: PluginContext };
  context.logger.warn(
    `[verify] bootStack waits for the seed of ${label} to finish (${writing()} source(s) still writing), `
      + 'and returns the stack then.',
  );
  let tick: ReturnType<typeof setInterval> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      context.hook('app:seeded', () => {
        if (writing() === 0) resolve();
      });
      let settledFor = 0;
      tick = setInterval(() => {
        if (!kernel.isRunning()) {
          reject(new Error(`verify: the kernel of ${label} stopped while bootStack waited for its seed to finish.`));
          return;
        }
        settledFor = writing() === 0 ? settledFor + SEED_WAIT_TICK_MS : 0;
        if (settledFor < SEED_FOLLOW_UP_MS) return;
        context.logger.warn(
          `[verify] the seed of ${label} is in, but an \`app:seeded\` handler failed or did not finish within `
            + `${SEED_FOLLOW_UP_MS / 1000} s; bootStack returns without it.`,
        );
        resolve();
      }, SEED_WAIT_TICK_MS);
    });
  } finally {
    clearInterval(tick);
  }
}

/** {@link bootStack}'s boot, under a claim the caller holds and releases on failure. */
async function bootClaimed(
  config: any,
  opts: BootOptions,
  claim: ConfigurationClaim,
  postgres: PostgresStore | undefined,
): Promise<VerifyStack> {
  // A declared managed datasource on a driver id the platform does not ship
  // (a plugin's) cannot be stood in, so the boot is refused before anything is
  // composed, naming each one (`./managed-datasource-stand-in.ts`). No switch.
  const unstandable = unstandableManagedDatasources(config);
  if (unstandable.length > 0) throw new Error(unstandableManagedDatasourceRefusal(unstandable));

  const unbundled = opts.artifact === undefined ? unbundledHandlers(config) : [];
  if (unbundled.length > 0) {
    throw bootRefusal(
      `verify: ${configurationLabel(config)} holds \`handler\` functions that only a build turns into scripts: `
        + `${unbundled.join(', ')}. Run \`os build\` and boot what it wrote: `
        + "bootStack(config, { artifact: 'dist/objectstack.json' }).",
      'INVALID_REQUEST',
      400,
    );
  }

  process.env.NODE_ENV = 'development';
  // Package-authored scheduled work runs by default on a deployment. A booted
  // test stack must not: a job ticking beside the assertions writes rows they
  // did not ask for. Only when nobody chose; a caller that is about schedules
  // sets the variable to `true`.
  process.env[SCHEDULED_WORK_ENV] ??= 'false';

  // [#7762] `orgContext` and `multiTenant` are two owners of one invariant —
  // refuse the combination rather than boot the weaker of them silently. See
  // BootOptions.orgContext ("Composition with `multiTenant`") for why each
  // spelling is refused; the `'posture-only'` half is the load-bearing one,
  // because there the flag would be a pure no-op that still reads as coverage.
  if (opts.orgContext && opts.multiTenant) {
    throw new Error(
      `verify: orgContext:true does not compose with multiTenant:${JSON.stringify(opts.multiTenant)}. ` +
        (opts.multiTenant === 'posture-only'
          ? "'posture-only' requests the `isolated` posture, and the open default-org bootstrap abstains " +
            'under every walled posture (cloud ADR-0081 D1) — the admin would resolve org-less while the fixture ' +
            'read as org-bound. Drop one of the two options; a posture-gated seam that also needs an ' +
            'org-bound caller needs the real @objectstack/organizations package.'
          : 'the enterprise @objectstack/organizations package owns the org bootstrap under multiTenant:true ' +
            'and already binds the admin. Drop orgContext.'),
    );
  }

  // The host app's root — where `multiTenant` resolves the enterprise package
  // from, the `packageRoot` a required `automation` is handed, and what a
  // relative `artifact` resolves against (#22301).
  const hostRoot = opts.hostRoot ?? process.cwd();
  // [#22301] The app this boot mounts: the configuration itself, or the
  // artifact built from it (see BootOptions.artifact). Read before the posture
  // is requested and the kernel is built, so a refused artifact leaves nothing
  // to undo.
  const compiled =
    opts.artifact === undefined ? undefined : await loadCompiledArtifact(opts.artifact, config, hostRoot);
  const appBundle: unknown = compiled === undefined ? config : compiled.bundle;
  // Here for the same reason: a database that is not empty is refused with
  // nothing to undo.
  await postgres?.open();

  // [ADR-0105 D1] `multiTenant: true` REQUESTS the hard organization wall —
  // posture `isolated`, what `OS_MULTI_ORG_ENABLED=true` historically meant.
  // Since #3559 a walled posture is an explicit operator request resolved from
  // env when AuthPlugin registers the `tenancy` service; mounting the
  // enterprise plugin only ENTITLES it. Without the request the fixture
  // silently boots `single` — no wall, default-org write stamping — and every
  // multi-org proof asserts against the wrong posture. Must be set BEFORE
  // AuthPlugin snapshots the requested posture; an explicit caller-provided
  // OS_TENANCY_POSTURE wins; restored on stop() (and on a failed multi-tenant
  // boot) so later single-tenant boots in the same worker are unaffected.
  const prevTenancyPosture = process.env.OS_TENANCY_POSTURE;
  const requestIsolatedPosture = !!opts.multiTenant && !prevTenancyPosture;
  if (requestIsolatedPosture) process.env.OS_TENANCY_POSTURE = 'isolated';
  // [#11184] A walled posture now REFUSES BOOT unless OS_PLATFORM_OWNER_EMAIL
  // is declared (plugin-auth init), and plugin-security promotes ONLY the
  // account matching it — never the first registrant. A correctly configured
  // walled deployment declares its owner, so the harness does too: the
  // declared owner is the dev admin the harness seeds and signs in as, which
  // keeps every walled fixture's observable state exactly as before (the
  // seeded admin is promoted; a fresh `signUp` stays a plain member). A
  // caller-provided value wins, mirroring the posture knob above; restored on
  // stop() alongside it.
  const bootRunsWalled =
    requestIsolatedPosture || prevTenancyPosture === 'isolated';
  const prevPlatformOwnerEmail = process.env.OS_PLATFORM_OWNER_EMAIL;
  const declareHarnessOwnerEmail = bootRunsWalled && !prevPlatformOwnerEmail;
  if (declareHarnessOwnerEmail) {
    process.env.OS_PLATFORM_OWNER_EMAIL = opts.admin?.email ?? DEFAULT_ADMIN_EMAIL;
  }
  const restoreTenancyPosture = () => {
    if (declareHarnessOwnerEmail) {
      if (prevPlatformOwnerEmail === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
      else process.env.OS_PLATFORM_OWNER_EMAIL = prevPlatformOwnerEmail;
    }
    if (!requestIsolatedPosture) return;
    if (prevTenancyPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = prevTenancyPosture;
  };

  // [#32154] `warn` unless `OS_LOG_LEVEL` says otherwise — see
  // `./boot-log-level.ts` for why, and for how to get the whole log back.
  const bootLogLevel = resolveBootLogLevel();
  const kernel = new ObjectKernel({ logger: { level: bootLogLevel } });

  // Data engine + in-memory SQLite (pure-JS WASM driver — no native build, CI-safe).
  // The default datasource is a DECLARED DEFINITION connected through the
  // shared DatasourceConnectionService (ADR-0062 D1, #3826) — the same boot
  // shape `objectstack dev`/`serve` use since the standalone stack converged,
  // so the dogfood gate exercises the real declared-default connect path (the
  // §Risk mitigation the ADR promised), not the legacy pre-built DriverPlugin
  // escape hatch.
  // Mounted FIRST so its start() runs before any other plugin's: it refuses
  // the boot when a plugin registered a driver under a declared managed
  // datasource's name, which the connection service would keep in place of
  // verify's stand-in, and from then on refuses any registration under such a
  // name of a driver verify's factory did not build while the stand-in does
  // not hold that name — the ledger below, shared with that factory
  // (`./managed-datasource-stand-in.ts`). No switch.
  const managedStandIns = createManagedStandInLedger();
  const managedDriverGuard = createManagedDatasourceDriverGuard(config, managedStandIns);
  if (managedDriverGuard) await kernel.use(managedDriverGuard as never);
  await kernel.use(new ObjectQLPlugin());
  const databaseDriver = opts.databaseDriver ?? 'sqlite-wasm';
  await kernel.use(new DefaultDatasourcePlugin({
    driver: databaseDriver,
    // `opts.databaseFile` makes the database outlive the kernel, so a second
    // boot over the same path is a real cold start (see BootOptions.databaseFile).
    // The memory driver holds no file — it takes no `filename` and a stray one
    // would be config the driver silently ignores.
    config:
      postgres?.config ?? (databaseDriver === 'memory' ? {} : { filename: opts.databaseFile ?? ':memory:' }),
  }));

  // HTTP server (registers the `http-server` IHttpServer service the REST +
  // dispatcher plugins mount their routes onto). Port 0 = ephemeral; we never
  // hit the socket — requests are injected through the Hono app directly.
  await kernel.use(new HonoServerPlugin({ port: 0 }));

  // [#23088] The `metadata` slot, filled the way `objectstack serve` fills it
  // for a host configuration (#22989, `hostConfigMetadataDoor` in the CLI's
  // `serve.ts`): `@objectstack/metadata`'s `MetadataPlugin` with no artifact,
  // the same options, in `serve`'s slot for it — after the HTTP server, before
  // the app. Without it the slot is the kernel's in-memory fallback, which has
  // no `matchEndpoint`, so every `apis` endpoint a stack declares answered
  // `404 ENDPOINT_NOT_FOUND` here and its declared answer under `serve`.
  //   - It reads none of the stack (no `artifactSource`; `lazy` skips the
  //     filesystem priming pass), so `AppPlugin` below stays the single
  //     registrar of the stack's metadata, `apis` and the four security
  //     collections included.
  //   - `rootDir` is the app's root, as `serve` hands it, so the repository the
  //     plugin attaches sits under the app; attaching writes nothing.
  //   - A `MetadataPlugin` the app declares in its own `plugins` takes its
  //     place — `serve`'s "no MetadataPlugin in `plugins`" condition, read on
  //     the same two keys.
  //
  // [#36274] Two boots fill the slot the way `objectstack dev` fills it for a
  // compiled artifact (`createStandaloneStack`, and the CLI's dev artifact
  // door): a `MetadataPlugin` that loads the artifact, registered HERE, ahead
  // of the app.
  //   - `BootOptions.artifact`: the harness composes that door over the same
  //     file, and the app is told the door registers the four security
  //     collections (`securityMetadataRegistrar: 'artifact-door'`), as both
  //     dev boots declare it. One value decides both.
  //   - A `MetadataPlugin` the caller hands in `extraPlugins` is registered in
  //     this slot, not in the `extraPlugins` slot after the app.
  // The order is what a seed reads. The door's `start()` loads each object as
  // its own package wrote it, so a field another package adds through
  // `objectExtensions` is absent from the metadata service's copy, while
  // ObjectQL's one-shot bridge (this kernel has no `environmentId`) had copied
  // the registry's folded object into the empty service a moment earlier.
  // After the app, the door loaded after the inline seed had run, so the seed
  // read the folded copy, and a verify boot resolved a seed that `os dev`
  // stored as a raw natural key. Before the app, the seed reads the copy
  // `os dev` reads.
  // No catch: a boot that cannot compose its `metadata` occupant fails, rather
  // than falling back to the matcher-less one quietly.
  const declaredPlugins = (config as { plugins?: unknown } | null | undefined)?.plugins;
  const callerMetadataPlugins = (opts.extraPlugins ?? []).filter(isMetadataPlugin);
  const declaresMetadataPlugin = Array.isArray(declaredPlugins) && declaredPlugins.some(isMetadataPlugin);
  let composesArtifactDoor = false;
  if (callerMetadataPlugins.length > 0) {
    for (const plugin of callerMetadataPlugins) await kernel.use(plugin as any);
  } else if (!declaresMetadataPlugin) {
    composesArtifactDoor = compiled !== undefined;
    await kernel.use(
      compiled === undefined
        ? new MetadataPlugin({ watch: false, config: { bootstrap: 'lazy' }, rootDir: hostRoot })
        : new MetadataPlugin({
            watch: false,
            artifactWatch: false,
            artifactSource: { mode: 'local-file', path: compiled.location },
            rootDir: hostRoot,
          }),
    );
  }

  // The app under test (objects, datasets, cubes, flows, seed data): the
  // configuration, or [#22301] the compiled artifact `BootOptions.artifact`
  // names, whose hook and action `body`s AppPlugin binds to the sandbox.
  await kernel.use(
    new AppPlugin(appBundle, undefined, composesArtifactDoor ? { securityMetadataRegistrar: 'artifact-door' } : {}),
  );

  // Platform infrastructure `os serve` auto-injects into every served kernel:
  // the `sys_migration` flag ledger (#4243) and the `sys_secret` cipher store
  // (#4270) — the latter is what the LocalCryptoProvider wiring below writes
  // into, and the engine fails CLOSED on secret-field writes without it.
  await kernel.use(new PlatformObjectsPlugin());

  // [ADR-0153 D11] What runs a pull job saved through the metadata API; `os
  // serve` composes it on every served kernel, and without it the save door
  // refuses every `job`.
  await kernel.use(new StoredPullJobsPlugin());

  // Service plugins `objectstack dev` auto-loads for an app of this shape.
  // [#21499] The settings service seals under the harness's in-process key,
  // never under a provider of its own (see `harnessCryptoProvider`).
  const cryptoProvider = harnessCryptoProvider();
  const settingsPlugin = new SettingsServicePlugin({ cryptoProvider });
  await kernel.use(settingsPlugin);
  // [#22301] Built from the app's configuration the way `objectstack serve`
  // builds it — the app's `analyticsCubes` — by the rule both boots read
  // (`resolveCapabilityArgument`, `@objectstack/core`). A caller's instance wins
  // whole (see BootOptions.analytics).
  const analyticsPlugin =
    opts.analytics ??
    new AnalyticsServicePlugin(
      resolveCapabilityArgument('analytics', { stack: config, packageRoot: hostRoot }).argument as ConstructorParameters<
        typeof AnalyticsServicePlugin
      >[0],
    );
  await kernel.use(analyticsPlugin);
  // [ADR-0131 D3 / D11] The production `single` shape, as `objectstack dev` /
  // `serve` boot it: `AuthPlugin`'s defaults, owner bind included. Under
  // `single` the Default Organization is a boot invariant — `AuthPlugin.start()`
  // creates it before any seed loads, whatever `autoDefaultOrganization` says —
  // so every seed row and system write is owned by it, every sign-up is its
  // member, and the platform admin is its owner. There is no organization-less
  // `single` deployment to model any more, so the harness does not pin one:
  // `autoDefaultOrganization: false` would leave only a harness-only admin who
  // is a `member` and not the owner, a standing no deployment has. Full
  // multi-org stays `opts.multiTenant` (the enterprise plugin owns the walled
  // bootstrap; the open one abstains under every walled posture).
  //
  // [ADR-0108 / #3723] Nothing to wire: the organization-role vocabulary is
  // closed, and a stack's declared `position` / `permission` names are
  // positions, not org roles. `membership-role-vocabulary.dogfood.test.ts`
  // boots through this harness and asserts exactly that.
  //
  // [#45083] The stack's `demoStaff`, handed over as `serve` hands it over:
  // the accounts exist before the seed runs, so a seed row that names one of
  // these people lands here as it does under `os dev`. plugin-auth creates
  // them only behind a loopback base URL, so this boot names its own default;
  // `baseUrlDefaulted` says that nobody configured it.
  const demoStaff = (config as { demoStaff?: readonly DemoStaffParsed[] }).demoStaff;
  await kernel.use(new AuthPlugin({
    secret: opts.authSecret ?? harnessAuthSecret(),
    ...(Array.isArray(demoStaff) && demoStaff.length > 0
      ? { demoStaff, baseUrl: 'http://localhost:3000', baseUrlDefaulted: true }
      : {}),
  }));

  // ADR-0062 — datasource connection service (registers 'datasource-connection'),
  // mirroring `objectstack dev`/serve. Without it, AppPlugin's declared-datasource
  // auto-connect (D1/D2) degrades and a federated app would need an `onEnable`
  // driver bridge — so this is what exercises the no-`onEnable` federation path
  // end-to-end in the dogfood gate. Wired only when the app declares datasources
  // (so the vast majority of apps are unaffected); the D2 gate then leaves
  // managed/unrouted datasources metadata-only (e.g. app-crm — unchanged).
  {
    const dsDefs = (config as { datasources?: unknown }).datasources;
    const declaresDatasources = Array.isArray(dsDefs)
      ? dsDefs.length > 0
      : !!dsDefs && typeof dsDefs === 'object' && Object.keys(dsDefs).length > 0;
    if (declaresDatasources) {
      const { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } = await import(
        '@objectstack/service-datasource'
      );
      // Verify's own factory over the one `objectstack dev` uses: a declared
      // MANAGED datasource is built as an ephemeral store of the default
      // store's engine instead of its real connection, the same swap ruling A
      // makes for `default` (`./managed-datasource-stand-in.ts`).
      await kernel.use(new DatasourceAdminServicePlugin({
        driverFactory: createVerifyDatasourceDriverFactory({
          real: createDefaultDatasourceDriverFactory(),
          // ⛔ Never 'postgres': a stand-in is built with no connection of its
          // own, so `pg` would connect it to whatever PGHOST names.
          defaultStore: databaseDriver === 'memory' ? 'memory' : 'sqlite-wasm',
          standIns: managedStandIns,
        }),
      }));
    }
  }

  // Multi-org: the enterprise OrganizationsPlugin (`@objectstack/organizations`,
  // ADR-0105 D12) MUST register BEFORE SecurityPlugin — the latter probes the
  // `org-scoping` service (the historical name the enterprise plugin keeps
  // registering) exactly once at start and caches it, then keeps (vs strips)
  // the wildcard `organization_id` RLS policies accordingly. Mirrors the CLI's
  // ordering for `OS_MULTI_ORG_ENABLED`. `multiTenant` is an explicit opt-in,
  // so a missing package is a hard, actionable error — not a silent
  // single-org downgrade that would flip the fixture's RLS posture.
  if (opts.companies === 'any-number') await kernel.use(new SimulatedMultiCompanyGatePlugin());
  if (opts.multiTenant === 'posture-only') {
    // See BootOptions.multiTenant: activates the walled POSTURE; the open
    // core's wall (insert stamp, Layer 0 read verdict) follows from it.
    // Registered in the enterprise plugin's own slot so every downstream probe
    // (SecurityPlugin's strip decision, the `tenancy` service's `isolationActive`,
    // `requiresService: 'org-scoping'` nav gating) sees one consistent answer —
    // a stack where half the layers believe the wall is up would be a worse lie
    // than either honest posture.
    await kernel.use(new SimulatedOrgScopingPlugin());
  } else if (opts.multiTenant) {
    // #4700: this used a bare `import()`, which Node ESM resolves against the
    // IMPORTER's realpath — `packages/verify`, inside the framework workspace.
    // `@objectstack/organizations` is host-supplied — ADR-0132's entitlement
    // boundary forbids any framework package declaring it, so it only ever lives
    // in the host app's `node_modules` — and the import could never succeed: the
    // message below fired at apps that had already installed the package,
    // telling them to install it again. Resolve from the host app (the project
    // `objectstack verify` runs in) and fall back to this package's own
    // resolution — the same helper `objectstack serve` uses (cloud#1013).
    //
    // #4719: that host resolution is now gated on the host app DECLARING the
    // package. It previously honoured NODE_PATH (a CJS require), so under a pnpm
    // bin shim a fixture app that never declared the enterprise runtime still
    // booted multi-tenant off a hoisted copy — and the RLS posture a fixture
    // then asserted against depended on the launcher.
    //
    // Commit 46d34ab7c: the undeclared FALLBACK is this package's own resolution only if
    // this package supplies it. A bare `import()` written inside
    // `@objectstack/types` resolves against THAT package — which declares
    // `@objectstack/spec` and nothing else — so the helper's documented
    // "falls back to the importing package's own resolution" was not true for
    // any caller until each one handed in its base. `(s) => import(s)` here is
    // literally this module's resolver, so the sentence now holds for
    // `bootStack`. Measured: it changes nothing for THIS specifier —
    // `@objectstack/organizations` resolves from nowhere in the framework
    // workspace, because ADR-0132's entitlement boundary means no framework
    // package declares it — and it is what stops the next app-supplied
    // package added to this path from silently missing `packages/verify`'s own
    // dependencies.
    // #17911: the subject is a parameter with the real package as its default,
    // so a fixture case whose whole content is "this host root does NOT have
    // it" can hand in a name the workspace can never supply. Production callers
    // pass nothing and get `ORGANIZATIONS_PKG` — see BootOptions.organizationsPackage.
    const organizationsPkg = opts.organizationsPackage ?? ORGANIZATIONS_PKG;
    let mod: any;
    try {
      mod = await createHostImporter(hostRoot, {
        fallbackImport: (specifier) => import(/* webpackIgnore: true */ specifier),
      })(organizationsPkg);
    } catch (e) {
      restoreTenancyPosture();
      // One remedy per ABSENCE (#4719), and the branch reads "is the
      // declaration the problem?" — not one kind. "Install/link it in THIS
      // APP" is exactly wrong for an app that already declared it and has a
      // pruned or unbuilt install: it sends the operator back to a correct
      // package.json. #14041's third kind is neither absence — declared,
      // installed, and the package publishes nothing loadable — so that arm
      // prescribes nothing and defers to the importer's own message, which is
      // interpolated at the end of this same error (#14270).
      const kind = hostImportFailureKind(e);
      const remedy =
        kind === 'declared-unresolvable'
          ? `It IS declared in ${hostRoot}'s package.json, so the declaration is not the problem — ` +
            `repair the install there (\`pnpm install\`, un-prune, rebuild its dist).`
          : kind === 'declared-no-loadable-entry'
            ? `It IS declared in ${hostRoot}'s package.json AND installed there, so neither is ` +
              'the problem and no install action can help — the package publishes no entry Node ' +
              "can load. The remedy is in the package; the importer's message below is the " +
              'authority on what it has to publish.'
            : `Install/link it in THIS APP (${hostRoot}) — and DECLARE it in that app's ` +
              'package.json, which is what is actually checked: a package merely reachable through ' +
              'NODE_PATH or a hoisted workspace store is not accepted — to run multi-org fixtures.';
      throw new Error(
        'verify: multiTenant=true requires the enterprise @objectstack/organizations package (migrated from plugin-org-scoping, ADR-0105 D12). ' +
          `${remedy} (${(e as Error).message})`,
      );
    }
    await kernel.use(new mod.OrganizationsPlugin());
  }

  // Automation service — opt-in. Registered before bootstrap so its start()
  // phase pulls the app's flows from the ObjectQL registry (populated by
  // AppPlugin.init) and registers them.
  //
  // #4470: this used to pin `suspendedRunStore: 'memory'`, which meant no
  // dogfood/e2e fixture could reach the DB-backed suspended-run store even in
  // principle — the ASSEMBLY (object registered? table created? store actually
  // attached?) was the one layer neither the engine unit tests nor the
  // approval e2e covered, and #4420 grew there. It now boots the plugin's own
  // `'auto'` default, the same wiring `objectstack dev`/`serve` get, and a
  // fixture that wants the old behaviour asks for it explicitly.
  let automationPlugin: unknown;
  if (opts.automation) {
    const { AutomationServicePlugin } = await import('@objectstack/service-automation');
    const automationOpts = typeof opts.automation === 'object' ? opts.automation : {};
    automationPlugin = new AutomationServicePlugin({
      ...(automationOpts.suspendedRunStore ? { suspendedRunStore: automationOpts.suspendedRunStore } : {}),
      // [#22301] The app's root, as `serve` hands it — see BootOptions.hostRoot.
      packageRoot: hostRoot,
    });
    await kernel.use(automationPlugin as any);
  }

  // Caller-supplied optional service pairs (see BootOptions.extraPlugins).
  // Before SecurityPlugin, mirroring the CLI's ordering for service pairs.
  // A `MetadataPlugin` among them is already registered, in the `metadata`
  // slot above (#36274).
  for (const plugin of opts.extraPlugins ?? []) {
    if (callerMetadataPlugins.includes(plugin)) continue;
    handHarnessCryptoToAuditPlugin(plugin, cryptoProvider);
    await kernel.use(plugin as any);
  }

  // [#22301] The plugins in the app's own `plugins` array, as `objectstack
  // serve` mounts them. Resolved HERE, before the `requires` providers, because
  // `serve`'s "an explicit instance wins" rule counts them as held; registered
  // below, after the harness's own services, in `serve`'s slot for them. An
  // instance the caller handed this boot takes precedence by identity (see
  // BootOptions.extraPlugins), and the instance rule holds the rest.
  let appPlugins: AppPluginEntry[];
  try {
    appPlugins = await resolveAppPlugins(config, {
      hostRoot,
      callerInstances: [
        ...(opts.extraPlugins ?? []),
        ...(opts.security ? [opts.security] : []),
        ...(opts.analytics ? [opts.analytics] : []),
      ],
    });
    claim.holdAppPlugins(appPlugins);
  } catch (e) {
    restoreTenancyPosture();
    throw e;
  }

  // [#22301] The providers `objectstack serve` mounts for this configuration —
  // the app's `requires` and the always-on slate, each built from the app's
  // configuration — by `serve`'s own rules: the same token rule, table,
  // argument rule and "an explicit instance wins" match (see
  // `./required-providers.ts`). In the `extraPlugins` slot, after it, so a
  // caller's own instance is the one that stays. The harness's sharing service
  // is constructed here so the slate's `sharing` sees it held.
  const sharingPlugin = new SharingServicePlugin();
  try {
    // No `database` on a PostgreSQL boot either: handed that URL, the knowledge
    // store would create a schema `stop()` does not drop.
    const servedProviders = await constructServedProviders({
      config,
      held: [
        settingsPlugin,
        analyticsPlugin,
        sharingPlugin,
        ...(automationPlugin ? [automationPlugin] : []),
        ...(opts.extraPlugins ?? []),
        ...appPlugins.map((entry) => entry.plugin),
      ],
      packageRoot: hostRoot,
    });
    for (const plugin of servedProviders) {
      handHarnessCryptoToAuditPlugin(plugin, cryptoProvider);
      await kernel.use(plugin as any);
    }
  } catch (e) {
    restoreTenancyPosture();
    throw e;
  }

  // [#7001] The app's DECLARED default profile, resolved the one way every boot
  // path resolves it. Character-for-character what `objectstack serve` does
  // (`packages/cli/src/commands/serve.ts`) — the same helper, the same argument
  // — because the two disagreeing was the defect: an app could declare a
  // profile, ship it to users through the CLI, and have every one of its own
  // tests run against a boot that did not include it. A harness whose context
  // differs from the seam it verifies reports green on a difference in
  // production behaviour, which is the one thing it exists not to do.
  //
  // `opts.security` still wins whole — see BootOptions.security for why a
  // caller-supplied plugin is never partially rewritten.
  await kernel.use(opts.security ?? new SecurityPlugin(appSecurityPluginOptions(config)));
  // Sharing service — apps that declare `requires: ['sharing']` rely on it for
  // record-share grants; without it their RLS/sharing rules are inert and the
  // verifier would under-report authorization.
  await kernel.use(sharingPlugin);

  // [#22301] The app's own `plugins` (resolved above), in `serve`'s slot for
  // them: after the services the boot composes itself, so an entry that shares
  // a `name` with one of THOSE supersedes it by the kernel's declared
  // last-one-wins contract, as it does under `serve`; before the route
  // surfaces. `serve` logs an entry it cannot register and boots on; a test
  // boot that went on without a plugin the app declares would pass green on a
  // composition production never runs, so here the boot stops, with the remedy.
  for (const { plugin, label } of appPlugins) {
    handHarnessCryptoToAuditPlugin(plugin, cryptoProvider);
    try {
      await kernel.use(plugin as any);
    } catch (e) {
      restoreTenancyPosture();
      throw new Error(
        `verify: the app's ${label} could not be registered: ${(e as Error).message}. bootStack mounts the ` +
          "plugins of the app's own `plugins` array as `objectstack serve` does, and does not boot on without one. " +
          'Fix that entry, or hand bootStack an instance with the same `name` in `extraPlugins`, which takes its place.',
      );
    }
  }

  // REST + dispatcher route surfaces (mount onto the http-server service).
  // Anonymous access to object data is denied unconditionally (#3963 retired the
  // `requireAuth` opt-out), so every dogfood proof — anonymous-deny, public-form
  // survival, share-links, public-book reads — exercises the one posture a
  // production deployment actually gets.
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));

  // Fire the ready lifecycle: seed data, dev-admin bootstrap, route registration.
  // [#32154] The registry's `[Registry] …` lines follow the kernel's level; it
  // is built, and speaks first, inside this call (see `scopeRegistryLogLevel`).
  const restoreRegistryLogLevel = scopeRegistryLogLevel(registryLevelFor(bootLogLevel));
  try {
    await kernel.bootstrap();
  } catch (e) {
    // The kernel wraps a failed start() in its rollback message, and names the
    // plugin whose code made the call: ObjectQL's, for a registration the guard
    // refused inside its start(). When the guard's refusal is what failed the
    // boot, its own sentence is the answer; any other failure keeps its error.
    const refusal = managedDriverGuard?.refusalIn(e);
    if (refusal !== undefined) throw Object.assign(new Error(refusal), { cause: e });
    throw e;
  } finally {
    restoreRegistryLogLevel();
  }
  // A refusal the caller of `registerDriver` caught and carried on from: the
  // driver never took the name, and the boot is refused all the same.
  if (managedDriverGuard?.refusal !== undefined) {
    try {
      await (await kernel.getServiceAsync<{ close?(): Promise<void> }>('http-server')).close?.();
    } catch {
      /* best-effort */
    }
    try {
      await (kernel as any).shutdown?.();
    } catch {
      /* best-effort */
    }
    restoreTenancyPosture();
    throw new Error(managedDriverGuard.refusal);
  }

  // Secret fields (Field.secret) refuse to persist without a crypto provider —
  // mirror `objectstack dev`, which wires one in development so an app with an
  // encrypted field is exercisable end-to-end. [#21499] The same instance the
  // settings service holds, so every `sys_secret` row shares one key, as in
  // `serve` — but the harness's in-process key, never the host's.
  try {
    const engine = await kernel.getServiceAsync<{ setCryptoProvider?: (p: unknown) => void }>('objectql');
    if (engine && typeof engine.setCryptoProvider === 'function') {
      engine.setCryptoProvider(cryptoProvider);
    }
  } catch {
    /* no engine / no crypto support — secret fields will fail closed, as in prod */
  }

  // [#45202] After the crypto provider is wired, as a server wires it beside a
  // seed that is still writing; before anything below reads a row.
  try {
    await seedsLanded(kernel, configurationLabel(config));
  } catch (e) {
    restoreTenancyPosture();
    throw e;
  }

  const httpServer = await kernel.getServiceAsync<{ getRawApp(): InjectableApp; close?(): Promise<void> }>(
    'http-server',
  );
  const app = httpServer.getRawApp();

  // Same-origin loopback base for request-injection. A *ported* localhost origin
  // matches better-auth's default dev trusted-origins set (`http://localhost:*`),
  // so the in-process dev-admin sign-in passes the CSRF origin check regardless
  // of runtime (a bare `node` CLI vs a test runner) or ambient CORS env. A
  // path-only inject yields `http://localhost` (no port), which does NOT match
  // the `:*` wildcard and gets a 403. Routing is by path; the host:port only
  // shapes `new URL(request.url).origin`, which the auth layer reads.
  const ORIGIN = 'http://localhost:3000';
  const raw = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${path}`, init);
  const api = (path: string, init?: RequestInit) => raw(`${API_PREFIX}${path}`, init);

  const admin = opts.admin ?? { email: DEFAULT_ADMIN_EMAIL, password: DEFAULT_ADMIN_PASSWORD };

  // [#7762] The vacuity guard for `orgContext`. The owner bind is
  // deliberately best-effort — it swallows every failure so a login can never
  // break on org bookkeeping — which means a fixture that asked for an
  // org-bound admin and silently got an org-LESS one is exactly the shape this
  // option exists to abolish. So the boot asserts the bind rather than
  // assuming it: no `sys_member` row for the harness admin, no stack.
  if (opts.orgContext) {
    const sys = { isSystem: true } as const;
    const engine = await kernel.getServiceAsync<any>('objectql');
    const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);
    const users = rowsOf(
      await engine?.find('sys_user', { where: { email: admin.email }, limit: 1, context: sys }),
    );
    const adminUserId: string | undefined = users[0]?.id;
    const members = adminUserId
      ? rowsOf(await engine.find('sys_member', { where: { user_id: adminUserId }, limit: 1, context: sys }))
      : [];
    if (!members[0]?.organization_id) {
      await (kernel as any).shutdown?.().catch?.(() => {});
      throw new Error(
        `verify: orgContext:true did not bind the harness admin (${admin.email}) to an organization. ` +
          (adminUserId
            ? 'The user exists but holds no sys_member row, so their sessions would carry no ' +
              'activeOrganizationId and every org-scoped assertion in this fixture would be vacuous.'
            : 'No sys_user row resolved for that address — check `opts.admin` against the app the ' +
              "harness actually seeded, since the default-org bootstrap targets the platform admin.") +
          ' (cloud ADR-0081 D1 `ensureDefaultOrganization` is best-effort by design; this is the harness ' +
          'refusing to hand back a stack that quietly means less than it reads.)',
      );
    }
  }

  const signIn = async (
    email: string = admin.email,
    password: string = admin.password,
  ): Promise<string> => {
    const res = await api('/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      throw new Error(`verify signIn failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as { token?: string };
    if (!data.token) throw new Error('verify signIn: no token in response');
    return data.token;
  };

  /**
   * [#11739 / #11767] Fixture users beyond the FIRST enter through the
   * invitation carve-out.
   *
   * Since #11739 the platform's default audience posture is `invite_only`:
   * only the bootstrap account (zero human users) self-registers freely, and
   * every later self-serve sign-up needs a pending invitation, an allowlisted
   * domain, or an `open` posture. The harness's `signUp` exists to mint the
   * SECOND, THIRD… fixture identity, so it lands squarely on the wall.
   *
   * The invitation lane is deliberate rather than declaring `open` on the
   * harness config — `open` and `email_domain` force `requireEmailVerification`
   * on, which stops sign-up from minting the very token this helper returns,
   * and it keeps the audience gate honestly ON the path (the carve-out is a
   * real admission verdict, not a bypass). Same choice, same reasons, as
   * plugin-auth's own `audience-gate-test-support.ts`.
   *
   * Under `invite_only` a sign-up is admitted only by the invitation it
   * presents, so the helper answers the row's id and `signUp` sends it as
   * `invitationId`, the way a real invitee's accept link carries it. That is
   * now `signUp`'s fallback lane only, for a stack whose auth service offers no
   * operator door: an account it admits joins no organization until it
   * verifies its address and accepts (see `signUp`).
   *
   * Best-effort: a stack whose engine or `sys_invitation` object is not
   * reachable simply signs up without the row and lets the gate answer.
   */
  const inviteForAudienceGate = async (email: string): Promise<string> => {
    const id = `inv_verify_${Math.random().toString(36).slice(2, 10)}`;
    try {
      const engine = await kernel.getServiceAsync<any>('objectql');
      if (!engine || typeof engine.insert !== 'function') return id;
      await engine.insert(
        'sys_invitation',
        {
          id,
          // [#11770] Normalized, as the invitation route stores it — the
          // audience probe reads `sys_invitation` by address, and better-auth
          // lowercases both the stored address and the registrant's.
          email: email.trim().toLowerCase(),
          status: 'pending',
          // A dedicated org id so fixtures counting THEIR invitations under a
          // wall never see these rows. On `single`, which enforces no
          // organization wall (ADR-0131 D8, D11), an organization owner's
          // read returns them too.
          organization_id: 'org_verify_audience_gate',
          role: 'member',
          inviter_id: 'usr_verify_audience_gate',
          expires_at: new Date(Date.now() + 3_600_000),
        },
        { context: { isSystem: true } },
      );
    } catch {
      // Best-effort -- the gate answers either way.
      //
      // [#12981] This catch is silent BY DESIGN and it is NOT a durability
      // swallow. `scripts/measure-durability-swallow-family.mjs` reports this
      // site as tier-1 DARK because membership is decided on three mechanical
      // conjuncts -- silent catch, no rethrow, an awaited write in the `try`
      // -- and the census deliberately leaves the fourth, "and the caller
      // still reports success", to a person. Here the answer is NO, on two
      // independent grounds:
      //
      //   1. NOTHING CLAIMS TO HAVE PERSISTED. This helper answers the id it
      //      MINTED, before any write and whether or not the write lands: no
      //      counter, no report out of which any caller could read a landed
      //      row. Its ONLY caller is `signUp` immediately below, whose very
      //      next statement POSTs `/auth/sign-up/email` presenting that id --
      //      the operation this row is a precondition for.
      //   2. THE LOSS IS ANSWERED ONE LINE LATER, LOUDLY. Under the default
      //      `invite_only` posture a missing invitation makes that POST
      //      refuse, and `signUp` throws `verify signUp failed:` carrying the
      //      audience gate's own response status and body. Under `open` or
      //      `email_domain` the sign-up succeeds on its own merits and the row
      //      was never needed. Those are the only two branches -- which is
      //      what "the gate answers either way" above means, stated here so it
      //      can be checked rather than taken on faith. The row is write-only
      //      besides: `org_verify_audience_gate` exists precisely so nothing
      //      ever reads these rows back, and nothing does.
      //
      // The case this catch was written for is an app under verification that
      // carries no `sys_invitation` object at all: there is no store to
      // persist into, so there is no durability claim to break.
      //
      // AGENTS.md "Degradation log levels" names that its third legal answer.
      // Do NOT "repair" this site by adding a log -- the fixture already
      // receives the real refusal, with its status and body, from the throw a
      // few lines down, and one durability `error` per harness sign-up is the
      // mirror-image failure that made the founding incident's `warn`
      // unreadable in the first place. A `FAILURE_PROPAGATION_SITES` entry is
      // not right here either: that declaration asserts every path OUT OF THE
      // CATCH delivers, and this one returns normally -- the delivery is the
      // caller's next call, not this frame's. (It would also go red as STALE
      // today, the way keys.ts's annotation records: the gate's
      // `DURABILITY_CRITICAL_CALLEES` has no `insert`, so it matches no seam
      // in this function.)
      //
      // Posture, load-bearing for all of the above: `@objectstack/verify`
      // boots in-process against in-memory SQLite, and "its own database is
      // the in-memory one it creates" (this file's header): a sign-up's rows
      // land there, not in any datasource the app declares. There is no
      // deployed plane here that could go on looking healthy while something
      // it claims is persisted did not land.
    }
    return id;
  };

  /**
   * Mint a fixture MEMBER: a signed-in account bound to the deployment's
   * organization at creation, as the membership reconciler binds every
   * account it may bind.
   *
   * It enters through the operator door — the ticket the stack's own
   * `AuthManager` stages for exactly this address
   * (`stageOperatorProvisioning`, the door the deployment's boot command and
   * the demo staff use), cleared whatever the sign-up answers. Not the
   * invitation lane: a sign-up admitted by the invitation it presents joins no
   * organization while its address is unverified, and joins by accepting the
   * invitation once verified, so it would mint an invitee, not a member. A
   * stack whose auth service offers no operator door falls back to that lane
   * ({@link inviteForAudienceGate}).
   */
  const signUp = async (
    email: string,
    password = 'Member-Pass-123',
    name?: string,
  ): Promise<string> => {
    const auth = await kernel.getServiceAsync<any>('auth').catch(() => undefined);
    const canProvision =
      typeof auth?.stageOperatorProvisioning === 'function' && typeof auth?.clearOperatorProvisioning === 'function';
    const admission: Record<string, string> = canProvision
      ? { [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: auth.stageOperatorProvisioning(email) }
      : { invitationId: await inviteForAudienceGate(email) };
    let res: Response;
    try {
      res = await api('/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name: name ?? email.split('@')[0], ...admission }),
      });
    } finally {
      if (canProvision) auth.clearOperatorProvisioning(email);
    }
    if (!res.ok) {
      throw new Error(`verify signUp failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as { token?: string };
    if (!data.token) throw new Error('verify signUp: no token in response');
    return data.token;
  };

  const apiAs = (token: string, method: string, path: string, body?: unknown) =>
    api(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  const stop = async () => {
    try {
      await httpServer.close?.();
    } catch {
      /* best-effort */
    }
    try {
      await (kernel as any).shutdown?.();
    } catch {
      /* best-effort */
    }
    restoreTenancyPosture();
    // [#22301] The kernel is gone, so the configuration may boot again.
    claim.release();
    // Last, and not best-effort: a schema left behind on the caller's server is said.
    await postgres?.drop();
  };

  // The in-process handle over the SAME kernel (hotcrm#1579 step 5a). Built
  // after bootstrap so every service it resolves is the one the boot wired.
  const handle = await createHandle(kernel, ORIGIN);

  return { kernel, api, raw, signIn, signUp, apiAs, stop, ...handle };
}

const NO_OPTIONS: unique symbol = Symbol('bootStackOnce:no-options');
const SHARED_BOOTS = new WeakMap<object, Map<unknown, Promise<VerifyStack>>>();

/**
 * `bootStack`, memoised per (`config`, `opts`) IDENTITY for the life of the
 * process — the worker-scoped shared boot `packages/qa/dogfood`'s
 * `getSharedShowcase()` kept privately, promoted so a suite of many files can
 * pay one boot per vitest worker instead of one per file (a plain boot costs
 * seconds; measured at ~7.8s per file on the showcase).
 *
 * Both keys are compared by reference: pass the same `config` module export
 * and the same `opts` object (a module-level constant, or none) from every
 * file that should share, and the first caller's boot is the one everybody
 * gets — including its dev-admin sign-in state. A different `opts` object,
 * even one spelled identically, is a different stack: the memo never guesses
 * that two `SecurityPlugin` instances mean the same thing.
 *
 * A different stack over the SAME `config` is still a second boot of that
 * configuration, so the instance rule `bootStack` enforces applies to it: while
 * the first key's boot is live, a second `opts` key on that `config` is refused
 * (`RESOURCE_CONFLICT`, status 409), the returned promise rejects, and the memo
 * drops that key so a later caller boots again. To keep two stacks live at
 * once, pass the second a configuration BUILT AGAIN (its builder called once
 * more, or a fresh module instance), never a `{ ...config }` copy.
 *
 * Sharing only makes sense under `isolate: false` (files in one worker share
 * one module registry); under vitest's default isolation every file still
 * boots its own. The eligibility rules dogfood wrote for its shared stack
 * apply verbatim: no `stop()` from a sharing file (the worker's teardown
 * reclaims the in-memory stack; a `stop()` would kill it under the worker's
 * later files), no writes to shared global surfaces, and no exact-count
 * assertions over objects other files also write to.
 */
export function bootStackOnce(config: any, opts?: BootOptions): Promise<VerifyStack> {
  if (config === null || typeof config !== 'object') {
    throw new Error('verify: bootStackOnce(config) memoises by identity, so `config` must be an object');
  }
  let byOpts = SHARED_BOOTS.get(config);
  if (!byOpts) {
    byOpts = new Map();
    SHARED_BOOTS.set(config, byOpts);
  }
  const key: unknown = opts ?? NO_OPTIONS;
  let booted = byOpts.get(key);
  if (!booted) {
    booted = bootStack(config, opts);
    byOpts.set(key, booted);
    // A failed boot must not poison the memo: the next caller boots again.
    booted.catch(() => byOpts!.delete(key));
  }
  return booted;
}
