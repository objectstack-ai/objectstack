// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import {
  assembleExecutionContext,
  resolveAuthzContext,
  resolveLocalizationContext,
  // [#15348 / #16013 / commit 4af758d47] The two symbols this door's tenancy-posture
  // read is built from. `classifyAdmissionTenancyPosture` is the ONE shared
  // classification decision 1 option A requires (#13906) — branded "never
  // registered" ⇒ quiet `undefined`, every other rejection ⇒ the loud
  // `AuthzStoreUnavailableError('tenancy', err)` — and it is reachable only
  // from the ASYNC accessor, which is the only leg that raises the brand.
  // `effectiveTenancyPosture` stays because the SYNC leg below is a
  // deliberately different shape, not a copy of that classification.
  classifyAdmissionTenancyPosture,
  effectiveTenancyPosture,
  // [#23455 · ruling C′] The ADR-0069 gate's ONE decision, and the binding of
  // the auth service's per-user posture computation the key-admission seam asks.
  evaluateAuthGate,
  userAuthGateSourceOf,
  // [#23367, ruling A] The API-key lifecycle policy source, and its branded refusal.
  apiKeyLifecyclePolicySourceOf,
  isApiKeyLifecycleRefusalError,
  type ApiKeyLifecyclePolicySource,
  type AuthGate,
  type EntryLocalization,
  type TenancyPostureSource,
  type UserAuthGateSource,
} from '@objectstack/core';
import { readEnvWithDeprecation, isMcpServerEnabled, resolveMcpStdioAutoStart } from '@objectstack/types';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { TenancyPosture } from '@objectstack/spec/security';
import { ACTION_CONFIRMATION_SERVICE } from '@objectstack/spec/contracts';
import type { IAIService, IActionConfirmationService, IAuthService, IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { MCPServerRuntime, setRuntimeObjectView, setRuntimeStdioPrincipal } from './mcp-server-runtime.js';
import { PACKAGE_VERSION, DEFAULT_SERVER_VERSION } from './package-version.js';
import type { MCPServerRuntimeConfig, McpMergedMetadataRead } from './mcp-server-runtime.js';
import type { ToolRegistry } from './types.js';
import {
  objectSchemaReadDelegateSource,
  packageResolutionClosure,
  type ObjectSchemaMaskSecuritySurface,
  type PackageClosureRegistry,
} from '@objectstack/metadata-core';
import {
  callerObjectView,
  createStdioDataBridge,
  enforceApiExposure,
  engineObjectPackageDisabled,
  GATED_ACTIONS,
  serveStoredMetadataHashes,
  serveStoredMetadataRow,
  servedLocaleObjectView,
  stdioObjectView,
  type StdioObjectReads,
  type StdioDatasetToolsService,
  type StdioKnowledgeToolsService,
  type StdioRecordContextToolsService,
  type StdioProtocolObjectReads,
  type StoredHashDigest,
} from './stdio-data-bridge.js';
import { SEARCH_KNOWLEDGE_TOOL_NAME, knowledgeToolDefinition, registerKnowledgeTools, type McpDataBridge } from './mcp-http-tools.js';
import { CONNECT_AGENT_UI_BUNDLE } from './connect-ui.js';
// The shared document extractor's two host bounds, read at boot (`read_file` reads through it).
import { configureReadFileExtraction } from '@objectstack/core/document-text';

/**
 * [#15348] Resolve the deployment's EFFECTIVE tenancy posture for the stdio
 * door — the argument BOTH posture-conditional API-key refusals are gated on
 * (`organization_required`, in `@objectstack/core`'s `api-key.ts`, and
 * `organization_membership_ended`, in `resolve-authz-context.ts`).
 *
 * Supplying none does not weaken those guards, it SKIPS them, and the resolver
 * then admits the key carrying `sys_api_key.active_organization_id` VERBATIM —
 * the caller's own stored claim, never vetted against current membership. So
 * under a wall-enforcing posture a key stamped with an organization its owner
 * has LEFT was admitted with that organization as its tenant.
 *
 * ## Why this door and not only the ones already wired
 *
 * Every caller on this transport is an API key by construction: the header map
 * is built from `OS_MCP_STDIO_API_KEY` a few lines below and there is no
 * session path at all. The API-key admission is therefore not one branch of
 * this door's authorization — it IS this door's authorization, and the
 * `tenantId` it resolves is what `assembleExecutionContext` hands the engine as
 * the request's tenant.
 *
 * ## The classification, and the one shape that must not be written here
 *
 * [#13906 decision 1 option A] Two facts a `try { … } catch { undefined }`
 * would collapse into one:
 *
 *  - **never registered** → branded (`isServiceNotRegisteredError`) → a quiet
 *    `undefined`. The supported no-tenancy composition: a kernel assembled
 *    without `plugin-auth` registers no `tenancy` service and enforces no
 *    organization wall, so there is nothing for a key to be walled out of.
 *  - **registered and FAILED to build** → unbranded → `AuthzStoreUnavailableError`
 *    (503). A posture that could not be READ is not a posture that is ABSENT;
 *    admitting on it is exactly the permissive-on-failure defect #13906 exists
 *    to repair, and the reason this seam is not a one-liner.
 *
 * [commit 4af758d47] That classification is no longer hand-written here — it is
 * `classifyAdmissionTenancyPosture` (`@objectstack/core`), the shared function
 * #16013 extracted and which this seam was one of the two left outside. ⛔ The
 * RESOLUTION is NOT shared: which of this door's two accessors may be asked is
 * this file's own fact (the `getServiceAsync` presence test below), so the
 * accessor expression is handed in as a thunk and the helper never learns it.
 *
 * Only the ASYNC accessor carries that discriminator — the branded rejection is
 * raised by `PluginLoader.getService`, which the sync accessor never reaches.
 * ⛔ **So only the async leg is the shared classification.** The sync leg below
 * is taken only on a host whose `getKernel()` yields no `getServiceAsync` (a
 * `KernelBase`-shaped host, and the duck-typed contexts this package's own
 * tests build). Such a host instantiates no service factories at all, so
 * "nothing is registered under that name" is the only fault its accessor can
 * report, and absorbing it is the SAME classification rather than a second
 * collapse of it — which is why its bare `catch` is this seam's recorded
 * decision and ⛔ must NOT be folded onto the helper. Routing it there would
 * mint a 503 outage out of the one fault that host shape can report.
 *
 * ## ⚠️ Read PER CALL — deliberately not hoisted into `start()`
 *
 * A posture resolved once in `start()` and held would be the #11580 defect this
 * file already paid for, pointed at a security control instead of a locale.
 * `start()` bodies run strictly before every other plugin's `start()` and
 * before the first `kernel:ready`; `TenancyService.posture` is a LIVE getter
 * that probes `org-scoping` on each read and reports a wall it cannot yet
 * enforce as `single` (ADR-0093 D4/D5). Freezing a read taken inside that
 * window would freeze "no wall" for the life of a long-lived transport, and it
 * would never self-correct.
 *
 * The localization hoist below is memoized because its resolution costs
 * settings reads. This one costs two registry lookups and no I/O, so there is
 * nothing to buy — and a live read is what ADR-0101 D1 already promises this
 * door for the identity beside it: re-resolved per call, so a change takes
 * effect on the next one.
 */
async function resolveStdioTenancyPosture(ctx: PluginContext): Promise<TenancyPosture | undefined> {
  const kernel = typeof ctx.getKernel === 'function' ? ctx.getKernel() : undefined;
  if (kernel && typeof kernel.getServiceAsync === 'function') {
    return classifyAdmissionTenancyPosture(
      () => kernel.getServiceAsync<TenancyPostureSource>('tenancy'),
    );
  }
  // ⛔ NOT the classification above — see the "only the async leg" paragraph in
  // this function's doc comment. This leg's bare `catch` is its decision.
  try {
    return effectiveTenancyPosture(ctx.getService<TenancyPostureSource>('tenancy'));
  } catch {
    return undefined;
  }
}

/**
 * [#23455 · ruling C′ item 3] The auth service's per-user posture computation
 * for the stdio door, bound for the shared key-admission seam — or `undefined`
 * on a kernel with no `auth` service (composed without `plugin-auth`, so no
 * policy can hold anyone).
 *
 * Read PER CALL, like {@link resolveStdioTenancyPosture} beside it: the lookup
 * costs one registry read and no I/O, and the posture it binds is computed
 * fresh by the auth service on every ask. That freshness is the ruling's item
 * 4 on this door: a posture that appears mid-session refuses the next call, and
 * a posture that clears serves the next one, with no restart either way.
 */
function resolveStdioUserAuthGates(ctx: PluginContext): UserAuthGateSource | undefined {
  let authService: IAuthService | undefined;
  try {
    authService = ctx.getService<IAuthService>('auth');
  } catch {
    authService = undefined;
  }
  return userAuthGateSourceOf(authService);
}

/**
 * [#23367, ruling A] The auth service's API-key lifecycle policy for the
 * stdio door, beside {@link resolveStdioUserAuthGates} and read on the same
 * schedule — per call — so a key that expires or idles mid-session is refused
 * on its next call, and a policy change applies with no restart. `undefined`
 * on a kernel with no `auth` service.
 */
function resolveStdioApiKeyLifecycle(ctx: PluginContext): ApiKeyLifecyclePolicySource | undefined {
  let authService: IAuthService | undefined;
  try {
    authService = ctx.getService<IAuthService>('auth');
  } catch {
    authService = undefined;
  }
  return apiKeyLifecyclePolicySourceOf(authService);
}

/**
 * [ADR-0149 D2] The `analytics` service when it serves the dataset executor
 * (`datasetTools`), else `undefined`: no analytics service (it loads opt-in),
 * or one without the executor. A lookup that throws is "not served".
 */
function datasetToolsService(ctx: PluginContext): StdioDatasetToolsService | undefined {
  let service: Partial<StdioDatasetToolsService> | undefined;
  try {
    service = ctx.getService<Partial<StdioDatasetToolsService>>('analytics');
  } catch {
    return undefined;
  }
  return service && typeof service.datasetTools === 'function' ? (service as StdioDatasetToolsService) : undefined;
}

/**
 * [ADR-0149 D2] The `knowledge` service when it serves the knowledge tool's
 * executor (`knowledgeTools`), else `undefined` (no knowledge service, or one
 * without it). A lookup that throws is "not served", as for
 * {@link datasetToolsService}.
 */
function knowledgeToolsService(ctx: PluginContext): StdioKnowledgeToolsService | undefined {
  let service: Partial<StdioKnowledgeToolsService> | undefined;
  try {
    service = ctx.getService<Partial<StdioKnowledgeToolsService>>('knowledge');
  } catch {
    return undefined;
  }
  return service && typeof service.knowledgeTools === 'function' ? (service as StdioKnowledgeToolsService) : undefined;
}

/**
 * [ADR-0160 D4] The `record-context` service when it serves the
 * `get_record_context` executor (`recordContextTools`), else `undefined`. A
 * lookup that throws is "not served", as for {@link knowledgeToolsService}.
 */
function recordContextToolsService(ctx: PluginContext): StdioRecordContextToolsService | undefined {
  let service: Partial<StdioRecordContextToolsService> | undefined;
  try {
    service = ctx.getService<Partial<StdioRecordContextToolsService>>('record-context');
  } catch {
    return undefined;
  }
  return service && typeof service.recordContextTools === 'function' ? (service as StdioRecordContextToolsService) : undefined;
}

/**
 * [ADR-0150 D2/D6] The manifest namespace of an installed package, by its id,
 * read from the engine's registry at the moment a face is derived: the
 * namespace a package-held skill's prompt name and agent's name carry
 * (`NS-NAME`). `undefined` for an id with no package record, or a host with no
 * engine, and the face is then the bare name.
 */
function installedPackageNamespace(ctx: PluginContext): (packageId: string) => string | undefined {
  return (packageId) => {
    let registry: { getPackage?(id: string): unknown } | undefined;
    try {
      registry = ctx.getService<{ registry?: { getPackage?(id: string): unknown } }>('objectql')?.registry;
    } catch {
      return undefined;
    }
    const manifest = (registry?.getPackage?.(packageId) as { manifest?: { namespace?: unknown } } | undefined)?.manifest;
    return typeof manifest?.namespace === 'string' && manifest.namespace !== '' ? manifest.namespace : undefined;
  };
}

/**
 * [ADR-0150 D3 step 2, ADR-0160 D8] A package's resolution closure — its
 * declared dependency closure plus every `sys` package — walked by the one
 * walk (`packageResolutionClosure`) over the engine's registry when a
 * package-held skill's `context` names no pack of its own package. A host with
 * no engine answers the empty closure: the skill then resolves only its own
 * package's pack.
 */
function installedPackageResolutionClosure(ctx: PluginContext): (packageId: string) => ReadonlySet<string> {
  return (packageId) => {
    let registry: PackageClosureRegistry | undefined;
    try {
      registry = ctx.getService<{ registry?: PackageClosureRegistry }>('objectql')?.registry;
    } catch {
      return new Set<string>();
    }
    return registry ? packageResolutionClosure(registry, packageId) : new Set<string>();
  };
}

/** The status the REST and dispatcher faces answer a held principal with. */
const AUTH_GATE_REFUSAL_STATUS = 403;

/**
 * [#23455 · ruling C′ items 1 and 4] The refusal a stdio call gets when the
 * key's OWNER holds an `account`-scope ADR-0069 posture: the envelope REST's
 * `enforceAuth` and the dispatcher answer the same key with — `403`, the
 * posture's `code` (`MFA_REQUIRED`) and the session's remediation `message` —
 * as a thrown ADR-0112 envelope, the shape this door's other refusals take
 * (`recordNotFoundError`).
 *
 * ⛔ Not a revocation: nothing is written, the key stays valid, and the next
 * call after the owner remediates is served.
 */
function stdioAuthGateRefusal(gate: AuthGate): Error & { code: string; status: number } {
  const err = new Error(gate.message) as Error & { code: string; status: number };
  err.code = gate.code;
  err.status = AUTH_GATE_REFUSAL_STATUS;
  return err;
}

/**
 * [#47409] The refusal a stdio call gets when the key no longer resolves to a
 * person: the owner was banned or removed, or their last membership ended,
 * after the transport started. `401 UNAUTHENTICATED`, which is what REST
 * answers the same key with. A bare `Error` left this door as
 * `500 INTERNAL_ERROR`, which reads as a server fault and tells nobody to look
 * at the key.
 *
 * It names no cause: the shared admission answers a banned owner's key as a key
 * that does not exist, and this sentence tells no more than that. A key its own
 * lifecycle refuses (revoked, expired, inactive) never gets here; it raises its
 * own `403`.
 */
function stdioIdentityNotAcceptedRefusal(): Error & { code: string; status: number } {
  const err = new Error(
    'The identity of this MCP connection is no longer valid: its API key no longer signs anyone in. '
      + 'Ask an administrator to check the account the key belongs to.',
  ) as Error & { code: string; status: number };
  err.code = StandardErrorCode.enum.UNAUTHENTICATED;
  err.status = 401;
  return err;
}

/**
 * Resolve `OS_MCP_STDIO_API_KEY` into an {@link ExecutionContext} through the
 * SAME `@objectstack/core` verify + authorization chain the HTTP and REST
 * surfaces use (`resolveAuthzContext` → `resolveApiKeyAdmission`), so a stdio
 * call is scoped exactly like the same identity over REST (RLS / FLS / tenant).
 *
 * [#7279] Assembled by the SHARED `assembleExecutionContext` rather than by
 * hand. This face was the last hand-written assembly left after commit f586f1a89 converged
 * the dispatcher / REST / share-link sites, and hand assembly is what let it
 * fall behind the envelope twice over: it dropped `tabPermissions`, and it
 * resolved no localization at all. The assembler's field set is CLOSED, so the
 * NEXT `ExecutionContext` field cannot miss this transport the way those did.
 *
 * Fail-closed: returns `undefined` for an unknown / owner-less key; a key its
 * own lifecycle refuses (revoked / expired / inactive, #23367) raises the
 * branded `ApiKeyLifecycleRefusalError` — `403`, its code and located message,
 * the thrown-envelope shape this door's refusals take. That contract is not re-implemented here — it IS
 * `assembleExecutionContext`'s default entry (`!authz.userId ⇒ undefined`),
 * which is why the explicit guard this function used to carry is gone rather
 * than merely moved. Re-run per read, so revocation of a key takes effect on
 * the next call of a live stdio session (ADR-0101 D1).
 *
 * @param localization Resolved ONCE for the life of the transport and threaded
 * in — see the hoist in `start()` for why this function must not resolve it
 * itself, and [#11580] for why that resolution happens at `kernel:bootstrapped`
 * rather than in the `start()` body. [#11622] "Once" begins when that bind
 * window CLOSES: a call that races the boot is answered from a fresh
 * resolution that is deliberately not kept, so a pre-bind answer can never
 * become the memoized one.
 *
 * @param tenancyPosture [#15348] The deployment's effective posture, from
 * {@link resolveStdioTenancyPosture}. REQUIRED rather than optional, and
 * threaded rather than resolved here, for two separate reasons. Threaded,
 * because this function holds no kernel handle and the posture must come from
 * the ONE place that does (`start()`); required, because an optional parameter
 * is how the argument came to be missing in the first place — a new call site
 * that omits it would compile, and its two refusals would silently stop being
 * reachable. `undefined` is a legitimate VALUE here (no `tenancy` service is
 * registered ⇒ no wall exists ⇒ no posture-conditional refusal), and it has to
 * be passed on purpose.
 *
 * @param userAuthGates [#23455] The owner-posture source, from
 * {@link resolveStdioUserAuthGates}. REQUIRED for the reason `tenancyPosture`
 * is: this door resolved the key with no posture source at all, so a key whose
 * owner holds an `account`-scope posture was served here after ruling C′
 * refused it at every other face. A held key resolves to a context CARRYING
 * the posture (`authGate`), never to `undefined`: the key is a valid identity
 * whose owner is held, and the per-call refusal (`resolvePrincipal` in
 * `start()`) answers it with the posture's code until the owner remediates.
 */
async function resolveStdioExecutionContext(
  ql: { find: (object: string, opts: unknown) => Promise<unknown> },
  apiKey: string,
  localization: EntryLocalization | undefined,
  tenancyPosture: TenancyPosture | undefined,
  userAuthGates: UserAuthGateSource | undefined,
  apiKeyLifecycle: ApiKeyLifecyclePolicySource | undefined,
): Promise<ExecutionContext | undefined> {
  const authz = await resolveAuthzContext({
    ql,
    headers: { 'x-api-key': apiKey },
    tenancyPosture,
    userAuthGates,
    apiKeyLifecycle,
    // [#31821] A stdio process has no network peer and no user agent: the
    // `credential_use` row this key's use stamp writes records the address as
    // absent because of the transport, never a guessed one.
    client: { transport: 'stdio' },
  });
  return assembleExecutionContext({
    authz,
    // OAuth access tokens are honoured on the `/mcp` HTTP door alone
    // (`acceptOAuthAccessToken`); a stdio process presents an API key, never a
    // bearer, so an OAuth-delegated agent (`onBehalfOf`, `oauthScopes`) is not
    // representable here. [ADR-0151 D3] An AI service account's key is: the
    // assembler stamps it `principalKind: 'agent'` from the account's row, with
    // no `onBehalfOf`.
    oauth: undefined,
    localization,
    // No request to carry a locale preference: a long-lived stdio transport has
    // no per-call `Accept-Language` equivalent, so the workspace default in
    // `localization` is the only locale this face can speak.
    requestLocale: undefined,
    // [#7279] WITHHELD, on the record — the same decision the REST face makes
    // for the same reason (`rest-server.ts`, `accessToken: undefined`).
    //
    // Two independent reasons, either sufficient:
    //  1. There is nothing to carry. `ResolvedAuthzContext.accessToken` is
    //     assigned in exactly one place — inside `resolve-authz-context.ts`'s
    //     `if (!userId && typeof input.getSession === 'function')` branch. This
    //     call passes NO `getSession`, and the assembler discards `!userId`
    //     anyway, so the value is unreachable on this path twice over.
    //  2. Even once plumbed it should not be carried. This face's credential is
    //     a LONG-LIVED `osk_` API key from the environment, not a session
    //     bearer. `ExecutionContext.accessToken` is a PUBLISHED hook surface
    //     (`session.accessToken`, `spec/data/hook.zod.ts`), and handing every
    //     `beforeFind`/`afterFind` a credential with far longer life than the
    //     session token that surface was designed around is a product decision
    //     nobody has made — not a refactor.
    accessToken: undefined,
    // [ADR-0069 · #23455, ruling C′ item 3] The posture the shared resolver
    // decided for this key: its OWNER's `account`-scope posture (enforced MFA
    // not yet enrolled), or nothing. A `credential`-scope posture (password
    // expiry, a forced reset) holds password sign-in alone and never appears
    // here for a key. `resolvePrincipal` refuses a context carrying it on
    // every call, exactly as REST's `enforceAuth` reads it off the envelope.
    authGate: authz.authGate,
  });
}

/**
 * Configuration options for the MCPServerPlugin.
 */
export interface MCPServerPluginOptions {
  /** Override MCP server name. Defaults to 'objectstack'. */
  name?: string;
  /** Override MCP server version. Defaults to package version. */
  version?: string;
  /** Transport mode: 'stdio' (default). */
  transport?: 'stdio' | 'http';
  /** Whether to auto-start the MCP server. Defaults to false (manual start via env var). */
  autoStart?: boolean;
  /** Custom instructions for the MCP server. */
  instructions?: string;
}

/**
 * MCPServerPlugin — Kernel plugin that exposes ObjectStack as an MCP server.
 *
 * Lifecycle:
 * 1. **init** — Creates {@link MCPServerRuntime} and registers as `'mcp'` service.
 * 2. **start** — Bridges ToolRegistry, MetadataService, DataEngine, and Agents
 *    to the MCP server. Starts the long-lived transport (stdio) only when
 *    `autoStart` is enabled or `OS_MCP_STDIO_ENABLED` is truthy —
 *    the HTTP surface needs no start: the runtime dispatcher serves it
 *    per-request at `/api/v1/mcp` (default-on; `OS_MCP_SERVER_ENABLED=false`
 *    opts out — see `isMcpServerEnabled` in `@objectstack/types`).
 * 3. **destroy** — Stops the MCP transport.
 *
 * Environment Variables:
 * - `OS_MCP_SERVER_ENABLED` — gates the default-on HTTP surface only; `false`
 *   disables it (see `isMcpServerEnabled` in `@objectstack/types`)
 * - `OS_MCP_STDIO_ENABLED` — the long-lived stdio transport's own switch,
 *   default OFF (see `resolveMcpStdioAutoStart` in `@objectstack/types`).
 *   Starting the stdio transport via `OS_MCP_SERVER_ENABLED=true` is
 *   DEPRECATED — that var now only gates the default-on HTTP surface. Use
 *   `OS_MCP_STDIO_ENABLED=true` (or the plugin `autoStart` option) for the
 *   long-lived stdio transport.
 * - `OS_MCP_SERVER_NAME` — Override server name
 * - `OS_MCP_SERVER_TRANSPORT` — Override transport ('stdio' | 'http')
 *   (legacy `MCP_SERVER_*` names still honoured with a deprecation warning)
 *
 * @example
 * ```ts
 * import { LiteKernel } from '@objectstack/core';
 * import { MCPServerPlugin } from '@objectstack/mcp';
 *
 * const kernel = new LiteKernel();
 * kernel.use(new MCPServerPlugin({ autoStart: true }));
 * await kernel.bootstrap();
 * ```
 */
export class MCPServerPlugin implements Plugin {
  name = 'com.objectstack.mcp';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   */
  providesServices = ['mcp'];
  version = PACKAGE_VERSION;
  type = 'standard' as const;
  dependencies: string[] = [];

  private runtime?: MCPServerRuntime;
  private readonly options: MCPServerPluginOptions;

  constructor(options: MCPServerPluginOptions = {}) {
    this.options = options;
  }

  async init(ctx: PluginContext): Promise<void> {
    const config: MCPServerRuntimeConfig = {
      name: readEnvWithDeprecation('OS_MCP_SERVER_NAME', 'MCP_SERVER_NAME', { silent: true }) ?? this.options.name ?? 'objectstack',
      version: this.options.version ?? DEFAULT_SERVER_VERSION,
      transport: (readEnvWithDeprecation('OS_MCP_SERVER_TRANSPORT', 'MCP_SERVER_TRANSPORT', { silent: true }) as 'stdio' | 'http') ?? this.options.transport ?? 'stdio',
      instructions: this.options.instructions,
      logger: ctx.logger,
    };

    // [#31826] `read_file`'s two host bounds on PDF and Word extraction
    // (`OS_MCP_READ_FILE_CPU_BUDGET_MS`, `OS_MCP_READ_FILE_MAX_CONCURRENT`),
    // read once here: a malformed value fails the boot naming the variable.
    configureReadFileExtraction();

    this.runtime = new MCPServerRuntime(config);
    ctx.registerService('mcp', this.runtime);

    ctx.logger.info('[MCP] Plugin initialized');
  }

  async start(ctx: PluginContext): Promise<void> {
    if (!this.runtime) return;

    // ── Bridge tools from AIService ──
    // The IAIService contract does not formally include `toolRegistry` because
    // it is an implementation detail of AIService.  We use duck-typing here to
    // avoid a hard dependency on @objectstack/service-ai while still bridging
    // tools when the full AIService implementation is present.
    try {
      const aiService = ctx.getService<IAIService & { toolRegistry?: ToolRegistry }>('ai');
      if (aiService?.toolRegistry) {
        this.runtime.bridgeTools(aiService.toolRegistry);
      } else {
        ctx.logger.debug('[MCP] AI service does not expose a toolRegistry, skipping tool bridging');
      }
    } catch {
      ctx.logger.debug('[MCP] AI service not available, skipping tool bridging');
    }

    // ── Metadata service for the resource bridge ──
    let metadataService: IMetadataService | undefined;
    try {
      metadataService = ctx.getService<IMetadataService>('metadata');
    } catch {
      ctx.logger.debug('[MCP] Metadata service not available, skipping resource bridging');
    }

    // ── Merged (overlay-aware) metadata read for the prompt bridge (#8328) ──
    // The protocol service is the layer that merges `sys_metadata` overlay rows
    // over the registry / MetadataService baselines; the metadata service alone
    // is one layer BELOW that merge. Resolved here, next to the metadata
    // service, because this assembly is the only place that can see both — the
    // runtime is handed its collaborators and keeps no service registry.
    //
    // Absent is a supported state, not a failure: a host assembled without the
    // metadata protocol has no merged read to give, and the bridge then reads
    // exactly as it did before #8328. Same duck-typed `getMetaItems` probe the
    // REST layer applies to this service, for the same reason — the shim is
    // registered by two different mounts (`MetadataProtocolPlugin` and
    // ObjectQLPlugin's built-in `registerProtocol` mode).
    let mergedRead: McpMergedMetadataRead | undefined;
    try {
      const protocol = ctx.getService<McpMergedMetadataRead>('protocol');
      if (protocol && typeof protocol.getMetaItems === 'function') {
        mergedRead = protocol;
      } else {
        ctx.logger.debug(
          '[MCP] Protocol service has no getMetaItems — skill prompts read the un-merged metadata listing (runtime meta overrides will not be reflected)',
        );
      }
    } catch {
      ctx.logger.debug(
        '[MCP] Protocol service not available — skill prompts read the un-merged metadata listing (runtime meta overrides will not be reflected)',
      );
    }

    // [#25138] The protocol's object reads — the merged listing behind
    // `list_objects` / `describe_object` and the by-name read behind the
    // exposure gate — resolved at each use, never captured here: an absence
    // read in `start()` is a verdict the rest of the boot can still
    // contradict. `undefined` when this host registers no protocol, and the
    // bridge then reads the metadata service, as before.
    // [#25245] Hoisted out of the stdio branch: the `objectstack://objects`
    // resources read the same merged view, and they are bridged below whether
    // or not this process starts the stdio transport.
    const protocolReads = (): StdioProtocolObjectReads | undefined => {
      try {
        return ctx.getService<StdioProtocolObjectReads>('protocol') ?? undefined;
      } catch {
        return undefined;
      }
    };
    // [ADR-0106] The `security` service the object-schema mask asks for the
    // stdio principal's readable fields — resolved at each use, as the
    // protocol is, and `undefined` on a host that registers none (no
    // field-level posture there, so the schema is served as declared).
    const securityReads = (): ObjectSchemaMaskSecuritySurface | undefined => {
      try {
        return ctx.getService<ObjectSchemaMaskSecuritySurface>('security') ?? undefined;
      } catch {
        return undefined;
      }
    };
    // [decision 6840464379] Where the object-schema mask finds an object's
    // declared `schemaReadDelegate` and the service it names: this host's
    // engine and kernel, as the `/meta` doors find them. A name this host does
    // not register is no exception (the object stays absent), never a fault.
    const optionalService = (name: string): unknown => {
      try {
        return ctx.getService<unknown>(name) ?? undefined;
      } catch {
        return undefined;
      }
    };
    const schemaReadDelegates = objectSchemaReadDelegateSource({
      engine: () => optionalService('objectql'),
      service: optionalService,
    });
    // [ADR-0106 D1/D5] The stdio principal, once this transport has one: the
    // object resources below serve their schemas to it through the same mask
    // `list_objects` / `describe_object` do.
    let schemaPrincipal: (() => Promise<ExecutionContext>) | undefined;

    // ── stdio auto-start decision (opt-in, its OWN switch) ──
    // Deliberately stricter than the HTTP-surface default (`isMcpServerEnabled`,
    // default-on): start() attaches a long-lived transport claiming the
    // process's stdin/stdout, so it stays opt-in via a SEPARATE switch
    // (`OS_MCP_STDIO_ENABLED` / the `autoStart` option), never the HTTP var.
    // The HTTP surface does not depend on this: the runtime dispatcher serves
    // `/api/v1/mcp` per-request regardless.
    const stdio = resolveMcpStdioAutoStart();
    const shouldStart = this.options.autoStart || stdio.enabled;
    if (stdio.viaDeprecatedAlias && !this.options.autoStart) {
      ctx.logger.warn(
        '[MCP] Starting the stdio transport via OS_MCP_SERVER_ENABLED=true is DEPRECATED — that var now only gates the default-on HTTP surface. Use OS_MCP_STDIO_ENABLED=true (or the plugin `autoStart` option) for the long-lived stdio transport.',
      );
    }

    // ── Principal-bound record reader for the stdio transport (ADR-0101) ──
    // The long-lived stdio server reads ROW data only under an env-supplied
    // API-key identity, resolved through the same @objectstack/core chain as the
    // HTTP/REST surfaces (RLS/FLS/tenant apply). FAIL-CLOSED: stdio auto-start
    // without a resolvable key REFUSES to start — no unscoped fallback, and no
    // `system`/identity-skipping bypass. Full authority = an admin/service key.
    let getRecord:
      | ((objectName: string, recordId: string) => Promise<Record<string, unknown> | null>)
      | undefined;
    // [#8034] The object-tool surface for the long-lived server, bound to the
    // same identity as `getRecord` above. Built only on the stdio path, because
    // that is the only path with a principal to bind: no principal ⇒ no bridge
    // ⇒ no tools registered ⇒ no `tools` capability advertised, which is the
    // honest report rather than the empty promise this issue is about.
    let dataBridge: McpDataBridge | undefined;
    if (shouldStart) {
      const apiKey = readEnvWithDeprecation('OS_MCP_STDIO_API_KEY', [], { silent: true });
      let ql:
        | (IDataEngine & {
            find: (object: string, opts: unknown) => Promise<unknown>;
            // [#21207] The engine's keyed-digest accessor (objectql), probed
            // per call: an engine without it serves no content hash.
            getKeyedDigest?: () => StoredHashDigest | undefined;
          })
        | undefined;
      try {
        ql = ctx.getService('objectql');
      } catch {
        ql = undefined;
      }
      if (!apiKey) {
        throw new Error(
          '[MCP] The stdio transport is enabled (OS_MCP_STDIO_ENABLED / autoStart) but OS_MCP_STDIO_API_KEY is not set. ' +
            'stdio must run under a real identity — mint an API key on the Connect an AI Assistant page ' +
            '(the avatar menu or Account → AI Assistant for any signed-in user; Setup → Overview for admins), ' +
            'or POST /api/v1/keys, and set ' +
            'OS_MCP_STDIO_API_KEY=osk_.... Refusing to start an unscoped stdio server (ADR-0101).',
        );
      }
      if (!ql || typeof ql.find !== 'function') {
        throw new Error(
          '[MCP] The stdio transport requires the objectql data service to resolve its principal, but it is not available. ' +
            'Refusing to start (ADR-0101).',
        );
      }
      // Validate the key up-front (fail-closed) before attaching the transport.
      // Deliberately resolved WITHOUT localization: this probe's only job is
      // admission (`initial.userId`, logged below) — it is never handed to a
      // data call, so it must not pay for settings reads whose result it would
      // discard. The localization hoist below needs its `userId`/`tenantId`,
      // which is why the probe comes first.
      // [#15348] The posture is read HERE too, not only per call: an ex-member's
      // or organization-less key that this deployment's wall refuses is not a
      // credential this transport can run under, so it takes the same
      // fail-closed refusal-to-start the unknown/revoked/expired key takes
      // below. A `tenancy` service that is REGISTERED AND BROKEN raises
      // `AuthzStoreUnavailableError` out of this line — loud, and it stops the
      // boot rather than starting a door whose admission was never decided.
      // [#23455] …and so is the owner's posture: a key whose owner holds an
      // `account`-scope posture resolves here as a HELD identity.
      // [#23367] …and so is the key's own lifecycle: a revoked, expired or
      // inactive key is no credential this transport can run under, so it
      // takes the refusal-to-start, naming its code and date.
      const initial = await resolveStdioExecutionContext(
        ql,
        apiKey,
        undefined,
        await resolveStdioTenancyPosture(ctx),
        resolveStdioUserAuthGates(ctx),
        resolveStdioApiKeyLifecycle(ctx),
      ).catch((err: unknown) => {
        if (!isApiKeyLifecycleRefusalError(err)) throw err;
        throw new Error(
          `[MCP] OS_MCP_STDIO_API_KEY is refused (${err.code}): ${err.message} Refusing to start stdio (ADR-0101).`,
        );
      });
      if (!initial) {
        throw new Error(
          '[MCP] OS_MCP_STDIO_API_KEY did not resolve to a valid identity (unknown / revoked / expired / owner-less). ' +
            'Refusing to start stdio (ADR-0101).',
        );
      }
      // [#23455 · ruling C′ item 4] A HELD identity still starts. The key is
      // valid and nothing revokes it; what holds it is the owner's standing,
      // which can clear at any moment, and the per-call refusal below is what
      // serves the next call once it does. Refusing to start instead would turn
      // the hold into an outage that outlives the remediation until someone
      // restarts the process. Said once, at the start, naming the remedy.
      const initialGate = evaluateAuthGate(initial, '');
      if (initialGate) {
        ctx.logger.warn(
          `[MCP] The OS_MCP_STDIO_API_KEY identity ${initial.userId} is held by an authentication policy `
            + `(${initialGate.code}): every data call on this stdio transport is refused with ${initialGate.code} `
            + 'until the key\'s owner remediates, and served again on the next call after that, with no restart. '
            + `Remedy: ${initialGate.message}`,
        );
      }
      const scopedQl = ql;
      // ── Localization, resolved ONCE for the life of the transport (#7279) ──
      // (once the settings bind window has closed — see the #11622 clause below)
      // `resolveStdioExecutionContext` re-runs on EVERY call below, deliberately
      // (ADR-0101 D1: a revoked key must stop working on the next one). The
      // IDENTITY has to be re-read for that; the workspace's timezone/locale
      // does not — the key's tenant cannot change mid-session. Resolving it
      // in-line would put up to three settings reads (or one `sys_setting`
      // find, `resolveLocalizationContext`) on every single MCP call of a
      // long-lived process, which is not acceptable steady state.
      //
      // `resolveLocalizationContext` never throws; a deployment with no settings
      // service falls back to the direct `sys_setting` read and then to the
      // built-ins (`UTC` / `en-US`), i.e. exactly the values this face used to
      // get by carrying nothing.
      //
      // [#11580] Resolved from a `kernel:bootstrapped` hook, NOT in this
      // `start()` body. `SettingsServicePlugin` registers the settings service
      // in `init()` but binds its DATA ENGINE from a hook IT registers in its
      // own `start()` (`settings-service-plugin.ts`, `kernel:ready`). Every
      // plugin's `start()` body runs strictly before the first `kernel:ready`
      // handler, so a read taken here is inside that bind window under EVERY
      // composition order — being ordered after the settings plugin does not
      // help, and an `optionalDependencies` edge (the #10250 shape) would not
      // move it. In the window `getMany('localization', …)` is answered by the
      // empty in-memory fallback plus the manifest defaults with
      // `source: 'default'`; it does NOT throw, so the direct `sys_setting`
      // fallback inside `resolveLocalizationContext` never runs either. The
      // wrong answer (`UTC` / `en-US`) is indistinguishable from a right one,
      // and the hoist above then holds it for the life of the process: a
      // long-lived stdio server served every call with the manifest defaults
      // on a workspace whose persisted `localization` rows said otherwise, and
      // never self-corrected.
      //
      // `kernel:bootstrapped` is the earliest phase strictly after that bind
      // (`kernel:ready` → `kernel:bootstrapped` → `kernel:listening`) and the
      // one `SettingsService.reportPreBindRead` names as the remedy. The memo
      // is what keeps #7279's property: the hook pays for the single
      // resolution and every later call awaits it. The lazy entry is not
      // decoration — it is why this cannot deadlock a host that never fires
      // the boot hooks (a bare kernel, a test harness): such a host resolves
      // at first use instead, which is still later than `start()`. What that
      // lazy entry may KEEP is the #11622 clause below — it landed here
      // memoizing unconditionally, which is the residual that card is about.
      //
      // [#11622] The memo is ARMED BY THE BIND, not by the first read.
      //
      // The lazy entry above is what keeps a hookless host alive, and it is
      // also the residual #11580 left behind. The transport goes live at
      // `runtime.start()` below, which runs BEFORE the remaining plugins'
      // `start()` bodies and before every `kernel:ready` handler — seconds of
      // schema sync and backfills on a real deployment. A client that lands a
      // data call in that stretch reaches `resolvePrincipal()` first, and a
      // memo armed by the first READ would freeze that call's pre-bind
      // `UTC` / `en-US` for the life of the process: the narrow race becomes
      // the permanent wrong value #11580 was about, and never self-corrects.
      //
      // So the memo is scoped to the BIND EPOCH rather than to the transport.
      // A resolution taken while the window is open is memoized for the
      // duration of THAT window and discarded when it closes; the first
      // resolution taken after the close is the one that lives for the life
      // of the transport. Steady state is exactly #7279's — one resolution,
      // never a per-call settings read — because the hook takes that
      // resolution the moment the window closes, before any ordinary call can
      // ask for it. A raced boot costs one extra resolution, once, ever.
      //
      // ## Why the epoch, and not simply "do not memoize before the bind"
      //
      // That is the card's wording, it was built first, and the tree refused
      // it: `plugin-execution-context.test.ts`'s #7279 pin ("resolves
      // localization ONCE for the transport, not once per read") drives a
      // context whose `hook()` never fires, so on that host the window never
      // closes — and a memo armed only by the close resolves on EVERY read.
      // Three reads, three resolutions, a declared property broken. The
      // hookless host is not a test artefact either: it is the bare kernel
      // the lazy entry above exists for. Under the epoch, that host arms one
      // pre-bind memo and keeps it, which is both what #7279 asks for and the
      // best answer available where no bind is ever coming.
      //
      // The price is stated rather than hidden: while the window is open all
      // callers share ONE answer, so a call arriving after the settings
      // engine binds but before `kernel:bootstrapped` is served the earlier
      // pre-bind value instead of a fresh one. That residue is bounded by the
      // remaining `kernel:ready` handlers, it is corrected the moment the
      // window closes, and it can never outlive the boot — which is the whole
      // of what this card is about.
      let bindWindowClosed = false;
      let localizationOnce: { readonly postBind: boolean; readonly value: ReturnType<typeof resolveLocalizationContext> } | undefined;
      const resolveLocalizationFresh = (): ReturnType<typeof resolveLocalizationContext> => {
        let settingsService: unknown;
        try {
          settingsService = ctx.getService('settings');
        } catch {
          settingsService = undefined;
        }
        return resolveLocalizationContext({
          ql: scopedQl,
          settings: settingsService,
          organizationId: initial.tenantId,
          userId: initial.userId,
        });
      };
      const localizationForRead = (): ReturnType<typeof resolveLocalizationContext> => {
        // Reusable only while the memo is as authoritative as a fresh
        // resolution would be right now: a post-bind answer always is, a
        // pre-bind one only while the window it was taken in is still open.
        if (localizationOnce && (localizationOnce.postBind || !bindWindowClosed)) {
          return localizationOnce.value;
        }
        const value = resolveLocalizationFresh();
        localizationOnce = { postBind: bindWindowClosed, value };
        return value;
      };
      ctx.hook('kernel:bootstrapped', async () => {
        bindWindowClosed = true;
        await localizationForRead();
      });
      // Re-resolve per call so a revoked/expired key stops working on the next read.
      // [#15348] The tenancy posture is re-read on the same schedule and for the
      // same reason: it is an input to that admission, and a membership or a
      // wall that changed mid-session must take effect on the next call rather
      // than at the next process restart. See `resolveStdioTenancyPosture` for
      // why this is not hoisted next to the localization memo.
      // [#21207] The crypto provider's keyed digest, read at each use — the
      // host registers the provider after the kernel starts.
      const storedHashDigest = (): StoredHashDigest | undefined =>
        typeof scopedQl.getKeyedDigest === 'function' ? scopedQl.getKeyedDigest() : undefined;
      // [#23455 · ruling C′ items 1 and 4] The owner's posture is asked on the
      // same schedule, and a held owner's call is REFUSED here, before any read
      // or write, with the envelope REST answers the same key with (`403`, the
      // posture's code, the session's remediation message). Per call rather
      // than once at start: a posture that appears mid-session refuses the
      // next call, and one that clears serves the next call — the refusal is
      // not a revocation, so nothing is written and nothing needs a restart.
      const resolvePrincipal = async (): Promise<ExecutionContext> => {
        // [#23367] A key its own lifecycle refuses raises its branded
        // `403` envelope out of this call, as the held refusal below does.
        const ec = await resolveStdioExecutionContext(
          scopedQl,
          apiKey,
          await localizationForRead(),
          await resolveStdioTenancyPosture(ctx),
          resolveStdioUserAuthGates(ctx),
          resolveStdioApiKeyLifecycle(ctx),
        );
        if (!ec) throw stdioIdentityNotAcceptedRefusal();
        // No request path: no stdio call is a remediation or bootstrap route,
        // and an empty path earns no allow-list exemption (#7898).
        const gate = evaluateAuthGate(ec, '');
        if (gate) throw stdioAuthGateRefusal(gate);
        return ec;
      };
      if (metadataService) {
        dataBridge = createStdioDataBridge({
          engine: scopedQl,
          metadataService,
          protocol: protocolReads,
          resolvePrincipal,
          security: securityReads,
          // [#48181] The host's pending-confirmation service, for a delete a
          // person confirms; resolved at each use, and optional.
          confirmationService: () => optionalService(ACTION_CONFIRMATION_SERVICE) as IActionConfirmationService | undefined,
          schemaReadDelegates,
          keyedDigest: storedHashDigest,
          // [ADR-0149 D2] Read here, in `start()`: every plugin's services are
          // registered during `init()`, so an absence now is final (ADR-0116),
          // and the tools must be registered before the transport attaches.
          datasetTools: datasetToolsService(ctx),
          // [#47750] The reading `ExecutionContext.currency` is filled from, so
          // a tool names the currency its columns do; `null` is said only of a
          // read that succeeded.
          organizationCurrency: async () => {
            const localization = await localizationForRead();
            return localization.currency ?? (localization.readFailed ? undefined : null);
          },
          // [ADR-0149 D2] Read on the same schedule: `search_knowledge`
          // registers only where the kernel holds a knowledge service.
          knowledgeTools: knowledgeToolsService(ctx),
          // [ADR-0160 D4] Read on the same schedule: `get_record_context`
          // registers only where the kernel holds a record-context service.
          recordContextTools: recordContextToolsService(ctx),
          // [ADR-0149 D2] The i18n service the saved datasets are localized
          // with, resolved at each use as the protocol is; a host that
          // registers none serves them untranslated.
          i18n: () => optionalService('i18n'),
        });
      } else {
        // Functional degradation, said once and naming the remedy: two of the
        // object tools read the schema, so without a metadata service the
        // surface cannot be served at all. Nothing is advertised in its place.
        ctx.logger.warn(
          '[MCP] stdio transport starting WITHOUT object tools — the metadata service is not registered, '
            + 'so list_objects/describe_object have nothing to read and no tool surface is bridged. '
            + 'An MCP client will see resources and prompts but no tools. '
            + 'Fix: register the metadata service (the metadata plugin) in this assembly.',
        );
      }
      // [#8266] The metadata service the exposure gate reads the declaration
      // from, captured once rather than re-read off the outer `let` inside the
      // closure — the reader must not be able to see a different service from
      // the one `bridgeResources` was registered with.
      // [#25138] …beside the protocol's by-name read, which the gate asks
      // first, as `bridge.get` asks it.
      // [#36689] …and the engine registry's disabled-package question, which
      // the gate asks of every caller, as `bridge.get` asks it.
      const gateReads: StdioObjectReads | undefined = metadataService
        ? { metadataService, protocol: protocolReads, isObjectPackageDisabled: engineObjectPackageDisabled(scopedQl) }
        : undefined;
      getRecord = async (objectName, recordId) => {
        const ec = await resolvePrincipal();
        // [#8266] The ADR-0049 exposure gate, applied BEFORE the read: the same
        // decision, from the same helper, that `bridge.get` applies for the
        // `get_record` tool (#8083). Without it, one `enable.apiEnabled: false`
        // declaration was refused by the TOOL and still served by this
        // RESOURCE — same transport, same key, two answers.
        //
        // This is a SURFACE-AREA control, not the authorization boundary (see
        // `api-exposure.ts`'s own ADR note): the `find` below runs under the
        // key's `ExecutionContext` and passes CRUD/FLS/RLS either way. What was
        // leaking is the author's exposure DECLARATION.
        //
        // No metadata service ⇒ no declaration to read ⇒ open, exactly as
        // `enforceApiExposure` itself falls open when the definition cannot be
        // read or resolves nothing. Unreachable in practice: `bridgeResources` — the
        // only consumer of this reader — is called under `if (metadataService)`
        // below, so the resource is never registered without one.
        if (gateReads) {
          await enforceApiExposure(gateReads, objectName, GATED_ACTIONS.get, ec);
        }
        const res = (await scopedQl.find(objectName, {
          where: { id: recordId },
          limit: 1,
          context: ec,
        })) as unknown;
        const rows = res && (res as { value?: unknown }).value ? (res as { value: unknown }).value : res;
        const row = Array.isArray(rows) ? rows[0] : rows;
        // [#21207] The stored-metadata-body family's one projection, applied by
        // the same helper `bridge.get` serves through: a `sys_metadata` /
        // `sys_metadata_history` row's body reaches this resource as its type's
        // read projection, never as the stored bytes — so the tool and the
        // resource cannot disagree about what a stored credential is.
        // [#21207] …and its stored content hash keyed, or not served at all.
        return serveStoredMetadataHashes(
          objectName,
          serveStoredMetadataRow(objectName, (row ?? null) as Record<string, unknown> | null),
          storedHashDigest(),
        );
      };
      schemaPrincipal = resolvePrincipal;
      // [#31605] The same per-call identity for the AI tools bridged above
      // (their execution context) and for a tool-call interceptor (the
      // principal of every stdio call). Bound after `bridgeTools` ran, which is
      // why the runtime reads it at each call rather than at registration.
      setRuntimeStdioPrincipal(this.runtime, resolvePrincipal);
      ctx.logger.info(
        `[MCP] stdio transport principal-bound to OS_MCP_STDIO_API_KEY identity ${initial.userId} (RLS/FLS/tenant applied)`,
      );
    }

    // [#8034] BEFORE `start()`, with the resources and prompts: registering a
    // tool is also what declares the `tools` capability, and the SDK refuses to
    // register capabilities once a transport is attached. Every bridge on this
    // server is complete before the transport claims stdin/stdout.
    // [ADR-0160 D8] …and before the prompts: the prompt bridge offers a skill's
    // record argument only where this server registers `get_record_context`,
    // which it reads from the tools registered by then.
    if (dataBridge) {
      const bridged = this.runtime.bridgeDataTools(dataBridge);
      this.registerKnowledgeToolOnceSettled(ctx, dataBridge, bridged);
    }

    if (metadataService) {
      // [#25245] The object resources read the view `list_objects` /
      // `describe_object` answer from (`stdioObjectView`), never the metadata
      // service alone: on a kernel with an `environmentId` that service holds
      // no copy of an object a package registered during the boot.
      // [ADR-0106 D1/D5] …served to the stdio principal through the
      // object-schema mask (`callerObjectView`), the view the tools read, so
      // a resource never names a field the tools withhold. With no principal
      // (this process starts no stdio transport) the view is the bare one.
      // [#34995] …in the locale the object tools speak: the served view,
      // localized through the wrapper the stdio bridge's `list_objects` /
      // `describe_object` read (`servedLocaleObjectView`), with the same i18n
      // service, so a resource and a tool answer one object with one label.
      // [#37904] …less a disabled package's objects on a host with no merged
      // read, asked of the engine registry at each use, as the data gate asks.
      const objectView = stdioObjectView({
        metadataService,
        protocol: protocolReads,
        isObjectPackageDisabled: (object) => engineObjectPackageDisabled(optionalService('objectql'))(object),
      });
      setRuntimeObjectView(
        this.runtime,
        servedLocaleObjectView(
          schemaPrincipal
            ? callerObjectView(objectView, { resolvePrincipal: schemaPrincipal, security: securityReads, schemaReadDelegates })
            : objectView,
          { i18n: () => optionalService('i18n'), protocol: protocolReads },
        ),
      );
      this.runtime.bridgeResources(metadataService, getRecord);
      // Awaited: the prompt bridge reads `skill` metadata to project each
      // skill's instructions onto an MCP prompt (#3905), so the surface must be
      // complete before the transport attaches below.
      // [#8328] `mergedRead` points the skill read at the overlay-aware layer
      // so a runtime `PUT /api/v1/meta/skill/<name>` reaches this surface.
      // [ADR-0150 D6] …and each package-held skill and agent named by its face
      // (`NS-NAME`), its package's namespace read from the engine's registry.
      // [ADR-0160 D8] …and a skill's `context` resolved from its package
      // through that package's closure, read from the same registry.
      await this.runtime.bridgePrompts(
        metadataService,
        mergedRead,
        installedPackageNamespace(ctx),
        installedPackageResolutionClosure(ctx),
      );
    }

    if (shouldStart) {
      await this.runtime.start();
      ctx.logger.info('[MCP] Server started automatically');
    } else {
      ctx.logger.info(
        '[MCP] Transport not auto-started (HTTP is served per-request at /api/v1/mcp regardless). Set OS_MCP_STDIO_ENABLED=true or autoStart for a long-lived (stdio) transport.',
      );
    }

    // ── Plugin-carried Setup UI (cloud ADR-0009 principle) ──
    // "Connect an AI Assistant" page + nav entries ship WITH the MCP capability and
    // follow the HTTP surface's default-on switch: an opted-out deployment
    // advertises nothing, so it gets no page either.
    if (isMcpServerEnabled()) {
      ctx.hook('kernel:ready', async () => {
        try {
          const manifest = ctx.getService<{ register(m: unknown): void }>('manifest');
          manifest?.register?.(CONNECT_AGENT_UI_BUNDLE);
        } catch { /* no manifest service (bare kernels, tests) */ }
      });
    }

    // Trigger hook for other plugins to extend MCP
    await ctx.trigger('mcp:ready', this.runtime);
  }

  /**
   * [ADR-0161 K8, the dated note on item 12] `search_knowledge` on the stdio
   * transport, for a knowledge service the runtime composed. Such a service is
   * enabled by configuration, read once at `kernel:bootstrapped`, and until
   * then hands out no definition, so {@link MCPServerRuntime.bridgeDataTools},
   * which runs in this `start()`, registered none. The tool registers here,
   * at `kernel:listening` — after every `kernel:bootstrapped` handler, the
   * reading's among them — only when the service now hands out its
   * definition (enabled). Not enabled, it stays absent: an unknown state reads
   * as absent, never listed and then withdrawn. The server already declares
   * the `tools` capability (the object tools registered it before the
   * transport attached), so the SDK takes a tool after the transport has
   * attached and tells a connected client with `notifications/tools/list_changed`.
   * The skill prompts read the served tools at each listing, so a skill that
   * binds the tool is listed from then on.
   *
   * A service a host mounted hands out its definition from the start, so its
   * tool registered with the others and nothing is done here.
   */
  private registerKnowledgeToolOnceSettled(ctx: PluginContext, bridge: McpDataBridge, bridged: readonly string[]): void {
    if (bridged.includes(SEARCH_KNOWLEDGE_TOOL_NAME)) return;
    if (typeof bridge.searchKnowledge !== 'function' || typeof bridge.knowledgeToolDefinitions !== 'function') return;
    ctx.hook('kernel:listening', async () => {
      const runtime = this.runtime;
      if (!runtime || !knowledgeToolDefinition(bridge)) return;
      try {
        const registered = registerKnowledgeTools(runtime.server, bridge, { logger: ctx.logger });
        if (registered.length > 0) {
          ctx.logger.info(`[MCP] stdio transport: ${registered.join(', ')} registered once the knowledge service was read as enabled`);
        }
      } catch (err) {
        // A tool of that name the AI registry bridged keeps it (the SDK refuses a second registration).
        ctx.logger.warn(
          `[MCP] stdio transport: ${SEARCH_KNOWLEDGE_TOOL_NAME} was not registered (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
    });
  }

  async destroy(): Promise<void> {
    if (this.runtime?.isStarted) {
      await this.runtime.stop();
    }
    this.runtime = undefined;
  }
}
