// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { installEgressGuard, type EgressPolicy } from '@objectstack/core/egress';
import { RUNTIME_COMPATIBILITY_PACKAGE_ID, effectiveTenancyPosture, runAfterBoot, isServiceNotRegisteredError, resolveLocalizationContext, readOrganizationTextLocale, reloadChangesOnlyDisplayMetadata, resolveUserAuthzGrants, isUserBanInForce, USER_BAN_FIELDS, type UserBanFields } from '@objectstack/core';
import type { IClusterService, IDataEngine, IJobService, ILock, IPubSub } from '@objectstack/spec/contracts';
import { installedManifestsOf, type InstalledPackageSource } from '@objectstack/metadata-core';
import type {
    Connector,
    ConnectorInstanceAuth,
    ResolvedConnectorAuth,
    ConnectorProviderContext,
    ConnectorMaterializationHandler,
    ConnectorRequestSigner,
    ConnectorCredentialHandle,
    ConnectorCredentialRequest,
} from '@objectstack/spec/integration';
import { isConnectorCredentialRejected, isConnectorUpstreamChanged, isConnectorUpstreamUnavailable, RetryConfigSchema } from '@objectstack/spec/integration';
import { stripReadDecorations } from '@objectstack/spec/kernel';
import { isMultiValueField } from '@objectstack/spec/data';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import type { MetadataMutationEvent, SysMetadataEngine } from '@objectstack/metadata-protocol';
import { SysMetadataRepository, shadowedStoredRowsOf } from '@objectstack/metadata-protocol';
import { AutomationEngine } from './engine.js';
import { shareAdvancingRuns } from './advancing-run-registry.js';
import type { AutomationEngineOptions, FlowContender, FlowHistorySource, FlowNameResolver, RefusalI18nService, RunSummaryLogLevel } from './engine.js';
import type { FlowParsed } from '@objectstack/spec/automation';
// [ADR-0150 D3] The ONE package-scoped resolver, read through its exports only
// — never a second implementation of the rule in this package.
import { openTransactionKind, resolvePackageScopedName, resolveTenantFieldName } from '@objectstack/objectql';
import { MemoryLock } from '@objectstack/service-cluster';
import { describeThrownForLog, thrownMessageText } from './thrown-cause-diagnostics.js';
import { defaultEnvCredentialResolver, type CredentialResolver } from './credential-resolver.js';
import { flowCredentialClassList, flowCredentialPositions, registerFlowCredentialRedactor } from './flow-credential-projection.js';
import { resolveFlowPrecedence, renderFlowContender, type FlowPrecedenceWinner } from './flow-precedence.js';
import { flowOwnItemReader } from './flow-own-item-holder.js';
import { installBuiltinNodes, rearmSuspendedWaitTimers } from './builtin/index.js';
import { serveFamilyRead } from './builtin/crud-nodes.js';
import { passedUnregisteredType } from './resume-judges.js';
import type { SuspendedRun } from './engine-resume.js';
import { resolveRunDataContext } from './runtime-identity.js';
import { SysAutomationRun } from './sys-automation-run.object.js';
import { SysFlowDispatch } from './sys-flow-dispatch.object.js';
import { SysFlowCredential } from './sys-flow-credential.object.js';
import { SysConnectorCredential } from './sys-connector-credential.object.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { SysSyncRun } from './sys-sync-run.object.js';
import {
    ObjectStoreSyncRunLedger,
    SYNC_RUN_OBJECT,
    type SyncRunLedgerEngine,
} from './sync-run-ledger.js';
import { InterruptedSyncRuns } from './interrupted-sync-runs.js';
import type {
    ConnectorCredentialRef,
    ConnectorCredentialSetRequest,
    ConnectorConnectionBegin,
    ConnectorConnectionCallbackRequest,
    ConnectorConnectionRequest,
    ConnectorConnectionState,
    ConnectorCredentialClearRequest,
} from '@objectstack/spec/contracts';
import {
    CONNECTOR_CREDENTIAL_REF_MAX_LENGTH,
    CONNECTOR_CREDENTIAL_VALUE_MAX_LENGTH,
    ConnectorCredentialStore,
    ConnectorCredentialUnavailableError,
    CONNECTOR_CREDENTIAL_MUTATION_CLUSTER_CHANNEL,
    SECRET_HANDLE_PREFIX,
    connectorCredentialFingerprint,
    credentialDoorRefusal,
    credentialForms,
    credentialRejectedOnCallReason,
    credentialRejectionStatusOf,
    isAcceptedCallResult,
    isSuppliedByEnv,
    missingCredentialReason,
    probeConnectorCredential,
    resolveConnectorCredential,
    upstreamRefusalMessage,
    withoutCredentialThrown,
    type ClusterConnectorCredentialMutationPayload,
    type ConnectorCredentialChain,
    type ConnectorCredentialRecord,
    type ConnectorCredentialResolution,
} from './connector-credentials.js';
import { connectorReadWithheldText, type ConnectorFailureTextRewrite } from './connector-read-withheld-text.js';
import { unreadEnvReferenceReason } from '@objectstack/spec/shared';
import {
    CONNECTOR_CREDENTIAL_SOURCE_SERVICE,
    CONNECTOR_ENV_CREDENTIALS_ENV,
    connectorEnvCredentialListProblems,
    readConnectorEnvCredentialList,
    rewrittenThrown,
    unlistableConnectorEnvCredentialReason,
    unlistedConnectorEnvCredentialMessage,
    unlistedConnectorEnvCredentials,
} from '@objectstack/types';
import { createConnectorCredentialSource } from './connector-credential-source.js';
import { SyncPullStarter } from './sync-pull-start.js';
import { ConnectorSourceTrials } from './connector-source-trial.js';
import { SyncPurger } from './sync-purge.js';
import { SyncLeases } from './sync-lease.js';
import { connectorNameResolver, mappingNameResolver, packageScopedRegistryOf } from './connector-package-scope.js';
import { functionResolverOf, packageScopedFunctionEngineOf } from './function-package-scope.js';
import type { ObjectQL, PackageScopedRefusal, PackageScopedRegistry } from '@objectstack/objectql';
import { createConnectorRequestSigner } from './request-signing/index.js';
import { ConnectorConnectionStore, type ConnectorConnectionRecord } from './connector-connections.js';
import {
    buildAuthorizationUrl,
    createAppCredentialHandle,
    createAuthorizationState,
    createOAuth2GrantHandle,
    rememberingAnswered,
    createPkcePair,
    discoverMcpAuthorization,
    insecureOAuth2EndpointFields,
    isSecureOAuth2Endpoint,
    McpAuthorizationRefusedError,
    parseMcpAuthorizationClient,
    kvPendingAuthorizationStore,
    memoryPendingAuthorizationStore,
    notConnectedReason,
    OAuth2GrantRefusedError,
    PENDING_AUTHORIZATION_TTL_SECONDS,
    reconnectRequiredReason,
    requestOAuth2Token,
    retryOnVendorTokenRefusal,
    INSTALLER_CLIENT_ID_MAX_LENGTH,
    parseKeptConnectionClient,
    serializeInstallerClient,
    takesInstallerClient,
    type InstallerClient,
    type McpAuthorizationClient,
    type OAuth2GrantHandle,
    type PendingAuthorizationStore,
} from './oauth2-grant/index.js';
import { CONNECTOR_CREDENTIALS_UI_BUNDLE } from './connector-credentials-ui.js';
import { contributeObjectTranslations } from './translations/contribute.js';
import {
    FlowCredentialChannel,
    SAVE_FLOW_CREDENTIAL_AGAIN,
    storedFlowPackages,
    storedFlowStates,
    type FlowCredentialEngine,
} from './flow-credential-channel.js';
import {
    migrateFlowCredentialsIntoChannel,
    type FlowCredentialMigrationEngine,
    type FlowCredentialMigrationProtocol,
} from './flow-credential-migration.js';
import {
    ObjectStoreSuspendedRunStore,
    DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW,
    type SuspendedRunStoreEngine,
} from './suspended-run-store.js';
import { bindRunRowOrganizationGate, type MiddlewareEngine } from './run-row-organization-gate.js';
import { ObjectStoreFlowDispatchStore } from './flow-dispatch-store.js';
import {
    backfillStoredReferencePackagesAtBoot,
    storedReferenceHolderOf,
    type StoredReferenceBackfillEngine,
    type StoredReferenceType,
} from './stored-reference-package-backfill.js';
import {
    logFlowDispatchRekey,
    rekeyFlowDispatchesByPackage,
    type FlowDispatchRekeyEngine,
} from './flow-dispatch-key-package-backfill.js';
import {
    pullConnectorSource,
    type ConnectorPullDeps,
    type ConnectorPullOptions,
    type ConnectorPullProtocol,
    type ConnectorPullResult,
} from './connector-pull.js';
// [ADR-0126 §4 · #12359 ruling, 2026-08-26] ⛔ `SysMetadataActivation` is
// deliberately NOT imported here any more. This plugin registered the
// activation ledger's object while flows were its only consumer; registration
// now follows the DECLARATION and lives in `PlatformObjectsPlugin`, beside
// `SysMigration` / `SysSecret`. It is a MOVE — re-adding it here would make two
// manifests own one object, which is the governed case (ADR-0029 D7) the ruling
// closed by naming a single owner. The store attached in `start()` below still
// probes the table before it is trusted, so a composition that carries
// automation without platform-objects degrades exactly as an unreadable table
// always did: loudly, and without claiming a durable flip.
import { ObjectStoreFlowActivationStore, type FlowActivationStoreEngine } from './flow-activation-store.js';

/**
 * #1928 — normalize an ObjectQL object's `fields` (a name-keyed map, or an
 * array of `{name, type}`) into the `{ fields, fieldTypes }` shape the flow
 * condition validator consumes. Fields whose `type` isn't a string are still
 * listed (so existence checks work) but contribute no type (→ treated as `dyn`).
 * Returns `undefined` when there is nothing usable. Exported for unit testing.
 *
 * [#36167] `multiValueFields`: the fields whose stored value is a list, read
 * through `isMultiValueField` (`@objectstack/spec/data`) — an inherently-multi
 * option type, or a multi-capable type declared `multiple: true`, which the
 * type alone does not say. The validator's `ExprSchemaHint.multiValueFields`,
 * so a `==` / `!=` between such a field and a scalar is reported.
 */
export function parseObjectFieldSchema(
    fieldsDef: unknown,
): { fields: string[]; fieldTypes: Record<string, string>; multiValueFields: string[] } | undefined {
    if (!fieldsDef || typeof fieldsDef !== 'object') return undefined;
    const fields: string[] = [];
    const fieldTypes: Record<string, string> = {};
    const multiValueFields: string[] = [];
    const add = (n: string, def: unknown): void => {
        fields.push(n);
        const { type: t, multiple } = (def ?? {}) as { type?: unknown; multiple?: unknown };
        if (typeof t !== 'string') return;
        fieldTypes[n] = t;
        if (isMultiValueField({ type: t, multiple: multiple === true })) multiValueFields.push(n);
    };
    if (Array.isArray(fieldsDef)) {
        for (const f of fieldsDef as Array<Record<string, unknown>>) {
            const n = (f as { name?: unknown })?.name;
            if (typeof n !== 'string') continue;
            add(n, f);
        }
    } else {
        for (const [n, def] of Object.entries(fieldsDef as Record<string, unknown>)) add(n, def);
    }
    return { fields, fieldTypes, multiValueFields };
}

/**
 * Configuration options for the AutomationServicePlugin.
 */
export interface AutomationServicePluginOptions {
    /** Enable debug logging for flow execution */
    debug?: boolean;
    /**
     * Bring up the automation **runtime**, not just the engine. Default `true`
     * — every server, dev stack and test host wants this and is unaffected.
     *
     * Set `false` for a one-shot tool that needs the engine as a *reference*
     * rather than a runtime — today that is `os migrate meta --stored` (#4454),
     * which needs the live executor registry so ADR-0078's open-namespace
     * conflict guard can tell a flow-node rename from a clobber, and needs
     * nothing else. Inert mode still installs the built-in nodes and still
     * fires `automation:ready` (so third-party executors register and the
     * registry is COMPLETE — a partial one would make the guard's verdict
     * wrong), then stops before anything is armed:
     *
     * | Skipped in inert mode | Why it must be |
     * |---|---|
     * | flow pull + `kernel:ready` / `metadata:reloaded` re-sync + the metadata-mutation sync | `registerFlow` calls `activateFlowTrigger` — record triggers and scheduled jobs would go live |
     * | declarative connector materialization | opens real connections; an MCP provider spawns a child process |
     * | suspended-run wait-timer re-arm | would RESUME someone's paused approval mid-migration |
     *
     * A migration process must not become a second server.
     */
    armRuntime?: boolean;
    /**
     * Durable suspended-run persistence (ADR-0019):
     *  - `'auto'` (default): persist to `sys_automation_run` via the ObjectQL
     *    engine when one is available, otherwise stay in-memory.
     *  - `'memory'`: never persist — keep suspended runs in memory only (the
     *    historical behaviour; suitable for tests / single-process dev).
     *
     * When persistence is on, a run paused at an approval / wait / screen node
     * survives a process restart and can be resumed after a cold boot.
     */
    suspendedRunStore?: 'auto' | 'memory';
    /**
     * Max in-memory execution-log entries retained per process (ring buffer;
     * oldest evicted). The buffer is diagnostic-only and already bounded
     * (launch-readiness P1-2, in `docs/launch-readiness.md` as of commit
     * df8aac41); this just makes the window tunable. Defaults
     * to {@link DEFAULT_MAX_EXECUTION_LOG_SIZE} (1000).
     */
    maxLogSize?: number;
    /**
     * Level for the one-line-per-terminal-run summary (#4354) — the line that
     * makes `selected=30 acted=0` greppable in a plain log file. Defaults to
     * `'info'`; a host running very high-frequency record-change flows can drop
     * it to `'debug'` or `'off'`.
     *
     * Turning it down is a decision about log volume only: the summary is still
     * computed, still returned on {@link AutomationResult}, still persisted to
     * `sys_automation_run`, and still queryable. The measurement is not optional
     * — only its default-level narration is.
     */
    runSummaryLog?: RunSummaryLogLevel;
    /**
     * The longest chain of record-change runs, each started by a write the run
     * before it made, forwarded to the engine unchanged — see
     * {@link AutomationEngineOptions.maxRecordChangeChainDepth}. Defaults to 16.
     */
    maxRecordChangeChainDepth?: number;
    /**
     * [#19834] This kernel's scheduled-work policy, forwarded to the engine
     * unchanged — see {@link AutomationEngineOptions.scheduledWorkPolicy}.
     * Absent, the deployment default (`OS_AUTOMATION_SCHEDULED_WORK_ENABLED`)
     * applies exactly as before.
     */
    scheduledWorkPolicy?: AutomationEngineOptions['scheduledWorkPolicy'];
    /**
     * Per-flow cap on terminal run-history rows, enforced at write time (the
     * "or 100 runs/flow, whichever first" half of the #2585 retention
     * contract). Defaults to {@link DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW} (100);
     * `0` disables the cap.
     *
     * The AGE half of the contract is declarative since ADR-0057 (#2834):
     * `sys_automation_run` declares `retention: { maxAge: '30d', onlyWhen:
     * { status: { $in: ['completed', 'failed'] } } }` and the platform
     * LifecycleService enforces it — suspended (`paused`) rows stay outside
     * the filter and are retained regardless of age. Tune the window via the
     * `lifecycle` settings namespace (`retention_overrides`).
     */
    runHistoryMaxPerFlow?: number;
    /**
     * The host's credential resolver — the third arm of a declarative
     * connector's `auth.credentialRef` chain (ADR-0097 §3, #27237): an
     * environment variable of the same name wins when the operator lists it, then the
     * `sys_connector_credential` row an administrator set, then this. An
     * enterprise host injects a vault/KMS-backed resolver here without touching
     * the materialization path. A ref no arm answers for registers the instance
     * degraded, naming the ref, and it materializes once the ref is set — never
     * a failed boot. A resolver that THROWS keeps its contract: fatal at boot.
     *
     * The engine reads an `api` flow's start-node `config.secretRef` through
     * this resolver alone — {@link defaultEnvCredentialResolver} when absent —
     * at every inbound post: a name that resolves to nothing refuses that post
     * as unavailable (`503`), never verifies it.
     */
    credentialResolver?: CredentialResolver;
    /**
     * ADR-0143 D5 — the redirect URI an `authorization_code` connect names,
     * fixed per deployment and never taken from a request: the absolute URL
     * at which this deployment serves `GET /api/v1/automation/connectors/oauth/callback`.
     * Absent, it is that path under the deployment's public origin
     * (`OS_BASE_URL`, unless its older name `OS_AUTH_URL` is set, which is
     * read first); with neither, a connect is refused `503`. Register this exact URI with each vendor's OAuth client.
     */
    connectorOAuthRedirectUri?: string;
    /**
     * The `fetch` every connector authorization request is sent with: the
     * token request of an `oauth2` instance (client credentials, code exchange
     * and refresh), the exchange of an `app-credential` instance, and the
     * discovery and client registration requests of an `mcp` instance
     * (ADR-0143 D2, D4). Absent, the global `fetch`. A rejection it throws is
     * answered as any failed request is: the authorization server could not
     * be reached. The calls of a connector's own actions are sent by its
     * provider, never with this.
     */
    connectorAuthFetch?: typeof fetch;
    /**
     * Root directory of the stack/package whose metadata this kernel serves —
     * the base that relative file refs in declarative connector entries resolve
     * against (#3016, e.g. `providerConfig.spec: './billing-openapi.json'` for
     * `provider: 'openapi'`). The CLI passes the directory containing
     * `objectstack.config.ts`; embedders pass their stack root. Defaults to
     * `process.cwd()`. Reads and resolved paths are confined to this root (see
     * {@link createPackageFileLoader} and {@link createPackagePathResolver}).
     */
    packageRoot?: string;
    /**
     * The outbound-request guard's policy for the flow `http` node's inline
     * arm. Omitted, the open-core default applies: only public addresses,
     * plus the targets the operator lists in `OS_EGRESS_ALLOWED_TARGETS`;
     * link-local and cloud metadata addresses are never reachable. A
     * multi-tenant host binds a stricter policy here (it is asked per
     * organization and source). A malformed allowlist fails the boot.
     */
    egressPolicy?: EgressPolicy;
}

/**
 * The ONE confinement rule behind both package-anchored members of
 * {@link ConnectorProviderContext} — `loadPackageFile` (#3016) and
 * `resolvePackagePath` (#22434) — so the two can never disagree about what
 * "inside the stack/package root" means. Resolves `relativePath` against
 * `packageRoot` (default `process.cwd()`, read at call time) and returns the
 * absolute result. Rejects an empty ref, an absolute ref (posix or Windows
 * drive-letter), and any ref that escapes the root after resolution (`../…`,
 * `a/../../…`). The check is on the normalized path, not on `realpath`: a
 * symlink inside the root is judged by where it sits, not by where it points,
 * for both members alike.
 *
 * `confined` only words the escape refusal for the member that raised it
 * (`reads` for the loader, whose text is pinned verbatim by the platform
 * checklist, `paths` for the resolver); the rule itself is identical.
 *
 * `node:path` is imported lazily so merely constructing either capability
 * never touches it — hosts without a filesystem only fail if a factory
 * actually dereferences a package ref.
 */
async function resolveInsidePackageRoot(
    packageRoot: string | undefined,
    relativePath: string,
    confined: 'reads' | 'paths',
): Promise<string> {
    if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
        throw new Error('package file ref must be a non-empty relative path.');
    }
    const path = await import('node:path');
    // Windows drive-letter absolutes ('C:\…') are not `isAbsolute` on posix —
    // reject them explicitly so the guard is platform-independent.
    if (path.isAbsolute(relativePath) || /^[a-zA-Z]:[\\/]/.test(relativePath)) {
        throw new Error(
            `package file ref '${relativePath}' is absolute — file refs must be relative to the declaring stack/package root.`,
        );
    }
    const root = path.resolve(packageRoot ?? process.cwd());
    const resolved = path.resolve(root, relativePath);
    const rel = path.relative(root, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(
            `package file ref '${relativePath}' escapes the stack/package root — ${confined} are confined to '${root}'.`,
        );
    }
    return resolved;
}

/**
 * Build the `loadPackageFile` capability handed to provider factories via
 * {@link ConnectorProviderContext} (#3016): read a UTF-8 text file resolved
 * against `packageRoot`, **confined to that root** by
 * {@link resolveInsidePackageRoot}, so a declarative entry can never read
 * outside the stack/package that declared it. A missing/unreadable file throws
 * — the materializer's reconcile policy makes that fatal at boot and a skipped
 * entry on reload, like every other ADR-0097 materialization failure.
 *
 * Node builtins are imported lazily inside the returned closure so merely
 * constructing the capability never touches `node:fs`/`node:path` — hosts
 * without a filesystem only fail if a factory actually dereferences a file ref.
 */
export function createPackageFileLoader(packageRoot?: string): (relativePath: string) => Promise<string> {
    return async (relativePath: string) => {
        const resolved = await resolveInsidePackageRoot(packageRoot, relativePath, 'reads');
        const { readFile } = await import('node:fs/promises');
        try {
            return await readFile(resolved, 'utf8');
        } catch (err) {
            throw new Error(
                `package file ref '${relativePath}' could not be read (resolved to '${resolved}'): ${(err as Error).message}`,
            );
        }
    };
}

/**
 * Build the `resolvePackagePath` capability handed to provider factories via
 * {@link ConnectorProviderContext} (#22434): the absolute path of a ref
 * resolved against `packageRoot` — `'.'` is the root itself — **confined to
 * that root** by the same {@link resolveInsidePackageRoot} rule the loader
 * uses, with the same `process.cwd()` default. It reads nothing and does not
 * check existence; a factory that needs a location (a launched process's
 * working directory) gets the declaring app's root instead of the server's
 * current directory.
 */
export function createPackagePathResolver(packageRoot?: string): (relativePath: string) => Promise<string> {
    return (relativePath: string) => resolveInsidePackageRoot(packageRoot, relativePath, 'paths');
}

/**
 * [#28534] The package-anchored members a connector entry is handed when it is
 * not the host's own ({@link nonHostDeclaringPackageOf}) — the package that
 * declared it was INSTALLED into this runtime, its stamp names a package no
 * registration records as the host's, or [#28594] it is a definition STORED in
 * this environment (a metadata-door row, environment-wide or in an `authored`
 * package) rather than one the host's stack declares: both
 * {@link ConnectorProviderContext.loadPackageFile} and
 * {@link ConnectorProviderContext.resolvePackagePath} refuse every ref.
 *
 * The contract resolves a relative ref against the root of the package that
 * declared the entry. An installed package has no root on this runtime's disk
 * — the install keeps its artifact JSON and nothing else — and the only root
 * the host holds is its own, so answering would read, or point a launched
 * process at, ANOTHER package's files: an install-local app naming
 * `./src/system/connectors/status-openapi.json` materialized against the host
 * showcase's own document. So the ref is refused, naming the entry, the
 * package, the ref and the remedy.
 *
 * Members, not `undefined`: a factory handed `undefined` takes the
 * no-filesystem path, which for `resolvePackagePath` means "keep the
 * behaviour without it" (a stdio child inherits the host's working
 * directory), the same cross-package reach by another road. A refusal thrown
 * from the member is the factory's own failure, handled by the materializer
 * like every other configuration fault (fatal at boot, a skipped entry on
 * reload), except a STORED entry's (#28594): that one is logged and skipped
 * at boot too, so a row at rest never stops the platform starting. A factory
 * that never dereferences a ref (an inline document, an http(s) URL) never
 * meets it.
 */
export function createInstalledPackageRefRefusal(
    connectorName: string,
    declaring: NonHostDeclaringPackage,
    member: 'reads' | 'paths',
): (relativePath: string) => Promise<never> {
    return async (relativePath: string) => {
        const whose = declaring.why === 'installed'
            ? `is declared by package '${declaring.packageId}', which was installed into this runtime and has no ` +
                'package root on its disk'
            : declaring.why === 'unrecorded'
                ? `names package '${declaring.packageId}' as its owner, which no package registration in this runtime ` +
                    'records as the host\'s'
                // [#28594] A definition stored in this environment, not one the
                // host's stack declares: it has no package root on disk at all.
                : `is stored in this environment${declaring.packageId === undefined ? '' : ` (package '${declaring.packageId}')`}` +
                    ', not declared by the host\'s own stack, and a stored definition has no package root on disk';
        const head =
            `connector instance '${connectorName}' ${whose}, so its package ${member === 'reads' ? 'file' : 'path'} ref ` +
            `'${String(relativePath)}' is refused: a relative ref resolves only against the root of the package that ` +
            `declared it, never against the host's.`;
        const remedy = member === 'reads'
            ? declaring.why === 'stored'
                ? ' Carry the document inline in the definition, or name it by an http(s) URL.'
                : ' Rebuild the package with a current `os build`, which carries an `openapi` spec file into the artifact, ' +
                    'or inline the document in the package.'
            : ' A provider that needs a location inside the package (a stdio MCP server\'s working directory) cannot ' +
                `serve ${declaring.why === 'stored' ? 'a stored' : 'an installed package\'s'} entry; declare a transport ` +
                'that needs none, such as an http MCP server.';
        throw new Error(head + remedy);
    };
}

/**
 * [#28534] What {@link nonHostDeclaringPackageOf} reads: the objectql engine's
 * package registry rows, and its record of each artifact residual's origin.
 * [#28594] …and the declaration a registering door FILED under a package, and
 * which entries the host's own artifact carried.
 */
export interface DeclaringPackageReaders {
    /** `SchemaRegistry.getPackage` — the row the registering door wrote, with its `source`. */
    getPackage?: (id: string) => { source?: unknown } | undefined;
    /** `ObjectQL.residualOwnerSource` — the registering door's statement for a residual owner id, which has no row. */
    residualOwnerSource?: (id: string) => 'code' | 'marketplace' | undefined;
    /**
     * [#28594] `SchemaRegistry.getArtifactItem('connector', name, packageId)` —
     * the connector a package REGISTRATION filed under that package (its
     * composite slot, the ADR-0010 §3.3 artifact lookup), never a stored row
     * hydrated into the bare slot. Absent on a registry double that keeps no
     * such layer: the stored-or-declared judgment then keeps today's reading.
     */
    registeredDeclaration?: (name: string, packageId: string) => unknown;
    /**
     * [#28594] Whether this exact entry object came from the host's own
     * artifact — the dev reload's payload (`metadata:reloaded` carrying
     * `metadata.connectors`, `MetadataPlugin`), the one source of an edited
     * definition the registry was never re-told.
     */
    isHostArtifactEntry?: (entry: unknown) => boolean;
}

/**
 * [#28534] A declaring package whose entries are NOT the host's own: one the
 * runtime installed (`installed`), or a stamp no registration records as the
 * host's (`unrecorded`). [#28594] Or a definition stored in this environment,
 * not one the host's stack declares (`stored`): `packageId` is the package
 * it is stored in, absent for an environment-wide row.
 */
export interface NonHostDeclaringPackage {
    packageId?: string;
    why: 'installed' | 'unrecorded' | 'stored';
}

/**
 * [#28594] Whether `declaration` — what a registering door filed for this name
 * under `packageId` — states the same provider binding as `entry`: the same
 * `provider` and the same `providerConfig`, which is everything a factory
 * dereferences a ref out of. An entry agreeing with it names only refs the
 * host's stack itself declared; one that differs (a stored row served over the
 * name, an edit nobody registered) or has no declaration is not the host's.
 */
function declaresSameProviderBinding(entry: unknown, declaration: unknown, packageId: string): boolean {
    if (!declaration || typeof declaration !== 'object') return false;
    const filed = declaration as { _packageId?: unknown; provider?: unknown; providerConfig?: unknown };
    if (filed._packageId !== packageId) return false;
    const own = entry as { provider?: unknown; providerConfig?: unknown };
    return stableStringify({ provider: own.provider ?? null, providerConfig: own.providerConfig ?? null })
        === stableStringify({ provider: filed.provider ?? null, providerConfig: filed.providerConfig ?? null });
}

/**
 * [#28534] Whether a connector entry is the host's own, whose package-relative
 * refs resolve against the host's root, or not — then the answer names the
 * package and why, and its refs are refused
 * ({@link createInstalledPackageRefRefusal}).
 *
 * ## What it trusts
 *
 * Only what a REGISTERING DOOR wrote: the package registry's row for the
 * entry's `_packageId` and that row's `source` (`InstalledPackageSchema.source`,
 * #23972), and, for an artifact residual's owner, which has no row, the
 * door's statement the `manifest` service recorded (`ObjectQL.residualOwnerSource`).
 * The install-local door registers `'marketplace'` at install and at every
 * restart's rehydrate, for every member of a `packages[]` bundle whatever its
 * entry states (`asMarketplaceRegistration`, `@objectstack/cloud-connection`);
 * the host's boot, its multi-package artifact's members and every plugin
 * package register `'code'`.
 *
 * ## What it does not trust
 *
 * The item's own stamp, as a statement of ownership: it is used only as the
 * key the door's record is looked up under, and the registration refuses a
 * body whose `_packageId` differs from the package registering it
 * (`collectionItemOwnerStampRefusal`, `@objectstack/objectql`), so a stamp on
 * a registered item is the registering door's. Nor an artifact entry's stated
 * `source` — it reaches here only as the row the door wrote.
 *
 * [#28594] Nor the entry's PRESENCE in the declared list: the post-boot read
 * is the protocol's execution view, which serves the environment's stored rows
 * (`sys_metadata`, written through the metadata door) over and beside the
 * registry's items, and stamps a stored row's `_packageId` from its column. A
 * stored row is no package's declaration and has no root on disk; so only an
 * entry that a registering door filed, or that the host's own artifact
 * carried, is read as declared at all.
 *
 * ## The answers
 *
 *  - no registry at all: the host's (no door could have registered a package);
 *  - no stamp: the host's only when the host's own artifact carried the entry
 *    (or the registry keeps no registered layer to ask); otherwise `stored`,
 *    a row bound to no package;
 *  - a row: `'marketplace'` is `installed`; `'code'` is the host's package;
 *    any other source (`'authored'`, a package created in this environment,
 *    whose items are stored rows) is `stored`;
 *  - no row, but the stamp is a residual owner a `'code'` door recorded: the
 *    host's package; one an install recorded: `installed`;
 *  - any other stamp — no row and no residual record, or not a non-empty
 *    string: `unrecorded`, refused. Fail closed: a stamp nobody's registration
 *    answers for is never read as the host's;
 *  - the host's package: the host's only when the entry is what a registering
 *    door filed under that package with the same provider binding
 *    ({@link declaresSameProviderBinding}), or the host's own artifact carried
 *    it; otherwise `stored` (a stored row served under the host's name or
 *    claiming the host's package).
 */
export function nonHostDeclaringPackageOf(
    entry: unknown,
    readers: DeclaringPackageReaders | undefined,
): NonHostDeclaringPackage | undefined {
    if (readers === undefined) return undefined;
    const stamp = (entry as { _packageId?: unknown } | null | undefined)?._packageId;
    const carried = readers.isHostArtifactEntry?.(entry) === true;
    const judgesStored = readers.registeredDeclaration !== undefined;
    if (stamp === undefined) return carried || !judgesStored ? undefined : { why: 'stored' };
    if (typeof stamp !== 'string' || stamp.length === 0) return { packageId: String(stamp), why: 'unrecorded' };
    const row = readers.getPackage?.(stamp);
    if (row !== undefined) {
        if (row.source === 'marketplace') return { packageId: stamp, why: 'installed' };
        if (row.source !== 'code') return judgesStored ? { packageId: stamp, why: 'stored' } : undefined;
    } else {
        const residual = readers.residualOwnerSource?.(stamp);
        if (residual === 'marketplace') return { packageId: stamp, why: 'installed' };
        if (residual !== 'code') {
            // [#28594] No row and no residual record, and no registration filed
            // this entry under the package it names: a stored row. An `authored`
            // package's rows reach the boot reconcile before its package row
            // does, so this is where they meet it (measured on a restart).
            const name = (entry as { name?: unknown }).name;
            const filed = judgesStored && !carried && typeof name === 'string'
                ? readers.registeredDeclaration!(name, stamp) !== undefined
                : true;
            return { packageId: stamp, why: filed ? 'unrecorded' : 'stored' };
        }
    }
    // The host's package: only what a registration filed (or the host's own
    // artifact carried) reads its root.
    if (carried || !judgesStored) return undefined;
    const name = (entry as { name?: unknown }).name;
    const declaration = typeof name === 'string' ? readers.registeredDeclaration!(name, stamp) : undefined;
    return declaresSameProviderBinding(entry, declaration, stamp) ? undefined : { packageId: stamp, why: 'stored' };
}

/**
 * The package registry ObjectQL serves, read where it is used, or `undefined`
 * when the host serves no ObjectQL: the installed manifests the customization
 * pair lookup reads (`installedManifestsOf`). Without one, no package is
 * installed, and every package is its own App. Absent is read the way this
 * plugin's other optional `objectql` reads it (`flowHistoryReader`, the
 * suspended-run store): a `getService` that throws is no service, whichever
 * kernel spelled the refusal.
 */
function objectqlRegistryOf(ctx: PluginContext): InstalledPackageSource | undefined {
    try {
        return ctx.getService<{ registry?: InstalledPackageSource }>('objectql')?.registry;
    } catch {
        return undefined;
    }
}

/**
 * How long the dispatch ledger waits for the boot's re-key of its keys before
 * it answers anyway (`ObjectStoreFlowDispatchStore.holdUntil`). The re-key
 * reads one page per 500 rows of a 30-day ledger, so it finishes in seconds;
 * the bound only keeps a re-key that never finishes from stopping every
 * scheduled flow.
 */
const DISPATCH_REKEY_HOLD_MS = 120_000;

/**
 * The slot `@objectstack/objectql`'s `context-timezone.ts` declares
 * (`CONTEXT_TIMEZONE_SLOT`), named by its `Symbol.for` key: a runtime import of
 * that package is not one this plugin has.
 */
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

/**
 * [ADR-0150 D8 rows R8, R9, R10 and R11] At `kernel:bootstrapped`, once the
 * registry's bare-name holders are sealed, the automation service's stored
 * references gain the package that holds the item they name: paused runs,
 * flow credentials and connector connections get their package column
 * (`stored-reference-package-backfill.ts`), and dispatch keys inside
 * retention get their scoped copy (`flow-dispatch-key-package-backfill.ts`).
 * Each asks the one D3 rule with no caller — a flow through
 * `AutomationEngine.durableFlowHolder`, a connector through the same resolver
 * the connector reader uses — so a row records WHICH item it belongs to (D4).
 * [#32183] Over every holder, a disabled package's included
 * (`includeDisabledPackages`): a binding is written once and never moves, and
 * a disable is reversible. The execute doors keep judging the served holders.
 *
 * The dispatch ledger is held from here until that run has finished, so a
 * trigger's first claim after an upgrade reads the re-keyed rows. A kernel
 * that dispatches no boot-phase hook runs neither pass and holds nothing:
 * the triggers' transition read still treats a bare-shape claim as the same
 * window's. Never fails the boot.
 *
 * `settleFlowCredentials` runs first: it settles whose each stored flow
 * credential is, and the backfill binds no row whose owner cannot be told.
 */
function registerStoredReferenceBackfill(
    ctx: PluginContext,
    engine: AutomationEngine,
    dataEngine: unknown,
    dispatchStore: ObjectStoreFlowDispatchStore,
    settleFlowCredentials: () => Promise<void>,
): void {
    if (!kernelDispatchesBootPhaseHooks(ctx)) return;
    let release: () => void = () => {};
    const rekeyed = new Promise<void>((resolve) => { release = resolve; });
    dispatchStore.holdUntil(rekeyed, DISPATCH_REKEY_HOLD_MS, () => {
        ctx.logger.warn(
            `[automation] the boot's re-key of sys_flow_dispatch keys had not finished after ${DISPATCH_REKEY_HOLD_MS / 1000}s — ` +
                'dispatch claims proceed now; a window claimed under its bare key before the upgrade is still read as claimed.',
        );
    });
    const connectorHolder = connectorNameResolver(ctx);
    const holderOf = (type: StoredReferenceType, name: string) =>
        storedReferenceHolderOf(type === 'flow'
            ? engine.durableFlowHolder(name)
            : connectorHolder(name, null, { includeDisabledPackages: true }));
    ctx.hook('kernel:bootstrapped', async () => {
        try {
            const registry = objectqlRegistryOf(ctx) as { bareNameHoldersAreSealed?: boolean; getObject?(name: string): unknown } | undefined;
            if (registry?.bareNameHoldersAreSealed !== true) return;
            const carries = (object: string): boolean => {
                try {
                    return Boolean(registry.getObject?.(object));
                } catch {
                    return false; // a registry that cannot answer is not an answer
                }
            };
            if (carries('sys_flow_credential')) await settleFlowCredentials();
            await backfillStoredReferencePackagesAtBoot(dataEngine as StoredReferenceBackfillEngine, carries, holderOf, ctx.logger);
            if (carries('sys_flow_dispatch')) {
                try {
                    const report = await rekeyFlowDispatchesByPackage(dataEngine as FlowDispatchRekeyEngine, (flow) => holderOf('flow', flow));
                    logFlowDispatchRekey(report, ctx.logger);
                } catch (err) {
                    ctx.logger.warn(
                        '[automation] the sys_flow_dispatch re-key did not finish: keys claimed before the upgrade keep their bare ' +
                            'shape, every trigger still reads them as the same window\'s claim, and the next boot tries again.',
                        { error: err instanceof Error ? err.message : String(err) },
                    );
                }
            }
        } catch (err) {
            ctx.logger.warn('[automation] the stored-reference package backfill did not run — it is tried again at the next boot', {
                error: err instanceof Error ? err.message : String(err),
            });
        } finally {
            release();
        }
    });
}

/**
 * [#28713] Whether the kernel this plugin runs on dispatches its boot-phase
 * hooks (`kernel:bootstrapped` among them) once every plugin has started —
 * the kernel's own `dispatchesBootPhaseHooks()`. Only then may the `start()`
 * reconcile leave stored entries to the `kernel:bootstrapped` pass.
 *
 * A host that does not say (no `getKernel`, or a kernel without the reader)
 * answers `false`, as does a kernel that withholds the hooks: there the
 * `start()` reconcile keeps every stored entry, so none waits for a pass that
 * never comes.
 */
function kernelDispatchesBootPhaseHooks(ctx: PluginContext): boolean {
    let kernel: unknown;
    try {
        kernel = typeof ctx.getKernel === 'function' ? ctx.getKernel() : undefined;
    } catch {
        return false;
    }
    const reader = (kernel as { dispatchesBootPhaseHooks?: unknown } | undefined)?.dispatchesBootPhaseHooks;
    return typeof reader === 'function' && (reader as () => unknown).call(kernel) === true;
}

// The credential resolver lives in ./credential-resolver.ts so the engine reads
// the same one for an `api` flow's `config.secretRef`; re-exported unchanged.
export { defaultEnvCredentialResolver, type CredentialResolver };

/**
 * Retry backoff for **degraded** declarative instances (#3017) — provider-bound
 * entries whose upstream (e.g. an MCP server) was unreachable at
 * materialization. First retry after {@link DECLARATIVE_RETRY_BASE_MS}, doubling
 * per consecutive failure up to {@link DECLARATIVE_RETRY_MAX_MS}, so a server
 * that comes up seconds after the app recovers fast while a long outage doesn't
 * generate connection spam. A `metadata:reloaded` reconcile also retries
 * immediately, and a config edit to the entry resets the backoff.
 */
export const DECLARATIVE_RETRY_BASE_MS = 5_000;
/** Ceiling for the degraded-instance retry backoff (#3017). */
export const DECLARATIVE_RETRY_MAX_MS = 300_000;

/**
 * Backoff for degraded-instance retries (#3017): base · 2^(attempts-1), capped.
 *
 * At module scope rather than as a `private static` on the plugin, and that is
 * load-bearing rather than stylistic (#8645): its one call site sits in an
 * INSTANCE method, so the static spelling made the class reference itself by
 * name inside its own body. esbuild rewrites such a class into
 * `var X = class _X { … _X … }` — binding the inner reference to the class
 * binding — and the emitted class then reports `_X` as its `.name`. The CLI's
 * `Serve.providesCapability` recognises a host-supplied provider by
 * `constructor.name` as well as `plugin.name`, so against the shipped build the
 * `AutomationServicePlugin` class-name identity matched nothing and the
 * `automation` capability guard was running on its registered-id limb alone.
 * `packages/cli/test/serve-capability-identity.test.ts` now enforces the
 * equality; keep self-references out of plugin class bodies.
 */
function declarativeRetryDelayMs(attempts: number): number {
    return Math.min(DECLARATIVE_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), DECLARATIVE_RETRY_MAX_MS);
}

/**
 * Deterministic JSON stringify (keys sorted at every level) so a signature is
 * stable regardless of authored key order — two materialization inputs that
 * differ only in key order hash identically and don't trigger a needless
 * re-materialize.
 */
function stableStringify(input: unknown): string {
    if (input === null || typeof input !== 'object') return JSON.stringify(input) ?? 'null';
    if (Array.isArray(input)) return '[' + input.map(stableStringify).join(',') + ']';
    const obj = input as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

/**
 * [#21725] Whether the engine already holds exactly what `definition`
 * registers as: the same canonical parse `registerFlow` would store. A
 * definition that does not parse is not held — `registerFlow` refuses it and
 * says why.
 */
/**
 * [ADR-0150 D4, #31696] A flow this plugin registered, by the slot the engine
 * holds it in — `(package, name)`, `null` for a package-less flow — so a
 * re-sync tears down exactly the slot the artifact no longer ships, and a
 * name two packages hold is two entries.
 */
function flowSlotIdentity(packageId: string | null, name: string): string {
    return JSON.stringify([packageId, name]);
}

function parseFlowSlotIdentity(identity: string): { packageId: string | null; name: string } {
    const [packageId, name] = JSON.parse(identity) as [string | null, string];
    return { packageId, name };
}

/** [#31696] The arm precedence hands the engine: its contender, naming its slot when precedence named one. */
function armOfWinner(entry: FlowPrecedenceWinner): FlowContender {
    return entry.holder !== undefined ? { ...entry.contender, holder: entry.holder } : entry.contender;
}

/** [#31696] The identity of the slot the engine holds `parsed` in, or `undefined`. */
function slotIdentityOf(engine: AutomationEngine, name: string, parsed: FlowParsed | null): string | undefined {
    if (!parsed) return undefined;
    const slot = engine.getFlowSlots(name).find((s) => engine.getFlowSlot(s.packageId, name) === parsed);
    return slot ? flowSlotIdentity(slot.packageId, name) : undefined;
}

/**
 * [#31696] What the engine holds in a precedence winner's slot: its named
 * slot, else the name's one slot; `null` when it holds none — or holds the
 * name in two slots and the winner names neither.
 */
function heldForWinner(engine: AutomationEngine, entry: FlowPrecedenceWinner): FlowParsed | null {
    if (entry.holder !== undefined) return engine.getFlowSlot(entry.holder, entry.name);
    const slots = engine.getFlowSlots(entry.name);
    return slots.length === 1 ? engine.getFlowSlot(slots[0].packageId, entry.name) : null;
}

/**
 * [#42772] The package slots of `name` this plugin armed from the view
 * (`synced`) whose package the view no longer serves the name for, while the
 * view still serves it (`contenders`, never empty): a flow deleted from one of
 * the packages that hold it, or one of them disabled. Read off the package
 * each body is stamped with: a declared override is served in its base's
 * envelope, so the base's slot stands for it. The one slot of a name served
 * only by bodies naming no package is not one of them: such a body is armed in
 * it.
 */
function slotsGoneFromView(
    engine: AutomationEngine,
    name: string,
    contenders: readonly unknown[],
    synced: ReadonlySet<string>,
): string[] {
    const served = new Set<unknown>();
    for (const item of contenders) {
        const packageId = (item as { _packageId?: unknown } | null | undefined)?._packageId;
        if (typeof packageId === 'string' && packageId !== '') served.add(packageId);
    }
    if (served.size === 0 && engine.getFlowSlots(name).length < 2) return [];
    return [...synced].filter((identity) => {
        const slot = parseFlowSlotIdentity(identity);
        return slot.name === name && slot.packageId !== null && !served.has(slot.packageId);
    });
}

/** [#31696] The mutation sync's mark of a winner's slot (see `mutationArmedFlows`). */
function winnerMark(entry: FlowPrecedenceWinner): string {
    return flowSlotIdentity(entry.holder ?? null, entry.name);
}

/**
 * [#39282] How every arming step here registers a flow: `at-rest`. What they arm
 * is a body already published or stored — a package's flow, a stored row, a
 * row the metadata store has just accepted through its own strict save door —
 * so a rule of `AT_REST_TOLERATED_RULES` arms it with a finding (warned once,
 * served on `getFlowRegistration`) instead of withdrawing it. A write door's
 * body is judged `strict` at that door, never here.
 */
const AT_REST_ARMING = { posture: 'at-rest' } as const;

/**
 * {@link AT_REST_ARMING} for the `metadata:reloaded` re-sync, which reads every
 * flow back because something was published: a flow it would only register as
 * it stands keeps its registration and its armed trigger.
 */
const AT_REST_RESYNC = { ...AT_REST_ARMING, keepUnchanged: true } as const;

function holdsFlowDefinition(engine: AutomationEngine, name: string, held: unknown, definition: unknown): boolean {
    try {
        // [#39282] A stored body compared with what is held: read at rest, as it was armed.
        return stableStringify(engine.canonicalizeStoredFlow(name, definition, AT_REST_ARMING).parsed) === stableStringify(held);
    } catch {
        return false;
    }
}

/**
 * [#27237] The `credentialRef` a declarative instance's `auth` names, or
 * `undefined` for `none` / no `auth` — the reference the resolver chain
 * (`./connector-credentials.ts`) is asked for.
 */
function credentialRefOf(auth: ConnectorInstanceAuth | undefined): string | undefined {
    if (!auth || auth.type === 'none') return undefined;
    return auth.credentialRef;
}

/**
 * ADR-0143 D2.3 — the vendor public-key reference a `signed` instance names
 * beside its key, for a scheme whose vendor signs its responses (`alipay-v3`).
 */
function vendorPublicKeyRefOf(auth: ConnectorInstanceAuth | undefined): string | undefined {
    return auth?.type === 'signed' && auth.scheme === 'alipay-v3' ? auth.vendorPublicKeyRef : undefined;
}

/** [#27237] Every reference an instance's `auth` names: its `credentialRef`, and a vendor public key's. */
function credentialRefsOf(auth: ConnectorInstanceAuth | undefined): string[] {
    return [credentialRefOf(auth), vendorPublicKeyRefOf(auth)].filter((ref): ref is string => ref !== undefined);
}

/** The `basic` username an instance sends beside its secret — what its `Authorization` header encodes with it. */
function basicUsernameOf(auth: ConnectorInstanceAuth | undefined): string | undefined {
    return auth?.type === 'basic' ? auth.username : undefined;
}

/** The grant-bearing instance auth kinds (ADR-0143 D2.1, D2.2): resolved per dispatch, never once at materialization. */
type GrantBearingInstanceAuth = Extract<ConnectorInstanceAuth, { type: 'oauth2' | 'app-credential' }>;

/** The `oauth2` instance auth kind (ADR-0143 D2.1). */
type OAuth2InstanceAuth = Extract<ConnectorInstanceAuth, { type: 'oauth2' }>;

/**
 * ADR-0143 D4 — why a grant-bearing instance cannot be served through
 * `provider`: the provider was not registered as asking the per-dispatch
 * credential handle on every request (`registerConnectorProvider(…, {
 * credentialHandle: true })` — the built-in `rest` and `openapi` providers
 * are), so its calls would go out without the token. The instance is held
 * degraded with this reason, never called unauthenticated.
 */
function credentialHandleNotAppliedReason(name: string, provider: string, kind: GrantBearingInstanceAuth['type']): string {
    return `connector instance '${name}' declares auth type '${kind}', but provider '${provider}' does not yet ask the `
        + 'per-dispatch credential handle a grant-bearing instance is served through (ADR-0143 D4), so its calls would go '
        + 'out without the token. The instance is not served and is never called without its credential.';
}

/** The connector plugins that supply the built-in provider keys, as both missing-provider reasons name them. */
const BUILT_IN_PROVIDER_PLUGINS = 'openapi → @objectstack/connector-openapi, mcp → @objectstack/connector-mcp, rest → @objectstack/connector-rest';

/**
 * ADR-0097 — why an instance cannot be materialized: no installed plugin
 * registered a factory for its provider. Written for the operator, who reads
 * it in the server log or the boot error and edits the stack.
 */
function providerNotRegisteredReason(name: string, provider: string, installed: readonly string[]): string {
    return `connector instance '${name}' declares provider '${provider}', but no provider factory is registered. `
        + `Install the connector plugin that supplies it (${BUILT_IN_PROVIDER_PLUGINS}) in the stack's plugins: array. `
        + `Installed providers: [${installed.join(', ') || 'none'}] (ADR-0097).`;
}

/**
 * The same fault as the connection door answers it: written for the
 * administrator who connects the instance. What the server has installed stays
 * in the operator's text above.
 */
function providerNotRegisteredRefusal(name: string, provider: string): string {
    return `connector instance '${name}' declares provider '${provider}', but no provider factory is registered, so the instance `
        + 'is not served and cannot be connected. The operator of this server has to install the connector plugin that supplies it '
        + `(${BUILT_IN_PROVIDER_PLUGINS}) (ADR-0097).`;
}

/**
 * ADR-0143 D2.1 — the MCP server URL of an `oauth2` instance whose endpoints or
 * client the MCP authorization flow discovers: `provider: 'mcp'` over an http
 * transport, the `authorization_code` grant, and at least one of
 * `authorizationUrl`, `tokenUrl` and the client left undeclared. The client is
 * not left to the flow when the instance declares `clientId`, or takes the
 * installer's (`clientSource: 'installer'`, the 2026-11-02 amendment): the
 * flow then only discovers the endpoints, and registers nothing. `undefined`
 * for every other instance, which declares what its handle needs.
 */
function mcpDiscoveryServerUrl(entry: { provider?: unknown; providerConfig?: Record<string, unknown> }, auth: OAuth2InstanceAuth): string | undefined {
    if (entry.provider !== 'mcp' || auth.grant !== 'authorization_code') return undefined;
    const clientSupplied = auth.clientId !== undefined || takesInstallerClient(auth);
    if (auth.authorizationUrl !== undefined && auth.tokenUrl !== undefined && clientSupplied) return undefined;
    const transport = entry.providerConfig?.transport as { kind?: unknown; url?: unknown } | undefined;
    if (transport?.kind !== 'http' || typeof transport.url !== 'string' || transport.url.length === 0) return undefined;
    return transport.url;
}

/**
 * ADR-0143 D4 — why an `oauth2` instance cannot be served by this server
 * through `provider`, or `undefined` when it can. Two things are needed: a
 * provider registered as asking the per-dispatch credential handle on every
 * request (`registerConnectorProvider(…, { credentialHandle: true })`), and
 * the endpoints and client the handle sends a token request with. On
 * `provider: 'mcp'` over http with the `authorization_code` grant they may be
 * omitted: each connect runs the MCP authorization flow
 * (`./oauth2-grant/mcp-authorization.ts`), and the connection keeps the client
 * it found. The client alone may be omitted by an `authorization_code` instance
 * declaring `clientSource: 'installer'`: the administrator enters it on each
 * connection (ADR-0143 D2.1, 2026-11-02 amendment). An endpoint over plain `http:` off loopback, or any other scheme,
 * is refused by field (`./oauth2-grant/endpoint-transport.ts`): the client
 * secret and the refresh token would cross the network in the clear — and so
 * is such an MCP server's own URL, which the access token travels to.
 */
function oauth2NotServableReason(
    name: string,
    entry: { provider: string; providerConfig?: Record<string, unknown> },
    auth: OAuth2InstanceAuth,
    providerApplies: boolean,
): string | undefined {
    const provider = entry.provider;
    if (!providerApplies) return credentialHandleNotAppliedReason(name, provider, 'oauth2');
    const discoveredAt = mcpDiscoveryServerUrl(entry, auth);
    if (discoveredAt !== undefined && !isSecureOAuth2Endpoint(discoveredAt)) {
        return `connector instance '${name}' declares auth type 'oauth2' on an MCP server whose transport \`url\` is not over https: `
            + 'the access token would cross the network in the clear (ADR-0143 D4), so the instance is not served. Declare an '
            + 'https:// server; plain http:// is accepted only to a loopback host.';
    }
    const missing = discoveredAt !== undefined ? [] : [
        auth.tokenUrl === undefined ? 'tokenUrl' : undefined,
        auth.clientId === undefined && !takesInstallerClient(auth) ? 'clientId' : undefined,
        auth.grant === 'authorization_code' && auth.authorizationUrl === undefined ? 'authorizationUrl' : undefined,
    ].filter((k): k is string => k !== undefined);
    if (missing.length > 0) {
        return `connector instance '${name}' declares auth type 'oauth2' without ${missing.map((k) => `\`${k}\``).join(', ')}: `
            + 'only an `authorization_code` instance on `provider: \'mcp\'` over an http transport discovers them (the MCP '
            + 'authorization flow, ADR-0143 D2.1), so the instance is not served. Declare them to dispatch it.';
    }
    const insecure = insecureOAuth2EndpointFields(auth as Partial<Record<'tokenUrl' | 'authorizationUrl', unknown>>);
    if (insecure.length === 0) return undefined;
    return `connector instance '${name}' declares auth type 'oauth2' with ${insecure.map((k) => `\`${k}\``).join(', ')} `
        + 'not over https: the client secret, the refresh token and the authorization redirect would cross the network in '
        + 'the clear (ADR-0143 D4), so the instance is not served. Declare an https:// endpoint; plain http:// is accepted '
        + 'only to a loopback host.';
}

/**
 * ADR-0143 D4 — the connections of every `authorization_code` instance, read
 * once per reconcile: the organizations each is `connected` in, and whether
 * any connection is `reconnect_required`. `unreadable` when the store could
 * not be read.
 */
type ConnectionStateOfInstance =
    | {
        readonly kind: 'read';
        readonly connected: readonly string[];
        readonly reconnectRequired: readonly string[];
        /** The organization whose connection is the oldest standing one: see {@link discoveryOrganizationOf}. */
        readonly discovery?: string;
        /** When that connection was made: a refusal of its token marks it only while it is still that connect. */
        readonly discoveryConnectedAt?: string;
        /** The reason the first `reconnect_required` connection records, the platform's sentence. */
        readonly reconnectRequiredReason?: string;
    }
    | { readonly kind: 'unreadable' };

/**
 * ADR-0143 D4, ruled B on #26702 — the organization whose connection an
 * instance's materialization asks for when it asks with none: the one
 * connected earliest (`connected_at`, ties by organization id). A provider
 * that reads the upstream while it materializes (the `mcp` provider lists
 * the server's tools) does so outside any run, so there is no run
 * organization to select; this keeps a working instance listing however many
 * organizations connected it. Every dispatch still asks in its own run's
 * organization, and a run with none is still answered as D4 answers it.
 */
function discoveryOrganizationOf(rows: readonly ConnectorConnectionRecord[]): string | undefined {
    let pick: ConnectorConnectionRecord | undefined;
    for (const row of rows) {
        if (row.status !== 'connected') continue;
        if (!pick) { pick = row; continue; }
        // A row with no `connected_at` sorts after every row that has one.
        const a = row.connectedAt ?? '\uffff';
        const b = pick.connectedAt ?? '\uffff';
        if (a < b || (a === b && row.organizationId < pick.organizationId)) pick = row;
    }
    return pick?.organizationId;
}

/**
 * ADR-0143 D4 — why the discovery organization's connection needs
 * reconnecting: the upstream refused the token borrowed from it while the
 * instance listed its tools (ruled B on #26702). The refusal is the
 * connection's grant, not the instance's client secret, so it is recorded on
 * the connection, and a reconnect there lists again. The platform's sentence,
 * never the upstream's text.
 */
function discoveryTokenRefusedReason(connector: string, organizationId: string, status: number): string {
    return `connector instance '${connector}' needs to be reconnected for organization '${organizationId}': its MCP server `
        + `refused the token of this connection while it listed its tools (HTTP ${status}), so the grant does not reach what `
        + 'the server serves. Reconnect required: an administrator connects it again, granting what the server asks for, and '
        + 'the instance lists its tools with the new connection (ADR-0143 D4)';
}

/**
 * The handle a provider is given while it materializes an instance whose
 * materialization asks name {@link discoveryOrganizationOf}: until `settle()`
 * (the factory has answered), an ask that names no organization is made in
 * `organizationId`'s name; after it, every ask goes to `handle` as made, so
 * a dispatch that names none is answered as D4 answers a run with none.
 */
function askingDuringMaterializationAs(
    handle: OAuth2GrantHandle,
    organizationId: string,
): { readonly handle: ConnectorCredentialHandle; settle(): void } {
    let materializing = true;
    const as = (request?: ConnectorCredentialRequest): ConnectorCredentialRequest | undefined =>
        materializing && request?.organizationId === undefined ? { ...request, organizationId } : request;
    return {
        handle: {
            connector: handle.connector,
            get: (request) => handle.get(as(request)),
            refresh: (request) => handle.refresh(as(request)),
        },
        settle() { materializing = false; },
    };
}

/** The per-request signing instance auth kind (ADR-0143 D2.3): bound to a signer, never handed over as a value. */
type SignedInstanceAuth = Extract<ConnectorInstanceAuth, { type: 'signed' }>;

/**
 * ADR-0143 D2.3 / ADR-0049 — why a `signed` instance is not served on a
 * provider whose materialization did not say it applies the request signer:
 * its handlers would call the upstream unsigned.
 */
function requestSignerNotAppliedReason(name: string, provider: string, auth: SignedInstanceAuth): string {
    return `connector instance '${name}' declares auth type 'signed' (scheme '${auth.scheme}'), but provider '${provider}' `
        + 'did not say it signs every request with the request signer it was handed, so its calls would go out unsigned '
        + '(ADR-0143 D2.3). The built-in openapi and rest providers sign; declare the instance through one of them.';
}

/**
 * Build the static {@link ResolvedConnectorAuth} a provider factory applies
 * from a declarative instance's `auth` and the secret its `credentialRef`
 * resolved to (ADR-0097 §3). `secret` is present whenever `auth` names a
 * reference — an unresolved one never reaches here: the reconcile degrades
 * the instance first (#27237). A grant-bearing kind never reaches here either:
 * `oauth2` and `app-credential` are served through their credential handle
 * (ADR-0143 D4); nor
 * does `signed`, whose key is bound to a request signer instead
 * (`./request-signing/index.ts`).
 */
function resolveInstanceAuth(
    auth: Exclude<ConnectorInstanceAuth, GrantBearingInstanceAuth | SignedInstanceAuth> | undefined,
    secret: string | undefined,
): ResolvedConnectorAuth | undefined {
    if (!auth) return undefined;
    if (auth.type === 'none') return { type: 'none' };
    const value = secret ?? '';
    switch (auth.type) {
        case 'bearer':
            return { type: 'bearer', token: value };
        case 'api-key':
            return {
                type: 'api-key',
                key: value,
                headerName: auth.headerName ?? 'X-API-Key',
                paramName: auth.paramName,
            };
        case 'basic':
            return { type: 'basic', username: auth.username, password: value };
    }
}

/**
 * Stable signature of a provider-bound instance's materialization inputs
 * (ADR-0097). Drives the `metadata:reloaded` reconcile: an unchanged signature
 * means the live connector is left untouched (no MCP reconnect); a changed one
 * triggers re-materialization. `auth` carries only the `credentialRef`, never a
 * resolved secret, so hashing the declarative entry is safe.
 */
function connectorInstanceSignature(entry: {
    provider?: unknown;
    providerConfig?: unknown;
    auth?: unknown;
    label?: unknown;
    description?: unknown;
    icon?: unknown;
    type?: unknown;
    retryConfig?: unknown;
    requestTimeoutMs?: unknown;
}): string {
    return stableStringify({
        provider: entry.provider ?? null,
        providerConfig: entry.providerConfig ?? null,
        auth: entry.auth ?? null,
        label: entry.label ?? null,
        description: entry.description ?? null,
        icon: entry.icon ?? null,
        type: entry.type ?? null,
        // The resilience policy is a materialization INPUT — the built-in HTTP
        // providers bake it into the transport the bundle closes over — so an
        // edit to it must re-materialize, exactly like a `providerConfig` edit.
        // Omitting it here would leave the old policy serving until restart.
        retryConfig: entry.retryConfig ?? null,
        // `connectionTimeoutMs` — REMOVED with the spec key (ADR-0049). It was
        // in the fingerprint for the reason above, but it was never a
        // materialization input: no provider applied it, so an edit to it
        // re-materialized a bundle that behaved identically and only changed the
        // number the reported def echoed. Dropping it narrows the fingerprint to
        // the inputs that actually change the transport.
        requestTimeoutMs: entry.requestTimeoutMs ?? null,
    });
}

/**
 * [#33049] The protocol's flow view as one comparable string: each flow's
 * whole definition, order-free. Two reads of an unchanged view give the same
 * string, so the `kernel:bootstrapped` pass binds again only when a plugin
 * registered or changed a flow after the `kernel:ready` bind read the view.
 */
function flowViewFingerprint(defs: readonly unknown[]): string {
    return stableStringify(defs.map((def) => stableStringify(def)).sort());
}

/**
 * [#28591] The provider-bound instances a declaration asks the reconcile for,
 * as one comparable string: the name and {@link connectorInstanceSignature} of
 * every named, provider-bound entry not `enabled: false`, sorted. Two reads
 * with the same fingerprint ask for the same set of instances with the same
 * inputs. Credential and connection state are not in it: they are read by the
 * reconcile itself, not declared.
 */
function declaredInstanceFingerprint(declared: readonly unknown[]): string {
    const parts: string[] = [];
    for (const raw of declared) {
        const entry = raw as DeclaredConnectorItem | undefined;
        if (typeof entry?.name !== 'string' || entry.name.length === 0) continue;
        if (typeof entry.provider !== 'string' || entry.provider.length === 0) continue;
        if (entry.enabled === false) continue;
        parts.push(`${entry.name}=${connectorInstanceSignature(entry)}`);
    }
    return stableStringify(parts.sort());
}

/**
 * `handlers` with every failure a call throws passed through `rewrite` (the
 * instance's {@link connectorReadWithheldText}) and then stripped of `secret`
 * (every spelling of the instance's resolved credential, from whichever arm it
 * came, and of the ones its credential handle answered; asked for when a call
 * fails) before any caller reads it — a run's step error, the pull door, a log
 * record. A result is returned as the
 * handler answered it; a failure keeps its `code`, `status` and `name`.
 */
function withFailureTextRewritten(
    handlers: Record<string, ConnectorMaterializationHandler>,
    rewrite: ConnectorFailureTextRewrite,
    secret: () => readonly string[],
): Record<string, ConnectorMaterializationHandler> {
    const rewritten: Record<string, ConnectorMaterializationHandler> = {};
    for (const [key, handler] of Object.entries(handlers)) {
        rewritten[key] = async (input, callCtx) => {
            try {
                return await handler(input, callCtx);
            } catch (err) {
                throw withoutCredentialThrown(rewrittenThrown(err, rewrite), secret());
            }
        };
    }
    return rewritten;
}

/**
 * The shape of a declarative `connectors:` stack entry as it sits in the
 * ObjectQL metadata registry (registered by `registerApp` under kind
 * 'connector'). Raw authored values — Zod defaults (e.g. `enabled: true`)
 * may not have been applied, so `enabled` is only trusted when explicitly
 * `false`. `provider` (+ `providerConfig`/`auth`) marks a provider-bound
 * **instance** the automation service materializes at boot (ADR-0097);
 * its absence marks a catalog **descriptor** (#2612).
 */
/**
 * [#31699] The package a declared connector entry belongs to: its
 * `_packageId`, or `null` for an entry no package ships (the environment's,
 * a stored row's provenance sentinel, the compatibility API's default).
 */
function declaredEntryPackage(entry: unknown): string | null {
    const stamp = (entry as { _packageId?: unknown } | null | undefined)?._packageId;
    if (typeof stamp !== 'string' || stamp.length === 0) return null;
    return stamp === 'sys_metadata' || stamp === RUNTIME_COMPATIBILITY_PACKAGE_ID ? null : stamp;
}

/**
 * [#31699] The package a declared connector instance is: the engine instance
 * it is registered as, and the package its connections are read and written
 * by. An entry stamped with a real package is that package's. An entry with
 * no package of its own (no stamp, the compatibility API's default, or the
 * environment's stored row, `sys_metadata`) is the name's durable holder's
 * when that is a package: the package the boot backfill binds a package-less
 * row of the name to, so a row the instance connected is still its row once
 * bound, and the holder whose item a stored row over its name customizes
 * (ADR-0005; the registry reads such a row as that holder's, never as a
 * second item). With no registry to ask, or no package holder, it is no
 * package's. [#31699 PR 3] A name two packages hold gives such an entry no
 * package: {@link connectorInstanceRefusal} refuses it, and the reconcile
 * materializes nothing for it.
 */
function connectorInstancePackage(
    resolve: ReturnType<typeof connectorNameResolver>,
    entry: unknown,
): string | null {
    const own = declaredEntryPackage(entry);
    if (own !== null) return own;
    const name = (entry as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string' || name.length === 0) return null;
    const holder = resolve(name, null, { includeDisabledPackages: true });
    return holder?.status === 'resolved' && holder.holder.kind === 'package' ? holder.holder.packageId : null;
}

/**
 * [ADR-0150 D3, #31699 PR 3] Why a declared entry is no instance it can be
 * addressed as: an entry with no package of its own
 * ({@link connectorInstancePackage}) whose name two packages hold. Which of
 * them it is cannot be told, so it is refused, naming every candidate, and
 * never registered as either (ADR-0150 red line 2). `undefined` for every
 * other entry: one stamped with a package is that package's instance.
 */
function connectorInstanceRefusal(
    resolve: ReturnType<typeof connectorNameResolver>,
    entry: unknown,
): PackageScopedRefusal | undefined {
    if (declaredEntryPackage(entry) !== null) return undefined;
    const name = (entry as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string' || name.length === 0) return undefined;
    const holder = resolve(name, null, { includeDisabledPackages: true });
    return holder?.status === 'refused' ? holder : undefined;
}

/**
 * [ADR-0150 D4, #31699 PR 3] The key the materializer keeps an instance's
 * state by (live, degraded, retry, grant handle): its name for the instance
 * of no package, else its package and name. A connector name is snake_case
 * (`ConnectorSchema`), so it never contains the separator.
 */
function connectorInstanceKey(name: string, packageId: string | null): string {
    return packageId === null ? name : `${packageId}/${name}`;
}

/** [#31699 PR 3] How a log record names an instance's package, after its name: nothing for the instance of none. */
function inPackage(packageId: string | null): string {
    return packageId === null ? '' : ` of package '${packageId}'`;
}

/**
 * [#27237] One declared entry naming a credential reference: its name, its
 * stamp as the listing reports it, and [#31699 PR 3] the package of the
 * instance it is (`null`: the instance of no package; `false`: refused, no
 * instance).
 */
interface DeclaredCredentialUser {
    name: string;
    packageId?: string;
    instance: string | null | false;
}

interface DeclaredConnectorItem {
    name?: string;
    label?: string;
    description?: string;
    icon?: string;
    type?: string;
    enabled?: boolean;
    actions?: unknown[];
    provider?: string;
    providerConfig?: Record<string, unknown>;
    auth?: ConnectorInstanceAuth;
    /**
     * The entry's declared resilience policy, raw as authored — defaults are
     * NOT applied here (see the note above), so `retryConfig` is parsed on the
     * way onto `ConnectorProviderContext` and `requestTimeoutMs` is carried
     * verbatim, `undefined` standing for "the author stated nothing".
     *
     * `connectionTimeoutMs` was a third member and is REMOVED with the spec key
     * (ADR-0049): the platform never applied it as a connect deadline, and a
     * stored row that still carries it is stripped by the D2 conversion
     * `connector-connection-timeout-ms-removed` on rehydration.
     */
    retryConfig?: unknown;
    requestTimeoutMs?: number;
}

/**
 * [#7742] Fold the connector collection of a freshly reloaded artifact into the
 * connector items read out of the ObjectQL registry, and return the set the
 * reconcile should treat as declared.
 *
 * The registry is a BOOT snapshot for connectors. `MetadataPlugin`'s reload
 * re-ingests the artifact into the MetadataManager and announces
 * `metadata:reloaded`; ObjectQL's handler re-ingests that payload's OBJECT
 * definitions into the SchemaRegistry — and nothing re-ingests its `connector`
 * items. So after a connector-only edit the registry still describes the
 * pre-edit world, and a reconcile reading it alone is a no-op: the old
 * connector keeps serving until the process restarts (masked in `os dev`,
 * which restarts the serve child, but not on a Studio package publish).
 *
 * The fold is a REPLACEMENT scoped to what the artifact owns, not a union —
 * a union could never observe a deletion, and deletion is half of what a
 * reconcile is for:
 *
 *  - a registry entry whose name the artifact re-declares is superseded by the
 *    artifact's (an edit re-materializes; an unchanged one still hashes to the
 *    same signature and is left alone) — unless the two are entries of two
 *    different packages. [#31699 PR 3] Two packages may each declare a
 *    connector of one name, so a reload of one package's artifact supersedes
 *    that package's entry of the name, and the other package's entry is kept
 *    (its instance is not torn down). An artifact item with no stamp of its own
 *    arrives stamped with its manifest's id (the capture stamps it, as
 *    `MetadataPlugin._parseAndRegisterArtifact` stamps it in the registry);
 *  - a registry entry owned by one of the artifact's own packages but ABSENT
 *    from it was deleted from the stack — dropped, so the reconcile tears it
 *    down;
 *  - every other registry entry is kept. That is the load-bearing half of the
 *    scoping: a connector contributed by a plugin package the artifact says
 *    nothing about must survive a reload of an unrelated app.
 *
 * `owners` is the artifact's package coordinates (see
 * {@link AutomationServicePlugin.captureReloadedConnectors}). When it is empty
 * — an artifact with no manifest id, whose items were never stamped — the
 * middle rule cannot fire and the fold degrades to name-wise replacement: an
 * edited or added connector is still picked up, a deleted one waits for the
 * restart it always waited for. An artifact item that still has no package
 * (no stamp, no manifest id) supersedes every registry entry of its name, as
 * before: nothing tells which package's entry it edits. So does every item
 * where the registry offers no package-scoped reads (`byPackage` false): the
 * reconcile keeps one instance per name there (ADR-0150 red line 1).
 */
export function mergeDeclaredConnectorSources(
    registryItems: readonly unknown[],
    artifact: { items: readonly unknown[]; owners: ReadonlySet<string> } | undefined,
    opts: { byPackage?: boolean } = {},
): unknown[] {
    if (!artifact) return [...registryItems];
    const items = artifact.items;
    /** name → the packages the artifact re-declares it under (`null`: an item of no package). */
    const declared = new Map<string, Set<string | null>>();
    for (const item of items) {
        const name = (item as DeclaredConnectorItem)?.name;
        if (typeof name !== 'string' || name.length === 0) continue;
        const under = declared.get(name) ?? new Set<string | null>();
        under.add(declaredEntryPackage(item));
        declared.set(name, under);
    }
    const kept = registryItems.filter((item) => {
        const own = declaredEntryPackage(item);
        if (own !== null && artifact.owners.has(own)) return false;
        const name = (item as DeclaredConnectorItem)?.name;
        const under = typeof name === 'string' ? declared.get(name) : undefined;
        if (!under) return true;
        // Superseded unless every re-declaration is another package's entry,
        // and only where a package-scoped registry tells two packages'
        // instances apart; elsewhere one instance per name, as before.
        return opts.byPackage === true && own !== null && !under.has(null) && !under.has(own);
    });
    return [...kept, ...items];
}

/**
 * Descriptor-only contract audit (#2612): declarative `connectors:` stack
 * entries are catalog descriptors — they are registered as metadata but never
 * reach the engine's connector registry, which is populated exclusively by
 * plugins calling `engine.registerConnector(def, handlers)` (ADR-0018
 * §Addendum). A declared connector that also declares `actions` looks
 * dispatchable but is not — `connector_action` will fail on it at runtime.
 *
 * Returns the names of declared connectors that (a) declare at least one
 * action, (b) have no runtime registration under the same name, (c) are not
 * explicitly opted out with `enabled: false` (the marker for a deliberate
 * catalog-only entry), and (d) are NOT provider-bound instances — a
 * provider-bound entry (`provider` set) is materialized (or fails boot) by
 * {@link AutomationServicePlugin.materializeDeclaredConnectors}, so it follows
 * the ADR-0097 instance contract, not the descriptor-only warning (#2977).
 */
export function findInertDeclaredConnectors(
    declared: unknown[],
    liveConnectorNames: ReadonlySet<string>,
): string[] {
    return declared
        .map((c) => c as DeclaredConnectorItem)
        .filter(
            (c) =>
                typeof c?.name === 'string' &&
                c.name.length > 0 &&
                typeof c.provider !== 'string' &&
                (c.actions?.length ?? 0) > 0 &&
                c.enabled !== false &&
                !liveConnectorNames.has(c.name),
        )
        .map((c) => c.name as string);
}

/**
 * [#20761, ADR-0126 §7.2 / §7.3] The engine's reader over THE LOADER'S SET:
 * which package ships a flow name, asked of the metadata protocol's
 * `packagedArtifactOwner` — the answer its locked-base verdict reads, drawn
 * from the entries the artifact loader registered. ⛔ No second set is kept
 * here, and nothing is read off a definition.
 *
 * Resolved at QUESTION time, never at boot: the protocol service may register
 * after this plugin's `init()`, and a registry read turned into a recorded
 * "not there" would be the startup-registry verdict AGENTS.md forbids. A
 * composition with no protocol — or one whose protocol brings no such reader —
 * holds no flow a managed package loaded as far as this engine can know, so
 * the answer is "none": the §7.3 guards then protect nothing and the
 * activation door refuses every flow, which fails closed rather than trusting
 * a definition's own stamps.
 *
 * [ADR-0150 D4, #31696] Asked with a package id, it answers that package's
 * own question through the protocol's `shippedArtifactsOf` — see
 * `PackagedFlowSource`. ⚠️ That method is TypeScript-`private` on
 * `ObjectStackProtocolImplementation` and is reached here at runtime, by
 * duck type, as the service is. A protocol that does not carry it answers
 * `undefined` for every package: precedence then takes the one-owner path,
 * where a name two packages hold is refused (E1) — fail-safe, never a pick.
 * A protocol refactor that renames it turns two packages' same-named flows
 * back into that refusal, which `flow-slots-per-package.test.ts` and the boot
 * pull's integration test would read as red.
 */
export function packagedFlowReader(ctx: Pick<PluginContext, 'getService'>): (name: string, packageId?: string) => string | undefined {
    return (name, packageId) => {
        let protocol: {
            packagedArtifactOwner?: (request: { type: string; name: string }) => string | undefined;
            shippedArtifactsOf?: (type: string, name: string) => unknown[];
        } | undefined;
        try {
            protocol = ctx.getService('protocol');
        } catch {
            return undefined;
        }
        // [ADR-0150 D4, #31696] Asked for one package: does ITS loader set
        // hold a flow `name`? The protocol's every-shipper read, judged on
        // each artifact's own package — never the one owner of the name.
        if (packageId !== undefined) {
            if (typeof protocol?.shippedArtifactsOf !== 'function') return undefined;
            const shipped = protocol.shippedArtifactsOf('flow', name);
            return shipped.some((artifact) => (artifact as { _packageId?: unknown } | null)?._packageId === packageId)
                ? packageId
                : undefined;
        }
        if (typeof protocol?.packagedArtifactOwner !== 'function') return undefined;
        return protocol.packagedArtifactOwner({ type: 'flow', name });
    };
}

/**
 * [#34655, ADR-0126 §4] The engine's reader over the BODIES the loader's set
 * holds: the `defaultActive` package `packageId`'s own flow `name` declares,
 * through the protocol's `shippedArtifactsOf` (the every-shipper read
 * `packagedFlowReader` judges a package's own question by, and reached the
 * same way, by duck type at question time). `undefined` when the package's
 * body declares none, when the protocol cannot be asked, and when the set
 * holds no body of that package: the flow then ships on, as every packaged
 * flow did before the key.
 */
export function packagedFlowDefaultReader(ctx: Pick<PluginContext, 'getService'>): (name: string, packageId: string) => boolean | undefined {
    return (name, packageId) => {
        let protocol: { shippedArtifactsOf?: (type: string, name: string) => unknown[] } | undefined;
        try {
            protocol = ctx.getService('protocol');
        } catch {
            return undefined;
        }
        if (typeof protocol?.shippedArtifactsOf !== 'function') return undefined;
        const own = protocol.shippedArtifactsOf('flow', name)
            .find((artifact) => (artifact as { _packageId?: unknown } | null)?._packageId === packageId);
        const declared = (own as { defaultActive?: unknown } | undefined)?.defaultActive;
        return typeof declared === 'boolean' ? declared : undefined;
    };
}

/**
 * [ADR-0150 D3] The engine's reader over the one package-scoped resolver:
 * `resolvePackageScopedName` from `@objectstack/objectql`, asked of the
 * registry ObjectQL serves, for the `flow` type. See
 * `AutomationEngine.setFlowNameResolver` for the two seams that read it.
 *
 * Resolved at QUESTION time, never at boot, for {@link packagedFlowReader}'s
 * reason. A composition with no ObjectQL — or whose registry offers none of
 * the package-scoped reads — has no registry to ask, so the answer is
 * `undefined` and the engine's own flow map answers as before: no item is
 * named that the engine does not hold, and nothing is guessed.
 */
export function flowNameResolver(ctx: Pick<PluginContext, 'getService'>): FlowNameResolver {
    return (name, callerPackageId, options) => {
        let registry: PackageScopedRegistry | undefined;
        try {
            // The same slice reader the connector reconcile asks (E5's `packageScopedRegistryOf`).
            registry = packageScopedRegistryOf(ctx.getService<{ registry?: unknown }>('objectql')?.registry);
        } catch {
            return undefined;
        }
        if (!registry) return undefined;
        const resolution = resolvePackageScopedName(registry, {
            type: 'flow', name, callerPackageId,
            ...(options?.includeDisabledPackages === true ? { includeDisabledPackages: true } : {}),
        });
        // [ADR-0150 D3, #33386] The run's question (`servedCaller`): a caller
        // whose own holding answers, inside a disabled package, gets no flow,
        // never a closure holder's (seat ruling 6884403301, amendment 4).
        if (options?.servedCaller === true && options.includeDisabledPackages !== true
            && callerPackageId !== null && resolution.status === 'resolved' && resolution.via === 'own'
            && isRegistryPackageDisabled(registry, callerPackageId)) {
            return { status: 'not-found' };
        }
        return resolution;
    };
}

/** [#33386] The registry's `isPackageDisabled`, `false` for a registry that has none (it disables nothing). */
function isRegistryPackageDisabled(registry: unknown, packageId: string): boolean {
    const probe = (registry as { isPackageDisabled?: (id: string) => boolean } | null | undefined)?.isPackageDisabled;
    return typeof probe === 'function' && probe.call(registry, packageId) === true;
}

/**
 * [#28405, ADR-0009 §2.1] The engine's reader of a flow's stored versions by
 * content identity: the metadata repository's `getByHash` over
 * `sys_metadata_history`, which history GC never prunes for an
 * `executionPinned` type. A resume reads the body a waiting run started on
 * through it once the flow was republished (`resolveResumeTarget`).
 *
 * The repository is built here over the data engine rather than asked of the
 * protocol: the protocol keeps its repository private and offers no read by
 * checksum, and `getByHash` is a single system read of the history table that
 * needs nothing else of it. Resolved at QUESTION time, never at boot, for
 * {@link packagedFlowReader}'s reason. A composition with no data engine, or
 * one that registers no `sys_metadata_history` (no metadata protocol), stores
 * no flow version, so the answer is `null`: the run's body is then recovered
 * only from what this process registered, or the resume says it could not be.
 * A history that IS registered and fails to answer rejects — see
 * `FlowHistorySource`.
 */
export function flowHistoryReader(ctx: Pick<PluginContext, 'getService'>): FlowHistorySource {
    let built: { engine: unknown; repository: SysMetadataRepository } | undefined;
    return async (name, checksum) => {
        let engine: (SysMetadataEngine & { getSchema?(object: string): unknown }) | undefined;
        try {
            engine = ctx.getService('objectql');
        } catch {
            try {
                engine = ctx.getService('data');
            } catch {
                return null;
            }
        }
        if (!engine || typeof engine.findOne !== 'function') return null;
        if (typeof engine.getSchema === 'function' && !engine.getSchema('sys_metadata_history')) return null;
        if (built?.engine !== engine) {
            built = { engine, repository: new SysMetadataRepository({ engine, orgLabel: 'env' }) };
        }
        const item = await built.repository.getByHash({ org: 'env', type: 'flow', name }, checksum);
        return item?.body ?? null;
    };
}

/**
 * [#22450] The engine's reader of the `i18n` service, through which a refusing
 * `end` node picks its translated message in the run's locale — objectql's
 * validation-message bridge (`ObjectQLPlugin`, `setI18nService`), made lazy.
 *
 * Resolved at QUESTION time, never at boot, for {@link packagedFlowReader}'s
 * reason: the `i18n` provider may register after this plugin's `init()`, and a
 * registry read turned into a recorded "not there" would be the
 * startup-registry verdict AGENTS.md forbids. A composition with no `i18n`
 * service, or one whose service has no `t()`, answers `undefined`, and every
 * refusal renders its authored message.
 */
export function i18nServiceReader(ctx: Pick<PluginContext, 'getService'>): () => RefusalI18nService | undefined {
    return () => {
        let service: RefusalI18nService | undefined;
        try {
            service = ctx.getService<RefusalI18nService>('i18n');
        } catch {
            return undefined;
        }
        return typeof service?.t === 'function' ? service : undefined;
    };
}

/**
 * [ruling 6913660232] The engine's reader of the run organization's language —
 * the language a record write's field value MARKED as text is written in:
 * `@objectstack/core`'s `resolveOrganizationLocale`, the one reader of the
 * deployment-default ladder (the Localization setting when somebody set it,
 * else the app's declared `i18n.defaultLocale`).
 *
 * Both services are resolved at QUESTION time, for {@link i18nServiceReader}'s
 * reason, by core's `readOrganizationTextLocale` — the reading a hook's or
 * action's declared text shares (#34374). A composition with neither answers
 * `undefined`, and the text is written as authored; an unregistered
 * Localization setting is not set; any other settings read that throws rejects.
 */
export function organizationLocaleReader(
    ctx: Pick<PluginContext, 'getService'>,
): (tenantId: string | undefined) => Promise<string | undefined> {
    return (tenantId) => readOrganizationTextLocale((name) => ctx.getService(name), tenantId);
}

/**
 * AutomationServicePlugin — Core engine plugin
 *
 * Responsibilities:
 * 1. init phase: Create engine instance, register as 'automation' service, and
 *    seed the platform's built-in node executors (logic / CRUD / screen-script /
 *    http) via {@link installBuiltinNodes}. Per ADR-0018, foundational
 *    capabilities are built into the core, not packaged as optional plugins.
 * 2. start phase: Trigger 'automation:ready' hook so third-party plugins can
 *    register additional node types, then pull flow definitions from the
 *    ObjectQL schema registry and register them with the engine.
 * 3. destroy phase: Clean up resources
 *
 * The engine's `registerNodeExecutor()` stays open so plugins extend the
 * node/action vocabulary at runtime — the marketplace-extensibility contract.
 *
 * @example
 * ```ts
 * import { LiteKernel } from '@objectstack/core';
 * import { AutomationServicePlugin } from '@objectstack/service-automation';
 *
 * const kernel = new LiteKernel();
 * kernel.use(new AutomationServicePlugin());
 * await kernel.bootstrap();
 *
 * const automation = kernel.getService('automation');
 * ```
 */
export class AutomationServicePlugin implements Plugin {
    name = 'com.objectstack.service-automation';
    /**
     * Services init() registers on every path (ADR-0116, #4131) — lets the
     * kernel name this plugin when a consumer requires one before it inits.
     */
    providesServices = ['automation', CONNECTOR_CREDENTIAL_SOURCE_SERVICE];
    version = '1.0.0';
    type = 'standard' as const;
    // Soft dependency on metadata: we look it up at start() and tolerate absence.
    // Do NOT declare a hard kernel dependency, so this plugin works in environments
    // where MetadataPlugin is not registered.
    dependencies: string[] = [];
    /**
     * ObjectQL provides both the `manifest` service that `init()` registers
     * {@link SysAutomationRun} with and the data engine the durable
     * suspended-run store writes through — so it must init first (ADR-0116).
     *
     * Order-if-present, not hard: this plugin genuinely runs without an engine
     * (pauses stay in-memory), so `dependencies` would break every engine-less
     * composition — the unit suites, the connector plugins, and
     * `suspendedRunStore: 'memory'`.
     *
     * Declared because registration order is not a contract (#4131). Composed
     * ahead of ObjectQL, `init()` found no `manifest`, the object was never
     * registered and its table never created — while `start()` still enabled a
     * durable store that then failed every write into a warn nobody read. The
     * pauses looked healthy and died at the next restart (#4420).
     */
    optionalDependencies: string[] = ['com.objectstack.engine.objectql'];

    private engine?: AutomationEngine;
    private readonly options: AutomationServicePluginOptions;
    /**
     * Flows this plugin has registered into the engine from the
     * artifact / ObjectQL registry — [#31696] by slot identity
     * (`flowSlotIdentity`), so two packages' flows of one name are two
     * entries — tracked so a `metadata:reloaded` re-sync
     * can tear down flows that were removed from the artifact (stopping their
     * triggers/jobs). Seeded by the boot pull, then replaced on each re-sync.
     * Plugin-contributed node packs never enter this set, so re-sync never
     * unregisters them.
     */
    private syncedFlowNames = new Set<string>();
    /**
     * [#33049] The flow view the boot's last protocol bind read
     * ({@link flowViewFingerprint}); `undefined` until a bind has read one.
     * The `kernel:bootstrapped` pass compares against it.
     */
    private bootFlowViewFingerprint: string | undefined;
    /**
     * Provider-bound declarative connectors this plugin has materialized
     * (ADR-0097), keyed by instance ({@link connectorInstanceKey}: the name, or
     * `package/name` for a package's instance, ADR-0150 D9). `signature` is a stable hash of the
     * entry's materialization inputs so a `metadata:reloaded` reconcile can tell
     * an unchanged instance (skip — don't re-open its MCP connection) from a
     * changed one (re-materialize). `close` is the optional teardown (e.g. an MCP
     * connection), invoked on removal, replacement, and `destroy()` so no socket /
     * child process leaks. `provider` is the entry's provider key (#20919):
     * the registered def carries none, and the connector sync executor reads
     * only a `rest` / `openapi` instance, so the answer is recorded here.
     */
    private materializedConnectors = new Map<string, {
        name: string;
        packageId: string | null;
        signature: string;
        provider: string;
        close?: () => void | Promise<void>;
    }>();
    /**
     * Degraded declarative instances (#3017): provider-bound entries whose
     * upstream was unreachable at materialization. Keyed by instance, as
     * {@link materializedConnectors} is;
     * `attempts` drives the retry backoff, `signature` detects a config edit
     * (which resets the backoff), `reason` is what the registered husk surfaces.
     * Disjoint from {@link materializedConnectors} EXCEPT when a *changed*
     * entry's re-materialization failed — then the old live connector keeps
     * serving (still tracked there) while the retry is pending here.
     *
     * [#27237] `held` marks an instance whose upstream refused a credential
     * stored through the credential door: degraded like the others, but
     * neither the retry timer nor a reconcile re-attempts it while its
     * signature — which carries the row's revision — stays the same. Setting
     * the credential again, a change of the declaration, or a restart lifts
     * it. A refused value the door does not hold (an environment variable,
     * the host's resolver) is never held: it can change where this process
     * cannot see it, so its instance retries on the backoff.
     *
     * [#27992] A degraded instance whose provider answers with a configuration
     * fault is held the same way, with the configuration reason: only a change
     * of its declaration or a restart re-attempts it.
     */
    private degradedInstances = new Map<string, {
        name: string;
        packageId: string | null;
        attempts: number;
        signature: string;
        reason: string;
        held?: boolean;
    }>();
    /**
     * [#27237] References whose upstream refused a value the credential door
     * does not hold — an environment variable or the host's resolver — keyed
     * by reference, with the source that was refused and the reason (already
     * scrubbed of the value). There is no row to mark, so this is what the
     * listing reports as `rejected` until a provider proves the reference while
     * materializing, it stops resolving from that source, or the process
     * restarts. A call answered `2xx` does not clear it, as it does not clear
     * a row.
     */
    private credentialRefusals = new Map<string, { source: 'env' | 'vault'; reason: string }>();
    /** The references {@link warnUnlistedEnvCredentials} has already named in this process. */
    private readonly unlistedEnvCredentialsSaid = new Set<string>();
    /**
     * [#27237] The backoff count of an instance refused on such a value, by
     * instance name. Kept across a re-materialization — a rest or openapi
     * instance materializes without sending its credential, so the count would
     * otherwise restart at one on every retry — and dropped once a provider
     * proves the credential, or the instance or its credential's source changes.
     */
    private credentialRefusalAttempts = new Map<string, { signature: string; attempts: number }>();
    private declarativeRetryTimer?: ReturnType<typeof setTimeout>;
    /**
     * [#7742] The connector collection carried by the most recent
     * `metadata:reloaded` payload — the ONE view of the declarative connectors
     * that a reload actually refreshes. See
     * {@link AutomationServicePlugin.captureReloadedConnectors} for why the
     * ObjectQL registry alone cannot answer after a reload, and
     * {@link mergeDeclaredConnectorSources} for how the two are combined.
     *
     * Kept as plugin state rather than read off the payload at the call site
     * because a reconcile has three callers and only one of them has a payload:
     * a degraded-instance retry (or a later publish-triggered reconcile) firing
     * minutes after the reload must still see the artifact the user last
     * compiled, not the boot snapshot it would otherwise fall back to — which
     * would tear down the freshly materialized instance and rebuild the
     * pre-edit one.
     */
    private reloadedConnectors?: { items: unknown[]; owners: ReadonlySet<string> };
    /**
     * [#28591] The {@link declaredInstanceFingerprint} of the declaration the
     * most recent reconcile read. The `kernel:bootstrapped` check compares the
     * registry against it, so a boot whose registry did not change after
     * `start()` runs no second reconcile.
     */
    private reconciledDeclaration?: string;
    /**
     * [#28713] Whether a reconcile leaves STORED entries (rows of the
     * environment, {@link nonHostDeclaringPackageOf}) for later. True from
     * `start()` until the `kernel:bootstrapped` pass, on a kernel that
     * dispatches that pass ({@link kernelDispatchesBootPhaseHooks}).
     *
     * A connector plugin registers its connector in its own `start()`, after
     * this plugin's. A stored entry the `start()` reconcile materialized
     * would take the name before the plugin's registration arrives, and the
     * plugin's registration is then refused (ADR-0097 §4, no silent
     * precedence) — a refusal inside that plugin's `start()`, which fails the
     * boot. Held until every plugin has started, the stored entry meets the
     * plugin's connector instead, as on a running platform: the §4 conflict
     * is logged and the stored entry skipped, the plugin's connector served.
     */
    private holdStoredEntries = false;
    /** [#28713] A reconcile held at least one stored entry, so the `kernel:bootstrapped` pass must run. */
    private storedEntriesHeld = false;
    /** Serializes reconcile runs — see {@link materializeDeclaredConnectors}. */
    private reconcileQueue: Promise<void> = Promise.resolve();
    private destroyed = false;
    /**
     * Whether {@link SysAutomationRun} actually reached the `manifest` service,
     * so `start()` can refuse to enable a durable store whose table nobody will
     * create. Registration and activation resolve DIFFERENT services in
     * DIFFERENT phases (`manifest` at init, `objectql` at start), and #4420 is
     * what their disagreement looks like in production.
     */
    private runObjectRegistered = false;
    /**
     * [ADR-0153 D7] Whether {@link SysSyncRun} reached the `manifest` service —
     * with the run objects, or with the credential objects under
     * `suspendedRunStore: 'memory'`: a pull's read position needs its table on
     * every composition, whatever the suspended-run store is.
     */
    private syncRunObjectRegistered = false;
    /** [ADR-0153 D7] Said once: a pull ran with no run ledger. */
    private syncRunLedgerAbsenceSaid = false;
    /** [ADR-0153 D7] What judges, at the boot, the runs that read `running`. */
    private interruptedSyncRuns?: InterruptedSyncRuns;
    /** The context `init()` received — what {@link pullConnectorSource} resolves its services through. */
    private ctx?: PluginContext;
    /**
     * [#20790] The write-only flow credential channel: the engine's credential
     * source, and the `flow` credential channel of the metadata save door.
     */
    private credentialChannel?: FlowCredentialChannel;
    /**
     * [#27237] The connector credential store — the second arm of the
     * `credentialRef` chain (env → this → the host's resolver) and what the
     * credential door writes. See `./connector-credentials.ts`.
     */
    private connectorCredentialStore?: ConnectorCredentialStore;
    /**
     * ADR-0143 D3 — the connector connection store (`sys_connector_connection`):
     * the refresh token and status of every `authorization_code` instance an
     * organization connected. See `./connector-connections.ts`.
     */
    private connectorConnectionStore?: ConnectorConnectionStore;
    /**
     * ADR-0143 D4 — the per-dispatch credential handle of every materialized
     * `oauth2` instance, by name: what its provider was handed, and what a
     * completed connect seeds and a revoke drops a token from.
     */
    private grantHandles = new Map<string, OAuth2GrantHandle>();
    /** ADR-0143 D5 — where begun connects wait without a cluster service (a single node). */
    private memoryPendingAuthorizations?: PendingAuthorizationStore;
    /**
     * [#27428] The cluster transport the credential door's writes fan out on,
     * this node's id (stamps `originNode`), and the subscription's disposer —
     * set by {@link attachCredentialClusterPubSub}.
     */
    private credentialCluster?: { pubsub: IPubSub; nodeId: string; unsubscribe: () => void };
    /**
     * [ADR-0015 D7] Moved by every reconcile — which every credential write
     * runs — so a datasource's borrowed credential is resolved again after a
     * write or a declaration change instead of serving the value it held
     * (`./connector-credential-source.ts`).
     */
    private credentialGeneration = 0;
    /** [#20790] Serializes the one-time credential move — see {@link scheduleCredentialMigration}. */
    private credentialMigration: Promise<void> = Promise.resolve();
    /** [#20790] The crypto-provider subscription that re-runs the move; dropped at destroy. */
    private unsubscribeCryptoProvider?: () => void;
    /**
     * [#21725] One queue for every step that arms flows from the protocol's
     * view after the boot pull: the `kernel:ready` bind, the
     * `metadata:reloaded` re-sync and the metadata-mutation sync. A read and
     * the registrations it drives never interleave with another step's.
     */
    private flowSyncQueue: Promise<void> = Promise.resolve();
    /** [#21725] Flow names the metadata mutation signal reported, awaiting one coalesced re-read. */
    private pendingFlowMutations = new Set<string>();
    /**
     * [#21725] Flow slot (`winnerMark`) → signature of the stored body the mutation sync
     * armed since the last `metadata:reloaded` re-sync. A publish raises both
     * signals, so that re-sync skips a flow armed from this exact body: one
     * registration per publish, not two.
     */
    private mutationArmedFlows = new Map<string, string>();
    /**
     * [#28002] A connector reconcile the metadata mutation signal queued and
     * that has not started yet: every connector mutation reported before it
     * starts is answered by that one run, which re-reads the whole declaration.
     */
    private connectorMutationReconcilePending = false;
    /**
     * [#33839] The inert-descriptor set the last audit found (sorted names,
     * JSON), `undefined` before the first audit. The audit warns only when the
     * set differs from it, so the two audits one publish runs (its mutation
     * signal's and its `metadata:reloaded`'s) say it once.
     */
    private lastInertDescriptorAudit: string | undefined;
    /** [#21725] The `onMetadataMutation` subscription (flows, and connectors since #28002); dropped at destroy. */
    private unsubscribeFlowMutations?: () => void;

    constructor(options: AutomationServicePluginOptions = {}) {
        this.options = options;
    }

    /**
     * [#20919] Pull one `mapping`'s `connectorSource` and write the records
     * through the import runner — the connector sync executor
     * (`./connector-pull.ts`). Reads the mapping and writes the target through
     * the `protocol` service, and resolves the connector against the instances
     * this plugin materialized from `connectors[]`.
     *
     * The engine serves this as the `automation` service's contract method
     * (`IAutomationService.pullConnectorSource`): `init()` attaches it with
     * `setConnectorPullSource`, because the registered service is the ENGINE
     * and the materialized-connector map it needs is this plugin's. A `job`
     * whose `pull` names the mapping reaches it that way, through the service
     * registry, and supplies the execution context (`opts.context`) built from
     * the job's `organization`.
     */
    /**
     * [#20919, #31699] The provider a materialized declarative instance was
     * built by: the instance of `packageId` (`null`: of no package), or, with
     * `packageId` absent, the one materialized instance of `name` (`undefined`
     * when there are two, never one of them).
     */
    private materializedProviderOf(name: string, packageId?: string | null): string | undefined {
        if (packageId !== undefined) return this.materializedConnectors.get(connectorInstanceKey(name, packageId))?.provider;
        const ofName = [...this.materializedConnectors.values()].filter((tracked) => tracked.name === name);
        return ofName.length === 1 ? ofName[0].provider : undefined;
    }

    async pullConnectorSource(opts: ConnectorPullOptions): Promise<ConnectorPullResult> {
        const ctx = this.ctx;
        const engine = this.engine;
        if (!ctx || !engine) {
            throw new Error('[Automation] pullConnectorSource() called before init() — the automation plugin is not initialized');
        }
        const protocol = ctx.getService<ConnectorPullProtocol>('protocol');
        const runs = this.syncRunLedgerOf(ctx);
        if (!runs && !this.syncRunLedgerAbsenceSaid) {
            this.syncRunLedgerAbsenceSaid = true;
            ctx.logger.warn(
                `[Automation] pulls run with no run record: ${SYNC_RUN_OBJECT} ${this.syncRunObjectRegistered ? 'is registered, but no data engine serves it' : 'was never registered (no manifest service)'}. `
                + 'A pull keeps no read position, so every run reads from the start and rewrites every row it reads, '
                + 'and no run history is kept. Compose ObjectQLPlugin before AutomationServicePlugin.',
            );
        }
        const introspect = this.datasourceIntrospectionOf(ctx);
        return pullConnectorSource(
            {
                protocol,
                registry: engine,
                // [#31699] The instance the pull resolved, by its package; with none
                // addressed, the one materialized instance of the name.
                providerOf: (connector, packageId) => this.materializedProviderOf(connector, packageId),
                logger: ctx.logger,
                // [ADR-0150 D3, #32071] A pull naming the package that declares
                // its job reads the mapping from that package.
                mappingByPackage: mappingNameResolver(ctx),
                ...(runs ? { runs } : {}),
                ...(introspect ? { introspect } : {}),
                leases: this.syncLeases,
            },
            opts,
        );
    }

    /** [ADR-0153 D7] The pulls of this process that somebody started (`./sync-pull-start.ts`); {@link destroy} ends them. */
    private readonly syncPullStarter = new SyncPullStarter({
        pull: (request) => this.pullConnectorSource(request),
        keepsRuns: () => this.ctx !== undefined && this.syncRunLedgerOf(this.ctx) !== undefined,
        logger: () => this.ctx?.logger,
    });

    /** The test reads of this process (`./connector-source-trial.ts`): one waits at a time per person and connector. */
    private readonly connectorSourceTrials = new ConnectorSourceTrials(() => ({
        registry: this.engine!,
        providerOf: (connector, packageId) => this.materializedProviderOf(connector, packageId),
        logger: this.ctx!.logger,
    }));

    /** [ADR-0153 D4] The purges this process runs (`./sync-purge.ts`); {@link destroy} ends them. */
    private readonly syncPurger = new SyncPurger(() => {
        const ctx = this.ctx;
        const engine = ctx && this.syncRunLedgerOf(ctx) ? this.resolveDataEngine(ctx) as Partial<ObjectQL> | undefined : undefined;
        if (!ctx || !engine || typeof engine.delete !== 'function' || !engine.registry) return undefined;
        return { engine: engine as ObjectQL, logger: ctx.logger, mappingByPackage: mappingNameResolver(ctx), leases: this.syncLeases };
    });

    /** [ADR-0153 D2] The lock of this kernel's sync runs where no cluster service is composed. */
    private localSyncLock: ILock | undefined;

    /** [ADR-0153 D2] What keeps two sync runs apart (`./sync-lease.ts`): every pull and purge of this process takes them here. */
    private readonly syncLeases = new SyncLeases({
        lock: () => (this.ctx && this.clusterService(this.ctx)?.lock) ?? (this.localSyncLock ??= new MemoryLock()),
        warn: (message, meta) => this.ctx?.logger.warn(message, meta),
        unstatedOrganization: async () => {
            const engine = this.ctx && this.resolveDataEngine(this.ctx) as Partial<ObjectQL> | undefined;
            const decision = typeof engine?.systemWriteOrganization === 'function' ? await engine.systemWriteOrganization() : undefined;
            return decision?.kind === 'derived' ? decision.organizationId : undefined;
        },
        rowsHaveOrganization: (object) => {
            const engine = this.ctx && this.resolveDataEngine(this.ctx) as Partial<ObjectQL> | undefined;
            const target = engine?.registry?.getObject?.(object);
            return !target || resolveTenantFieldName(target as never) !== null;
        },
    });

    /** [ADR-0153 D6] The data engine's live introspection (`IDataEngine.introspectDatasource`), when it serves one. */
    private datasourceIntrospectionOf(ctx: PluginContext): ConnectorPullDeps['introspect'] {
        const engine = this.resolveDataEngine(ctx) as Pick<IDataEngine, 'introspectDatasource'> | undefined;
        return typeof engine?.introspectDatasource === 'function' ? (datasource) => engine.introspectDatasource!(datasource) : undefined;
    }

    /**
     * [ADR-0153 D7] The `sys_sync_run` ledger, resolved where a pull uses it:
     * the data engine may register after this plugin inits. None when the
     * object never reached a manifest (no table would hold the rows) or no
     * engine serves it.
     */
    private syncRunLedgerOf(ctx: PluginContext): ObjectStoreSyncRunLedger | undefined {
        if (!this.syncRunObjectRegistered) return undefined;
        const engine = this.resolveDataEngine(ctx) as Partial<SyncRunLedgerEngine> | undefined;
        if (!engine || typeof engine.find !== 'function' || typeof engine.insert !== 'function' || typeof engine.update !== 'function') {
            return undefined;
        }
        return new ObjectStoreSyncRunLedger(engine as SyncRunLedgerEngine);
    }

    /**
     * [ADR-0153 D7] At boot, close every pull a stopped server left `running`:
     * `failed`, reason `interrupted`, its committed read position untouched. One
     * another server of the cluster still runs is left ({@link InterruptedSyncRuns}).
     * A store that cannot be written leaves those rows reading `running`, which
     * is said once at `error` — the next pull still starts from the right
     * position, because the position is read by commit time, never by status.
     */
    private async closeInterruptedSyncRuns(ctx: PluginContext): Promise<void> {
        const ledger = this.syncRunLedgerOf(ctx);
        if (!ledger) return;
        const engine = this.resolveDataEngine(ctx) as unknown as SyncRunLedgerEngine;
        this.interruptedSyncRuns = new InterruptedSyncRuns(engine, this.syncLeases, ctx.logger);
        try {
            await this.interruptedSyncRuns.close();
        } catch (err) {
            ctx.logger.error(
                `[Automation] ${SYNC_RUN_OBJECT}: the pulls a stopped server left running could not be closed at boot — they keep `
                + 'reading running in the run history although nothing runs them. Their committed read positions are unaffected. '
                + "Check that schema sync ran for this datasource; the driver's own failure is in this record's meta.",
                undefined,
                describeThrownForLog(err),
            );
        }
    }

    /**
     * Register {@link SysAutomationRun} and {@link SysFlowDispatch} with the
     * `manifest` service so the suspended-run and dispatch-ledger tables
     * migrate like every other `sys_*` object (ADR-0019, #10220) — and
     * [#20790] {@link SysFlowCredential}, the write-only flow credential
     * channel, in the same registration, so one manifest answer (and at most
     * one warning) covers all three.
     *
     * Returns whether it landed. Callers must honour a `false` — a durable
     * store attached over an unregistered object writes to a table that does
     * not exist (#4420).
     */
    private registerRunObject(ctx: PluginContext): boolean {
        try {
            ctx.getService<{ register(m: unknown): void }>('manifest').register({
                id: 'com.objectstack.service-automation',
                name: 'Automation Service',
                version: '1.0.0',
                type: 'plugin',
                scope: 'system',
                defaultDatasource: 'cloud',
                namespace: 'sys',
                // [#27237] The connector credential store rides it too, and
                // (ADR-0143 D3) the connector connection store, and (ADR-0153
                // D7) the pull's run record, beside the flow's.
                objects: [SysAutomationRun, SysFlowDispatch, SysFlowCredential, SysConnectorCredential, SysConnectorConnection, SysSyncRun],
            });
            return true;
        } catch (err) {
            // #5661 — `err` is the kernel registry's, not ours, so its text must
            // not be interpolated into the MESSAGE. This one is `warn` → stdout,
            // which is the stream `serve`'s boot-quiet window wraps: a
            // continuation line here is DROPPED by `BootLogCapture.offer()`, not
            // merely mangled (#5636 measured 13 lines in, 1 retained). `warn`'s
            // SECOND argument is `meta` — the `Logger` contract has no `Error`
            // slot below `error`. See ./thrown-cause-diagnostics.ts.
            ctx.logger.warn(
                '[Automation] manifest service unavailable; sys_automation_run not registered yet.',
                describeThrownForLog(err),
            );
            return false;
        }
    }

    /**
     * [#27238] Register {@link CONNECTOR_CREDENTIALS_UI_BUNDLE} — the Setup
     * entry for the connector credential door this plugin attaches in
     * `init()`. A composition with no `manifest` service (a bare kernel, a
     * test) serves no console, so it gets no entry and nothing is lost.
     */
    private registerConnectorCredentialsUi(ctx: PluginContext): void {
        try {
            ctx.getService<{ register(m: unknown): void }>('manifest').register(CONNECTOR_CREDENTIALS_UI_BUNDLE);
        } catch {
            /* no manifest service: no console to carry the entry */
        }
    }

    /**
     * [#20790] The data engine the credential channel, its index and the
     * one-time move read and write through — ObjectQL, resolved at call time
     * (it may register after this plugin inits).
     */
    private resolveDataEngine(ctx: PluginContext): (FlowCredentialEngine & FlowCredentialMigrationEngine) | undefined {
        for (const name of ['objectql', 'data']) {
            try {
                const engine = ctx.getService<FlowCredentialEngine & FlowCredentialMigrationEngine>(name);
                if (engine && typeof engine.find === 'function' && typeof engine.insert === 'function') return engine;
            } catch {
                /* not registered under this name */
            }
        }
        return undefined;
    }

    /**
     * [#20790] Register {@link SysFlowCredential} ALONE with the `manifest`
     * service — the `suspendedRunStore: 'memory'` composition, which registers
     * no run object: a flow credential has nowhere else to go, so the channel
     * needs its table on every composition. Every other composition registers
     * it with the run objects ({@link registerRunObject}). [#27237]
     * {@link SysConnectorCredential} rides with it, for the same reason.
     */
    private registerCredentialObject(ctx: PluginContext): boolean {
        try {
            ctx.getService<{ register(m: unknown): void }>('manifest').register({
                id: 'com.objectstack.service-automation.flow-credentials',
                name: 'Automation Flow Credentials',
                version: '1.0.0',
                type: 'plugin',
                scope: 'system',
                defaultDatasource: 'cloud',
                namespace: 'sys',
                // [ADR-0153 D7] The pull's run record too: a read position has
                // nowhere else to go under `suspendedRunStore: 'memory'`.
                objects: [SysFlowCredential, SysConnectorCredential, SysConnectorConnection, SysSyncRun],
            });
            return true;
        } catch (err) {
            ctx.logger.warn(
                '[Automation] manifest service unavailable; sys_flow_credential not registered yet.',
                describeThrownForLog(err),
            );
            return false;
        }
    }

    /**
     * [#20790] Make the channel the `flow` credential channel of the metadata
     * save door, its publish promotion and its delete — on the protocol, which
     * every metadata write reaches. Resolved at `start()`, once every plugin
     * has inited, so a protocol that registers after this plugin is seen.
     */
    private registerCredentialChannelOnProtocol(ctx: PluginContext): void {
        const channel = this.credentialChannel;
        if (!channel) return;
        let protocol: {
            registerCredentialChannel?(type: string, channel: unknown): void;
            registerPublishMaterializer?(type: string, materializer: (args: { body: unknown; packageId?: string | null }) => Promise<unknown>): void;
            registerMutationProjector?(type: string, projector: (evt: { name?: unknown; state?: unknown; packageId?: string | null; deletedState?: 'draft' }) => Promise<void>): void;
        } | undefined;
        try {
            protocol = ctx.getService('protocol');
        } catch {
            protocol = undefined;
        }
        if (!protocol) {
            // No metadata store: flows come from code only, and nothing stores one.
            ctx.logger.debug('[Automation] no metadata protocol — no flow credential channel to register');
            return;
        }
        if (typeof protocol.registerCredentialChannel !== 'function') {
            ctx.logger.warn(
                '[Automation] the metadata protocol offers no credential channel registration — a flow saved through it ' +
                    'is stored WITH its credentials in the definition. Run a metadata protocol that registers credential channels.',
            );
            return;
        }
        protocol.registerCredentialChannel('flow', {
            store: (args: Parameters<typeof channel.store>[0]) => channel.store(args),
            heldPaths: (args: Parameters<typeof channel.heldPaths>[0]) => channel.heldPaths(args),
            strip: (body: unknown) => channel.strip(body),
        });
        // Publishing a draft promotes the draft's credentials into the live ones.
        protocol.registerPublishMaterializer?.('flow', async ({ body, packageId }) => {
            const name = (body as { name?: unknown } | null)?.name;
            if (typeof name !== 'string' || name === '') {
                return { success: false, inserted: 0, updated: 0, error: 'the published flow body names no flow' };
            }
            const { promoted } = await channel.promote({ name, body, packageId });
            return { success: true, inserted: 0, updated: promoted };
        });
        // Deleting a stored row drops the credentials of every state whose row is gone.
        protocol.registerMutationProjector?.('flow', async (evt) => {
            if (evt?.state !== 'deleted' || typeof evt.name !== 'string') return;
            const engine = this.resolveDataEngine(ctx);
            if (!engine) return;
            await channel.prune({
                name: evt.name,
                packageId: evt.packageId,
                deletedState: evt.deletedState,
                liveStates: await storedFlowStates(engine, evt.name, evt.packageId),
            });
        });
    }

    /**
     * [#20790] (Re)load which live credentials the channel holds, before flows
     * are registered — a flow stored through the save door registers on the
     * strength of it. A failed read is loud: every such flow is refused until
     * the next load.
     */
    private async loadCredentialIndex(ctx: PluginContext, moment: string): Promise<void> {
        if (!this.credentialChannel) return;
        try {
            await this.credentialChannel.loadIndex();
        } catch (err) {
            ctx.logger.warn(
                `[Automation] the flow credential store could not be read at ${moment} — an inbound flow whose secret it ` +
                    'holds is refused at registration until it can be.',
                describeThrownForLog(err),
            );
        }
    }

    /**
     * Settle whose each stored flow credential is, now that every package of
     * this boot has registered, and say once per flow whose credential has to
     * be saved again. See {@link FlowCredentialChannel.settleStoredRows}.
     */
    private async settleStoredFlowCredentials(ctx: PluginContext, engine: AutomationEngine): Promise<void> {
        if (!this.credentialChannel) return;
        const asksFor = (name: string, flowPackage: string, nodeId: string, key: string): boolean => {
            const flow = engine.getFlowSlot(flowPackage || null, name);
            // A flow that is not armed may be refused for this very credential.
            if (!flow) return true;
            // Read as the doors read it: a stored credential stands before a literal of the body, so it stops that too.
            return flowCredentialPositions(flow).some((p) => p.nodeId === nodeId && p.key === key && (p.form === 'absent' || p.form === 'value'));
        };
        try {
            const { unplaced, unheld, undecided } = await this.credentialChannel.settleStoredRows(asksFor);
            for (const { name, packages, keys } of unplaced) {
                ctx.logger.warn(
                    `[Automation] flow '${name}' of ${packages.map((id) => (id ? `package '${id}'` : 'no package')).join(' and ')}: `
                        + `${flowCredentialClassList(keys)} cannot be used. More than one package holds, or has held, a flow of this name, and it was `
                        + `saved before a flow credential belonged to one flow of one package. ${SAVE_FLOW_CREDENTIAL_AGAIN}`,
                    { flow: name, packages },
                );
            }
            for (const name of unheld) {
                ctx.logger.warn(
                    `[Automation] flow '${name}': a credential is stored for it, but no package holds a flow of this name, so it is not `
                        + 'used. If a package takes the name, set the credential on that flow and save.',
                    { flow: name },
                );
            }
            for (const name of undecided) {
                ctx.logger.warn(
                    `[Automation] flow '${name}': its stored credential was left as it was, because its package was not loaded at this boot or another `
                        + 'package has a draft of a flow of this name. It works while one package holds the name. Save the flow with its credential once to keep it when another takes the name.',
                    { flow: name },
                );
            }
        } catch (err) {
            ctx.logger.warn(
                '[Automation] the stored flow credentials were not all checked against the packages that hold their flows\' names; '
                    + 'the next boot tries again.',
                describeThrownForLog(err),
            );
        }
    }

    /**
     * [#20790] Run the one-time move of stored flow credentials into the
     * channel — at `kernel:ready`, and again whenever a crypto provider
     * registers (the host injects one only after `kernel:ready`, so the first
     * attempt usually defers). Serialized, idempotent and never fatal.
     */
    private scheduleCredentialMigration(ctx: PluginContext): void {
        this.credentialMigration = this.credentialMigration.then(async () => {
            if (this.destroyed) return;
            const engine = this.resolveDataEngine(ctx);
            let protocol: FlowCredentialMigrationProtocol | undefined;
            try {
                protocol = ctx.getService<FlowCredentialMigrationProtocol>('protocol');
            } catch {
                protocol = undefined;
            }
            if (!engine || typeof protocol?.saveMetaItem !== 'function') return;
            try {
                await migrateFlowCredentialsIntoChannel({ engine, protocol, logger: ctx.logger });
            } catch (err) {
                ctx.logger.warn('[Automation] the stored flow credential move failed', describeThrownForLog(err));
            }
        });
    }

    async init(ctx: PluginContext): Promise<void> {
        this.ctx = ctx;
        this.engine = new AutomationEngine(ctx.logger, undefined, {
            maxLogSize: this.options.maxLogSize,
            runSummaryLog: this.options.runSummaryLog,
            maxRecordChangeChainDepth: this.options.maxRecordChangeChainDepth,
            scheduledWorkPolicy: this.options.scheduledWorkPolicy,
            credentialResolver: this.options.credentialResolver,
        });

        // [#20790] The write-only flow credential channel — the engine reads a
        // flow's credentials from it at verification and execution, and the
        // metadata save door stores them in it (registered at `start()`).
        // [ADR-0150 D8 row R9, #31696] A flow credential belongs to one flow of one package: each write
        // names the package whose flow it saves, and each read answers for the package whose flow runs.
        const engine = this.engine;
        this.credentialChannel = new FlowCredentialChannel(() => this.resolveDataEngine(ctx), {
            resolutionOf: (name) => engine.durableFlowHolder(name),
            storedPackagesOf: async (name, states) => {
                const dataEngine = this.resolveDataEngine(ctx);
                const rows = dataEngine ? await storedFlowPackages(dataEngine, name) : [];
                return rows.filter((row) => states.includes(row.state)).map((row) => row.packageId ?? '');
            },
            isComplete: () => (objectqlRegistryOf(ctx) as { bareNameHoldersAreSealed?: boolean } | undefined)?.bareNameHoldersAreSealed === true,
        }, { logger: ctx.logger, registeredFlow: (name) => engine.getFlowSlot(null, name) });
        this.engine.setFlowCredentialSource(this.credentialChannel);

        // [#27237] The connector credential store, and the door the
        // `automation` service's credential members answer through: the
        // declared instances it lists and the reconcile a write runs are this
        // plugin's, while the registered service is the engine.
        this.connectorCredentialStore = new ConnectorCredentialStore(() => this.resolveDataEngine(ctx));
        // ADR-0143 D3 / D5 — the connector connection store, and the door the
        // `automation` service's connection members answer through.
        // [#31699] While the name's durable resolution (the question the boot
        // backfill asks) answers one holder, every row of the name is the one
        // instance's; under two holders each package's rows are its own.
        const connectionNullRowHolder = connectorNameResolver(ctx);
        this.connectorConnectionStore = new ConnectorConnectionStore(
            () => this.resolveDataEngine(ctx),
            (name) => connectionNullRowHolder(name, null, { includeDisabledPackages: true }),
        );
        this.engine.setConnectorConnectionDoor({
            get: (request) => this.getConnectorConnection(ctx, request),
            begin: (request) => this.beginConnectorConnection(ctx, request),
            complete: (request) => this.completeConnectorConnection(ctx, request),
            revoke: (request) => this.revokeConnectorConnection(ctx, request),
        });
        this.engine.setConnectorCredentialDoor({
            list: () => this.listConnectorCredentialRefs(ctx),
            set: (request) => this.setConnectorCredential(ctx, request),
            clear: (request) => this.clearConnectorCredential(ctx, request),
            attachClusterPubSub: (pubsub, nodeId) => this.attachCredentialClusterPubSub(ctx, pubsub, nodeId),
            resyncFromCluster: () => this.resyncCredentialClusterPubSub(ctx),
        });

        // [ADR-0015 D7] The connector credential source: a datasource that
        // names a declared instance in `external.connector` borrows that
        // instance's credential through it, resolved by the same chain the
        // connector uses. Registered in `init()`, so every `start()` — the
        // datasource connection path's included — finds it.
        ctx.registerService(CONNECTOR_CREDENTIAL_SOURCE_SERVICE, createConnectorCredentialSource({
            readDeclared: () => this.readDeclaredConnectorItems(ctx, { post: true }),
            chain: () => this.connectorCredentialChain(ctx),
            vaultWired: () => this.options.credentialResolver !== undefined,
            generation: () => this.credentialGeneration,
        }));

        // [#20281 stage ③] The connector sync executor, served on the
        // `automation` service's contract (`pullConnectorSource`) — the door a
        // job's `pull` run form binds through. Attached before the service is
        // registered, so no caller can resolve the service without it.
        this.engine.setConnectorPullSource(
            (request) => this.pullConnectorSource(request),
            (request) => this.syncPullStarter.start(request),
        );

        // The test read of a connector source, and which provider made each declared instance.
        this.engine.setDeclaredConnectorSources({
            providerOf: (connector, packageId) => this.materializedProviderOf(connector, packageId),
            trial: (request) => this.connectorSourceTrials.run(request),
        });

        // [ADR-0153 D4] The purge of one mapping's rows, attached beside it.
        this.engine.setSyncPurgeSource((request) => this.syncPurger.start(request));

        // [#22450] A refused run's message in the run's language: the engine
        // reads the `i18n` service through this reader when a refusing `end`
        // node renders, never at boot (see `i18nServiceReader`).
        this.engine.setI18nServiceSource(i18nServiceReader(ctx));

        // [ruling 6913660232] The organization's language, for a record field
        // value marked as text: its Localization setting when somebody set it,
        // else the app's declared `i18n.defaultLocale` — the one reader of that
        // ladder. Both services are probed when a record node asks, never at
        // boot, for `i18nServiceReader`'s reason.
        this.engine.setOrganizationLocaleResolver(organizationLocaleReader(ctx));

        // Register as global service — other plugins access via ctx.getService('automation')
        ctx.registerService('automation', this.engine);

        // [#20761, ADR-0126 §7.2 / §7.3] Which flows are PACKAGED is the
        // loader's set, read through the metadata protocol — the same answer
        // its locked-base verdict reads — never the stamps on a definition.
        // See `packagedFlowReader`.
        this.engine.setPackagedFlowSource(packagedFlowReader(ctx));
        // [#34655, ADR-0126 §4] The default a package's own flow declares,
        // read off the loader's body, so a `.custom` override armed in its
        // place does not move it. See `packagedFlowDefaultReader`.
        this.engine.setPackagedFlowDefaultSource(packagedFlowDefaultReader(ctx));

        // [ADR-0150 D3] Which item a bare flow name means, for a caller of a
        // package or of none, is the one package-scoped resolver's answer over
        // the ObjectQL registry, read at question time. See `flowNameResolver`.
        this.engine.setFlowNameResolver(flowNameResolver(ctx));

        // [ADR-0150 D3, epic #31527 child E5] Which declared connector instance
        // a flow's bare `connectorConfig.connectorId` means is the same
        // resolver's answer for the flow's package. See `connectorNameResolver`.
        this.engine.setConnectorNameResolver(connectorNameResolver(ctx));

        // [#28405] A waiting run resumes on the flow body it started on, read
        // back from the metadata history once the flow was republished. See
        // `flowHistoryReader`.
        this.engine.setFlowHistorySource(flowHistoryReader(ctx));

        // [#20552] Every metadata read exit withholds the inbound hook's secret
        // from a served flow from here on — the `flow` entry of the per-type
        // redactor registry, registered in `init()` as that registry asks.
        // What the engine binds is untouched: it reads the protocol's
        // EXECUTION view (see `readMetaItemsFromProtocol`) and its own flow map.
        registerFlowCredentialRedactor();

        // Register the sys_automation_run object so suspended-run state migrates
        // like other sys_* tables (ADR-0019). Best-effort: a host without the
        // manifest service still runs in-memory. Skipped when persistence is off.
        if ((this.options.suspendedRunStore ?? 'auto') !== 'memory') {
            // [#20790] The channel's table rides the same registration.
            this.runObjectRegistered = this.registerRunObject(ctx);
            this.syncRunObjectRegistered = this.runObjectRegistered;
        } else {
            this.syncRunObjectRegistered = this.registerCredentialObject(ctx);
        }

        // Seed the platform's built-in node executors. A bare
        // `new AutomationServicePlugin()` is thus a self-contained automation
        // capability — no companion node-pack plugins required (ADR-0018).
        // The outbound-request guard the `http` node sends through, installed
        // here so a malformed `OS_EGRESS_ALLOWED_TARGETS`, or a runtime in which
        // the guard cannot prove it judges every connection, fails the boot.
        const egress = await installEgressGuard({ policy: this.options.egressPolicy, logger: ctx.logger });
        installBuiltinNodes(this.engine, ctx, { egress });

        if (this.options.debug) {
            ctx.hook('automation:beforeExecute', async (flowName: string) => {
                ctx.logger.debug(`[Automation] Before execute: ${flowName}`);
            });
        }

        ctx.logger.info('[Automation] Engine initialized');
    }

    async start(ctx: PluginContext): Promise<void> {
        if (!this.engine) {
            ctx.logger.warn('[Automation] start() called before init() — engine missing, skipping');
            return;
        }

        for (const problem of connectorEnvCredentialListProblems(readConnectorEnvCredentialList())) {
            ctx.logger.warn(`[Automation] ${problem}`);
        }

        // Trigger hook to notify engine is ready — other plugins can start registering nodes
        await ctx.trigger('automation:ready', this.engine);

        const nodeTypes = this.engine.getRegisteredNodeTypes();
        ctx.logger.info(
            `[Automation] Engine started with ${nodeTypes.length} node types: ${nodeTypes.join(', ') || '(none)'}`,
        );

        // [#20790] The flow credential channel joins the metadata save door
        // BEFORE the inert-mode return below: a one-shot tool that rewrites
        // stored rows (`os migrate meta --stored`) must not store a flow
        // credential back into a definition either. Registering it arms nothing.
        this.registerCredentialChannelOnProtocol(ctx);

        // [ADR-0093 D8.1] Who reads a run's row is a member of its organization:
        // the generic data door's half of the rule, bound whichever run store
        // is chosen, since rows written earlier are read there all the same.
        let gated: Partial<MiddlewareEngine> | undefined;
        try { gated = ctx.getService<Partial<MiddlewareEngine>>('objectql'); } catch { /* no data engine, so no rows to read */ }
        if (typeof gated?.registerMiddleware === 'function') bindRunRowOrganizationGate(gated as MiddlewareEngine);

        // ── Inert mode (#4454) — an engine, and nothing armed ─────────────────
        // A one-shot tool (`os migrate meta --stored`) needs this engine for one
        // read-only thing: `canonicalizeStoredFlow`, whose registration preview
        // judges a plugin node's config against the action descriptor that
        // node's plugin registered. It does NOT want the runtime this plugin normally
        // brings up, and everything below this line arms something:
        //
        //   • the flow pull calls `registerFlow`, which calls
        //     `activateFlowTrigger` — record triggers and scheduled jobs go live;
        //   • `materializeDeclaredConnectors` opens real connections (an MCP
        //     provider spawns a child process);
        //   • the `metadata:reloaded` / `kernel:ready` hooks re-register flows,
        //     so a long-lived process would arm them later even if we skipped
        //     the boot pull;
        //   • `rearmSuspendedWaitTimers` RESUMES suspended runs — a migration
        //     that silently continues someone's paused approval is indefensible.
        //
        // The return is placed AFTER `automation:ready` deliberately: that hook
        // is how third-party plugins contribute node executors and descriptors,
        // and a partial registry would make the registration preview's answer
        // wrong — it would judge a plugin node against no descriptor at all.
        // Registry population is the one thing inert mode must NOT skip.
        if (this.options.armRuntime === false) {
            ctx.logger.info(
                '[Automation] inert mode (armRuntime: false) — engine and node registry are up; '
                + 'no flow registered, no trigger or schedule armed, no connector materialized, '
                + 'no suspended run resumed.',
            );
            return;
        }
        // Past the inert return: a process that arms nothing serves no console.
        contributeObjectTranslations(ctx);

        // Upgrade to durable suspended-run persistence when an ObjectQL engine is
        // present (ADR-0019). The engine was constructed in init() before
        // services were wired, so we attach the DB-backed store here. Without an
        // engine (or with `suspendedRunStore: 'memory'`) the in-memory default
        // stands — suspended runs simply don't survive a restart.
        //
        // A store is only attached once its table is known to exist. #4420:
        // enabling it on the strength of `objectql` alone gave a store whose
        // object was never registered, so every write failed and every pause
        // was silently ephemeral. Degrading to memory is a legitimate mode;
        // degrading to memory while REPORTING persistence is not.
        let durableStore: ObjectStoreSuspendedRunStore | null = null;
        if ((this.options.suspendedRunStore ?? 'auto') !== 'memory') {
            let dataEngine: SuspendedRunStoreEngine | null = null;
            try { dataEngine = ctx.getService<SuspendedRunStoreEngine>('objectql'); }
            catch { try { dataEngine = ctx.getService<SuspendedRunStoreEngine>('data'); } catch { /* none */ } }
            if (dataEngine && typeof dataEngine.find === 'function' && typeof dataEngine.insert === 'function') {
                // A late `manifest` still counts: ObjectQL syncs schemas in its
                // own start(), so an object registered here — before that runs —
                // is created normally. Only worth an info line as a composition
                // smell (`optionalDependencies` should have ordered us after it).
                if (!this.runObjectRegistered) {
                    this.runObjectRegistered = this.registerRunObject(ctx);
                    if (this.runObjectRegistered) this.syncRunObjectRegistered = true;
                    if (this.runObjectRegistered) {
                        ctx.logger.info(
                            '[Automation] sys_automation_run registered at start() — the manifest service was not available during init()',
                        );
                    }
                }
                const candidate = new ObjectStoreSuspendedRunStore(dataEngine, ctx.logger, {
                    maxTerminalRunsPerFlow:
                        this.options.runHistoryMaxPerFlow ?? DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW,
                });
                if (!this.runObjectRegistered) {
                    // Authoritative: an object that reached no manifest is in no
                    // SchemaRegistry, so nothing will ever create its table. A
                    // store here could only fail every write.
                    ctx.logger.error(
                        '[Automation] durable suspended-run persistence was requested but sys_automation_run was never registered ' +
                        '(no manifest service at init() or start()) — suspended runs are kept IN MEMORY and will NOT survive a restart. ' +
                        'Compose ObjectQLPlugin before AutomationServicePlugin, or set `suspendedRunStore: \'memory\'` to make this explicit.',
                    );
                } else {
                    // [#46223] The two probes ask two tables and neither needs
                    // the other's answer, so the start waits for them once. Each
                    // is judged where its store is attached, below.
                    const activationStore = new ObjectStoreFlowActivationStore(
                        dataEngine as unknown as FlowActivationStoreEngine,
                    );
                    const [runProbe, activationProbe] = await Promise.allSettled([candidate.probe(), activationStore.probe()]);
                    // Advisory only — read the table once so a broken setup is
                    // visible at BOOT instead of one failed write at a time.
                    //
                    // It does NOT gate the store: a probe this early can fail
                    // for reasons that resolve before the first suspend (a
                    // driver registered after bootstrap, a datasource still
                    // connecting). Disabling persistence on that would cause
                    // the very data loss this guards against, so a failure here
                    // is reported and the store attached anyway — every
                    // subsequent write failure is logged at error too.
                    try {
                        if (runProbe.status === 'rejected') throw runProbe.reason;
                    } catch (err) {
                        // #5661 — this record exists to be READ: it states the
                        // durability consequence and the fix (#4632), and `err`
                        // comes out of the DATASOURCE DRIVER, whose multi-line
                        // failures are ordinary in the ecosystem. Interpolating
                        // it split one `error` into N fragments of which only the
                        // first carries a level head, so a file sink stored the
                        // rest as their own records and `grep ERROR` returned the
                        // line holding no facts. Third argument, per
                        // `error(message, error?, meta?)` — the second would ship
                        // the driver's stack on top (#5575).
                        ctx.logger.error(
                            `[Automation] sys_automation_run could not be read at startup — if this persists, suspended runs will NOT ` +
                            `survive a restart. Check that schema sync ran for this datasource; the driver's own failure is in this record's meta.`,
                            undefined,
                            describeThrownForLog(err),
                        );
                    }
                    durableStore = candidate;
                    this.engine.setSuspendedRunStore(durableStore);
                    ctx.logger.info('[Automation] Suspended-run persistence enabled (sys_automation_run)');
                    // [#40798, ruling 7626593042] Where other processes share
                    // this store, they share the marks of the runs this one is
                    // resuming too: kept in the cluster KV with a time-to-live,
                    // renewed while the resume runs. The in-process driver
                    // shares nothing, so it is left out and nothing is written.
                    const cluster = this.clusterService(ctx);
                    if (cluster && cluster.driver !== 'memory') {
                        shareAdvancingRuns(this.engine, cluster.kv);
                        ctx.logger.info(
                            `[Automation] a run being resumed is marked in the cluster KV (driver '${cluster.driver}'), so every ` +
                                'process reads it as running until it parks again or ends',
                        );
                    }
                    // #10220 — persisted dispatch-claim ledger. Attached under
                    // the same guard as the durable run store: it needs the same
                    // engine surface, and its object rode the same manifest
                    // registration, so `runObjectRegistered` vouches for both
                    // tables. Without it the engine's claim() degrades to
                    // in-process dedup and says so once.
                    const dispatchStore = new ObjectStoreFlowDispatchStore(dataEngine);
                    // [ADR-0150 D8 rows R8–R11] The stored references gain their
                    // package at `kernel:bootstrapped`; the ledger is held until
                    // its keys are re-keyed. See {@link registerStoredReferenceBackfill}.
                    {
                        const engine = this.engine;
                        registerStoredReferenceBackfill(ctx, engine, dataEngine, dispatchStore, () => this.settleStoredFlowCredentials(ctx, engine));
                    }
                    this.engine.setFlowDispatchStore(dispatchStore);
                    ctx.logger.info('[Automation] Flow-dispatch idempotency ledger enabled (sys_flow_dispatch)');
                    // [ADR-0126 §4/§7.2] The packaged-flow activation ledger.
                    // Without it, `toggleFlow` degrades to an in-process flip
                    // and WARNS on every flip that the change will not survive
                    // a restart.
                    //
                    // ⚠️ [#12359 ruling, 2026-08-26] `runObjectRegistered` no
                    // longer vouches for THIS table — `sys_metadata_activation`
                    // is registered by `PlatformObjectsPlugin` now, not by the
                    // manifest call above, so the flag says nothing about it.
                    // The gate that actually decides is the `probe()` below,
                    // which is a read of the real table and was always the
                    // authoritative one. The nesting is kept deliberately: it
                    // costs nothing on every composition that reaches here (a
                    // kernel with no manifest service registers neither object,
                    // so the probe would fail anyway), and widening the flow
                    // leg's attach policy is a behaviour change no ruling
                    // covers — Part 1 moves a REGISTRATION, not this policy.
                    // What the move does fix is the consumer that had no
                    // service of its own to gate on: packaged-ACTION disable,
                    // whose door answered 503 on every actions-and-no-
                    // automation boot.
                    try {
                        if (activationProbe.status === 'rejected') throw activationProbe.reason;
                        this.engine.setFlowActivationStore(activationStore);
                        ctx.logger.info('[Automation] Packaged-flow activation ledger enabled (sys_metadata_activation)');
                    } catch (err) {
                        // Unlike the suspended-run store, this one is NOT
                        // attached on a failed probe. The asymmetry is
                        // deliberate: an unreachable run store loses history,
                        // while an unreachable activation store would let
                        // `toggleFlow` report a durable install-wide switch
                        // that never persisted — and a disabled flow silently
                        // re-arming on the next boot is the failure this leg
                        // exists to close. Degraded means degraded and says so.
                        ctx.logger.error(
                            '[Automation] sys_metadata_activation could not be read at startup — packaged-flow enable/disable ' +
                            'will NOT be durable and disabled flows will re-arm on restart. Check that schema sync ran for this ' +
                            "datasource; the driver's own failure is in this record's meta.",
                            undefined,
                            describeThrownForLog(err),
                        );
                    }
                }
            } else {
                ctx.logger.info('[Automation] No ObjectQL engine — suspended runs kept in-memory only');
            }
        }

        // [ADR-0153 D7] A pull a stopped server left `running` is closed
        // `failed` / `interrupted`; its committed read position stands.
        // [#20790] Beside it, which live credentials the channel holds, before any
        // flow is registered from a stored row that no longer carries its own.
        await Promise.all([this.closeInterruptedSyncRuns(ctx), this.loadCredentialIndex(ctx, 'start')]);

        // Run-history AGE retention is declarative since ADR-0057 (#2834):
        // sys_automation_run carries `retention: { maxAge: '30d', onlyWhen:
        // { status: { $in: ['completed', 'failed'] } } }` and the platform
        // Reaper sweeps it — the status predicate keeps suspended approval
        // runs alive indefinitely, exactly like the old pruneHistory loop did.
        // Only the write-time per-flow overflow cap stays here (it is a
        // count-based bound the declarative contract can't express).

        // #1870 — bridge `script`-node function calls to the host function
        // registry. ObjectQL holds the functions populated from
        // `bundle.functions` / `defineStack({ functions })`, by registering
        // package. Wiring it here lets a `script` node invoke an authored
        // function by name; an unresolved name fails the step loudly.
        // [ADR-0150 D3, #32073] The name is resolved in the package of the
        // calling flow (`resolvePackageScopedFunction`), never as the bare
        // map's last registration: a name that means no single function for
        // that caller throws the resolver's refusal and the step fails with it.
        // Best-effort: without ObjectQL (or one that keeps no holder set),
        // function-calling script nodes fail with a clear "no function
        // registered" error when executed.
        try {
            const fnEngine = packageScopedFunctionEngineOf(ctx.getService('objectql'));
            if (fnEngine) {
                this.engine.setFunctionResolver(functionResolverOf(fnEngine));
                ctx.logger.debug('[Automation] script-node function registry bridged to objectql functionHoldersOf (by package)');
            }
        } catch {
            ctx.logger.debug('[Automation] objectql not present — script-node function calls will fail loudly when used');
        }

        // #1928 — bridge the object registry so `registerFlow` runs the same
        // schema-aware condition checks as `objectstack build`: unknown-field
        // refs, likely bare-field typos, and text/boolean fields misused in
        // arithmetic. What it surfaces on a flow CONDITION is advisory (logged,
        // never thrown), so a dynamically-registered flow (which bypasses the
        // build lint) still gets the guardrail. One verdict is thrown (#34451):
        // on a flow VALUE envelope (`assignment` values, `create_record` /
        // `update_record` `fields.*`) of a record-triggered flow or a
        // time-relative sweep of the typed object that rebinds neither
        // `record` nor `previous` itself, the date-text family refuses
        // registration — so with this resolver wired a stored flow carrying
        // `timestamp(record.<date field>)` there stops registering until
        // rewritten. Wired BEFORE the flow pull below so pulled flows are
        // covered too. Best-effort: without ObjectQL, registration falls back
        // to syntax + bare-ref validation only.
        try {
            const ql = ctx.getService<{
                registry?: { getObject?: (name: string) => unknown };
            }>('objectql');
            if (ql?.registry && typeof ql.registry.getObject === 'function') {
                this.engine.setObjectSchemaResolver((objectName) =>
                    parseObjectFieldSchema((ql.registry!.getObject!(objectName) as { fields?: unknown } | undefined)?.fields));
                ctx.logger.debug(
                    '[Automation] object-schema resolver bridged to objectql.registry ' +
                    '(flow conditions are checked against object fields at registration, advisory; ' +
                    'flow value envelopes are refused on the date-text family)',
                );
            }
        } catch {
            ctx.logger.debug('[Automation] objectql registry not present — flow-condition checks limited to syntax');
        }

        // #3356 (follow-up to #1888) — bridge the shared authz resolver so a
        // `runAs:'user'` run enforces the TRIGGERING user's REAL grants. The
        // record-change hook session carries only a `userId` (never the writer's
        // positions/permission sets), so without this the run's data ops fell
        // back to a bare member/everyone principal — a 403 on private objects and
        // silent field strips on public ones — even when the triggering user was
        // fully authorized. `resolveUserAuthzGrants` reads the same
        // sys_member / sys_user_position / sys_*_permission_set tables a REST
        // request resolves through, so a flow "as the user" matches that user's
        // own direct request. Wired off the same objectql/data engine the CRUD
        // nodes use. Best-effort: without an ObjectQL engine there are no grants
        // to resolve and run identity is unchanged (the trigger context is used
        // verbatim, the pre-#3356 behavior).
        try {
            let ql: { find?: unknown } | undefined;
            try { ql = ctx.getService<{ find?: unknown }>('objectql'); }
            catch { try { ql = ctx.getService<{ find?: unknown }>('data'); } catch { ql = undefined; } }
            if (ql && typeof ql.find === 'function') {
                const engineQl = ql;
                this.engine.setUserGrantsResolver(async (userId, tenantId) => {
                    // [#11971] ⭐ Ruled bypass of the #11633 leg-B grants cache
                    // (maintainer acceptance 2026-08-25): `runAs:'user'` runs
                    // are not request-shaped and can be long-lived — they must
                    // not pin a cached envelope, whatever
                    // `OS_AUTHZ_GRANTS_CACHE_TTL_MS` says.
                    const grants = await resolveUserAuthzGrants(engineQl, userId, { tenantId, bypassGrantsCache: true });
                    return {
                        positions: grants.positions,
                        permissions: grants.permissions,
                        // [ADR-0150 D3] Which package's set each name is.
                        ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
                        // The peer list the request path seeds through this
                        // same resolver: the run's organization's members and
                        // the user, so `sys_user_org_members` resolves for the
                        // run as it does for the user's own request.
                        org_user_ids: grants.org_user_ids,
                        // [ADR-0093 D8.1, as amended] The membership set the
                        // request path carries from this same resolution, so
                        // the organization wall judges the run as it judges
                        // the user's own request.
                        accessible_org_ids: grants.accessible_org_ids,
                        // The email the request path seeds through this same
                        // resolver (the user's `sys_user` email), so a row
                        // policy reading `current_user.email` resolves for the
                        // run as it does for the user's own request.
                        ...(grants.email ? { email: grants.email } : {}),
                        // The rung the request path carries for this user
                        // (`resolveAuthzContext` copies it off this same
                        // resolution), derived once there and never here.
                        ...(grants.posture ? { posture: grants.posture } : {}),
                        // [ADR-0151 D3] An AI service account runs as an agent.
                        ...(grants.principalKind ? { principalKind: grants.principalKind } : {}),
                        // [#33661] The capabilities the user holds, read by the
                        // two `requiredPermissions` admissions — a dry run's and
                        // a `subflow`/`map` step's child start; run setup does
                        // not seed them on a run.
                        systemPermissions: grants.systemPermissions,
                        ...(tenantId ? { tenantId } : {}),
                    };
                });
                ctx.logger.debug(
                    '[Automation] runAs:user grant resolver bridged to @objectstack/core resolveUserAuthzGrants ' +
                    '(a user-mode run carries the triggering user\'s positions and permission sets)',
                );

                // The organization's default currency (`localization.currency`)
                // for a text slot's `{{ amount | currency }}` hole with no
                // argument: the read a request resolves `ExecutionContext.currency`
                // with, over the same engine and the `settings` service, probed at
                // run setup so a late-registered settings service is seen.
                // [#28056] A read that FAILED rejects, as the messaging
                // channels' reader does (#27257): it learned nothing, so a
                // hole that then refuses for want of a default is graded a
                // runtime failure, never "the organization has none".
                this.engine.setTenantCurrencyResolver(async (tenantId) => {
                    let settings: unknown;
                    try { settings = ctx.getService('settings'); } catch { settings = undefined; }
                    const localization = await resolveLocalizationContext({ ql: engineQl, settings, organizationId: tenantId });
                    if (localization.readFailed) {
                        const of = tenantId ? ` of organization '${tenantId}'` : '';
                        throw new Error(`the localization settings${of} could not be read`);
                    }
                    return localization.currency;
                });

                // [ADR-0053 D-D1 item 16] The zone `today()` reads in a flow's
                // CEL, through the engine's own step for a context with no zone,
                // asked as the system for the run's organization and user: the
                // question a data node's filter is completed by.
                this.engine.setTimezoneResolver(async ({ tenantId, userId }) => {
                    const complete = (engineQl as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
                    if (typeof complete !== 'function') return undefined;
                    const context = { isSystem: true, ...(tenantId ? { tenantId } : {}), ...(userId ? { userId } : {}) };
                    return (await (complete as (c: object) => Promise<{ timezone?: string }>)(context)).timezone;
                });

                // A flow that goes on after a failed step stops in a transaction
                // somebody else has open (`./continue-on-error.ts`).
                this.engine.setOpenTransactionProbe(() => openTransactionKind(engineQl) !== 'none');

                // The rows a `map` step's items name, read in the scope
                // of each person who supplied values to the run
                // (`./map-item-records.ts`), over the same engine and served
                // as a `get_record` step serves them.
                const readRows = (object: string, query: Record<string, unknown>) =>
                    (engineQl.find as (o: string, q: Record<string, unknown>) => Promise<unknown>).call(engineQl, object, query);
                this.engine.setItemRecordReader({
                    read: async (object, ids, scope) => {
                        const rows = await serveFamilyRead(engineQl as unknown as IDataEngine, object, undefined, () =>
                            readRows(object, { where: { id: { $in: [...ids] } }, limit: ids.length, context: scope }));
                        return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
                    },
                    accountIsOpen: async (userId) => {
                        // A kernel that keeps no accounts closes none.
                        const { getSchema } = engineQl as { getSchema?: (object: string) => unknown };
                        if (typeof getSchema === 'function' && !getSchema.call(engineQl, 'sys_user')) return true;
                        const rows = await readRows('sys_user', {
                            where: { id: userId }, fields: [...USER_BAN_FIELDS], limit: 1, context: { isSystem: true },
                        });
                        const user = Array.isArray(rows) ? (rows[0] as UserBanFields | undefined) : undefined;
                        return user !== undefined && !isUserBanInForce(user);
                    },
                });

                // #3475 — bridge the lookup expander for record-change flow
                // templates. Re-reads the relations a flow declares in its start
                // node's `config.expand` via the run's own identity
                // (`resolveRunDataContext` honors runAs), so `{record.<lookup>.<field>}`
                // resolves WITHOUT bypassing the triggering user's RLS/FLS on the
                // referenced object. Same engine the CRUD nodes and grant resolver
                // use; a no-op when it exposes no `findOne`.
                const expandQl = engineQl as {
                    findOne?: (
                        obj: string,
                        q: Record<string, unknown>,
                    ) => Promise<Record<string, unknown> | null | undefined>;
                };
                if (typeof expandQl.findOne === 'function') {
                    this.engine.setRecordExpander(async (objectName, id, expandFields, runContext) => {
                        const dataCtx = resolveRunDataContext(runContext);
                        const expand: Record<string, unknown> = {};
                        for (const f of expandFields) expand[f] = {};
                        const query: Record<string, unknown> = { where: { id }, expand };
                        // Omit `context` for the identity-less case (matches the CRUD
                        // nodes), so the data engine applies its no-identity default.
                        if (dataCtx) query.context = dataCtx;
                        const full = await expandQl.findOne!(objectName, query);
                        return full && typeof full === 'object' ? (full as Record<string, unknown>) : undefined;
                    });
                    ctx.logger.debug(
                        '[Automation] record-change lookup expander bridged ' +
                        '(a lookup the start node declares in expand is read with the run\'s own identity)',
                    );
                }
            } else {
                ctx.logger.debug('[Automation] objectql not present — runAs:user runs keep the trigger-supplied identity');
            }
        } catch (err) {
            ctx.logger.debug(`[Automation] runAs:user grant resolver not wired: ${(err as Error).message}`);
        }

        // Pull flow definitions from the ObjectQL schema registry. AppPlugin.init()
        // calls manifest.register(payload), which routes to ql.registerApp() and
        // stores each inline flow under type 'flow'. By the time start() runs,
        // every init() phase has completed, so the registry is fully populated.
        try {
            const ql = ctx.getService<{
                registry?: { listItems?: (type: string) => unknown[] };
            }>('objectql');
            if (!ql) {
                ctx.logger.debug('[Automation] objectql service not found at start()');
            } else if (!ql.registry) {
                ctx.logger.debug('[Automation] objectql.registry is undefined at start()');
            } else if (typeof ql.registry.listItems !== 'function') {
                ctx.logger.debug('[Automation] objectql.registry.listItems is not a function');
            }
            // [#28717] …plus the stored rows a declared override holds the
            // bare slot over: the hydration keeps the override in the slot
            // and carries each displaced row on its body
            // (`shadowedStoredRowsOf`), so the precedence below shadows it
            // and the warning names it beside the override that wins.
            const flows = (ql?.registry?.listItems?.('flow') ?? [])
                .flatMap((item) => [item, ...shadowedStoredRowsOf(item)]);
            ctx.logger.debug(`[Automation] flow pull: registry returned ${flows.length} flow(s)`);
            // [#11997] Collapse same-named contenders BEFORE anything is armed.
            // `listItems` returns a packaged flow and a same-named stored row
            // as two entries (ADR-0048 §3.4 coexistence, deliberate); the
            // engine's flow map is keyed by bare name, so registering both
            // used to let Map iteration order decide which one dispatches.
            // [#20913] resolveFlowPrecedence applies ADR-0126 §2 — a managed
            // package's flow is sealed, so the loader's body is armed and a
            // stored row of its name is shadowed — and warns per colliding name.
            // [#20864, ADR-0126 §7.3] Which contender IS the packaged artifact
            // is the loader's set, asked through the engine's own
            // `packagedFlowOwner` (the `packagedFlowReader` attached in
            // `init()`), so precedence and every other classification the
            // engine makes read one source — never the stamps on the bodies.
            // [#20913] Through {@link resolveFlowContenders}, the one decision
            // the two protocol syncs below resolve through as well.
            const resolved = this.resolveFlowContenders(ctx, flows);
            const shadowedNames = resolved.filter((entry) => entry.shadowing).length;
            let registered = 0;
            for (const entry of resolved) {
                const def = entry.definition as { name?: string };
                if (!def?.name) continue;
                try {
                    const parsed = this.engine.registerFlow(entry.name, def as never, armOfWinner(entry), AT_REST_ARMING);
                    const identity = slotIdentityOf(this.engine, entry.name, parsed);
                    if (identity) this.syncedFlowNames.add(identity);
                    // The receipt, so the shadowed contender is observable at all.
                    if (entry.shadowing) this.engine.recordFlowShadowing(entry.shadowing);
                    registered++;
                } catch (e) {
                    // #5048 — the facts go in `meta`, never interpolated into the
                    // message: a ZodError's `.message` is a multi-line JSON dump
                    // whose first line is `[`, and the boot diagnostic buffer keeps
                    // only the line carrying the level prefix. See
                    // ./thrown-cause-diagnostics.ts.
                    ctx.logger.warn('[Automation] failed to register flow', {
                        flow: def.name,
                        ...describeThrownForLog(e),
                    });
                }
            }
            if (registered > 0) {
                // [#11997] `registered` is now a count of DISTINCT names, because
                // same-named contenders were collapsed above. Before the fix it
                // counted registrations, so two definitions of one name read as
                // "2 flows" while only one was ever armed. Name the shadowing
                // here too, so the count and the collision agree in one place.
                ctx.logger.info(
                    `[Automation] Pulled ${registered} flow(s) from ObjectQL registry` +
                    (shadowedNames > 0
                        ? ` (${flows.length} candidate(s); ${shadowedNames} name(s) had shadowed definitions — see the collision warnings above)`
                        : ''),
                );
            }
        } catch (err) {
            ctx.logger.warn('[Automation] flow pull from ObjectQL registry failed', describeThrownForLog(err));
        }

        // [ADR-0126 §7.2] Apply the activation ledger to what was just pulled.
        //
        // Ordering is load-bearing and this is the only correct spot: AFTER the
        // pull, because `registerFlow` arms every flow's trigger and a
        // ledger-disabled flow must end up UNBOUND; and after the store was
        // attached in the block above, because there is nothing to read
        // otherwise. An empty ledger — the stock-boot case — disarms nothing,
        // which is ADR-0126 §4's "an empty ledger changes nothing anywhere".
        try {
            const disarmed = await this.engine.hydrateFlowActivations();
            if (disarmed.length > 0) {
                ctx.logger.info(
                    `[Automation] Activation ledger: ${disarmed.length} packaged flow(s) are switched off for this ` +
                    `installation and were left unbound — ${disarmed.map((n) => `'${n}'`).join(', ')}.`,
                );
            }
        } catch (err) {
            // A read failure here must not be silent: every flow stays ARMED,
            // so a flow an administrator switched off would fire. Loud, and
            // `error` rather than `warn` for that reason.
            ctx.logger.error(
                '[Automation] the packaged-flow activation ledger could not be read — every pulled flow is ARMED, ' +
                'including any an administrator switched off. The ledger read failure is in this record\'s meta.',
                undefined,
                describeThrownForLog(err),
            );
        }

        // ── ADR-0097: materialize provider-bound declarative connector instances ──
        // Every plugin's init() has completed by start(), so connector plugins have
        // registered their provider factories (they do so in init()) and the ObjectQL
        // registry is fully populated with declared `connectors:` entries. Turn each
        // provider-bound entry into a live, dispatchable connector now. Deliberately
        // NOT wrapped in a swallowing try/catch: a misconfiguration (unknown provider,
        // invalid providerConfig, a host credential resolver that throws, name
        // conflict) MUST fail boot loudly — a metadata platform shipping a
        // plausible-but-dead connector is the worst failure mode. A start()-phase
        // throw is fatal under both LiteKernel and ObjectKernel (rollbackOnFailure
        // defaults on), so the operator sees it.
        // Carve-outs degrade that one instance (registered action-less) instead of
        // failing boot: a factory signalling its UPSTREAM is temporarily unreachable
        // (#3017, CONNECTOR_UPSTREAM_UNAVAILABLE — retried with backoff), and, since
        // #27237, a `credentialRef` no source answers for (it materializes once the
        // credential is set) or one its upstream refuses (CONNECTOR_CREDENTIAL_REJECTED).
        // An operational blip in one integration must not take the whole app down.
        // [#28713] Stored entries (rows of the environment) wait for the
        // `kernel:bootstrapped` pass below, when the kernel dispatches it: a
        // connector plugin that starts after this one registers its connector
        // first, so a stored entry under its name is skipped, not served in
        // its place. See {@link holdStoredEntries}.
        this.holdStoredEntries = kernelDispatchesBootPhaseHooks(ctx);
        await this.materializeDeclaredConnectors(ctx, { fatal: true });

        // ── [#28591] Connectors registered after start(), during the boot ─────
        // The reconcile above reads the registry as `start()` leaves it. A
        // package a plugin registers in its own `kernel:ready` handler arrives
        // after it — the install-local rehydrate re-registers every installed
        // package there — and announces no reload, so its connectors were never
        // materialized until some unrelated reload. Connectors are read again at
        // `kernel:bootstrapped`, which fires once every `kernel:ready` handler
        // has settled, whatever the plugin order. See
        // {@link reconcileConnectorsRegisteredDuringBoot}. [#33049] Its flows
        // need the same second read: see the `kernel:bootstrapped` flow pass
        // below the `kernel:ready` bind.
        ctx.hook('kernel:bootstrapped', async () => {
            await this.reconcileConnectorsRegisteredDuringBoot(ctx);
        });

        // ── Runtime re-bind: re-sync flow triggers on 'metadata:reloaded' ──────
        // Fires on two RUNTIME events (never on a cold boot — the kernel:ready
        // bind below covers that): a dev `os dev` artifact recompile (MetadataPlugin
        // reloads dist/objectstack.json and announces), and a Studio package publish
        // (the runtime dispatcher announces after publishPackageDrafts promotes the
        // drafts to active). The engine still holds the flow definitions + trigger
        // bindings it pulled ONCE above — including scheduled jobs. Without
        // re-syncing, an edited schedule-triggered flow keeps firing its OLD
        // definition (old runAs / schedule / logic), and a newly-published
        // record-triggered flow never binds its trigger at all, until a full
        // restart. Re-register every flow whose definition changed (registerFlow
        // re-binds its trigger idempotently — ScheduleTrigger.start cancels +
        // reschedules), leave the unchanged ones armed as they are, and unregister
        // flows that vanished so their jobs stop.
        //
        // A publish of display metadata alone (a dashboard, a page, a view) runs
        // none of this: the flow re-sync and the connector reconcile read `flow`
        // and `connector` items, their credentials and connections, and which
        // package holds each. See `reloadChangesOnlyDisplayMetadata`.
        ctx.hook('metadata:reloaded', async (payload?: unknown) => {
            if (reloadChangesOnlyDisplayMetadata(payload)) return;
            // [#21725] On the flow sync queue: a publish raises the metadata
            // mutation signal first, and this re-sync must see what that sync
            // armed (see {@link subscribeFlowMutations}).
            await this.enqueueFlowSync(async () => {
                // [#20790] A publish may have promoted credentials on another replica.
                await this.loadCredentialIndex(ctx, 'metadata:reloaded');
                await this.resyncFlowsFromProtocol(ctx);
            });
            // #7742 — take the connector collection off the payload FIRST. The
            // reconcile below used to read `listItems('connector')` alone, and
            // nothing on the reload path ever re-ingests connector items into
            // that registry (ObjectQL's own handler re-ingests the payload's
            // OBJECTS and stops there) — so it reconciled the boot snapshot
            // against itself and did nothing at all. See
            // {@link captureReloadedConnectors}.
            this.captureReloadedConnectors(payload);
            // A Studio publish / dev reload can add, change, or remove declarative
            // provider-bound connector instances — reconcile the live registry so
            // a newly-published instance becomes dispatchable (and a removed one
            // is torn down) without a restart (ADR-0097). Soft mode: a bad publish
            // logs + skips rather than crashing the running server.
            await this.materializeDeclaredConnectors(ctx, { fatal: false });
            // Re-audit so the inert-descriptor warning stays current for plain
            // descriptors (see auditDeclaredConnectors).
            await this.auditDeclaredConnectors(ctx);
        });

        // ── Cold-boot bind via the PROTOCOL's flattened flow view ─────────────
        // The boot pull above reads `ql.registry.listItems('flow')`, which is
        // EMPTY for flows defined inline in an app manifest: registerApp stores
        // the app under type 'app' and never promotes its inline flows to
        // standalone registry 'flow' items. The 'metadata:reloaded' re-sync
        // below can't cover the cold boot either — that hook fires only on a dev
        // HMR reload (and `os dev` restarts the process on recompile rather than
        // firing it), never on a fresh boot or in production. Net effect:
        // record-triggered flows silently never bound on a cold start, so their
        // automations never fired.
        //
        // The canonical flattened flow view — the list `GET /meta/flow` serves,
        // read through the protocol's EXECUTION face
        // (`getMetaItemsForExecution({ type: 'flow' })`, #20552: the served face
        // withholds the inbound-hook secret) — surfaces inline app flows
        // on-demand from the registry. Bind from THAT at kernel:ready,
        // once every plugin has finished init()/start() (so the app — hence its
        // flows — is registered). registerFlow is idempotent with the boot pull.
        // [#20913] …and it arms what the boot pull armed: both resolve through
        // the one precedence decision ({@link resolveFlowContenders}).
        ctx.hook('kernel:ready', async () => {
            // [#21725] On the flow sync queue, behind any mutation sync a save
            // during boot already queued.
            await this.enqueueFlowSync(async () => {
                // [#20790] Reloaded first: the protocol's view binds stored rows,
                // whose credentials the channel holds.
                await this.loadCredentialIndex(ctx, 'kernel:ready');
                await this.syncFlowsFromProtocol(ctx);
            });
            // Every plugin's init()/start() has completed here, so connector
            // plugins have registered their runtime connectors — the earliest
            // point the declared-vs-registered comparison is meaningful. It only
            // warns, so the boot does not wait for it.
            runAfterBoot(ctx, 'automation: declared connector audit', () => this.auditDeclaredConnectors(ctx));
            // [#20790] Move stored flow credentials into the channel, once — and
            // again on every crypto-provider registration, since the host
            // injects the provider only after this hook (the first attempt then
            // defers without writing anything).
            this.scheduleCredentialMigration(ctx);
            const dataEngine = this.resolveDataEngine(ctx) as
                | { onCryptoProviderChange?(listener: () => void): () => void }
                | undefined;
            if (!this.unsubscribeCryptoProvider && typeof dataEngine?.onCryptoProviderChange === 'function') {
                this.unsubscribeCryptoProvider = dataEngine.onCryptoProviderChange(() => {
                    this.scheduleCredentialMigration(ctx);
                    // [#27237] A stored connector credential decrypts only once
                    // the host's provider is in — which is after the boot
                    // reconcile — so an instance degraded on it retries now.
                    if (this.degradedInstances.size > 0) void this.materializeDeclaredConnectors(ctx, { fatal: false });
                });
            }
        });

        // ── [#33049] Flows a plugin registered after the bind above ──────────
        // The bind above sees a package registered in another plugin's own
        // `kernel:ready` handler only when that handler ran first, and handlers
        // run in plugin start order: a plugin that declares a dependency on
        // this one (every connector plugin does) starts this one earlier, so
        // the install-local rehydrate, which re-registers every installed
        // package there and announces no reload, then runs after the bind. Its
        // flows were served and never registered, until some unrelated hot
        // install re-synced. `kernel:bootstrapped` fires once every
        // `kernel:ready` handler has settled, whatever the plugin order, and
        // before this plugin seals its flow holders below: the view is read
        // again there, and bound again only when it changed.
        ctx.hook('kernel:bootstrapped', async () => {
            await this.enqueueFlowSync(() => this.bindFlowsRegisteredDuringBoot(ctx));
        });

        // [#27238] Setup → Integrations → Connector Credentials — the door's
        // nav entry ships with the door (cloud ADR-0009 shape). After the
        // inert-mode return above: a one-shot tool serves no console.
        ctx.hook('kernel:ready', async () => {
            this.registerConnectorCredentialsUi(ctx);
        });

        // ── Runtime re-bind: a flow saved, published or deleted at runtime ────
        // [#21725] The protocol's mutation signal, which every metadata write
        // raises — the same one ObjectQL re-binds authored hooks and actions
        // on. Without it, a flow saved active through `PUT /meta/flow/:name`
        // stayed unregistered until a restart; see {@link subscribeFlowMutations}.
        this.subscribeFlowMutations(ctx);

        // ── Silent-miss audit: unbound triggered flows (2026-07-17 eval) ──────
        // kernel:bootstrapped fires strictly after EVERY kernel:ready handler —
        // i.e. after the protocol flow sync above AND after trigger plugins
        // (record-change, schedule, api) registered their triggers. Anything
        // still unbound here stays unbound: say so, per flow, with the fix.
        // One caveat: plain warn/info goes to stdout, which the CLI swallows
        // during boot — serve.ts therefore ALSO surfaces this audit in the
        // startup summary. The warn matters for embedded hosts and tests.
        ctx.hook('kernel:bootstrapped', async () => {
            if (!this.engine) return;

            // [#31696, ADR-0150 D4] Every package of this boot has registered (the pull, then the
            // `kernel:ready` rehydrate): the flow holders seal with the registry's (`sealFlowHolders`).
            this.engine.sealFlowHolders();

            // ── ADR-0018 §M1 node-type audit, at the ONE moment it can be true
            // (#4771). The vocabulary is open by design: a plugin contributes
            // node types from its own init()/start() — ApprovalsServicePlugin
            // registers `approval` in start() — while flows are pulled and
            // registered earlier in THIS plugin's start(). Judging types at
            // registration therefore warned "will fail at execution time" about
            // every ADR-0019 approval flow ~0.8s before the executor that runs
            // them showed up: eight false alarms per showcase cold boot, and a
            // deployment genuinely missing the plugin emitted the identical
            // eight, so the warning could not distinguish the two.
            //
            // kernel:bootstrapped — not kernel:ready — because the vocabulary
            // is only closed after every kernel:ready handler has settled: this
            // plugin's own handler registers more flows (syncFlowsFromProtocol),
            // and a plugin that starts after us could still contribute an
            // executor from its. That is precisely what the kernel documents
            // this hook for (reconcile work consuming data produced by a later
            // plugin's kernel:ready handler). Sealing also re-arms the inline
            // check, so a Studio publish / dev reload into the RUNNING server —
            // where the vocabulary really is complete — warns immediately again.
            //
            // The engine owns the warning text (one wording for this pass and
            // for every post-seal registration); this hook only picks the
            // moment. It returns the audit so a host can also read the finding
            // as state rather than as log lines.
            const unknownNodeTypeAudit = this.engine.sealNodeTypeVocabulary();
            if (unknownNodeTypeAudit.length > 0) {
                ctx.logger.warn(
                    `[Automation] ${unknownNodeTypeAudit.length} flow(s) reference node types no installed plugin provides ` +
                        `(${[...new Set(unknownNodeTypeAudit.flatMap((e) => e.unknownTypes))].join(', ')}) — ` +
                        `install/enable the plugin that contributes them (e.g. 'approval' ⇐ @objectstack/plugin-approvals).`,
                );
            }

            const audit = this.engine.getTriggerBindingAudit();
            for (const entry of audit) {
                ctx.logger.warn(
                    `[Automation] flow '${entry.flowName}' declares a '${entry.triggerType}' trigger but is NOT bound — it will never auto-launch. ${entry.reason}`,
                );
            }
            // [#11997] Name every flow whose bare name had more than one
            // definition. The pull already warned at the moment it resolved
            // precedence; this repeats it at bootstrap, where the other
            // silent-miss audits are read, because a shadowed flow leaves NO
            // trace on any other surface — `flows` is keyed by bare name, so
            // the loser is not in `listFlows()` or in `states` below.
            for (const record of this.engine.getShadowedFlows()) {
                ctx.logger.warn(
                    `[Automation] flow '${record.name}' is claimed by ${record.shadowed.length + 1} definitions — ` +
                        `${renderFlowContender(record.armed)} is ARMED and ` +
                        `${record.shadowed.map(renderFlowContender).join(', ')} ` +
                        `${record.shadowed.length === 1 ? 'is' : 'are'} shadowed (see the flow name collision ` +
                        `warning for the rule that armed it). Only the armed definition dispatches.`,
                );
            }

            const states = this.engine.getFlowRuntimeStates();
            const drafts = states.filter((s) => s.enabled && (s.status ?? 'draft') === 'draft');
            if (drafts.length > 0) {
                ctx.logger.info(
                    `[Automation] ${drafts.length} flow(s) have status 'draft' (${drafts.map((d) => d.name).join(', ')}) — ` +
                        `draft flows still fire their triggers; set status: 'active' to make intent explicit, or 'obsolete' to disable.`,
                );
            }
            const bound = states.filter((s) => s.bound).length;
            if (states.length > 0) {
                ctx.logger.info(
                    `[Automation] ${states.length} flow(s) registered, ${bound} bound to triggers, ${audit.length} unbound-but-triggered`,
                );
            }
        });

        // ADR-0019 follow-up: re-arm auto-resume timers for runs that were
        // suspended at a timer-`wait` node when the process went down. Must run
        // *after* the flow pull above — resume() needs the flow definitions
        // registered. Overdue deadlines resume immediately; future ones get
        // their one-shot job re-scheduled. Best-effort: a failure here only
        // means those runs wait for an external resume(runId).
        if (durableStore) {
            let job: IJobService | undefined;
            try { job = ctx.getService<IJobService>('job'); } catch { /* none */ }
            const [engine, store] = [this.engine, durableStore];
            // A run waits until every plugin has started where it, or a run
            // that waits for it, passed a step of a node type no plugin has
            // registered yet: that type may judge whether the run goes on
            // (`judgeResume`). So does one of which that cannot be read.
            const waiting = new Set<string>();
            const judgeMissing = async (run: SuspendedRun): Promise<boolean> => {
                const missing = await passedUnregisteredType(run, engine.getRegisteredNodeTypes(), (id) => store.load(id)).catch(() => true);
                if (missing) waiting.add(run.runId);
                return missing;
            };
            try {
                const rearmed = await rearmSuspendedWaitTimers(
                    engine, store, job, ctx.logger, kernelDispatchesBootPhaseHooks(ctx) ? judgeMissing : undefined,
                );
                if (rearmed > 0) {
                    ctx.logger.info(`[Automation] Re-armed ${rearmed} suspended wait timer(s) after restart`);
                }
            } catch (err) {
                // #4632 — the persisted state and the runtime now disagree, and
                // the runtime is the one that looks fine. The suspended runs ARE
                // on disk (durability held), but nothing re-armed their timers,
                // so no wait/approval that was in flight before this restart will
                // ever resume on its own. To everyone waiting on one, that is
                // indistinguishable from the #4420 loss this store exists to
                // prevent — so it is reported at `error`, not `warn`.
                //
                // #5661 — and precisely because this is the record an operator
                // greps for, a foreign text does not go into the MESSAGE.
                // `Cause: ${err.message}` made the loudest durability warning in
                // this plugin the one most likely to arrive as unattributable
                // fragments. Third argument, per `error(message, error?, meta?)`.
                // See ./thrown-cause-diagnostics.ts.
                //
                // On WHOSE text that is: `rearmSuspendedWaitTimers` catches every
                // failure it models — the store read, each overdue `resume()`,
                // each `job.schedule()` — and reports them on its own `[wait]`
                // records. So this catch is the net for what that function did
                // NOT model, and the message's "job-service error" is a guess at
                // the likeliest culprit rather than a guarantee. All the more
                // reason to hand the value over structurally instead of splicing
                // a shape we cannot predict into a line-oriented record.
                ctx.logger.error(
                    `[Automation] suspended wait-timer re-arm FAILED after restart — suspended runs are still persisted in ` +
                        `sys_automation_run, but their timers were NOT re-armed: every wait/approval paused before this restart ` +
                        `will hang indefinitely instead of resuming. Fix the job-service error in this record's meta and restart ` +
                        `to re-attempt the re-arm; runs can also be resumed manually via the automation resume API.`,
                    undefined,
                    describeThrownForLog(err),
                );
            }
            if (waiting.size > 0) {
                ctx.hook('kernel:bootstrapped', async () => {
                    try {
                        await rearmSuspendedWaitTimers(engine, store, job, ctx.logger, (run) => !waiting.has(run.runId));
                    } catch (err) {
                        // The net the pass above has: what the re-arm did not model is told, and does not fail the boot.
                        ctx.logger.error(
                            `[Automation] suspended wait-timer re-arm FAILED once every plugin had started — ${waiting.size} suspended ` +
                                `run(s) are still persisted in sys_automation_run, but their timers may not be re-armed. Fix the error ` +
                                `in this record's meta and restart to re-attempt it; runs can also be resumed manually via the ` +
                                `automation resume API.`,
                            undefined,
                            describeThrownForLog(err),
                        );
                    }
                });
            }
        }
    }

    /**
     * [#7742] Record the connector collection of a `metadata:reloaded` payload
     * so the reconcile that follows reads the artifact that was just loaded
     * instead of the boot-time registry snapshot. See
     * {@link mergeDeclaredConnectorSources} for the merge this feeds.
     *
     * A payload with no `metadata.connectors` ARRAY leaves the previous
     * snapshot untouched — deliberately, and this is the distinction the whole
     * capture turns on. Absence means "this announcement carries no connector
     * view": a Studio publish announces `{ changed }` with no artifact at all,
     * and a compiled artifact omits the key entirely when the stack declares no
     * connectors. Reading either as "the stack now declares none" would tear
     * down every live instance on the next unrelated publish. An artifact that
     * carries an EMPTY array is the honest "none left" and does tear down —
     * that shape is exactly what the compiler emits when the last entry is
     * deleted from a stack that had one.
     *
     * `owners` scopes the deletion half of the merge to the packages this
     * artifact speaks for: its manifest id (the same coordinate
     * `MetadataPlugin._parseAndRegisterArtifact` stamps items with) plus any
     * `_packageId` already stamped on the items themselves.
     */
    private captureReloadedConnectors(payload: unknown): void {
        const metadata = (payload as { metadata?: Record<string, unknown> } | undefined)?.metadata;
        const carried = metadata?.connectors;
        if (!Array.isArray(carried)) return;
        const owners = new Set<string>();
        const manifestId =
            (metadata as { manifest?: { id?: unknown } } | undefined)?.manifest?.id
            ?? (metadata as { id?: unknown } | undefined)?.id;
        const packageId = typeof manifestId === 'string' && manifestId.length > 0 ? manifestId : undefined;
        if (packageId) owners.add(packageId);
        // [#31699 PR 3] An item with no stamp is its manifest's, as
        // `_parseAndRegisterArtifact` stamps it in the registry: two packages
        // may each declare the name, and the merge supersedes by (package, name).
        // Stamped here, once, so the merge and the host-entry judgment
        // (`declaringPackageReadersOrNone`, by identity) see the same object.
        const items = carried.map((item) =>
            packageId && item && typeof item === 'object' && (item as { _packageId?: unknown })._packageId === undefined
                ? { ...item, _packageId: packageId }
                : item,
        );
        for (const item of items) {
            const owner = (item as { _packageId?: unknown })?._packageId;
            if (typeof owner === 'string' && owner.length > 0) owners.add(owner);
        }
        this.reloadedConnectors = { items, owners };
    }

    /**
     * [#28534] The readers {@link nonHostDeclaringPackageOf} judges a
     * connector entry's origin with, off the `objectql` engine the declared
     * items are listed out of ({@link readDeclaredConnectorItems}): its package
     * registry's rows and its residual-owner record. `undefined` when no
     * `objectql` service is registered: then no door has registered a package
     * in this kernel either.
     */
    private declaringPackageReadersOrNone(ctx: PluginContext): DeclaringPackageReaders | undefined {
        let ql: {
            registry?: {
                getPackage?: (id: string) => { source?: unknown } | undefined;
                getArtifactItem?: (type: string, name: string, packageId?: string) => unknown;
            };
            residualOwnerSource?: (id: string) => 'code' | 'marketplace' | undefined;
        } | undefined;
        try {
            ql = ctx.getService('objectql');
        } catch {
            return undefined; // no registry service
        }
        if (!ql) return undefined;
        const registry = ql.registry;
        // [#28594] The entries the host's own artifact carried (the dev
        // reload's payload), by identity: the merge hands them on as they are.
        const carried = new WeakSet<object>(
            (this.reloadedConnectors?.items ?? []).filter((item): item is object => !!item && typeof item === 'object'),
        );
        return {
            getPackage: registry && typeof registry.getPackage === 'function' ? (id) => registry.getPackage!(id) : undefined,
            residualOwnerSource: typeof ql.residualOwnerSource === 'function' ? (id) => ql!.residualOwnerSource!(id) : undefined,
            registeredDeclaration: registry && typeof registry.getArtifactItem === 'function'
                ? (name, packageId) => registry.getArtifactItem!('connector', name, packageId)
                : undefined,
            isHostArtifactEntry: (entry) => !!entry && typeof entry === 'object' && carried.has(entry),
        };
    }

    /**
     * The declarative `connectors:` entries this plugin should treat as the
     * current declaration — the input to both the descriptor audit and the
     * ADR-0097 reconcile.
     *
     * Three sources, because no single one of them is current after a reload
     * (#7742) — and the two reload TRIGGERS refresh different ones:
     *
     *  - the ObjectQL registry `registerApp` writes connector metadata into. It
     *    is authoritative at boot and for everything a plugin package
     *    contributes, and it is never refreshed for connectors afterwards.
     *  - `protocol.getMetaItemsForExecution({ type: 'connector' })` — the same
     *    flattened `/meta` view the flow re-sync reads, without the serving
     *    decorations (#20552). It IS that registry read plus the
     *    `sys_metadata` overlay rows layered over it, which is what a **Studio
     *    package publish** promotes to active: the named production trigger.
     *    Only consulted `post` = true (after boot). At boot the registry has
     *    just been built and is current by construction, while this read costs
     *    a `sys_metadata` query and can fail — neither belongs on the
     *    fail-loudly boot path.
     *  - the artifact carried by the last `metadata:reloaded` payload, folded
     *    in by {@link mergeDeclaredConnectorSources} — the half that covers the
     *    **dev artifact reload**, whose payload is the only place an edited (or
     *    deleted) connector definition exists at all.
     *
     * A protocol read that answers with NOTHING while the registry has entries
     * is treated as no answer rather than as an empty declaration: the view is
     * a superset of the registry by construction, so an empty one means the
     * type is not being served the way we assume — and acting on it would tear
     * down every live connector on a reload. Same rule as the flow re-sync's
     * `null` read: never tear down on an absent answer.
     */

    private async readDeclaredConnectorItems(
        ctx: PluginContext,
        opts: { post: boolean },
    ): Promise<unknown[] | undefined> {
        let registryItems: unknown[] | undefined;
        let byPackage = false;
        try {
            const ql = ctx.getService<{
                registry?: { listItems?: (type: string) => unknown[] };
            }>('objectql');
            registryItems = ql?.registry?.listItems?.('connector') ?? [];
            byPackage = packageScopedRegistryOf(ql?.registry) !== undefined;
        } catch {
            registryItems = undefined; // no registry service
        }

        let base = registryItems;
        if (opts.post) {
            const served = await this.readMetaItemsFromProtocol(ctx, 'connector');
            // An empty served view is believed only when the registry is itself
            // present and empty — then the two agree and nothing is declared.
            // Empty while the registry HAS entries (or while there is no
            // registry to compare it against) is "not served the way we assume".
            if (served && (served.length > 0 || registryItems?.length === 0)) {
                base = served;
            }
        }

        // Before #7742 a missing registry ended the read. It still does — unless
        // a reload declared connectors, which is a declaration in its own right.
        if (base === undefined) {
            if (!this.reloadedConnectors) return undefined;
            base = [];
        }
        return mergeDeclaredConnectorSources(base, this.reloadedConnectors, { byPackage });
    }

    /**
     * Descriptor-only contract audit (#2612) — warn about declarative
     * `connectors:` entries that declare actions but have no runtime
     * registration (see {@link findInertDeclaredConnectors}). Reads the same
     * declaration the reconcile does ({@link readDeclaredConnectorItems}), so
     * the warning describes the stack as it is NOW rather than as it booted
     * (#7742). Best-effort: with nothing declared there is nothing to audit.
     *
     * [#33839] Runs wherever a declaration change reconciles: at boot, on
     * `metadata:reloaded`, and on a connector metadata mutation — a direct
     * active save raises only the last. It warns when the inert set differs
     * from the one the previous audit found, naming the whole set, so one
     * change is said once however many of those signals report it.
     */
    private async auditDeclaredConnectors(ctx: PluginContext): Promise<void> {
        if (!this.engine || this.destroyed) return;
        // Every call site runs post-boot (`kernel:ready`, `metadata:reloaded`, the mutation reconcile).
        const declared = await this.readDeclaredConnectorItems(ctx, { post: true });
        if (!declared || declared.length === 0) {
            this.lastInertDescriptorAudit = JSON.stringify([]);
            return;
        }
        // [#31699 PR 3] Live is judged per entry, as a dispatch would read it:
        // the entry's own package's caller is served an instance (a plugin's
        // connector of the name, or the package's own). Two packages may each
        // declare the name, so another package's live instance serves nothing
        // of this entry's and does not silence it.
        const engine = this.engine;
        const resolve = connectorNameResolver(ctx);
        const unserved = declared.filter((entry) => {
            const name = (entry as DeclaredConnectorItem)?.name;
            if (typeof name !== 'string' || name.length === 0) return true;
            return engine.resolveConnectorInstanceFor(name, connectorInstancePackage(resolve, entry)).status !== 'instance';
        });
        const inert = findInertDeclaredConnectors(unserved, new Set());
        const audited = JSON.stringify([...inert].sort());
        const unchanged = audited === this.lastInertDescriptorAudit;
        this.lastInertDescriptorAudit = audited;
        if (inert.length === 0 || unchanged) return;
        ctx.logger.warn(
            `[Automation] ${inert.length} declarative connector(s) declare actions but are not registered ` +
                `in the connector registry — the connector_action node cannot dispatch them: ${inert.join(', ')}. ` +
                `Declarative \`connectors:\` entries without a \`provider\` are catalog descriptors ` +
                `(descriptor-only contract); runtime connectors are contributed by plugins via ` +
                `engine.registerConnector() — e.g. ` +
                `@objectstack/connector-rest, @objectstack/connector-slack, @objectstack/connector-openapi, ` +
                `@objectstack/connector-mcp. Install/instantiate the matching connector plugin, or mark a ` +
                `deliberate catalog-only entry with \`enabled: false\` to silence this warning. ` +
                `An entry that names a \`provider\` is a connector instance instead: that provider's ` +
                `installed executor materializes it into a live connector (ADR-0097).`,
        );
    }

    /**
     * ADR-0097 — reconcile the live connector registry against the declared
     * provider-bound `connectors:` entries. For each enabled entry naming a
     * `provider`: look up the provider factory, resolve `auth.credentialRef`,
     * invoke the factory, and register the result under the **declared** name
     * (tagged `declarative`). Entries that vanished (or were disabled) since the
     * last reconcile are unregistered and torn down; unchanged entries are left
     * alone (an unchanged MCP instance is NOT reconnected); changed entries are
     * re-materialized.
     *
     * Two modes:
     *  - **Boot** (`fatal: true`, called from `start()`): any problem — unknown
     *    provider, invalid `providerConfig`, a host credential resolver that
     *    throws, name conflict, duplicate — **throws**, which is fatal to
     *    bootstrap under both LiteKernel and ObjectKernel (the ADR's "fail
     *    loudly" contract). [#28698] Except a STORED entry's (a row of the
     *    environment, not the host's declaration): that one is logged and
     *    skipped exactly as on a reload, so a row at rest never stops a boot.
     *  - **Reload** (`fatal: false`, called from `metadata:reloaded`): the same
     *    problems are **logged and the offending entry is skipped**, so a bad
     *    Studio publish / dev reload never crashes a live server. A changed
     *    entry's old connector keeps serving until the new one materializes
     *    successfully.
     *
     * A `credentialRef` no source answers for is in neither list: in both modes
     * it degrades its instance, naming the reference, and a live connector under
     * that name is torn down first, since the value it was materialized with is
     * gone ({@link degradeConnectorForCredential}; ADR-0097's notes under §6 and
     * under "Runtime reconcile").
     *
     * Reads the same declaration the descriptor audit does
     * ({@link readDeclaredConnectorItems}); with nothing declared there is
     * nothing to reconcile. That reader is what makes a RELOAD reconcile
     * meaningful at all (#7742): reading only the ObjectQL registry — which no
     * reload path re-ingests connector items into — reconciled the boot
     * snapshot against itself, so every run of this function on
     * `metadata:reloaded` was a no-op and the pre-edit connector kept serving
     * until the process restarted.
     *
     * **Upstream-availability exception (#3017):** a provider factory that
     * throws the `CONNECTOR_UPSTREAM_UNAVAILABLE` marker (e.g. `connector-mcp`
     * when the MCP server is unreachable) is an *operational* fault, not a
     * configuration fault — in BOTH modes the instance is **degraded** instead
     * of failing the run: registered as an action-less husk (visible via
     * `GET /connectors`, dispatch errors clearly) when nothing live holds the
     * name, or the previous live connector keeps serving on a changed-config
     * re-materialize. Degraded instances are retried with exponential backoff
     * ({@link DECLARATIVE_RETRY_BASE_MS}) and on every reconcile.
     */
    /**
     * [#28591] Reconcile once more at `kernel:bootstrapped`, only when the
     * registry's connector declaration differs from the one the last reconcile
     * read — i.e. a plugin registered (or changed) a provider-bound entry after
     * the boot reconcile in `start()`, or [#28713] that reconcile held stored
     * entries ({@link holdStoredEntries}), which are reconciled here, once
     * every plugin's connectors are registered. A boot that registered
     * nothing more and held nothing runs no second reconcile.
     *
     * Reload semantics (`fatal: false`): an entry registered here arrives the
     * way a hot install's does, so a configuration fault in it is logged and
     * the entry skipped, as on install — it never fails the boot. A run that
     * throws anyway is reported at `warn`: a connector that is not live is a
     * functional degradation, visible on `GET /automation/connectors`.
     */
    private reconcileConnectorsRegisteredDuringBoot(ctx: PluginContext): Promise<void> {
        return this.onReconcileQueue(async () => {
            // [#28713] Every plugin has started: stored entries are reconciled
            // from here on, and this pass reconciles the ones held so far.
            this.holdStoredEntries = false;
            const held = this.storedEntriesHeld;
            this.storedEntriesHeld = false;
            if (!this.engine || this.destroyed) return;
            const declared = await this.readDeclaredConnectorItems(ctx, { post: false });
            if (!declared) return;
            if (!held && declaredInstanceFingerprint(declared) === this.reconciledDeclaration) return;
            try {
                await this.reconcileDeclaredConnectors(ctx, { fatal: false });
            } catch (err) {
                ctx.logger.warn(
                    '[Automation] the connector reconcile for packages registered during the boot failed — their '
                        + 'connector instances are not live until the next metadata reload or restart.',
                    describeThrownForLog(err),
                );
            }
        });
    }

    private materializeDeclaredConnectors(ctx: PluginContext, opts: { fatal: boolean }): Promise<void> {
        // Serialize runs: boot, `metadata:reloaded`, and the degraded-retry
        // timer can all request a reconcile; concurrent runs would race the
        // registry and the tracked maps. Each caller still observes its own
        // run's failure (a fatal boot error propagates), while the chain itself
        // is never left poisoned for the next caller.
        return this.onReconcileQueue(() => this.reconcileDeclaredConnectors(ctx, opts));
    }

    /**
     * Run `fn` after every reconcile already queued, and before any queued
     * after it. The credential door's writes run here too (#27237), so a write
     * and the reconcile it triggers never interleave with another write's, and
     * the instance always ends on the value the store ends on.
     */
    private onReconcileQueue<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.reconcileQueue.then(fn);
        this.reconcileQueue = run.then(() => undefined, () => undefined);
        return run;
    }

    private async reconcileDeclaredConnectors(ctx: PluginContext, opts: { fatal: boolean }): Promise<void> {
        const engine = this.engine;
        if (!engine || this.destroyed) return;
        // [ADR-0015 D7] A borrowed credential is resolved again after this run.
        this.credentialGeneration += 1;
        // This run supersedes any pending degraded-instance retry; it is
        // rescheduled at the end if instances remain degraded.
        this.clearDeclarativeRetryTimer();

        // `post` = every reconcile that is not the boot one: the reload hook and
        // the degraded-retry timer alike may see connectors a Studio publish
        // wrote after boot.
        const declared = await this.readDeclaredConnectorItems(ctx, { post: !opts.fatal });
        if (!declared) return; // no registry, no reloaded artifact — nothing declared
        this.reconciledDeclaration = declaredInstanceFingerprint(declared);

        // [#28534] The engine's package rows and residual-owner record, read
        // once per run (each lookup is live), answer which declaring packages
        // are not the host's own ({@link nonHostDeclaringPackageOf}).
        const declaringReaders = this.declaringPackageReadersOrNone(ctx);
        const storedEntry = (entry: unknown): boolean => nonHostDeclaringPackageOf(entry, declaringReaders)?.why === 'stored';

        // Report a reconcile problem: fatal (boot) throws; soft (reload) logs.
        //
        // #5575 — `msg` MUST be a single-line, self-contained sentence, and an
        // underlying failure MUST arrive as `cause` rather than interpolated into
        // it. The two paths then render the same cause for their own audience:
        //
        //   • fatal (boot): appended to the thrown message. A throw is not a log
        //     record — the kernel's failure channel prints it verbatim — so a
        //     multi-line `ZodError` dump survives intact and stays readable.
        //   • soft (reload): handed to the logger's `meta` as structured fields
        //     (`issues[]` / `error`), never to the message. A newline in a log
        //     message splits one record across physical lines of which only the
        //     first carries `<ts> ERROR`, and every line-oriented consumer
        //     downstream (file sink, shipper, `grep`) then mis-reads the rest.
        //     See ./thrown-cause-diagnostics.ts for the full mechanism, including
        //     which consumers `error` (stderr) actually reaches.
        //
        // A `fail(msg)` with no cause logs exactly what it always did: `cause`
        // is only described when it is present, so the causeless reports (dup
        // name, §4 conflict, unknown provider) gain no `"error":"undefined"`.
        //
        // [#28594, #28698] `stored`: the fault is a STORED entry's (a row of
        // the environment, {@link nonHostDeclaringPackageOf}), not one the
        // host's stack declares. A row at rest is hydrated into the registry
        // before this boot reconcile reads it, so failing the boot on it would
        // let one stored definition (accepted when it was saved, and since
        // made invalid: its provider no longer offered, a policy a newer
        // runtime refuses) stop the platform starting, with no door left to
        // fix it through. So a stored entry's fault takes the soft path in
        // BOTH modes: the same record, the entry skipped, the boot carrying
        // on. A host-declared entry's keeps the fail-loud contract at boot.
        const fail = (msg: string, cause?: unknown, stored = false): void => {
            if (opts.fatal && !stored) {
                throw new Error(cause === undefined ? msg : `${msg} cause: ${thrownMessageText(cause)}`);
            }
            // Third argument, per the `Logger` contract's `error(message, error?,
            // meta?)`. NOT the second: passing the raw error there ships its whole
            // stack and (for a ZodError) the multi-line dump on every record.
            ctx.logger.error(msg, undefined, cause === undefined ? undefined : describeThrownForLog(cause));
        };

        // Build the desired set: enabled provider-bound instances, keyed by
        // instance ([ADR-0150 D4, #31699 PR 3] package and name: two packages'
        // instances of one name are two instances, each materialized as its
        // own). A descriptor (no `provider`) or an `enabled: false` instance is
        // not desired — if we materialized it before, it is torn down below.
        const resolveName = connectorNameResolver(ctx);
        // [ADR-0150 D9, #31699] Two packages' instances of one name live side
        // by side only where the package-scoped registry can judge them (the
        // install door admits a second holder of a name only from another
        // namespace). A composition with no registry to ask keeps one instance
        // per name, as before the narrowing: red line 1, never loosened where
        // it cannot be judged.
        let judgedByPackage = false;
        try {
            judgedByPackage = packageScopedRegistryOf(ctx.getService<{ registry?: unknown }>('objectql')?.registry) !== undefined;
        } catch { /* no ObjectQL: nothing to judge by */ }
        const desired = new Map<string, {
            entry: DeclaredConnectorItem & { name: string; provider: string };
            packageId: string | null;
            signature: string;
        }>();
        for (const raw of declared) {
            const entry = raw as DeclaredConnectorItem;
            if (typeof entry?.name !== 'string' || entry.name.length === 0) continue;
            if (typeof entry.provider !== 'string' || entry.provider.length === 0) continue;
            const bound = entry as DeclaredConnectorItem & { name: string; provider: string };
            if (bound.enabled === false) continue;
            // [#28713] Held until every plugin has started ({@link holdStoredEntries}).
            if (this.holdStoredEntries && storedEntry(bound)) {
                this.storedEntriesHeld = true;
                continue;
            }
            // [ADR-0150 D3, #31699 PR 3] An entry with no package of its own,
            // under a name two packages hold, is no instance anyone can address:
            // refused, naming every candidate, and never materialized as one of
            // them ({@link connectorInstanceRefusal}). Each package's own entry
            // is its own instance, materialized beside the other's.
            const refusal = connectorInstanceRefusal(resolveName, bound);
            if (refusal !== undefined) {
                fail(`[Automation] connector instance '${bound.name}' is not materialized: ${refusal.message}`, undefined, storedEntry(bound));
                continue;
            }
            const packageId = connectorInstancePackage(resolveName, bound);
            const key = connectorInstanceKey(bound.name, packageId);
            if (desired.has(key)) {
                fail(
                    `[Automation] duplicate declarative connector instance name '${bound.name}'`
                        + `${packageId === null ? '' : ` in package '${packageId}'`} — connector names must be unique `
                        + '(ADR-0097), within a package (ADR-0150 D4).',
                    undefined,
                    storedEntry(bound),
                );
                continue;
            }
            if (!judgedByPackage && [...desired.values()].some((d) => d.entry.name === bound.name)) {
                fail(
                    `[Automation] duplicate declarative connector instance name '${bound.name}' — connector names must be `
                        + 'unique (ADR-0097); two packages may each declare one only where the package-scoped registry '
                        + 'tells their instances apart (ADR-0150 D9), and this composition serves none.',
                    undefined,
                    storedEntry(bound),
                );
                continue;
            }
            // [#31699] The instance package joins the signature: an entry whose
            // package moves (an unstamped entry's durable holder changing) is
            // registered again under the new one, never left under the old.
            desired.set(key, {
                entry: bound,
                packageId,
                signature: `${connectorInstanceSignature(bound)}|package:${packageId ?? ''}`,
            });
        }

        // [#27237] Where each instance's `credentialRef` resolves from joins its
        // signature — `env`, `object:<revision>`, `vault`, `missing` — so a
        // credential write re-materializes exactly the instances naming it. One
        // read of the store's bookkeeping per run, never a value; skipped when
        // nothing declared names a reference. Under a walled tenancy posture
        // the chain has no stored arm (S1 on #27230); a posture that cannot be
        // read is not one that is absent, so the rows count as unreadable then.
        let chain: ConnectorCredentialChain = { vault: this.options.credentialResolver };
        let credentialRows: Map<string, ConnectorCredentialRecord> | undefined = new Map();
        if ([...desired.values()].some((d) => credentialRefsOf(d.entry.auth).length > 0)) {
            try {
                chain = await this.connectorCredentialChain(ctx);
                if (chain.store) credentialRows = await chain.store.list();
            } catch (err) {
                chain = { store: this.connectorCredentialStoreOrNone(), vault: this.options.credentialResolver };
                credentialRows = undefined;
                ctx.logger.warn(
                    '[Automation] the connector credential store, or the tenancy posture that decides whether it is read, '
                        + 'could not be read — an instance whose credential it would supply keeps what it has and retries.',
                    describeThrownForLog(err),
                );
            }
        }
        this.warnUnlistedEnvCredentials(ctx, [...desired.values()].map((d) => d.entry));
        const credentialSources = new Map<string, string>();
        for (const d of desired.values()) {
            for (const ref of credentialRefsOf(d.entry.auth)) {
                const fingerprint = connectorCredentialFingerprint(chain, ref, credentialRows);
                credentialSources.set(ref, fingerprint);
                d.signature += `|credential:${fingerprint}`;
            }
        }
        // ADR-0143 D4 — whether an `authorization_code` instance has a working
        // connection joins its signature, so the first connect materializes it
        // and the last revoke or refused grant holds it again. A connect,
        // revoke or refusal in one organization while another stays connected
        // re-materializes nothing (the handle reads the row per dispatch, and
        // the other organizations keep their cached tokens), and neither does
        // a refresh that rotates the token.
        const connectionStates = new Map<string, ConnectionStateOfInstance>();
        for (const [key, d] of desired) {
            const name = d.entry.name;
            const auth = d.entry.auth;
            if (auth?.type !== 'oauth2' || auth.grant !== 'authorization_code') continue;
            let state: ConnectionStateOfInstance;
            try {
                // [#31699] An organization whose read is refused has no connection to materialize with.
                const rows = (await this.connectorConnectionStoreOrNone().listFor(name, d.packageId))
                    .filter((r) => r.conflict === undefined);
                const reconnectRequired = rows.filter((r) => r.status === 'reconnect_required').map((r) => r.organizationId).sort();
                const discovery = discoveryOrganizationOf(rows);
                const discoveryConnectedAt = rows.find((r) => r.organizationId === discovery)?.connectedAt;
                const reconnectRequiredReason = rows.find((r) => r.organizationId === reconnectRequired[0])?.statusReason;
                state = {
                    kind: 'read',
                    connected: rows.filter((r) => r.status === 'connected').map((r) => r.organizationId).sort(),
                    reconnectRequired,
                    ...(discovery === undefined ? {} : { discovery }),
                    ...(discoveryConnectedAt === undefined ? {} : { discoveryConnectedAt }),
                    ...(reconnectRequiredReason === undefined ? {} : { reconnectRequiredReason }),
                };
            } catch (err) {
                state = { kind: 'unreadable' };
                ctx.logger.warn(
                    `[Automation] the connections of connector instance '${name}'${inPackage(d.packageId)} could not be read; it retries.`,
                    describeThrownForLog(err),
                );
            }
            connectionStates.set(key, state);
            d.signature += state.kind === 'unreadable'
                ? '|connections:unreadable'
                : state.connected.length > 0
                    // An `mcp` instance lists its tools as the discovery
                    // organization (ruled B on #26702): when that changes (its
                    // connection is revoked, refused or connected again), the
                    // instance materializes again and lists as the next one.
                    ? d.entry.provider === 'mcp' ? `|connections:connected:discovery:${state.discovery ?? ''}` : '|connections:connected'
                    // Held: which reason it is held with moves with the refused organizations.
                    : `|connections:none:${state.reconnectRequired.join(',')}`;
        }
        // A refusal of a value the door does not hold stands until an upstream
        // accepts the reference — or the reference stops resolving from the
        // source that was refused (`env` / `vault` are fingerprints as well).
        for (const [ref, refusal] of [...this.credentialRefusals]) {
            const fingerprint = credentialSources.get(ref);
            if (fingerprint !== 'unreadable' && fingerprint !== refusal.source) this.credentialRefusals.delete(ref);
        }

        // 1. Remove connectors we previously materialized that are no longer
        //    desired (deleted from the stack, or newly `enabled: false`).
        for (const [key, tracked] of [...this.materializedConnectors]) {
            if (desired.has(key)) continue;
            await this.dematerializeConnector(engine, { key, name: tracked.name, packageId: tracked.packageId }, tracked, ctx);
        }
        // Degraded instances (#3017) whose entry vanished / was disabled are
        // dropped too: unregister the husk (idempotent — a kept-serving old
        // connector was already torn down above) and forget the retry.
        for (const [key, degraded] of [...this.degradedInstances]) {
            if (desired.has(key)) continue;
            this.degradedInstances.delete(key);
            // [#31699 PR 3] The instance itself: another package's of the name stays.
            try { engine.unregisterConnector(degraded.name, degraded.packageId); } catch { /* ignore */ }
            ctx.logger.info(`[Automation] dropped degraded connector instance '${degraded.name}'${inPackage(degraded.packageId)} (no longer declared)`);
        }
        for (const key of [...this.credentialRefusalAttempts.keys()]) {
            if (!desired.has(key)) this.credentialRefusalAttempts.delete(key);
        }

        // 2. Add new instances and re-materialize changed ones (signature diff).
        let changed = 0;
        for (const [key, { entry, packageId, signature }] of desired) {
            const name = entry.name;
            const instance = { key, name, packageId };
            const existing = this.materializedConnectors.get(key);
            if (existing && existing.signature === signature) {
                // Unchanged — leave the live connector as-is. If a retry was
                // pending for a *changed* config that has since been reverted,
                // the live connector is already the desired one: cancel it.
                if (this.degradedInstances.delete(key)) {
                    ctx.logger.info(
                        `[Automation] connector instance '${name}'${inPackage(packageId)} reverted to its live configuration; pending retry cancelled`,
                    );
                }
                continue;
            }

            // [#27237] Held: its upstream refused this very stored value. The
            // next attempt is the next change of the credential or the entry,
            // or a restart.
            const held = this.degradedInstances.get(key);
            if (held?.held && held.signature === signature) continue;

            const provider = entry.provider;
            const notHost = nonHostDeclaringPackageOf(entry, declaringReaders);
            const stored = notHost?.why === 'stored';

            // §4 conflict: the name is held by a plugin-registered connector (not
            // one of ours). Never silently replace across origins.
            if (!existing && engine.getConnectorOrigin(name) === 'plugin') {
                fail(
                    `[Automation] connector name conflict: declarative provider-bound instance '${name}' collides with a ` +
                        `plugin-registered connector of the same name — there is no silent precedence (ADR-0097 §4). Rename one.`,
                    undefined,
                    stored,
                );
                continue;
            }

            const factory = engine.getConnectorProvider(provider);
            if (!factory) {
                fail(
                    `[Automation] ${providerNotRegisteredReason(name, provider, engine.getRegisteredConnectorProviders())}`,
                    undefined,
                    stored,
                );
                continue;
            }

            // ADR-0143 D4 — a grant-bearing instance (`oauth2`,
            // `app-credential`) is served only through a provider that asks
            // its credential handle, and an `oauth2` one only with the
            // endpoints the handle sends a token request to.
            const grantRefusal = entry.auth?.type === 'app-credential'
                ? engine.providerAppliesCredentialHandle(provider)
                    ? undefined
                    : credentialHandleNotAppliedReason(name, provider, 'app-credential')
                : entry.auth?.type === 'oauth2'
                    ? oauth2NotServableReason(name, { ...entry, provider }, entry.auth, engine.providerAppliesCredentialHandle(provider))
                    : undefined;
            if (grantRefusal !== undefined) {
                if (existing) await this.dematerializeConnector(engine, instance, existing, ctx, 'no longer servable');
                this.grantHandles.delete(key);
                this.failDegradedConnectorInstance(engine, ctx, {
                    ...instance,
                    entry,
                    provider,
                    signature,
                    hasLive: false,
                    reason: grantRefusal,
                    cause: undefined,
                });
                continue;
            }

            // [#27237] env → the stored row → the host's resolver
            // (`./connector-credentials.ts`). A reference no arm answers for, or a
            // stored one this deployment cannot read now, degrades THIS instance
            // and names the reference — never a failed boot: an administrator
            // installs the app first and fills the credential after (ruling A on
            // #27230; ADR-0097's amendment note).
            const ref = credentialRefOf(entry.auth);
            let credential: Extract<ConnectorCredentialResolution, { kind: 'resolved' }> | undefined;
            if (ref !== undefined) {
                let resolution: ConnectorCredentialResolution;
                try {
                    resolution = await resolveConnectorCredential(chain, ref, credentialRows);
                } catch (err) {
                    // #5575 — the host's resolver threw. It is host-supplied
                    // (`AutomationServicePluginOptions.credentialResolver` — a
                    // secrets service, or anything that validates with Zod), so
                    // what lands here is not ours to assume anything about, and its
                    // contract is unchanged: fatal at boot for the host's own
                    // entry, logged and skipped on a reload or for a stored one.
                    fail(
                        `[Automation] connector instance '${name}' (provider '${provider}'): auth resolution failed (ADR-0097 §3).`,
                        err,
                        stored,
                    );
                    continue;
                }
                if (resolution.kind !== 'resolved') {
                    await this.degradeConnectorForCredential(engine, ctx, {
                        ...instance, entry, provider, signature, existing, ref, resolution,
                    });
                    continue;
                }
                credential = resolution;
            }
            // ADR-0143 D2.3 — a scheme that verifies responses names the
            // vendor's public key beside the signing key; it resolves through
            // the same chain and degrades the instance the same way, so a
            // response is never accepted unverified for want of it.
            const vendorRef = vendorPublicKeyRefOf(entry.auth);
            let vendorPublicKey: string | undefined;
            if (vendorRef !== undefined) {
                let resolution: ConnectorCredentialResolution;
                try {
                    resolution = await resolveConnectorCredential(chain, vendorRef, credentialRows);
                } catch (err) {
                    fail(
                        `[Automation] connector instance '${name}' (provider '${provider}'): auth resolution failed (ADR-0097 §3).`,
                        err,
                        stored,
                    );
                    continue;
                }
                if (resolution.kind !== 'resolved') {
                    await this.degradeConnectorForCredential(engine, ctx, {
                        ...instance, entry, provider, signature, existing, ref: vendorRef, resolution,
                    });
                    continue;
                }
                vendorPublicKey = resolution.value;
            }
            // ADR-0143 D2.3, D4 — a `signed` instance's key is bound to the
            // signer its scheme names, here, and the provider receives only
            // the signer: the key never crosses into a provider package. A key
            // that cannot sign (or a vendor key that cannot verify) is a
            // configuration fault, like an unparseable retry policy below.
            let auth: ResolvedConnectorAuth | undefined;
            let requestSigner: ConnectorRequestSigner | undefined;
            let credentialHandle: OAuth2GrantHandle | undefined;
            // What no failure of this instance may carry: every spelling of its
            // resolved credential, and of those its handle answers per dispatch.
            const resolvedForms = credentialForms(credential?.value, basicUsernameOf(entry.auth));
            let withheldFromFailures = (): readonly string[] => resolvedForms;
            // The handle the provider is given while it materializes an `mcp`
            // `authorization_code` instance: see `askingDuringMaterializationAs`.
            let materializingHandle: ReturnType<typeof askingDuringMaterializationAs> | undefined;
            // Its connection, when the provider lists in its name: a refusal of that token is the connection's.
            let discoveryConnection: { organizationId: string; connectedAt?: string } | undefined;
            if (entry.auth?.type === 'signed') {
                try {
                    requestSigner = createConnectorRequestSigner(name, entry.auth, {
                        key: credential?.value ?? '',
                        ...(vendorPublicKey === undefined ? {} : { vendorPublicKey }),
                    });
                } catch (err) {
                    fail(
                        `[Automation] connector instance '${name}' (provider '${provider}'): a key it names cannot sign or ` +
                            `verify (ADR-0143 D2.3).`,
                        err,
                        stored,
                    );
                    continue;
                }
            } else if (entry.auth?.type === 'oauth2') {
                // ADR-0143 D4 — an `authorization_code` instance with no
                // working connection in any organization is not an authoring
                // fault and never fails a boot: it is held degraded, "not
                // connected" or "reconnect required", until a connect.
                if (entry.auth.grant === 'authorization_code') {
                    const state = connectionStates.get(key);
                    if (state?.kind === 'unreadable') {
                        this.degradeConnectorInstance(engine, ctx, {
                            ...instance,
                            entry,
                            provider,
                            signature,
                            hasLive: existing !== undefined,
                            reason: `the connections of connector instance '${name}' could not be read; it retries on its own`,
                            cause: undefined,
                        });
                        continue;
                    }
                    if (state === undefined || state.connected.length === 0) {
                        await this.holdConnectorUntilConnected(engine, ctx, {
                            ...instance,
                            entry,
                            provider,
                            signature,
                            existing,
                            reason: state && state.reconnectRequired.length > 0
                                ? state.reconnectRequiredReason ?? reconnectRequiredReason(name, state.reconnectRequired[0])
                                : notConnectedReason(name),
                        });
                        continue;
                    }
                }
                ({ handle: credentialHandle, forms: withheldFromFailures } = rememberingAnswered(
                    this.createGrantHandle(ctx, name, packageId, entry, entry.auth, credential?.value),
                    resolvedForms,
                ));
                const state = entry.auth.grant === 'authorization_code' && provider === 'mcp' ? connectionStates.get(key) : undefined;
                if (state?.kind === 'read' && state.discovery !== undefined) {
                    materializingHandle = askingDuringMaterializationAs(credentialHandle, state.discovery);
                    discoveryConnection = {
                        organizationId: state.discovery,
                        ...(state.discoveryConnectedAt === undefined ? {} : { connectedAt: state.discoveryConnectedAt }),
                    };
                }
            } else if (entry.auth?.type === 'app-credential') {
                // ADR-0143 D2.2 — the vendor exchange the closed `vendor` names,
                // run from the app secret its `credentialRef` resolved to; the
                // token lives in the handle's memory only (D3).
                ({ handle: credentialHandle, forms: withheldFromFailures } = rememberingAnswered(createAppCredentialHandle({
                    connector: name,
                    vendor: entry.auth.vendor,
                    appId: entry.auth.appId,
                    appSecret: credential?.value ?? '',
                    ...(typeof entry.requestTimeoutMs === 'number' ? { timeoutMs: entry.requestTimeoutMs } : {}),
                    ...this.connectorAuthTransport(),
                }), resolvedForms));
            } else {
                auth = resolveInstanceAuth(entry.auth, credential?.value);
            }

            // The registry hands back RAW authored values (see
            // `DeclaredConnectorItem`), so the schema's defaults are applied
            // HERE — `ConnectorProviderContext.retryConfig` is documented as
            // resolved, and a factory reading `maxAttempts` must not have to
            // know what the default was. An entry that cannot parse fails the
            // same named way an unresolvable credential does, rather than
            // materializing a connector whose declared policy silently does
            // nothing — the exact failure this key's implementation removes.
            let retryConfig: ConnectorProviderContext['retryConfig'];
            if (entry.retryConfig !== undefined) {
                const parsed = RetryConfigSchema.safeParse(entry.retryConfig);
                if (!parsed.success) {
                    fail(
                        `[Automation] connector instance '${name}' (provider '${provider}'): retryConfig is not a valid ` +
                            `connector retry policy (integration/connector.zod.ts RetryConfigSchema).`,
                        parsed.error,
                        stored,
                    );
                    continue;
                }
                retryConfig = parsed.data;
            }

            const providerCtx: ConnectorProviderContext = {
                name,
                label: entry.label ?? name,
                description: entry.description,
                icon: entry.icon,
                type: typeof entry.type === 'string' ? entry.type : 'api',
                providerConfig: entry.providerConfig ?? {},
                auth,
                ...(requestSigner === undefined ? {} : { requestSigner }),
                // ADR-0143 D4 — the per-dispatch credential of an `oauth2`
                // instance; `auth` is then `undefined`.
                ...(credentialHandle === undefined ? {} : { credentialHandle: materializingHandle?.handle ?? credentialHandle }),
                // ADR-0049 · #18975 — the declared resilience policy reaches the
                // factory. The built-in HTTP providers hand it to
                // `connectorFetchOptions()` → `resilientFetch()`; a custom
                // provider doing its own I/O reads it here.
                retryConfig,
                requestTimeoutMs: entry.requestTimeoutMs,
                // #3016 — lets a factory dereference relative file refs (e.g.
                // openapi's `providerConfig.spec: './billing-openapi.json'`),
                // confined to the stack/package root. [#28534] An entry that is
                // not the host's own (an INSTALLED package's, or one whose stamp
                // no registration answers for) is handed refusals instead: such
                // a package has no root here, and the host's is not its own.
                // [#28594] So is a definition stored in this environment.
                loadPackageFile: notHost === undefined
                    ? createPackageFileLoader(this.options.packageRoot)
                    : createInstalledPackageRefRefusal(name, notHost, 'reads'),
                // #22434 — the same root as a location (e.g. a launched
                // process's working directory), under the same confinement.
                resolvePackagePath: notHost === undefined
                    ? createPackagePathResolver(this.options.packageRoot)
                    : createInstalledPackageRefRefusal(name, notHost, 'paths'),
            };

            let materialization;
            try {
                try {
                    materialization = await factory(providerCtx);
                } finally {
                    materializingHandle?.settle();
                }
                // ADR-0143 D2.3 / ADR-0049 — a `signed` instance is served only
                // by a provider that says it signs every request. One that does
                // not (it predates the member, or its upstream never signs, as
                // MCP's does not) is a configuration fault, handled below like
                // any factory's refusal — after its connection is let go.
                if (requestSigner && entry.auth?.type === 'signed' && materialization.requestSignerApplied !== true) {
                    try { await materialization.close?.(); } catch { /* best-effort */ }
                    throw new Error(requestSignerNotAppliedReason(name, provider, entry.auth));
                }
            } catch (err) {
                // #3017 — an *operational* fault (upstream unreachable) degrades
                // the one instance instead of failing the run, in BOTH modes;
                // only configuration faults keep the fail-loud contract below.
                // [#27237] A provider's message is foreign text: an upstream that
                // echoes the credential back must not carry it into the husk's
                // reason, a log record or the thrown boot error. Nor may it
                // carry what the connector metadata read withholds from the
                // stored entry (./connector-read-withheld-text.ts), judged
                // first, on the provider's own text: every reader below takes
                // `thrown`, never `err`.
                const thrown = withoutCredentialThrown(
                    rewrittenThrown(err, connectorReadWithheldText(entry)),
                    withheldFromFailures(),
                );
                // ADR-0143 D4 — the upstream refused the token borrowed from the
                // discovery organization's connection while the instance listed
                // its tools: that connection's grant, not the client secret the
                // instance's `credentialRef` names, so the connection is marked
                // and the secret left alone (#26702).
                if (isConnectorCredentialRejected(thrown) && discoveryConnection !== undefined) {
                    await this.holdConnectorForRefusedConnection(engine, ctx, {
                        ...instance,
                        entry,
                        provider,
                        signature,
                        hasLive: existing !== undefined,
                        connection: discoveryConnection,
                        status: typeof (thrown as { status?: unknown }).status === 'number' ? (thrown as { status: number }).status : 403,
                        cause: thrown,
                    });
                    continue;
                }
                // [#27237] The upstream refused the credential (ruling on
                // #27237, comment 6470087293): degrade the instance and mark a
                // stored credential `rejected` — never a failed boot, never a
                // retry loop against the same value.
                if (isConnectorCredentialRejected(thrown)) {
                    await this.holdConnectorForRejectedCredential(engine, ctx, {
                        ...instance,
                        entry,
                        provider,
                        signature,
                        ref,
                        live: existing,
                        takeDown: false,
                        credential,
                        reason: (thrown as Error).message,
                        cause: thrown,
                    });
                    continue;
                }
                // [#27401] The upstream serves a definition that differs from
                // the instance's pin (ruling on #27401, comment 6545635244):
                // degraded with a wording of its own, on the same backoff as an
                // outage — the server can restore the pinned definition where
                // this process cannot see it, and an edited pin re-materializes
                // the instance at once.
                if (isConnectorUpstreamChanged(thrown)) {
                    this.degradeConnectorInstance(engine, ctx, {
                        ...instance,
                        entry,
                        provider,
                        signature,
                        hasLive: existing !== undefined,
                        reason: (thrown as Error).message,
                        cause: thrown,
                        fault: 'changed',
                    });
                    continue;
                }
                if (isConnectorUpstreamUnavailable(thrown)) {
                    this.degradeConnectorInstance(engine, ctx, {
                        ...instance,
                        entry,
                        provider,
                        signature,
                        hasLive: existing !== undefined,
                        // #5636 — `reason` and `cause` are the SAME failure rendered
                        // for two audiences, and both are needed. `reason` is the
                        // husk's operator-facing text: it becomes `degradedReason`
                        // in `GET /connectors` and the `connector_action` refusal,
                        // where the provider's own wording (newlines included) is
                        // read by a human, not a line-oriented parser. `cause` is
                        // the thrown value itself, so the LOG record can render it
                        // as structured `meta` instead of interpolating it into a
                        // message. Passing only the flattened string here is what
                        // forced the interpolation this issue removes.
                        reason: (thrown as Error).message,
                        cause: thrown,
                    });
                    continue;
                }
                // [#27992] A configuration fault met by an instance that is
                // degraded — its backoff retry, or a reload — ends the retry:
                // ADR-0097 does not retry a configuration fault.
                if (!opts.fatal && this.degradedInstances.has(key)) {
                    this.failDegradedConnectorInstance(engine, ctx, {
                        ...instance,
                        entry,
                        provider,
                        signature,
                        hasLive: existing !== undefined,
                        reason: thrownMessageText(thrown),
                        cause: thrown,
                    });
                    continue;
                }
                // #5575 — a provider factory is third-party code ADR-0097 invites
                // people to write, and the first one that validates its
                // `providerConfig` with Zod throws a message whose first line is
                // `[`. The cause goes to `meta` on the soft path, and is appended
                // to the thrown message on the fatal one. [#28594] A stored
                // entry's (its refused package ref among them) is soft at boot.
                fail(
                    `[Automation] failed to materialize connector instance '${name}' via provider '${provider}' (ADR-0097).`,
                    thrown,
                    stored,
                );
                continue;
            }

            // The new bundle is ready. Only NOW tear down the previous connection
            // (on a change), so a failed re-materialization above left the old
            // connector serving untouched.
            if (existing?.close) {
                try { await existing.close(); } catch { /* best-effort */ }
            }

            // The declared name is authoritative: register under it regardless of
            // what the factory named its def, so discovery, dispatch, and the
            // conflict rule all agree with the metadata the author wrote.
            const def = { ...materialization.def, name };
            const tracked = { name, packageId, signature, provider, close: materialization.close };
            // [#27237] A credentialed instance's calls are watched for the
            // upstream's 401 / 403 (rest and openapi answer them as a result),
            // and — unless the provider proved the credential while
            // materializing — for the first one it accepts.
            const proven = materialization.credentialVerified === true;
            // ADR-0143 D4 — an `oauth2` instance's upstream `401` refuses the
            // access token the handle answered, never the client secret its
            // `credentialRef` names, so its calls are not watched for it: the
            // provider refreshes once and retries (`callWithBorrowedCredential`).
            // ADR-0143 D4 — a vendor that refuses an early-invalidated token
            // inside an ordinary answer (WeCom) gets the refresh-once rule on
            // that answer too; the provider's own covers a `401`.
            const handlers = credential && ref !== undefined && credentialHandle === undefined
                ? this.watchForCredentialRejection(engine, ctx, {
                    ...instance, entry, provider, signature, ref, credential, tracked, proven,
                }, materialization.handlers)
                : credentialHandle && entry.auth?.type === 'app-credential'
                    ? retryOnVendorTokenRefusal(name, entry.auth.vendor, credentialHandle, materialization.handlers)
                    : materialization.handlers;
            // A call's failure text is the provider's too: what the connector
            // metadata read withholds from the entry, and the credential the
            // instance was materialized with, never reach a run's step error
            // or a log record through it.
            engine.registerConnector(
                def,
                withFailureTextRewritten(
                    handlers,
                    connectorReadWithheldText(entry),
                    withheldFromFailures,
                ),
                'declarative',
                { packageId },
            );
            this.materializedConnectors.set(key, tracked);
            if (credentialHandle) this.grantHandles.set(key, credentialHandle);
            else this.grantHandles.delete(key);
            // Success clears any pending degraded retry — including replacing a
            // registered husk (registerConnector above overwrote it).
            const recovered = this.degradedInstances.delete(key);
            changed++;
            ctx.logger.info(
                `[Automation] ${recovered ? 'recovered' : existing ? 're-materialized' : 'materialized'} ` +
                    `connector instance '${name}'${inPackage(packageId)} via provider '${provider}' (${def.actions?.length ?? 0} action(s))`,
            );
            // [#27237] Only a provider that proved the credential while
            // materializing (`credentialVerified` — mcp's handshake) says the
            // upstream accepted it. rest and openapi first send it on a call,
            // where a `2xx` only stamps a `set` row's time; neither that nor a
            // materialization alone turns a `rejected` row back to `set`.
            if (credential && ref !== undefined && proven && credentialHandle === undefined) {
                await this.recordCredentialProven(ctx, instance, ref, credential);
            }
        }

        if (changed > 0) {
            ctx.logger.info(
                `[Automation] materialized ${changed} provider-bound connector instance(s) (ADR-0097)`,
            );
        }

        // #3017 — instances still degraded after this run retry on a backoff.
        this.scheduleDeclarativeRetry(ctx);
    }

    /**
     * Track one instance as degraded (#3017) and make the failure honest:
     * unless a previously-materialized connector still holds the name (a
     * changed-config re-materialize failure — the old connector keeps serving,
     * same guarantee as every other reload failure), register an action-less
     * husk so `GET /connectors` shows the instance with `state: 'degraded'`
     * and a `connector_action` dispatch fails with the reason, rather than the
     * instance silently missing. A config edit (signature change) resets the
     * backoff — it is a different upstream/config now.
     *
     * #5636 — both log records here report a FOREIGN failure, so neither may
     * interpolate it into its message; the cause travels in the logger's `meta`
     * instead. See ./thrown-cause-diagnostics.ts for the mechanism, and note
     * that this path's `warn` reaches a downstream #5575's `error` seams do not:
     * a cold-boot degrade (`materializeDeclaredConnectors(ctx, { fatal: true })`
     * degrades rather than throwing when the upstream is unreachable) happens
     * inside `serve`'s boot-quiet window, which wraps `process.stdout.write`
     * only — so a `warn` there is buffered by `BootLogCapture`, which keeps a
     * physical line ONLY when `classifyBootLogLine` finds a level head on it.
     * Measured on a 13-line interpolated ZodError dump: 1 line retained (the
     * head line, ending at Zod's `[`) and 12 dropped outright. That is cloud#971
     * in its original form, not merely a hard-to-parse record.
     *
     * #5660 — there is a THIRD record on this path, and it is the one that fires
     * first and on the default branch: `registerDegradedConnector`'s own `warn`,
     * inside the engine, on the `try` above SUCCEEDING. It carried the same
     * interpolated `reason`; the fix lives in `engine.ts` and is why `info.cause`
     * is now forwarded into that call as well.
     */
    private degradeConnectorInstance(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            hasLive: boolean;
            /**
             * Operator-facing text for the husk (`degradedReason`) — the
             * provider's own message, kept verbatim for human readers.
             */
            reason: string;
            /**
             * The thrown value, for the structured `meta` of every record on
             * this path — the two here (#5636) and the engine's own degrade
             * registration `warn` (#5660), which this hands it to.
             */
            cause: unknown;
            /**
             * [#27401] Which backoff-retried fault degraded the instance, for
             * the wording of the record below: `unavailable` (the default,
             * #3017) or `changed` — the upstream serves a definition that
             * differs from the instance's pin (`CONNECTOR_UPSTREAM_CHANGED`).
             * The retry is the same for both.
             */
            fault?: 'unavailable' | 'changed';
        },
    ): void {
        const prior = this.degradedInstances.get(info.key);
        const attempts = prior && prior.signature === info.signature ? prior.attempts + 1 : 1;
        this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId, attempts, signature: info.signature, reason: info.reason });

        if (!info.hasLive) {
            try {
                // #5660 — `cause` is passed too, for the engine's OWN record.
                // That `warn` fires on the success path of this call (every
                // first degrade), before either record below, and it used to
                // interpolate `reason` into its message; the engine now renders
                // the thrown value as `meta`. `reason` still travels separately
                // because it is what the husk STORES (`degradedReason`).
                engine.registerDegradedConnector(
                    this.buildDegradedHuskDef(info.name, info.entry),
                    info.reason,
                    'declarative',
                    info.cause,
                    undefined,
                    { packageId: info.packageId },
                );
            } catch (err) {
                // Can't even register the husk (e.g. the entry's def no longer
                // parses) — the retry bookkeeping above still drives recovery.
                //
                // #5636 — the catch comment names the expected failure as a parse
                // rejection, i.e. exactly the multi-line `ZodError.message` this
                // must not interpolate. `warn`'s SECOND argument is `meta` (the
                // `Logger` contract has no `Error` slot below `error`), so the
                // cause goes there.
                ctx.logger.warn(
                    `[Automation] could not register degraded husk for '${info.name}' — the instance stays absent from the ` +
                        `connector registry until a retry succeeds.`,
                    describeThrownForLog(err),
                );
            }
        }
        // Third argument, per `error(message, error?, meta?)` — NOT the second,
        // which would ship the thrown value's stack on every retry (#5575).
        const changed = info.fault === 'changed';
        ctx.logger.error(
            `[Automation] connector instance '${info.name}'${inPackage(info.packageId)} (provider '${info.provider}') ` +
                (changed
                    ? 'serves a tool definition that differs from its toolsSnapshot — '
                    : 'upstream unavailable — ') +
                (info.hasLive
                    ? 'the previously-materialized connector keeps serving'
                    : 'instance registered degraded (no actions)') +
                `; ${changed ? 're-checking' : 'retrying'} with backoff, attempt ${attempts}.`,
            undefined,
            // No thrown value (the connection store could not be read): the
            // reason rides `meta`, never `describeThrownForLog(undefined)`.
            info.cause === undefined ? { reason: info.reason } : describeThrownForLog(info.cause),
        );
    }

    /**
     * [#27992] End the retry of a degraded instance whose provider now answers
     * with a configuration fault (an `include` naming what the upstream does
     * not offer): ADR-0097 does not retry a configuration fault, and the
     * "could not reach" reason the husk carried is no longer true. The
     * instance is held — neither the retry timer nor an unchanged reload
     * re-attempts it; a change of its declaration or a restart does, as for a
     * refused credential — and its husk (unless a previously-materialized
     * connector keeps serving) now carries the configuration reason.
     */
    private failDegradedConnectorInstance(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            hasLive: boolean;
            reason: string;
            cause: unknown;
        },
    ): void {
        this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId, attempts: 1, signature: info.signature, reason: info.reason, held: true });
        if (!info.hasLive) {
            try {
                // [#28016] Held: the husk says so, and a dispatch names the edit.
                engine.registerDegradedConnector(
                    this.buildDegradedHuskDef(info.name, info.entry),
                    info.reason,
                    'declarative',
                    info.cause,
                    { kind: 'declaration' },
                    { packageId: info.packageId },
                );
            } catch (err) {
                ctx.logger.warn(
                    `[Automation] could not register degraded husk for '${info.name}' — the instance stays absent from the ` +
                        'connector registry until its declaration changes.',
                    describeThrownForLog(err),
                );
            }
        }
        // #5575 — the provider's message rides `meta`, never the message. A
        // platform refusal (an `oauth2` instance this server cannot serve) has
        // no thrown value: its reason rides `meta` instead, so the record never
        // renders `describeThrownForLog(undefined)`, the string "undefined".
        ctx.logger.error(
            `[Automation] failed to materialize connector instance '${info.name}'${inPackage(info.packageId)} via provider '${info.provider}' (ADR-0097): ` +
                'a configuration fault, so the instance is no longer retried. ' +
                (info.hasLive ? 'The previously-materialized connector keeps serving. ' : '') +
                'Fix its declaration; an edit or a restart re-attempts it.',
            undefined,
            info.cause === undefined ? { reason: info.reason } : describeThrownForLog(info.cause),
        );
    }

    /**
     * [#27237] The `credentialRef` chain this plugin resolves through: env →
     * the store → the host's resolver. Under a walled tenancy posture
     * (`group` / `isolated`) the store is left out — S1 on #27230: a stored
     * connector credential is environment-level, and an environment several
     * organizations share is not supported by the store — so a reference
     * resolves from the environment or the host's resolver only. Throws when
     * the posture cannot be read.
     */
    private async connectorCredentialChain(ctx: PluginContext): Promise<ConnectorCredentialChain> {
        const vault = this.options.credentialResolver;
        const posture = await this.readTenancyPosture(ctx);
        if (posture !== undefined && postureEnforcesWall(posture)) return { vault };
        return { store: this.connectorCredentialStoreOrNone(), vault };
    }

    /**
     * Tell the operator, in the server log, what a connector would read from the
     * environment and does not, because the variable is set and not on
     * `OS_CONNECTOR_ENV_CREDENTIALS`: the connector, the name, and the line to
     * write. Said once per name, at the first reconcile that meets it, so at boot
     * for a connector the boot serves; also when a stored value answers for the
     * name, since that is another value than the variable's.
     */
    private warnUnlistedEnvCredentials(ctx: PluginContext, entries: readonly DeclaredConnectorItem[]): void {
        const users = new Map<string, Set<string>>();
        for (const entry of entries) {
            const { name } = entry;
            if (name === undefined) continue;
            for (const ref of credentialRefsOf(entry.auth)) users.set(ref, (users.get(ref) ?? new Set<string>()).add(name));
        }
        const list = readConnectorEnvCredentialList();
        const uses = [...users].map(([ref, connectors]) => ({ ref, connectors: [...connectors] }));
        const unlisted = unlistedConnectorEnvCredentials(uses);
        for (const use of unlisted) {
            if (this.unlistedEnvCredentialsSaid.has(use.ref)) continue;
            this.unlistedEnvCredentialsSaid.add(use.ref);
            ctx.logger.warn(`[Automation] ${unlistedConnectorEnvCredentialMessage(use, list, unlisted)}`);
        }
    }

    /** [#27237] The store, or one with no data engine — which stores nothing and reads every row as absent. */
    private connectorCredentialStoreOrNone(): ConnectorCredentialStore {
        return this.connectorCredentialStore ?? new ConnectorCredentialStore(() => undefined);
    }

    /** ADR-0143 D3 — the connection store, or one over no engine (every read empty). */
    private connectorConnectionStoreOrNone(): ConnectorConnectionStore {
        return this.connectorConnectionStore ?? new ConnectorConnectionStore(() => undefined);
    }

    /** The cluster service, when the deployment composes one; resolved at use. */
    private clusterService(ctx: PluginContext): IClusterService | undefined {
        try {
            return ctx.getService<IClusterService>('cluster');
        } catch {
            return undefined;
        }
    }

    /** The host's `connectorAuthFetch`, as the authorization requests take it; empty when it gave none. */
    private connectorAuthTransport(): { fetch?: typeof fetch } {
        const transport = this.options.connectorAuthFetch;
        return transport === undefined ? {} : { fetch: transport };
    }

    /**
     * ADR-0143 D4 — the credential handle a materializing `oauth2` instance's
     * provider is handed. Its refreshes run under the cluster lock when there
     * is one; a refused grant re-judges the instance on the reconcile queue.
     */
    private createGrantHandle(
        ctx: PluginContext,
        name: string,
        packageId: string | null,
        entry: DeclaredConnectorItem,
        auth: OAuth2InstanceAuth,
        clientSecret: string | undefined,
    ): OAuth2GrantHandle {
        // `oauth2NotServableReason` passed: both are declared, or each
        // connection keeps the client the MCP authorization flow found, or
        // the client its administrator entered (`clientSource: 'installer'`).
        return createOAuth2GrantHandle({
            connector: name,
            // [#31699 PR 3] The instance's own package, fixed: the handle is
            // the instance's, and an instance whose package moves (an unstamped
            // entry's holder replaced) is re-materialized under the new one —
            // its signature carries the package — with a handle of its own.
            // Asked on every read it could name another instance's connections
            // between a second holder's arrival and the next reconcile.
            packageId,
            config: {
                grant: auth.grant,
                ...(takesInstallerClient(auth) ? { clientSource: 'installer' as const } : {}),
                ...(auth.tokenUrl === undefined ? {} : { tokenUrl: auth.tokenUrl }),
                ...(auth.clientId === undefined ? {} : { clientId: auth.clientId }),
                ...(clientSecret === undefined ? {} : { clientSecret }),
                ...(auth.scopes === undefined ? {} : { scopes: auth.scopes }),
                ...(auth.resource === undefined ? {} : { resource: auth.resource }),
            },
            connections: this.connectorConnectionStoreOrNone(),
            lock: () => this.clusterService(ctx)?.lock,
            onGrantRefused: (_organizationId, reason) => {
                // The reason the connection stored: it names the instance, the
                // organization and the cause that happened on that refresh path.
                ctx.logger.warn(`[Automation] ${reason}.`);
                void this.materializeDeclaredConnectors(ctx, { fatal: false }).catch(() => { /* logged by the reconcile */ });
            },
            ...(typeof entry.requestTimeoutMs === 'number' ? { timeoutMs: entry.requestTimeoutMs } : {}),
            ...this.connectorAuthTransport(),
        });
    }

    /**
     * ADR-0143 D4 — the upstream refused the token an `mcp` instance borrowed
     * from its discovery organization's connection (ruled B on #26702) while
     * it listed its tools. That organization's connection is marked
     * `reconnect_required`, with the platform's sentence, and the client
     * secret the instance's `credentialRef` names is left as it is: it is not
     * what the upstream refused. The connection's change moves the
     * instance's signature, so the reconcile queued here lists as the next
     * connected organization, or holds the instance "reconnect required"
     * until a reconnect, which lists again.
     *
     * The connection is marked only while it is still the connect whose token
     * was sent (same `connected_at`); a reconnect that landed since keeps its
     * fresh grant. When the connection could not be marked, the instance is
     * degraded on the #3017 backoff instead, so the refusal is retried rather
     * than held on a key that nothing moves. A live connector keeps serving,
     * as on every failed re-materialization.
     */
    private async holdConnectorForRefusedConnection(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            hasLive: boolean;
            connection: { organizationId: string; connectedAt?: string };
            status: number;
            cause: unknown;
        },
    ): Promise<void> {
        const { name, connection } = info;
        const reason = discoveryTokenRefusedReason(name, connection.organizationId, info.status);
        let marked = false;
        try {
            const store = this.connectorConnectionStoreOrNone();
            const record = await store.read(connection.organizationId, name, info.packageId);
            if (record && record.status === 'connected' && record.connectedAt === connection.connectedAt) {
                await store.markReconnectRequired(record, reason);
                marked = true;
            }
        } catch (err) {
            ctx.logger.warn(
                `[Automation] connector instance '${name}'${inPackage(info.packageId)}: the connection of organization '${connection.organizationId}' `
                    + 'could not be marked to be reconnected; the instance retries.',
                describeThrownForLog(err),
            );
        }
        if (!marked) {
            this.degradeConnectorInstance(engine, ctx, {
                name,
                key: info.key,
                packageId: info.packageId,
                entry: info.entry,
                provider: info.provider,
                signature: info.signature,
                hasLive: info.hasLive,
                reason: `connector instance '${name}': its MCP server refused the token of organization `
                    + `'${connection.organizationId}' while it listed its tools (HTTP ${info.status}); it retries`,
                cause: info.cause,
            });
            return;
        }
        this.degradedInstances.set(info.key, { name, packageId: info.packageId, attempts: 1, signature: info.signature, reason, held: true });
        if (!info.hasLive) {
            try {
                engine.registerDegradedConnector(
                    this.buildDegradedHuskDef(name, info.entry), reason, 'declarative', info.cause, { kind: 'connection' },
                    { packageId: info.packageId },
                );
            } catch (err) {
                ctx.logger.warn(
                    `[Automation] could not register degraded husk for '${name}' — the instance stays absent from the `
                        + 'connector registry until it is reconnected.',
                    describeThrownForLog(err),
                );
            }
        }
        ctx.logger.warn(
            `[Automation] connector instance '${name}'${inPackage(info.packageId)} (provider '${info.provider}'): its MCP server refused the token of `
                + `organization '${connection.organizationId}' while it listed its tools (HTTP ${info.status}); that connection `
                + 'needs to be reconnected (ADR-0143 D4).',
        );
        void this.materializeDeclaredConnectors(ctx, { fatal: false }).catch(() => { /* logged by the reconcile */ });
    }

    /**
     * ADR-0143 D4 — hold an `authorization_code` instance with no working
     * connection degraded: "not connected" (never authorized) or "reconnect
     * required" (its grant was refused). Not an authoring fault, so it never
     * fails a boot and is never retried on the backoff; a connect changes its
     * signature, which re-attempts it. A live connector is torn down first, so
     * the registry shows the instance degraded rather than ready.
     */
    private async holdConnectorUntilConnected(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            existing: { close?: () => void | Promise<void> } | undefined;
            reason: string;
        },
    ): Promise<void> {
        if (info.existing) await this.dematerializeConnector(engine, info, info.existing, ctx, 'no working connection');
        this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId, attempts: 1, signature: info.signature, reason: info.reason, held: true });
        try {
            engine.registerDegradedConnector(
                this.buildDegradedHuskDef(info.name, info.entry),
                info.reason,
                'declarative',
                undefined,
                { kind: 'connection' },
                { packageId: info.packageId },
            );
        } catch (err) {
            ctx.logger.warn(
                `[Automation] could not register degraded husk for '${info.name}' — the instance stays absent from the ` +
                    'connector registry until it is connected.',
                describeThrownForLog(err),
            );
        }
        ctx.logger.warn(`[Automation] connector instance '${info.name}'${inPackage(info.packageId)} (provider '${info.provider}') is degraded: ${info.reason}.`);
    }

    /** ADR-0143 D5 — where begun connects wait: the cluster KV, or this process on a single node. */
    private pendingAuthorizations(ctx: PluginContext): PendingAuthorizationStore {
        const kv = this.clusterService(ctx)?.kv;
        if (kv) return kvPendingAuthorizationStore(kv);
        this.memoryPendingAuthorizations ??= memoryPendingAuthorizationStore();
        return this.memoryPendingAuthorizations;
    }

    /**
     * ADR-0143 D5 — the deployment's fixed redirect URI: the
     * `connectorOAuthRedirectUri` option, else the callback path under
     * `OS_AUTH_URL`, else under `OS_BASE_URL`; `undefined` when there is no
     * base to derive it from. ⛔ Never taken from a request. The one
     * derivation both the connection read (which then leaves `redirectUri`
     * out) and a begun connect (which then refuses `503`) answer from.
     */
    private derivedConnectorOAuthRedirectUri(): string | undefined {
        if (this.options.connectorOAuthRedirectUri) return this.options.connectorOAuthRedirectUri;
        const env = typeof process !== 'undefined' ? process.env : undefined;
        const origin = (env?.OS_AUTH_URL || env?.OS_BASE_URL || '').trim().replace(/\/+$/, '');
        return /^https?:\/\//i.test(origin) ? `${origin}/api/v1/automation/connectors/oauth/callback` : undefined;
    }

    /** ADR-0143 D5 — the deployment's fixed redirect URI, or the `503` naming how to configure one. */
    private connectorOAuthRedirectUri(): string {
        const redirectUri = this.derivedConnectorOAuthRedirectUri();
        if (redirectUri !== undefined) return redirectUri;
        throw credentialDoorRefusal(
            'This deployment has no fixed public origin for the OAuth redirect, so a connector instance cannot be connected: '
                + 'set OS_BASE_URL to the URL it is served at, or pass connectorOAuthRedirectUri to the '
                + 'automation plugin. A redirect URI is never taken from the request (ADR-0143 D5).',
            'SERVICE_UNAVAILABLE',
            503,
        );
    }

    /**
     * ADR-0143 D2.1 — the client an MCP instance's connect authorizes with,
     * or `undefined` for an instance that declares its endpoints and client.
     * The organization's connection keeps the client it was connected with,
     * reused on a reconnect while the declaration still leaves the same fields
     * to discovery; otherwise the MCP authorization flow runs, registering a
     * client when none is declared. An instance taking the installer's client
     * (`installerClient`, ADR-0143 D2.1's 2026-11-02 amendment) always runs
     * the flow with that client in place of a declared one — a reconnect may
     * bring a new client — and so never registers one. Its refusals answer the
     * door: `400` for a server that does not say what the flow needs, `503`
     * for one that did not answer.
     */
    private async mcpAuthorizationClient(
        ctx: PluginContext,
        name: string,
        entry: DeclaredConnectorItem,
        auth: Extract<OAuth2InstanceAuth, { grant: 'authorization_code' }>,
        organizationId: string,
        redirectUri: string,
        installerClient?: InstallerClient,
    ): Promise<McpAuthorizationClient | undefined> {
        const serverUrl = mcpDiscoveryServerUrl(entry, auth);
        if (serverUrl === undefined) return undefined;
        const store = this.connectorConnectionStoreOrNone();
        const packageId = connectorInstancePackage(connectorNameResolver(ctx), entry);
        const existing = installerClient ? undefined : await store.readOrRefuse(organizationId, name, packageId);
        if (existing?.hasRegisteredClient) {
            let kept: McpAuthorizationClient | undefined;
            try {
                kept = parseMcpAuthorizationClient(await store.resolveRegisteredClient(existing));
            } catch {
                kept = undefined;
            }
            if (kept && kept.registered === (auth.clientId === undefined) && (auth.clientId === undefined || kept.clientId === auth.clientId)) {
                return kept;
            }
        }
        try {
            const client = await discoverMcpAuthorization({
                connector: name,
                serverUrl,
                declared: {
                    ...(auth.authorizationUrl === undefined ? {} : { authorizationUrl: auth.authorizationUrl }),
                    ...(auth.tokenUrl === undefined ? {} : { tokenUrl: auth.tokenUrl }),
                    ...(auth.clientId === undefined ? {} : { clientId: auth.clientId }),
                    ...(installerClient ? { clientId: installerClient.clientId } : {}),
                    ...(installerClient?.clientSecret === undefined ? {} : { clientSecret: installerClient.clientSecret }),
                    ...(auth.resource === undefined ? {} : { resource: auth.resource }),
                },
                redirectUri,
                ...(auth.scopes === undefined ? {} : { scopes: auth.scopes }),
                ...(typeof entry.requestTimeoutMs === 'number' ? { timeoutMs: entry.requestTimeoutMs } : {}),
                ...this.connectorAuthTransport(),
            });
            ctx.logger.info(
                `[Automation] connector instance '${name}'${inPackage(packageId)}: the MCP authorization flow found its authorization server`
                    + `${client.registered ? ' and registered a client' : ''} for organization '${organizationId}'.`,
            );
            return client;
        } catch (err) {
            if (err instanceof McpAuthorizationRefusedError) {
                throw credentialDoorRefusal(`${err.message}. Nothing was connected.`, 'VALIDATION_ERROR', 400);
            }
            if (isConnectorUpstreamUnavailable(err)) {
                throw credentialDoorRefusal(`${(err as Error).message}. Nothing was connected; begin the connect again.`, 'SERVICE_UNAVAILABLE', 503);
            }
            throw err;
        }
    }

    /**
     * ADR-0143 D5 — the declared `authorization_code` instance a connection
     * door call names, and the caller's organization and user. An instance
     * whose declaration cannot be served is refused here on every leg. One
     * not served only because its provider is not registered, or does not ask the
     * credential handle, is answered with that reason in `providerRefusal`, for the leg to judge: a
     * connect cannot help it, but a connection stored for it can still be read
     * and revoked.
     */
    private async connectionDoorSubject(
        ctx: PluginContext,
        request: ConnectorConnectionRequest | undefined,
        /**
         * [#31699, M7] The instance's package as the pending authorization
         * recorded it: a package id, `null` for the environment's or the
         * platform's instance. Absent, the door resolves the name.
         */
        recordedPackage?: string | null,
    ): Promise<{
        name: string;
        entry: DeclaredConnectorItem;
        /** [#31699] The instance's package (`null`: the environment's or the platform's instance). */
        packageId: string | null;
        auth: Extract<OAuth2InstanceAuth, { grant: 'authorization_code' }>;
        organizationId: string;
        userId?: string;
        /** Why the provider cannot serve the instance: it is not registered (ADR-0097), or does not ask the credential handle (ADR-0143 D4). */
        providerRefusal?: string;
    }> {
        const name = request?.connector;
        if (typeof name !== 'string' || name.length === 0) {
            throw credentialDoorRefusal('A connector instance name is required.', 'VALIDATION_ERROR', 400);
        }
        const declared = await this.readDeclaredConnectorItems(ctx, { post: true });
        // [ADR-0150 D5, #31699 PR 3] The addressed door
        // (`/automation/connectors/:ns/:name/connection`) names the package
        // the domain admitted the address to: that package's instance, read
        // exactly, as a recorded package is.
        const addressed = typeof request?.package === 'string' && request.package.length > 0 ? request.package : undefined;
        const { entry, packageId } = this.connectionDoorInstance(ctx, name, declared ?? [], recordedPackage !== undefined ? recordedPackage : addressed);
        if (!entry || typeof entry.provider !== 'string' || entry.provider.length === 0) {
            throw credentialDoorRefusal(
                `No installed package declares a provider-bound connector instance '${name}'.`,
                'RESOURCE_NOT_FOUND',
                404,
            );
        }
        const auth = entry.auth;
        if (auth?.type !== 'oauth2' || auth.grant !== 'authorization_code') {
            throw credentialDoorRefusal(
                `Connector instance '${name}' does not use the oauth2 authorization_code grant, so it has no connection to `
                    + "make: only an instance an administrator authorizes keeps one (ADR-0143 D3). A 'client_credentials' "
                    + 'instance needs only the client secret its credentialRef names.',
                'VALIDATION_ERROR',
                400,
            );
        }
        // Asked of the engine as the bring-up asks it, in its order: a provider
        // no factory is registered for, then one that asks no credential handle.
        const provider = entry.provider;
        const engine = this.engine;
        const providerRefusal = engine?.getConnectorProvider(provider) === undefined
            ? providerNotRegisteredRefusal(name, provider)
            : engine.providerAppliesCredentialHandle(provider)
                ? undefined
                : credentialHandleNotAppliedReason(name, provider, 'oauth2');
        const notServable = oauth2NotServableReason(name, { ...entry, provider }, auth, true);
        // The reason ends its own sentence: the door answers it as it is.
        if (notServable !== undefined) throw credentialDoorRefusal(providerRefusal ?? notServable, 'VALIDATION_ERROR', 400);
        const organizationId = request?.context?.tenantId;
        if (typeof organizationId !== 'string' || organizationId.length === 0) {
            throw credentialDoorRefusal(
                `Connecting connector instance '${name}' needs an active organization: a connection belongs to the `
                    + 'organization that makes it (ADR-0143 Q1). Switch to the organization first.',
                'VALIDATION_ERROR',
                400,
            );
        }
        const userId = typeof request?.context?.userId === 'string' && request.context.userId.length > 0 ? request.context.userId : undefined;
        return { name, entry, packageId, auth, organizationId, userId, ...(providerRefusal === undefined ? {} : { providerRefusal }) };
    }

    /**
     * [ADR-0150 D3/D4, #31699; design review M6] Which declared instance the
     * connection door's name means, and its package. The resolver decides
     * identity; the entry always comes from the declared list, matched on name
     * and package:
     *
     * - a package the pending authorization recorded (`recordedPackage`) is
     *   read exactly, never re-resolved: an entry of that package, else none;
     * - `refused` (two packages hold the name) answers `409` naming them;
     * - `resolved` takes the entry whose instance package
     *   ({@link connectorInstancePackage}) is the resolved one (`null`: the
     *   environment's or the platform's); when no declared entry is, the rule
     *   below;
     * - `not-found`, or no registry to ask (a code-registered instance, one only
     *   a dev reload declares, a composition with no ObjectQL), serves the one
     *   declared entry of the name as before, with the package that entry
     *   carries; two declared entries are refused `409`, never picked.
     */
    private connectionDoorInstance(
        ctx: PluginContext,
        name: string,
        declared: readonly unknown[],
        recordedPackage: string | null | undefined,
    ): { entry: DeclaredConnectorItem | undefined; packageId: string | null } {
        const ofName = declared.filter((raw) => (raw as DeclaredConnectorItem | null)?.name === name) as DeclaredConnectorItem[];
        const resolve = connectorNameResolver(ctx);
        const exactly = (packageId: string | null) => ({
            entry: ofName.find((entry) => connectorInstancePackage(resolve, entry) === packageId),
            packageId,
        });
        if (recordedPackage !== undefined) return exactly(recordedPackage);
        const resolution = resolve(name, null);
        if (resolution?.status === 'refused') {
            throw credentialDoorRefusal(resolution.message, 'RESOURCE_CONFLICT', 409);
        }
        if (resolution?.status === 'resolved') {
            const held = exactly(resolution.holder.kind === 'package' ? resolution.holder.packageId : null);
            // A holder no declared entry is the instance of (an entry stamped
            // with another package than the one the name resolves to) falls to
            // the one declared entry below, with that entry's own package: the
            // package the dispatch reads the same instance's connection by.
            if (held.entry !== undefined) return held;
        }
        if (ofName.length > 1) {
            throw credentialDoorRefusal(
                `${ofName.length} declared connector instances are named '${name}', and the connection door connects one: `
                    + 'address the instance by its package.',
                'RESOURCE_CONFLICT',
                409,
            );
        }
        return { entry: ofName[0], packageId: ofName[0] ? connectorInstancePackage(resolve, ofName[0]) : null };
    }

    /** ADR-0143 D3 — a connection row (or its absence) as the door answers it. Never a token. */
    private describeConnection(name: string, organizationId: string, record: ConnectorConnectionRecord | undefined): ConnectorConnectionState {
        if (!record) return { connector: name, organizationId, status: 'not_connected' };
        return {
            connector: name,
            organizationId,
            status: record.status,
            ...(record.statusReason ? { statusReason: record.statusReason } : {}),
            ...(record.scopes ? { scopes: record.scopes } : {}),
            ...(record.expiresAt ? { expiresAt: record.expiresAt } : {}),
            ...(record.connectedAt ? { connectedAt: record.connectedAt } : {}),
            ...(record.connectedBy ? { connectedBy: record.connectedBy } : {}),
            // ADR-0143 D2.1 (2026-11-02 amendment): which client the
            // administrator entered, from the plain columns — never the secret,
            // which only the encrypted client column holds.
            ...(record.installerClientId
                ? { client: { source: 'installer' as const, clientId: record.installerClientId, hasSecret: record.installerClientHasSecret } }
                : {}),
        };
    }

    /**
     * ADR-0143 D2.1 (2026-11-02 amendment) — the read and revoke legs take no
     * client: one is entered only when a connect is begun.
     */
    private refuseClientOffLeg(name: string, request: ConnectorConnectionRequest | undefined, leg: 'read' | 'revoke'): void {
        if (request?.client === undefined) return;
        throw credentialDoorRefusal(
            `Connector instance '${name}': ${leg === 'read' ? 'reading a connection' : 'revoking a connection'} takes no OAuth `
                + 'client. A client is entered only when a connect is begun (POST /api/v1/automation/connectors/'
                + `${name}/connection). Nothing was ${leg === 'read' ? 'read' : 'revoked'}.`,
            'VALIDATION_ERROR',
            400,
        );
    }

    /**
     * ADR-0143 D2.1 (2026-11-02 amendment) — the client a begun connect
     * authorizes with when the instance declares `clientSource: 'installer'`,
     * or `undefined` for any other instance. A begin of such an instance
     * that names a client replaces the kept one; one that names none reuses
     * the client the organization's connection keeps (a reconnect: the
     * Console can never resend a secret it never reads back), and with none
     * kept is refused naming the vendor's registration step. A client offered
     * to an instance that declares its client, or leaves it to MCP dynamic
     * registration, is refused rather than ignored: no published form lets a
     * connect replace a declared client. ⛔ No refusal carries a value the
     * caller sent — only key names.
     */
    private async installerClientOfBegin(
        name: string,
        packageId: string | null,
        auth: Extract<OAuth2InstanceAuth, { grant: 'authorization_code' }>,
        request: ConnectorConnectionRequest,
        organizationId: string,
        redirectUri: string,
    ): Promise<InstallerClient | undefined> {
        const offered = request.client as unknown;
        const refuse = (message: string): Error => credentialDoorRefusal(`${message} Nothing was connected.`, 'VALIDATION_ERROR', 400);
        if (!takesInstallerClient(auth)) {
            if (offered === undefined) return undefined;
            throw refuse(
                `Connector instance '${name}' does not take its OAuth client from the installer: its definition names the client, `
                    + 'or leaves it to the MCP server\'s dynamic registration, so a connect cannot supply one. Begin the connect '
                    + 'without `clientId` and `clientSecret`.',
            );
        }
        if (offered === undefined) {
            const kept = await this.keptInstallerClient(name, packageId, organizationId);
            if (kept) return kept;
            throw refuse(
                `Connector instance '${name}' takes its OAuth client from the installer (\`clientSource: 'installer'\`), and this `
                    + 'connect names none. Register an OAuth client for this deployment with the vendor, giving it the redirect '
                    + `URI ${redirectUri}, then begin the connect again with its \`clientId\`, and its \`clientSecret\` when the `
                    + 'vendor issued one.',
            );
        }
        if (typeof offered !== 'object' || offered === null || Array.isArray(offered)) {
            throw refuse(`Connector instance '${name}': the OAuth client of a connect is an object naming \`clientId\`.`);
        }
        const fields = offered as Record<string, unknown>;
        const unknownKeys = Object.keys(fields).filter((k) => k !== 'clientId' && k !== 'clientSecret').sort();
        if (unknownKeys.length > 0) {
            throw refuse(
                `Connector instance '${name}': the OAuth client of a connect takes only \`clientId\` and \`clientSecret\`; `
                    + `unrecognised: ${unknownKeys.map((k) => `\`${k}\``).join(', ')}.`,
            );
        }
        const { clientId, clientSecret } = fields;
        if (typeof clientId !== 'string' || clientId.trim().length === 0 || clientId.length > INSTALLER_CLIENT_ID_MAX_LENGTH) {
            throw refuse(
                `Connector instance '${name}': \`clientId\` must be the client id the vendor issued, a non-empty text of at most `
                    + `${INSTALLER_CLIENT_ID_MAX_LENGTH} characters.`,
            );
        }
        if (clientSecret !== undefined && (typeof clientSecret !== 'string' || clientSecret.length === 0)) {
            throw refuse(
                `Connector instance '${name}': \`clientSecret\`, when given, must be the client secret the vendor issued, a `
                    + 'non-empty text. Omit it for a public client.',
            );
        }
        return { clientId, ...(clientSecret === undefined ? {} : { clientSecret: clientSecret as string }) };
    }

    /**
     * ADR-0143 D2.1 (2026-11-02 amendment) — the installer's client the
     * organization's connection of `name` keeps, read back whole from the
     * encrypted client column, or `undefined` when it keeps none. A store
     * that cannot read or decrypt it refuses (`503`), never "keeps none".
     */
    private async keptInstallerClient(name: string, packageId: string | null, organizationId: string): Promise<InstallerClient | undefined> {
        const store = this.connectorConnectionStoreOrNone();
        const record = await store.readOrRefuse(organizationId, name, packageId);
        if (record?.installerClientId === undefined) return undefined;
        const kept = parseKeptConnectionClient(await store.resolveRegisteredClient(record));
        if (!kept?.installer) return undefined;
        return { clientId: kept.clientId, ...(kept.clientSecret === undefined ? {} : { clientSecret: kept.clientSecret }) };
    }

    /**
     * ADR-0143 D3 — `IAutomationService.getConnectorConnection`. The answer
     * carries the deployment's `redirectUri` whatever the status, so the
     * Connect step can show it before an administrator registers a client
     * with the vendor (ADR-0143 D2.1); with no base to derive it from the key
     * is absent, never a refusal: the read still answers the status. An
     * instance its provider cannot serve is refused with that reason
     * instead of "not connected"; a connection stored for it is still
     * answered, so an administrator can see it and revoke it.
     */
    private async getConnectorConnection(ctx: PluginContext, request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        const { name, packageId, organizationId, providerRefusal } = await this.connectionDoorSubject(ctx, request);
        this.refuseClientOffLeg(name, request, 'read');
        const record = await this.connectorConnectionStoreOrNone().readOrRefuse(organizationId, name, packageId);
        if (!record && providerRefusal !== undefined) throw credentialDoorRefusal(providerRefusal, 'VALIDATION_ERROR', 400);
        const state = this.describeConnection(name, organizationId, record);
        const redirectUri = this.derivedConnectorOAuthRedirectUri();
        return redirectUri === undefined ? state : { ...state, redirectUri };
    }

    /**
     * ADR-0143 D5 — `IAutomationService.beginConnectorConnection`: a fresh
     * `state` and PKCE pair bound to the caller, kept until the callback, and
     * the authorization URL. Nothing is written to the connection record.
     */
    private async beginConnectorConnection(ctx: PluginContext, request: ConnectorConnectionRequest): Promise<ConnectorConnectionBegin> {
        const { name, entry, packageId, auth, organizationId, userId, providerRefusal } = await this.connectionDoorSubject(ctx, request);
        if (providerRefusal !== undefined) throw credentialDoorRefusal(providerRefusal, 'VALIDATION_ERROR', 400);
        if (userId === undefined) {
            throw credentialDoorRefusal(
                `Connecting connector instance '${name}' needs a signed-in user: the callback is accepted only from the user `
                    + 'who began the connect (ADR-0143 D5).',
                'VALIDATION_ERROR',
                400,
            );
        }
        const redirectUri = this.connectorOAuthRedirectUri();
        const installerClient = await this.installerClientOfBegin(name, packageId, auth, request, organizationId, redirectUri);
        const client = await this.mcpAuthorizationClient(ctx, name, entry, auth, organizationId, redirectUri, installerClient);
        const state = createAuthorizationState();
        const { verifier, challenge } = createPkcePair();
        const expiresAt = Date.now() + PENDING_AUTHORIZATION_TTL_SECONDS * 1000;
        await this.pendingAuthorizations(ctx).put(state, {
            connector: name, packageId, organizationId, userId, verifier, redirectUri, expiresAt,
            ...(client ? { client } : {}),
            ...(installerClient ? { installerClient } : {}),
        });
        ctx.logger.info(`[Automation] connect of connector instance '${name}'${inPackage(packageId)} begun for organization '${organizationId}' by user '${userId}'.`);
        const resource = auth.resource ?? client?.resource;
        return {
            connector: name,
            organizationId,
            authorizationUrl: buildAuthorizationUrl({
                authorizationUrl: client?.authorizationUrl ?? (auth.authorizationUrl as string),
                clientId: client?.clientId ?? installerClient?.clientId ?? (auth.clientId as string),
                redirectUri,
                state,
                challenge,
                ...(auth.scopes === undefined ? {} : { scopes: auth.scopes }),
                ...(resource === undefined ? {} : { resource }),
            }),
            expiresAt: new Date(expiresAt).toISOString(),
        };
    }

    /**
     * ADR-0143 D5 — `IAutomationService.completeConnectorConnection`: take the
     * `state` once, check it against the caller, exchange the code with the
     * verifier, store the connection and re-judge the instance.
     */
    private async completeConnectorConnection(ctx: PluginContext, request: ConnectorConnectionCallbackRequest): Promise<ConnectorConnectionState> {
        const query = request?.query ?? {};
        const refuse = (message: string): Error => credentialDoorRefusal(message, 'VALIDATION_ERROR', 400);
        if (typeof query.state !== 'string' || query.state.length === 0) {
            throw refuse('The OAuth callback carries no state, so it answers no connect this server began. Nothing was connected.');
        }
        const pending = await this.pendingAuthorizations(ctx).take(query.state);
        if (!pending || pending.expiresAt <= Date.now()) {
            throw refuse(
                'The OAuth callback\'s state names no connect waiting here: it expired, was already used, or was never begun. '
                    + 'Nothing was connected; begin the connect again.',
            );
        }
        const callerOrganization = request.context?.tenantId;
        const callerUser = request.context?.userId;
        if (callerUser !== pending.userId || callerOrganization !== pending.organizationId) {
            ctx.logger.warn(
                `[Automation] an OAuth callback for connector instance '${pending.connector}' was refused: it did not come from `
                    + 'the user and organization that began the connect.',
            );
            throw refuse(
                'The OAuth callback was not completed by the user and organization that began this connect, so its code was '
                    + 'not used. Nothing was connected; begin the connect again from your own session.',
            );
        }
        if (typeof query.error === 'string' && query.error.length > 0) {
            const registered = new Set([
                'invalid_request', 'unauthorized_client', 'access_denied', 'unsupported_response_type', 'invalid_scope',
                'server_error', 'temporarily_unavailable',
            ]);
            throw refuse(
                `The authorization server did not authorize connector instance '${pending.connector}'`
                    + `${registered.has(query.error) ? ` (${query.error})` : ''}. Nothing was connected.`,
            );
        }
        if (typeof query.code !== 'string' || query.code.length === 0) {
            throw refuse('The OAuth callback carries no code. Nothing was connected; begin the connect again.');
        }
        // RFC 9207: a callback naming an issuer must name the one the connect
        // discovered, or the code may be another server's (a mix-up).
        if (pending.client && typeof query.iss === 'string' && query.iss !== pending.client.issuer) {
            throw refuse(
                `The OAuth callback for connector instance '${pending.connector}' names an issuer other than the authorization `
                    + 'server this connect was begun with, so its code was not used. Nothing was connected.',
            );
        }
        // The declaration is read again: the instance may have changed while
        // the browser was away.
        // [#31699, M7] Exactly the instance the connect was begun for: the
        // package it recorded (`null`: the environment's or the platform's
        // instance), never the bare name resolved again. A record from before
        // the package was recorded (no key, within its TTL) resolves the name.
        const { name, packageId, auth, organizationId, providerRefusal } = await this.connectionDoorSubject(ctx, {
            connector: pending.connector,
            context: request.context,
        }, pending.packageId);
        if (providerRefusal !== undefined) throw refuse(providerRefusal);
        const client = pending.client;
        // ADR-0143 D2.1 (2026-11-02 amendment): an instance that takes the
        // installer's client exchanges as the client its connect was begun
        // with. A declaration that changed which kind of client it takes while
        // the browser was away answers no connect this server began.
        const installerClient = pending.installerClient;
        if (takesInstallerClient(auth) !== (installerClient !== undefined)) {
            throw refuse(
                `Connector instance '${name}' changed where its OAuth client comes from while this connect was waiting for its `
                    + 'callback, so the code was not used. Nothing was connected; begin the connect again.',
            );
        }
        let clientSecret: string | undefined = client?.registered ? client.clientSecret : installerClient?.clientSecret;
        if (!client?.registered && installerClient === undefined && auth.credentialRef !== undefined) {
            const chain = await this.connectorCredentialChain(ctx);
            const rows = chain.store ? await chain.store.list() : new Map();
            const resolution = await resolveConnectorCredential(chain, auth.credentialRef, rows);
            if (resolution.kind !== 'resolved') {
                throw credentialDoorRefusal(
                    `Connector instance '${name}' cannot exchange the code: ${missingCredentialReason(auth.credentialRef, this.options.credentialResolver !== undefined)}. `
                        + 'Nothing was connected.',
                    'SERVICE_UNAVAILABLE',
                    503,
                );
            }
            clientSecret = resolution.value;
        }
        const params: Record<string, string> = {
            grant_type: 'authorization_code',
            code: query.code,
            redirect_uri: pending.redirectUri,
            code_verifier: pending.verifier,
        };
        const resource = auth.resource ?? client?.resource;
        if (resource) params.resource = resource;
        let token;
        try {
            token = await requestOAuth2Token({
                connector: name,
                tokenUrl: client?.tokenUrl ?? (auth.tokenUrl as string),
                client: {
                    clientId: client?.clientId ?? installerClient?.clientId ?? (auth.clientId as string),
                    ...(clientSecret === undefined ? {} : { clientSecret }),
                },
                params,
                ...this.connectorAuthTransport(),
            });
        } catch (err) {
            if (isConnectorUpstreamUnavailable(err)) {
                throw credentialDoorRefusal(`${(err as Error).message}. Nothing was connected; begin the connect again.`, 'SERVICE_UNAVAILABLE', 503);
            }
            if (err instanceof OAuth2GrantRefusedError) {
                throw refuse(`The authorization server of connector instance '${name}' refused the code (invalid_grant). Nothing was connected; begin the connect again.`);
            }
            throw refuse(`${(err as Error).message}. Nothing was connected.`);
        }
        const userId = request.context?.userId;
        const record = await this.onReconcileQueue(async () => {
            const stored = await this.connectorConnectionStoreOrNone().connect({
                organizationId,
                connectorName: name,
                packageId,
                ...(userId ? { userId } : {}),
                ...(token.refreshToken === undefined ? {} : { refreshToken: token.refreshToken }),
                ...(token.scope === undefined ? {} : { scopes: token.scope }),
                ...(token.expiresAt === undefined ? {} : { expiresAt: new Date(token.expiresAt) }),
                // The installer's client is kept whole, encrypted (ADR-0143 D2.1,
                // 2026-11-02 amendment), and its id alone in plain text for reads.
                // A declared client's secret stays behind its credentialRef; only a registered one is kept.
                ...(installerClient
                    ? {
                        registeredClient: serializeInstallerClient(installerClient, client),
                        installerClient: { clientId: installerClient.clientId, hasSecret: installerClient.clientSecret !== undefined },
                    }
                    : client
                    ? {
                        registeredClient: JSON.stringify(client.registered
                            ? client
                            : { ...client, clientSecret: undefined }),
                    }
                    : {}),
            });
            ctx.logger.info(
                `[Automation] connector instance '${name}'${inPackage(packageId)} connected for organization '${organizationId}'`
                    + `${userId ? ` by user '${userId}'` : ''}; reconciling it.`,
            );
            await this.reconcileDeclaredConnectors(ctx, { fatal: false });
            return stored;
        });
        // The access token the exchange answered serves the next dispatch; it is
        // never stored (D3).
        this.grantHandles.get(connectorInstanceKey(name, packageId))?.seed(organizationId, record.revision, token, record.id);
        return this.describeConnection(name, organizationId, record);
    }

    /** ADR-0143 D5 — `IAutomationService.revokeConnectorConnection`. */
    private async revokeConnectorConnection(ctx: PluginContext, request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        const { name, packageId, organizationId, userId } = await this.connectionDoorSubject(ctx, request);
        this.refuseClientOffLeg(name, request, 'revoke');
        const removed = await this.onReconcileQueue(async () => {
            const gone = await this.connectorConnectionStoreOrNone().revoke(organizationId, name, userId, packageId);
            if (!gone) return false;
            this.grantHandles.get(connectorInstanceKey(name, packageId))?.forget(organizationId);
            ctx.logger.info(
                `[Automation] connection of connector instance '${name}'${inPackage(packageId)} revoked for organization '${organizationId}'`
                    + `${userId ? ` by user '${userId}'` : ''}; reconciling it.`,
            );
            await this.reconcileDeclaredConnectors(ctx, { fatal: false });
            return true;
        });
        if (!removed) {
            throw credentialDoorRefusal(
                `Connector instance '${name}' is not connected for organization '${organizationId}', so there is nothing to revoke.`,
                'RESOURCE_NOT_FOUND',
                404,
            );
        }
        return this.describeConnection(name, organizationId, undefined);
    }

    /**
     * [#27237] The deployment's effective tenancy posture, from the `tenancy`
     * service; `undefined` when none is registered (a single-organization
     * composition). Only "not registered" is absorbed: a registered service
     * that fails to resolve throws, since a posture that could not be read is
     * not one that is absent — the rest plugin's `tenancyServiceProvider`
     * (#13906) for the same reason.
     */
    private async readTenancyPosture(ctx: PluginContext): Promise<TenancyPosture | undefined> {
        const kernel = typeof ctx.getKernel === 'function' ? ctx.getKernel() : undefined;
        let tenancy: unknown;
        if (kernel && typeof kernel.getServiceAsync === 'function') {
            try {
                tenancy = await kernel.getServiceAsync<unknown>('tenancy');
            } catch (err) {
                if (!isServiceNotRegisteredError(err)) throw err;
            }
        } else {
            // A `KernelBase`-shaped host (`LiteKernel`) has no service
            // factories, so "not registered" is the only fault its accessor reports.
            try { tenancy = ctx.getService<unknown>('tenancy'); } catch { tenancy = undefined; }
        }
        return effectiveTenancyPosture(tenancy as Parameters<typeof effectiveTenancyPosture>[0]);
    }

    /**
     * [#27237] The chain the credential door reads and writes through, with
     * the posture it was composed under. A posture that cannot be read is the
     * door's `503`, never a guess.
     */
    private async doorCredentialChain(
        ctx: PluginContext,
    ): Promise<
        | { chain: ConnectorCredentialChain & { store: ConnectorCredentialStore }; walled?: undefined }
        | { chain: ConnectorCredentialChain; walled: TenancyPosture }
    > {
        let posture: TenancyPosture | undefined;
        try {
            posture = await this.readTenancyPosture(ctx);
        } catch {
            throw new ConnectorCredentialUnavailableError(
                'The tenancy posture could not be read, so whether connector credentials are stored in this environment '
                    + 'cannot be told now. Nothing was read or changed.',
            );
        }
        const vault = this.options.credentialResolver;
        if (posture !== undefined && postureEnforcesWall(posture)) return { chain: { vault }, walled: posture };
        return { chain: { store: this.connectorCredentialStoreOrNone(), vault } };
    }

    /** [#27237] The walled refusal of a credential write to `ref` — S1 on #27230 — naming the posture. */
    private walledCredentialRefusal(posture: TenancyPosture, ref: string): Error {
        const unread = unlistableConnectorEnvCredentialReason(ref);
        return credentialDoorRefusal(
            `Connector credentials are environment-level, and this environment runs the '${posture}' tenancy posture, `
                + 'where several organizations share it, so none is stored here. '
                + (unread !== undefined
                    ? `And ${unread}. ${unreadEnvReferenceReason(ref) === undefined ? "The host's credential resolver can still answer it. " : ''}`
                    : "A declarative connector's credentialRef still resolves from a server environment variable of the same "
                        + `name that the operator lists in ${CONNECTOR_ENV_CREDENTIALS_ENV}, or the host's credential resolver. `)
                + 'Nothing was changed.',
            'PERMISSION_DENIED',
            403,
        );
    }

    /**
     * [#27237] Degrade one instance whose `credentialRef` has no value it can
     * use: no arm of the chain answers (`missing`), or the stored row cannot
     * be read now (`unavailable` — no crypto provider yet, an unreadable
     * store). A functional degradation, so `warn`, once per cause: the husk is
     * visible on `GET /connectors` and in the credential listing, and a
     * `connector_action` dispatch fails naming the reference.
     *
     * A `missing` reference takes a live connector down with it — the value it
     * was materialized with was cleared, and a connector still serving a
     * cleared credential is the surprise this door must not have. An
     * `unavailable` one leaves it serving: the value exists, and the
     * deployment cannot read it this minute. Both retry on the #3017 backoff,
     * which is also how a replica that did not take the write learns of it.
     */
    private async degradeConnectorForCredential(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            existing?: { close?: () => void | Promise<void> };
            ref: string;
            resolution: Exclude<ConnectorCredentialResolution, { kind: 'resolved' }>;
        },
    ): Promise<void> {
        const reason = info.resolution.kind === 'missing'
            ? missingCredentialReason(info.ref, this.options.credentialResolver !== undefined)
            : info.resolution.reason;
        let hasLive = info.existing !== undefined;
        if (info.resolution.kind === 'missing' && info.existing) {
            await this.dematerializeConnector(engine, info, info.existing, ctx, `its credential '${info.ref}' is no longer set`);
            hasLive = false;
        }
        const prior = this.degradedInstances.get(info.key);
        const repeat = prior !== undefined && prior.signature === info.signature && prior.reason === reason;
        this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId,
            attempts: repeat ? prior.attempts + 1 : 1,
            signature: info.signature,
            reason,
        });
        // A retry that finds the same cause: the husk and the record are there.
        if (repeat) return;
        if (!hasLive) {
            try {
                engine.registerDegradedConnector(
                    this.buildDegradedHuskDef(info.name, info.entry), reason, 'declarative', undefined, undefined,
                    { packageId: info.packageId },
                );
            } catch (err) {
                ctx.logger.warn(
                    `[Automation] could not register degraded husk for '${info.name}' — the instance stays absent from the ` +
                        `connector registry until a retry succeeds.`,
                    describeThrownForLog(err),
                );
            }
        }
        ctx.logger.warn(
            `[Automation] connector instance '${info.name}'${inPackage(info.packageId)} (provider '${info.provider}') is degraded: ${reason}.` +
                (hasLive ? ' The previously-materialized connector keeps serving.' : ''),
        );
    }

    /**
     * [#27237] Every `credentialRef` a declared provider-bound instance names,
     * with the instances naming it — read from the declaration the reconcile
     * reads ({@link readDeclaredConnectorItems}). An instance with
     * `enabled: false` is listed too: an administrator may fill its credential
     * before enabling it.
     */
    private async declaredCredentialRefs(ctx: PluginContext): Promise<Map<string, DeclaredCredentialUser[]>> {
        const declared = (await this.readDeclaredConnectorItems(ctx, { post: true })) ?? [];
        const resolve = connectorNameResolver(ctx);
        const out = new Map<string, DeclaredCredentialUser[]>();
        for (const raw of declared) {
            const entry = raw as DeclaredConnectorItem & { _packageId?: unknown };
            if (typeof entry?.name !== 'string' || entry.name.length === 0) continue;
            if (typeof entry.provider !== 'string' || entry.provider.length === 0) continue;
            const packageId = typeof entry._packageId === 'string' && entry._packageId.length > 0 ? entry._packageId : undefined;
            // [#31699 PR 3] The instance this entry is (its own package, else
            // the name's holder's), or none when it is refused: the listing
            // reads that instance's state, and names each instance once.
            const instance = connectorInstanceRefusal(resolve, entry) ? false : connectorInstancePackage(resolve, entry);
            for (const ref of credentialRefsOf(entry.auth)) {
                const list = out.get(ref) ?? [];
                if (!list.some((c) => c.name === entry.name && c.instance === instance)) {
                    list.push({ name: entry.name, ...(packageId ? { packageId } : {}), instance });
                }
                out.set(ref, list);
            }
        }
        return out;
    }

    /** [#27237] The stored rows, or the door's 503 when the store cannot be read — never an empty listing that hides them. */
    private async readCredentialRowsForDoor(chain: ConnectorCredentialChain): Promise<Map<string, ConnectorCredentialRecord>> {
        if (!chain.store) return new Map();
        try {
            return await chain.store.list();
        } catch {
            throw new ConnectorCredentialUnavailableError(
                'The connector credential store could not be read, so which references are set cannot be told now. Nothing was changed.',
            );
        }
    }

    /** [#27237] One listing entry — a reference, its source and status, and the instances naming it. Never a value. */
    private async describeCredentialRef(
        chain: ConnectorCredentialChain,
        ref: string,
        declaredBy: DeclaredCredentialUser[] | undefined,
        rows: ReadonlyMap<string, ConnectorCredentialRecord>,
    ): Promise<ConnectorCredentialRef> {
        const probe = await probeConnectorCredential(chain, ref, rows);
        const record = chain.store ? rows.get(ref) : undefined;
        const descriptors = this.engine?.getConnectorDescriptors() ?? [];
        // [ADR-0150 D9, #31699] Two packages' instances of one name are two
        // descriptors: an entry reads its own instance's (by the instance's
        // package, not its stamp: an environment row or a compatibility entry
        // is the holder's instance), and a refused entry reads none.
        const descriptorOf = (c: DeclaredCredentialUser) =>
            c.instance === false
                ? undefined
                : descriptors.find((d) => d.name === c.name && (d.packageId ?? null) === c.instance);
        // A refused value the door does not hold has no row: its refusal is
        // kept in memory, and reported while the reference still resolves from there.
        const refusal = this.credentialRefusals.get(ref);
        const refused = refusal !== undefined && refusal.source === probe.source ? refusal : undefined;
        const statusReason = refused ? refused.reason : probe.source === 'object' ? record?.statusReason : undefined;
        return {
            ref,
            status: refused ? 'rejected' : probe.status,
            source: probe.source,
            writable: probe.source !== 'env' && chain.store !== undefined,
            declared: declaredBy !== undefined,
            connectors: (declaredBy ?? []).map((c) => {
                const d = descriptorOf(c);
                return {
                    name: c.name,
                    ...(c.packageId ? { packageId: c.packageId } : {}),
                    ...(d ? { state: d.state } : {}),
                    ...(d?.degradedReason ? { degradedReason: d.degradedReason } : {}),
                };
            }),
            ...(statusReason ? { statusReason } : {}),
            ...(record?.updatedAt ? { updatedAt: record.updatedAt } : {}),
            ...(record?.updatedBy ? { updatedBy: record.updatedBy } : {}),
            ...(record?.lastVerifiedAt ? { lastVerifiedAt: record.lastVerifiedAt } : {}),
        };
    }

    /**
     * [#27237] `IAutomationService.listConnectorCredentialRefs` — every
     * declared reference, then every stored row no installed package declares
     * any more (so it can be cleared), ordered by reference.
     */
    private async listConnectorCredentialRefs(ctx: PluginContext): Promise<ConnectorCredentialRef[]> {
        const { chain } = await this.doorCredentialChain(ctx);
        const declared = await this.declaredCredentialRefs(ctx);
        const rows = await this.readCredentialRowsForDoor(chain);
        const refs = new Set<string>([...declared.keys(), ...rows.keys()]);
        const out: ConnectorCredentialRef[] = [];
        for (const ref of [...refs].sort()) {
            out.push(await this.describeCredentialRef(chain, ref, declared.get(ref), rows));
        }
        return out;
    }

    /** [#27237] The reference a door call names — present, and within the store's bound — or its `400`. */
    private credentialRefOfRequest(ref: unknown): string {
        if (typeof ref !== 'string' || ref.length === 0) {
            throw credentialDoorRefusal('A connector credential reference is required.', 'VALIDATION_ERROR', 400);
        }
        if (ref.length > CONNECTOR_CREDENTIAL_REF_MAX_LENGTH) {
            throw credentialDoorRefusal(
                `A connector credential reference is at most ${CONNECTOR_CREDENTIAL_REF_MAX_LENGTH} characters; this one has ${ref.length}.`,
                'VALIDATION_ERROR',
                400,
            );
        }
        return ref;
    }

    /**
     * [#27237] `IAutomationService.setConnectorCredential` — store one value
     * for a declared reference, then reconcile, so every instance naming it
     * re-materializes without a restart. Answers the reference's entry after
     * that reconcile. Refuses, before anything is written: a walled tenancy
     * posture (403, S1 on #27230), an empty or oversized value or one spelled
     * as a secret handle (400), an undeclared reference (404), one an
     * environment variable supplies (409); the store refuses without a crypto
     * provider (503).
     *
     * The write and its reconcile run on the reconcile queue, so two writes
     * in one process never interleave: the instance ends on the value the
     * store ends on. Two replicas inserting the first row for one reference
     * at once meet the unique index, and the second answers `409`.
     */
    private async setConnectorCredential(ctx: PluginContext, request: ConnectorCredentialSetRequest): Promise<ConnectorCredentialRef> {
        const ref = this.credentialRefOfRequest(request?.ref);
        const door = await this.doorCredentialChain(ctx);
        if (door.walled !== undefined) throw this.walledCredentialRefusal(door.walled, ref);
        const { chain } = door;
        const store = chain.store;
        const value: unknown = request?.value;
        if (typeof value !== 'string' || value.length === 0) {
            throw credentialDoorRefusal(`Credential '${ref}' needs a value: a non-empty string.`, 'VALIDATION_ERROR', 400);
        }
        if (value.length > CONNECTOR_CREDENTIAL_VALUE_MAX_LENGTH) {
            throw credentialDoorRefusal(
                `Credential '${ref}' is at most ${CONNECTOR_CREDENTIAL_VALUE_MAX_LENGTH} characters long.`,
                'VALIDATION_ERROR',
                400,
            );
        }
        // The data engine stores a `secret` value spelled as a handle as
        // given, and dereferences it as a secret it already holds — which
        // would point this connector at another row's secret.
        if (value.startsWith(SECRET_HANDLE_PREFIX)) {
            throw credentialDoorRefusal(
                `Credential '${ref}' cannot start with '${SECRET_HANDLE_PREFIX}': the credential store reads a value spelled that way `
                    + 'as a handle to a secret it already holds, not as a credential. Nothing was written.',
                'VALIDATION_ERROR',
                400,
            );
        }
        const declared = await this.declaredCredentialRefs(ctx);
        const declaredBy = declared.get(ref);
        if (!declaredBy) {
            throw credentialDoorRefusal(
                `No installed connector declares credential '${ref}'. This door stores only a reference a declarative ` +
                    'connector instance names in its auth.credentialRef; the listing at ' +
                    'GET /api/v1/automation/connectors/credential-refs names them all.',
                'RESOURCE_NOT_FOUND',
                404,
            );
        }
        if (isSuppliedByEnv(chain, ref)) {
            throw credentialDoorRefusal(
                `Credential '${ref}' is supplied by the environment variable of the same name, which wins over a stored ` +
                    'value, so a value stored here would never be read. Change it where the environment is configured, ' +
                    'or unset that variable to manage it here.',
                'RESOURCE_CONFLICT',
                409,
            );
        }
        const userId = request.context?.userId;
        await this.onReconcileQueue(async () => {
            const { revision } = await store.set({
                ref,
                value,
                userId,
                connectorNames: declaredBy.map((c) => c.name),
                packageIds: [...new Set(declaredBy.map((c) => c.packageId).filter((p): p is string => p !== undefined))],
            });
            ctx.logger.info(
                `[Automation] connector credential '${ref}' set (revision ${revision})${userId ? ` by user '${userId}'` : ''}; ` +
                    `reconciling ${declaredBy.map((c) => `'${c.name}'`).join(', ')}.`,
            );
            this.publishCredentialMutation(ctx, ref);
            await this.reconcileDeclaredConnectors(ctx, { fatal: false });
        });
        return this.describeCredentialRef(chain, ref, declaredBy, await this.readCredentialRowsForDoor(chain));
    }

    /**
     * [#27237] `IAutomationService.clearConnectorCredential` — remove the
     * stored value for one reference, then reconcile: every instance naming it
     * is torn down and registered degraded, naming the reference. `404` when
     * nothing is stored for it; `403` under a walled tenancy posture. Runs on
     * the reconcile queue, as a write does.
     */
    private async clearConnectorCredential(ctx: PluginContext, request: ConnectorCredentialClearRequest): Promise<ConnectorCredentialRef> {
        const ref = this.credentialRefOfRequest(request?.ref);
        const door = await this.doorCredentialChain(ctx);
        if (door.walled !== undefined) throw this.walledCredentialRefusal(door.walled, ref);
        const { chain } = door;
        const store = chain.store;
        const userId = request?.context?.userId;
        await this.onReconcileQueue(async () => {
            let cleared: boolean;
            try {
                cleared = await store.clear(ref, userId);
            } catch {
                throw new ConnectorCredentialUnavailableError(
                    `Credential '${ref}' could not be cleared: the connector credential store could not be read or written. Nothing was changed.`,
                );
            }
            if (!cleared) {
                throw credentialDoorRefusal(`Nothing is stored for credential '${ref}'.`, 'RESOURCE_NOT_FOUND', 404);
            }
            ctx.logger.info(`[Automation] connector credential '${ref}' cleared${userId ? ` by user '${userId}'` : ''}.`);
            this.publishCredentialMutation(ctx, ref);
            await this.reconcileDeclaredConnectors(ctx, { fatal: false });
        });
        const declared = await this.declaredCredentialRefs(ctx);
        return this.describeCredentialRef(chain, ref, declared.get(ref), await this.readCredentialRowsForDoor(chain));
    }

    /**
     * [#27428] Attach the cluster transport for connector credential writes —
     * the door half of lane 4 of the cluster-invalidation family
     * (`content/docs/kernel/cluster.mdx` §6.2), reached through
     * `AutomationEngine.attachConnectorCredentialPubSub()`, which
     * `MetadataClusterBridgePlugin` calls once per boot at `kernel:ready`.
     * Idempotent on the `(pubsub, nodeId)` pair, as lanes 2 and 3 are.
     *
     * ⭐ Receipt runs CONVERGENCE, not trust: a peer's signal names a
     * reference, and this replica answers it with its own reconcile on the
     * reconcile queue, which re-reads the shared rows — the revision joins
     * each instance's signature, so exactly the instances naming a changed
     * reference re-materialize, a held one included. A duplicate runs a
     * reconcile that changes nothing. Loss is bounded the way it always was,
     * by the next metadata reload or boot: no shipped driver exceeds
     * at-most-once delivery.
     *
     * @returns a disposer that detaches the transport.
     */
    private attachCredentialClusterPubSub(ctx: PluginContext, pubsub: IPubSub, nodeId: string): () => void {
        const current = this.credentialCluster;
        if (current?.pubsub === pubsub && current.nodeId === nodeId) {
            return () => this.detachCredentialClusterPubSub();
        }
        this.detachCredentialClusterPubSub();
        const unsubscribe = pubsub.subscribe<ClusterConnectorCredentialMutationPayload>(
            CONNECTOR_CREDENTIAL_MUTATION_CLUSTER_CHANNEL,
            (msg) => {
                const p = msg.payload;
                // Loopback guard — the door that wrote the row already
                // reconciled this replica, on the same queue.
                if (p?.originNode && p.originNode === nodeId) return;
                if (typeof p?.ref !== 'string' || p.ref.length === 0) return;
                ctx.logger.info(
                    `[Automation] connector credential '${p.ref}' was written on node '${p.originNode ?? 'unknown'}'; `
                        + `reconciling the connectors on node '${nodeId}'.`,
                );
                void this.materializeDeclaredConnectors(ctx, { fatal: false }).catch((err) => {
                    ctx.logger.warn(
                        `[Automation] reconciling after a peer's write of connector credential '${p.ref}' failed; `
                            + 'the next metadata reload or restart reconciles it.',
                        describeThrownForLog(err),
                    );
                });
            },
        );
        this.credentialCluster = { pubsub, nodeId, unsubscribe };
        return () => this.detachCredentialClusterPubSub();
    }

    /**
     * The `cluster.resync` answer for the credential lane: the reconcile a
     * peer's signal runs, once, because which references changed during the
     * outage is what the lost signals carried. A no-op until a transport is
     * attached. A failure is the caller's to log (the bridge does).
     */
    private async resyncCredentialClusterPubSub(ctx: PluginContext): Promise<void> {
        const cluster = this.credentialCluster;
        if (!cluster) return;
        ctx.logger.info(
            `[Automation] the cluster connection returned after an outage; reconciling the connectors on node '${cluster.nodeId}' `
                + 'in case a peer wrote a connector credential meanwhile.',
        );
        await this.materializeDeclaredConnectors(ctx, { fatal: false });
    }

    /** [#27428] Tear down the credential cluster wiring. Safe to call multiple times. */
    private detachCredentialClusterPubSub(): void {
        const current = this.credentialCluster;
        this.credentialCluster = undefined;
        try {
            current?.unsubscribe();
        } catch {
            /* idempotent */
        }
    }

    /**
     * [#27428] The cluster half of a credential door write: publish the
     * reference to peers, after the row is written or cleared. Best-effort and
     * fire-and-forget, as lanes 2 and 3 publish — the row is already stored
     * and this replica's reconcile follows it, so a publish failure never
     * fails the write it announces. No-op until a bridge attaches a transport.
     */
    private publishCredentialMutation(ctx: PluginContext, ref: string): void {
        const cluster = this.credentialCluster;
        if (!cluster) return;
        const payload: ClusterConnectorCredentialMutationPayload = { originNode: cluster.nodeId, ref };
        void cluster.pubsub
            .publish(CONNECTOR_CREDENTIAL_MUTATION_CLUSTER_CHANNEL, payload, { partitionKey: `connector-credential:${ref}` })
            .catch((err) => {
                ctx.logger.warn(
                    `[Automation] publishing connector credential '${ref}' to peer replicas failed; they follow it on their next metadata reload or restart.`,
                    describeThrownForLog(err),
                );
            });
    }

    /**
     * [#27237] Degrade one instance whose upstream refused its credential —
     * at materialization (`ConnectorCredentialRejectedError`, the mcp
     * provider) or on a call (a 401 / 403 result, rest and openapi). The
     * reason quotes the upstream, already scrubbed of the value by the caller.
     *
     * A value stored through the door is marked `rejected` on its row and
     * the instance is held: no timer retry, since its signature carries the
     * row's revision and the same value would be refused again; setting it
     * again, a change of the declaration, or a restart re-attempts it. So is
     * an instance with no `credentialRef` (its credential is written into the
     * declaration, e.g. an MCP transport header): only a change of the
     * declaration changes what it sends. A value the door does not hold — an
     * environment variable, the host's resolver — can change where this
     * process cannot see it (a rotation, a rate limit that lifts), so its
     * instance retries on the #3017 backoff, and the listing reports the
     * refusal from {@link credentialRefusals}.
     *
     * A refusal at materialization leaves a live connector serving, as every
     * failed re-materialization does; a refusal on a call takes the connector
     * that made it down (`takeDown`).
     */
    private async holdConnectorForRejectedCredential(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            ref?: string;
            live?: { close?: () => void | Promise<void> };
            takeDown: boolean;
            credential?: Extract<ConnectorCredentialResolution, { kind: 'resolved' }>;
            reason: string;
            cause?: unknown;
        },
    ): Promise<void> {
        let hasLive = info.live !== undefined;
        if (info.takeDown && info.live) {
            await this.dematerializeConnector(engine, info, info.live, ctx, 'its upstream refused its credential');
            hasLive = false;
        }
        const stored = info.credential?.source === 'object' ? info.credential.record : undefined;
        const held = info.credential === undefined || stored !== undefined;
        let attempts = 1;
        if (held) {
            this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId, attempts, signature: info.signature, reason: info.reason, held: true });
        } else {
            const prior = this.credentialRefusalAttempts.get(info.key);
            attempts = prior && prior.signature === info.signature ? prior.attempts + 1 : 1;
            this.credentialRefusalAttempts.set(info.key, { signature: info.signature, attempts });
            this.degradedInstances.set(info.key, { name: info.name, packageId: info.packageId, attempts, signature: info.signature, reason: info.reason });
            const source = info.credential?.source;
            if (info.ref !== undefined && (source === 'env' || source === 'vault')) {
                this.credentialRefusals.set(info.ref, { source, reason: info.reason });
            }
        }
        if (!hasLive) {
            try {
                // [#28016] A held husk names what re-attempts it: setting the
                // stored value again, or (no `credentialRef`) an edit of the
                // declaration that carries the credential.
                engine.registerDegradedConnector(
                    this.buildDegradedHuskDef(info.name, info.entry),
                    info.reason,
                    'declarative',
                    info.cause,
                    held ? (stored ? { kind: 'credential', ref: stored.ref } : { kind: 'declaration' }) : undefined,
                    { packageId: info.packageId },
                );
            } catch (err) {
                ctx.logger.warn(
                    `[Automation] could not register degraded husk for '${info.name}' — the instance stays absent from the ` +
                        `connector registry until ${held ? 'its credential changes' : 'a retry succeeds'}.`,
                    describeThrownForLog(err),
                );
            }
        }
        if (stored) {
            try {
                await this.connectorCredentialStoreOrNone().markRejected(stored, info.reason);
            } catch (markErr) {
                ctx.logger.warn(
                    `[Automation] connector instance '${info.name}': its credential row could not be marked rejected.`,
                    describeThrownForLog(markErr),
                );
            }
        }
        // #5575 — the reason quotes the upstream, foreign text: it rides `meta`.
        ctx.logger.warn(
            `[Automation] connector instance '${info.name}'${inPackage(info.packageId)} (provider '${info.provider}') is degraded: its upstream refused ` +
                `its credential. ` +
                (hasLive
                    ? 'The previously-materialized connector keeps serving' + (held ? '.' : `; retrying with backoff, attempt ${attempts}.`)
                    : held
                        ? 'Not retried until its credential is set again, its declaration changes, or the server restarts.'
                        : `Retrying with backoff, attempt ${attempts}.`),
            { reason: info.reason },
        );
    }

    /**
     * [#27237] A provider proved an instance's credential while materializing
     * (`credentialVerified`). A stored value's row records when, and a
     * `rejected` row of that same revision returns to `set`; a refusal of a
     * value the door does not hold is forgotten, and so is the instance's
     * backoff count.
     */
    private async recordCredentialProven(
        ctx: PluginContext,
        { key, name }: { key: string; name: string },
        ref: string,
        credential: Extract<ConnectorCredentialResolution, { kind: 'resolved' }>,
    ): Promise<void> {
        this.credentialRefusalAttempts.delete(key);
        if (credential.source !== 'object') {
            if (this.credentialRefusals.get(ref)?.source === credential.source) this.credentialRefusals.delete(ref);
            return;
        }
        if (!credential.record) return;
        try {
            await this.connectorCredentialStoreOrNone().markVerified(credential.record);
        } catch (markErr) {
            ctx.logger.warn(
                `[Automation] connector instance '${name}': its provider proved its credential, but the credential row could not record it.`,
                describeThrownForLog(markErr),
            );
        }
    }

    /**
     * [#27237] A call with a stored credential was answered `2xx`: the row's
     * last-verified time moves if it is still `set`. Nothing else — a `2xx`
     * from an endpoint that never checked the credential is no proof, so a
     * `rejected` row, a refusal of a value the door does not hold and the
     * backoff count all stay as they are.
     */
    private async recordCredentialCallAccepted(
        ctx: PluginContext,
        name: string,
        credential: Extract<ConnectorCredentialResolution, { kind: 'resolved' }>,
    ): Promise<void> {
        if (credential.source !== 'object' || !credential.record) return;
        try {
            await this.connectorCredentialStoreOrNone().markCallAccepted(credential.record);
        } catch (markErr) {
            ctx.logger.warn(
                `[Automation] connector instance '${name}': a call with its credential was answered 2xx, but the credential row could not record it.`,
                describeThrownForLog(markErr),
            );
        }
    }

    /**
     * [#27237] Wrap a credentialed instance's handlers so the first call its
     * upstream answers 401 / 403 degrades the instance (ruling on #27237,
     * comment 6470087293), and — unless the provider already `proven` the
     * credential at materialization — the first call it answers `2xx` stamps a
     * stored credential's last-verified time while its row is `set` (never a
     * proof that clears `rejected`). A call's own result is returned unchanged.
     * Both run on the reconcile queue, and only against the materialization
     * these handlers belong to, so neither races a reconcile or a credential
     * write that already replaced it. A refusal is awaited (the caller sees
     * the instance degraded once its call returns); an acceptance is not,
     * so a call never waits on a reconcile.
     */
    private watchForCredentialRejection(
        engine: AutomationEngine,
        ctx: PluginContext,
        info: {
            name: string;
            /** [#31699 PR 3] The materializer's key of the instance ({@link connectorInstanceKey}). */
            key: string;
            /** [#31699 PR 3] The instance's package (`null`: none). */
            packageId: string | null;
            entry: DeclaredConnectorItem;
            provider: string;
            signature: string;
            ref: string;
            credential: Extract<ConnectorCredentialResolution, { kind: 'resolved' }>;
            tracked: { signature: string; provider: string; close?: () => void | Promise<void> };
            proven: boolean;
        },
        handlers: Record<string, ConnectorMaterializationHandler>,
    ): Record<string, ConnectorMaterializationHandler> {
        let refused = false;
        let accepted = info.proven;
        const current = () => !this.destroyed && this.materializedConnectors.get(info.key) === info.tracked;
        const watched: Record<string, ConnectorMaterializationHandler> = {};
        for (const [key, handler] of Object.entries(handlers)) {
            watched[key] = async (input, callCtx) => {
                const result = await handler(input, callCtx);
                if (!accepted && !refused && isAcceptedCallResult(result)) {
                    accepted = true;
                    void this.onReconcileQueue(async () => {
                        if (current()) await this.recordCredentialCallAccepted(ctx, info.name, info.credential);
                    });
                    return result;
                }
                const status = credentialRejectionStatusOf(result);
                if (status === undefined || refused) return result;
                refused = true;
                const reason = credentialRejectedOnCallReason(
                    info.name,
                    info.ref,
                    status,
                    upstreamRefusalMessage(
                        (result as { body?: unknown }).body,
                        credentialForms(info.credential.value, basicUsernameOf(info.entry.auth)),
                        connectorReadWithheldText(info.entry),
                    ),
                    info.credential.source === 'object',
                );
                try {
                    await this.onReconcileQueue(async () => {
                        if (!current()) return;
                        await this.holdConnectorForRejectedCredential(engine, ctx, {
                            name: info.name,
                            key: info.key,
                            packageId: info.packageId,
                            entry: info.entry,
                            provider: info.provider,
                            signature: info.signature,
                            ref: info.ref,
                            live: info.tracked,
                            takeDown: true,
                            credential: info.credential,
                            reason,
                        });
                        // Retry on the backoff when the refused value is not a stored one.
                        this.scheduleDeclarativeRetry(ctx);
                    });
                } catch (err) {
                    ctx.logger.warn(
                        `[Automation] connector instance '${info.name}' was refused its credential on a call, and could not be degraded.`,
                        describeThrownForLog(err),
                    );
                }
                return result;
            };
        }
        return watched;
    }

    /** The action-less def a degraded instance registers (#3017). */
    private buildDegradedHuskDef(name: string, entry: DeclaredConnectorItem): Connector {
        return {
            name,
            label: entry.label ?? name,
            description: entry.description,
            icon: entry.icon,
            type: (typeof entry.type === 'string' ? entry.type : 'api') as Connector['type'],
            // What marks the husk as not dispatchable is the registry's computed
            // `state: 'degraded'` (`registerDegradedConnector`), which
            // `GET /connectors` publishes. It used to carry `status: 'error'` as
            // well — the retired `ConnectorStatusSchema` value — which nothing
            // ever read; the spec key is a tombstone now (ADR-0049), so the
            // husk no longer writes it.
            enabled: true,
            authentication: { type: 'none' },
            // `connectionTimeoutMs` — REMOVED with the spec key (ADR-0049): it
            // was written here only so the literal satisfied the post-parse type.
            requestTimeoutMs: 30000,
            actions: [],
        };
    }

    private clearDeclarativeRetryTimer(): void {
        if (this.declarativeRetryTimer !== undefined) {
            clearTimeout(this.declarativeRetryTimer);
            this.declarativeRetryTimer = undefined;
        }
    }

    /**
     * Arm one retry timer for the soonest-due degraded instance (#3017). The
     * retry is a full soft reconcile — it re-reads the registry, so it also
     * picks up whatever else changed — and reconcile re-arms the timer while
     * anything stays degraded. `unref()` (where available) keeps the timer from
     * holding the process open.
     */
    private scheduleDeclarativeRetry(ctx: PluginContext): void {
        this.clearDeclarativeRetryTimer();
        // [#27237] A held instance (its credential was refused) is not retried
        // on a timer: the same value would be refused again.
        const retrying = [...this.degradedInstances.values()].filter((d) => !d.held);
        if (this.destroyed || retrying.length === 0) return;
        const delay = Math.min(...retrying.map((d) => declarativeRetryDelayMs(d.attempts)));
        const timer = setTimeout(() => {
            this.declarativeRetryTimer = undefined;
            // Always soft: a background retry must never crash a running server.
            void this.materializeDeclaredConnectors(ctx, { fatal: false });
        }, delay);
        (timer as unknown as { unref?: () => void }).unref?.();
        this.declarativeRetryTimer = timer;
        ctx.logger.info(
            `[Automation] ${retrying.length} degraded connector instance(s); next retry in ${delay}ms`,
        );
    }

    /** Unregister and tear down one materialized declarative connector (ADR-0097). */
    private async dematerializeConnector(
        engine: AutomationEngine,
        instance: { key: string; name: string; packageId: string | null },
        tracked: { close?: () => void | Promise<void> },
        ctx: PluginContext,
        why = 'no longer declared',
    ): Promise<void> {
        // [#31699 PR 3] The instance itself, by its package and name: another
        // package's instance of the name stays registered.
        try { engine.unregisterConnector(instance.name, instance.packageId); } catch { /* ignore */ }
        if (tracked.close) {
            try { await tracked.close(); } catch { /* best-effort */ }
        }
        this.materializedConnectors.delete(instance.key);
        this.grantHandles.delete(instance.key);
        ctx.logger.info(`[Automation] unregistered declarative connector instance '${instance.name}'${inPackage(instance.packageId)} (${why})`);
    }

    /**
     * Read the protocol's flattened flow view — `getMetaItemsForExecution({ type:
     * 'flow' })`, the same list `GET /meta/flow` serves (#2560's cold-boot bind
     * uses it), minus the serving decorations: the served face withholds each
     * flow's inbound-hook secret, which this engine must arm the hook with
     * (#20552).
     * Returns the list of flow docs, or `null` when the protocol is unavailable
     * or the read failed. Callers MUST treat `null` as "couldn't read", NOT as
     * "zero flows" — tearing flows down on a failed read would unbind live
     * automations.
     *
     * Unlike `registry.listItems('flow')` (the boot pull) this surfaces flows
     * defined inline in an app manifest, and unlike `metadata.list('flow')` — the
     * source this re-sync read before this fix — it is actually populated in a
     * real running server (`metadata.list('flow')` returns 0 there, so the old
     * re-sync bound nothing).
     *
     * Every doc is handed back with the READ path's own annotations removed
     * (cloud#971). A served document is not a valid `FlowSchema` input: the
     * protocol decorates each item with `_diagnostics` (and `_draft` on a
     * preview read), and since #4001 `FlowSchema` REJECTS unrecognized keys
     * instead of dropping them — so `registerFlow` threw
     * `unrecognized_keys: ["_diagnostics"]` for EVERY flow on every cold boot.
     * The bind was entirely dead; only the record-change plugin's separate
     * binding path kept record automations firing, and a flow whose only
     * binding path is this one would have silently stopped triggering.
     *
     * Stripped here — at the read seam — rather than leniently in
     * `registerFlow`: the payload is malformed because WE decorated it, so the
     * producer's annotation is the producer's to remove. Widening the schema
     * would make our own read shape a second, permanent contract. Note the
     * strip removes only the read decorations, never the ADR-0010 protection
     * envelope (`_lock`, `_packageId`, …) — `FlowSchema` DECLARES those, and
     * dropping them would strip a packaged flow's provenance on every rebind.
     */
    private async readFlowDefsFromProtocol(
        ctx: PluginContext,
    ): Promise<Array<{ name?: string }> | null> {
        return (await this.readMetaItemsFromProtocol(ctx, 'flow')) as Array<{ name?: string }> | null;
    }

    /**
     * One read of the protocol's flattened `/meta/<type>` view, normalized and
     * stripped of read decorations — the shared body of
     * {@link readFlowDefsFromProtocol} and the connector half of
     * {@link readDeclaredConnectorItems} (#7742). `null` means "no answer"
     * (no protocol service, or the read failed); callers must treat that as
     * leave-everything-alone, never as an empty declaration.
     */
    private async readMetaItemsFromProtocol(
        ctx: PluginContext,
        type: string,
    ): Promise<unknown[] | null> {
        let protocol: { getMetaItemsForExecution?(q: { type: string }): Promise<unknown> } | undefined;
        try {
            protocol = ctx.getService('protocol');
        } catch {
            return null; // no protocol service (bare engine / tests) — nothing to sync
        }
        // [#20552] The EXECUTION read, never the served `getMetaItems`: the
        // served view withholds each type's credentials (a flow's inbound-hook
        // secret among them), and this engine executes what it reads — a flow
        // bound from the served view would be registered without the secret
        // its hook verifies against, and refused. Same items, same merge; only
        // the serving decorations are absent (`getMetaItemsForExecution`).
        if (!protocol || typeof protocol.getMetaItemsForExecution !== 'function') {
            if (protocol) {
                ctx.logger.warn(
                    `[Automation] the protocol service offers no getMetaItemsForExecution — ${type} definitions ` +
                        `are not read from it. Only the protocol's execution read carries what the engine runs; ` +
                        `its served read withholds credentials.`,
                );
            }
            return null;
        }

        let raw: unknown;
        try {
            raw = await protocol.getMetaItemsForExecution({ type });
        } catch (err) {
            // #5048 — structured `meta`, not string interpolation (same reason as
            // the register seams below; see ./thrown-cause-diagnostics.ts).
            ctx.logger.warn(
                `[Automation] ${type} read from protocol failed: getMetaItemsForExecution('${type}')`,
                describeThrownForLog(err),
            );
            return null;
        }

        // The read hands back a bare array or an `{ items: [...] }` envelope,
        // and each entry is either the doc itself or an `{ item: <doc> }` wrapper.
        const list = Array.isArray(raw) ? raw : (((raw as { items?: unknown[] })?.items) ?? []);
        return list.map((entry) => {
            const doc = entry && typeof entry === 'object' && 'item' in entry
                ? (entry as { item: unknown }).item
                : entry;
            return stripReadDecorations(doc);
        });
    }

    /**
     * [#20913, #20761 ruling rule 1, ADR-0126 §2] THE ONE precedence decision
     * every step that arms flows at boot or on reload goes through: the boot
     * pull over the registry's flow list, the `kernel:ready` sync and the
     * `metadata:reloaded` re-sync over the protocol's flow view.
     *
     * `resolveFlowPrecedence`, with the engine's own `packagedFlowOwner` — the
     * loader's set, the one server-held fact of which flows are packaged — so
     * for a name the loader's set holds, the loader's body is what is armed,
     * at every step. Before this, the two syncs registered the view's bodies
     * one by one with no precedence at all, and the `kernel:ready` sync re-armed
     * over what the boot pull had just resolved. ⛔ No step keeps a second
     * precedence path: a step that needs one calls this.
     *
     * Only the boot pull records the shadowing receipt: it is the step that
     * sees a stored row of a shipped name at all (the protocol's view does not
     * merge one in — see `getMetaItemsForExecution`), and the syncs resolve to
     * the same winners by this same decision, so its receipt describes what is
     * armed after them too. The collision warning is logged by every step that
     * meets a contested name.
     *
     * [#28412, ADR-0146 D9 item 1] One stored row of a shipped name IS armed:
     * the shipping package's declared `.custom` override. The protocol's view
     * serves it in the package's slot (once, in place of the loader's body),
     * and the boot pull ranks it above the loader's body by its stored
     * binding (`flow-precedence.ts`), so every step arms it, with no receipt.
     * Its removal puts the loader's body back in the view, and each step
     * re-arms that body by one `registerFlow` — never a withdraw first.
     */
    private resolveFlowContenders(ctx: PluginContext, items: readonly unknown[]) {
        const engine = this.engine;
        // [ADR-0150 D3] The same reader `init()` attaches to the engine
        // (`setFlowNameResolver`), asked for a caller with no package — the
        // question `registerFlow` asks — so the collision warning says a name
        // is refused exactly when the engine refuses it.
        const resolver = flowNameResolver(ctx);
        return resolveFlowPrecedence(
            items,
            ctx.logger,
            // [#31696] The loader's set, asked per package too: precedence arms
            // one slot per package that holds the name.
            engine ? (name, packageId) => (packageId === undefined ? engine.packagedFlowOwner(name) : engine.packagedFlowSlotOwner(name, packageId)) : undefined,
            installedManifestsOf(objectqlRegistryOf(ctx)),
            (name) => {
                const resolution = resolver(name, null);
                return resolution?.status === 'refused' ? resolution.message : undefined;
            },
            // [#34402 ruling A, #41306] A package's own stored flow of a name
            // another package ships: its own slot, beside the shipper's.
            flowOwnItemReader(ctx, resolver, engine ? (name, packageId) => engine.packagedFlowSlotOwner(name, packageId) : undefined),
        );
    }

    /**
     * Re-pull flow definitions from the protocol and re-register them into the
     * engine, so a RUNTIME metadata change re-binds flow triggers instead of
     * leaving the engine executing the boot-time definitions. Driven by the
     * `metadata:reloaded` hook, which fires on two runtime events:
     *   1. a dev `os dev` artifact recompile — MetadataPlugin reloads the
     *      artifact from disk and announces; and
     *   2. a Studio package publish — the runtime dispatcher announces after
     *      `publishPackageDrafts` promotes the drafts to active. Without (2), a
     *      flow authored + published while the server runs never bound its
     *      trigger (record-change automations never fired) until the next
     *      restart, even though #2560 fixed the cold-boot bind.
     *
     * Reads `protocol.getMetaItemsForExecution({ type: 'flow' })` — the SAME
     * list #2560's cold-boot bind uses and `GET /meta/flow` serves, without the
     * serving decorations (#20552). It does NOT read the ObjectQL
     * schema registry (a boot-time cache the reload never refreshes) and — the
     * bug this fixes — no longer reads `metadata.list('flow')`, which returns 0
     * in a real running server (it does not surface inline app flows), so the old
     * re-sync was a silent no-op that bound nothing on publish.
     *
     * Every flow in the view is judged again, and only one that changed is
     * registered again ({@link AT_REST_RESYNC}): most publishes change no flow,
     * and re-arming a scheduled one restarts its interval and rewrites its
     * `sys_job` row for nothing.
     *
     * Idempotent and best-effort: registerFlow() re-binds a changed flow's trigger
     * (ScheduleTrigger.start cancels + reschedules), flows removed from the
     * artifact are unregistered so their jobs/triggers stop firing, and any
     * failure is logged without disturbing the rest of the runtime. A failed or
     * unavailable protocol read is a no-op — it never tears down live flows.
     */
    private async resyncFlowsFromProtocol(ctx: PluginContext): Promise<void> {
        if (!this.engine) return;
        const defs = await this.readFlowDefsFromProtocol(ctx);
        if (!defs) return; // unavailable / failed read — do not tear down live flows

        const freshNames = new Set<string>();
        let resynced = 0;
        this.withdrawSlotsGoneFromView(ctx, this.engine, defs);
        // [#20913] Same-named contenders in the view resolve through the ONE
        // precedence the boot pull used — never "last one registered wins".
        for (const entry of this.resolveFlowContenders(ctx, defs)) {
            const held = heldForWinner(this.engine, entry);
            const heldIdentity = slotIdentityOf(this.engine, entry.name, held);
            // [#21725] A publish raises the metadata mutation signal before this
            // re-sync, and the mutation sync armed the published flow from this
            // same stored body. Registering it again would arm it twice per publish.
            const armedFrom = this.mutationArmedFlows.get(winnerMark(entry));
            if (
                armedFrom !== undefined
                && armedFrom === stableStringify(entry.definition)
                && held !== null
            ) {
                if (heldIdentity) freshNames.add(heldIdentity);
                continue;
            }
            try {
                const parsed = this.engine.registerFlow(entry.name, entry.definition as never, armOfWinner(entry), AT_REST_RESYNC);
                const identity = slotIdentityOf(this.engine, entry.name, parsed);
                if (identity) freshNames.add(identity);
                if (parsed !== held) resynced++;
            } catch (err) {
                // The engine keeps the registration it had, if any: still live.
                if (heldIdentity) freshNames.add(heldIdentity);
                // #5048 — see ./thrown-cause-diagnostics.ts.
                ctx.logger.warn('[Automation] flow re-sync: failed to register flow', {
                    flow: entry.name,
                    ...describeThrownForLog(err),
                });
                // [#23316] A flow this refusal leaves unregistered is readable as
                // refused; one the engine still holds keeps that registration.
                this.engine.recordFlowRefusal(entry.name, err);
            }
        }

        // Tear down flows that were synced from a prior artifact but are gone
        // now, so their triggers/jobs (e.g. a scheduled job) stop firing.
        // [#20725] Through `withdrawFlow`, not the `unregisterFlow` door: the
        // artifact dropped them, which ADR-0126 §7.3's removal guard does not
        // judge — see `AutomationEngine.withdrawFlow` for why.
        for (const prev of this.syncedFlowNames) {
            if (!freshNames.has(prev)) {
                try {
                    const { packageId, name } = parseFlowSlotIdentity(prev);
                    this.engine.withdrawFlowSlot(packageId, name);
                } catch {
                    /* best-effort */
                }
            }
        }
        this.syncedFlowNames = freshNames;
        // [#34655, L2 S4] A reload may have changed the loader's set (a hot
        // upgrade of a base package), and the loop above keeps some bodies it
        // did not re-register: a winner the mutation sync armed from this same
        // stored row, and one whose re-registration threw. A declared
        // override's stored body does not change with its base, so the
        // package default the engine read for it must be read again here, not
        // only when a body is registered.
        this.engine.refreshPackagedFlowDefaults();
        // [#21725] Every mark is spent: from here on this re-sync's
        // registrations are the ones the engine holds.
        this.mutationArmedFlows.clear();

        if (resynced > 0) {
            ctx.logger.info(`[Automation] Re-synced ${resynced} flow(s) after metadata reload`);
        }
    }

    /**
     * Bind flows from the protocol's flattened flow view at `kernel:ready`, so
     * record-triggered automations actually bind on a fresh start (#2560).
     * Additive by design — unlike {@link resyncFlowsFromProtocol} it never tears
     * flows down, so a transient empty/failed read at boot can't unbind the flows
     * the boot pull already registered. registerFlow is idempotent, so re-binding
     * a flow the boot pull already registered is harmless.
     *
     * [#21848] …except where this bind REFUSES the flow: then the registration
     * the boot pull made is withdrawn, so a flow refused at load is not left
     * registered, whichever of the two boot steps refused it. The two can
     * disagree because the node-type vocabulary grows between them — a plugin
     * registers its node executor, and with it the descriptor `configSchema`
     * registration checks that node's config keys against, from its own
     * `start()`, after the boot pull, so the pull registered such a flow
     * unjudged and armed it. Leaving that registration in place behind this
     * refusal's warning kept the flow `active` and bound to its trigger.
     * Only the refused name is withdrawn; a failed or empty READ still tears
     * nothing down (the early returns above).
     *
     * [#23316] The refusal is then RECORDED on the engine
     * (`recordFlowRefusal`), so the metadata read serves the stored flow
     * beside `registration: { state: 'refused', reason }` instead of only its
     * stored `status: 'active'`. This bind is the boot's verdict: the boot
     * pull's own refusals are not recorded, because this bind re-judges every
     * flow in the view at `kernel:ready` — a record made there could be
     * contradicted by this same boot (AGENTS.md "Startup registry reads").
     */
    private async syncFlowsFromProtocol(
        ctx: PluginContext,
        phase: 'kernel:ready' | 'kernel:bootstrapped' = 'kernel:ready',
        read?: Array<{ name?: string }>,
    ): Promise<void> {
        if (!this.engine) return;
        const defs = read ?? await this.readFlowDefsFromProtocol(ctx);
        if (!defs) return;
        // [#33049] What this bind read, for the `kernel:bootstrapped` pass.
        this.bootFlowViewFingerprint = flowViewFingerprint(defs);
        let bound = 0;
        // [#20913] Through the boot pull's own precedence decision — see
        // {@link resolveFlowContenders}. registerFlow is idempotent, so
        // re-binding the body the boot pull armed is safe.
        for (const entry of this.resolveFlowContenders(ctx, defs)) {
            try {
                const parsed = this.engine.registerFlow(entry.name, entry.definition as never, armOfWinner(entry), AT_REST_ARMING);
                const identity = slotIdentityOf(this.engine, entry.name, parsed);
                if (identity) this.syncedFlowNames.add(identity);
                bound++;
            } catch (err) {
                // #5048 — see ./thrown-cause-diagnostics.ts.
                ctx.logger.warn('[Automation] cold-boot flow bind: failed to register flow', {
                    flow: entry.name,
                    ...describeThrownForLog(err),
                });
                // [#21848] The boot pull's registration of this flow does not
                // outlive this refusal — see the docblock.
                const held = heldForWinner(this.engine, entry);
                const heldIdentity = slotIdentityOf(this.engine, entry.name, held);
                if (heldIdentity) {
                    const { packageId } = parseFlowSlotIdentity(heldIdentity);
                    this.engine.withdrawFlowSlot(packageId, entry.name);
                    this.syncedFlowNames.delete(heldIdentity);
                }
                // [#23316] …and the refusal is readable: the engine holds
                // nothing under the name now, so the metadata read serves the
                // stored flow beside `registration: refused` and this error.
                this.engine.recordFlowRefusal(entry.name, err);
            }
        }
        if (bound > 0) {
            ctx.logger.info(`[Automation] Bound ${bound} flow(s) from the protocol at ${phase}`);
        }
    }

    /**
     * [#33049] The `kernel:bootstrapped` pass: bind again, through the same
     * additive {@link syncFlowsFromProtocol}, when the protocol's flow view
     * differs from the one the `kernel:ready` bind read, so a package a plugin
     * registered after that bind (the install-local rehydrate) has its flows
     * registered whatever the plugin order. An unchanged view binds nothing;
     * a bind that never read a view (no protocol) leaves this pass nothing to
     * compare, and it does nothing. Runs on the flow sync queue, before the
     * flow holders seal.
     */
    private async bindFlowsRegisteredDuringBoot(ctx: PluginContext): Promise<void> {
        if (!this.engine || this.destroyed) return;
        if (this.bootFlowViewFingerprint === undefined) return;
        const defs = await this.readFlowDefsFromProtocol(ctx);
        if (!defs) return;
        if (flowViewFingerprint(defs) === this.bootFlowViewFingerprint) return;
        await this.syncFlowsFromProtocol(ctx, 'kernel:bootstrapped', defs);
    }

    /**
     * [#21725] Run `job` on the flow sync queue: after every flow sync queued
     * before it, before every one queued after. The returned promise settles
     * with the job; the queue itself never rejects, so one failed job does
     * not stall the next.
     */
    private enqueueFlowSync(job: () => Promise<void>): Promise<void> {
        const run = this.flowSyncQueue.then(job);
        this.flowSyncQueue = run.catch(() => undefined);
        return run;
    }

    /**
     * [#21725] Arm, re-arm and disarm flows as the metadata store changes,
     * on the signal every metadata write raises: `protocol.onMetadataMutation`,
     * the one ObjectQL already re-binds authored hooks and actions on. One
     * door, one arming rule — a flow saved active through
     * `PUT /api/v1/meta/flow/:name` stayed unregistered until a restart while
     * a hook or an action saved through the same door went live.
     *
     * The protocol raises it after every write lands: a save, a publish (per
     * item and publish-drafts), a delete, a revert and a rollback — and, on a
     * cluster, once more on every peer replica after that replica converged.
     * A `draft` save leaves the live row as it was, so it changes nothing here.
     *
     * The listener only records the name: the protocol's fan-out is
     * synchronous and fire-and-forget, so the re-read and the registrations
     * run on the flow sync queue ({@link syncMutatedFlows}). The save's own
     * answer therefore precedes the arming by that one read.
     *
     * [#28002] A `connector` mutation queues a connector reconcile instead
     * ({@link queueConnectorMutationReconcile}); every other type is ignored.
     *
     * Resolved at `start()`, once every plugin has inited, so a protocol that
     * registers after this plugin is seen.
     */
    private subscribeFlowMutations(ctx: PluginContext): void {
        let protocol: {
            onMetadataMutation?(listener: (evt: MetadataMutationEvent) => void): () => void;
            saveMetaItem?: unknown;
        } | undefined;
        try {
            protocol = ctx.getService('protocol');
        } catch {
            protocol = undefined;
        }
        // No metadata store: flows come from code only, and nothing saves one.
        if (!protocol) return;
        if (typeof protocol.onMetadataMutation !== 'function') {
            if (typeof protocol.saveMetaItem === 'function') {
                ctx.logger.warn(
                    '[Automation] the metadata protocol raises no mutation signal — a flow saved, deactivated or deleted '
                        + 'through it is armed or disarmed only by a publish or a restart. Run a metadata protocol that '
                        + 'offers onMetadataMutation.',
                );
            }
            return;
        }
        this.unsubscribeFlowMutations = protocol.onMetadataMutation((evt) => {
            if (!evt || evt.state === 'draft') return;
            if (typeof evt.name !== 'string' || evt.name === '') return;
            if (evt.type === 'connector') {
                this.queueConnectorMutationReconcile(ctx);
                return;
            }
            if (evt.type !== 'flow') return;
            const idle = this.pendingFlowMutations.size === 0;
            this.pendingFlowMutations.add(evt.name);
            // One queued sync drains every name reported before it starts.
            if (idle) void this.enqueueFlowSync(() => this.syncMutatedFlows(ctx)).catch(() => undefined);
        });
    }

    /**
     * [#28002] Reconcile this replica's connectors after a connector was saved
     * active, published or deleted — the reconcile `metadata:reloaded` runs
     * ({@link materializeDeclaredConnectors}, soft mode), on the reconcile
     * queue. The mutation signal is what reaches a PEER: lane 2 of the cluster
     * family replays a write made on another replica into this protocol's
     * listeners, while `metadata:reloaded` is a kernel-local hook. It also
     * covers a direct active save (`PUT /api/v1/meta/connector/:name`), which
     * raises no reload anywhere.
     *
     * A publish on this replica raises both signals; the second reconcile
     * finds every signature unchanged and leaves the instances alone.
     * Coalesced: a reconcile queued and not yet started answers every
     * connector mutation reported before it starts.
     *
     * [#33839] Then the descriptor audit `metadata:reloaded` runs, on the same
     * queue so it judges the registry this reconcile left: a catalog
     * descriptor saved active is reported as inert without waiting for a
     * publish or a restart, and a publish's second audit stays quiet
     * ({@link auditDeclaredConnectors}).
     */
    private queueConnectorMutationReconcile(ctx: PluginContext): void {
        if (this.connectorMutationReconcilePending) return;
        this.connectorMutationReconcilePending = true;
        void this.onReconcileQueue(async () => {
            this.connectorMutationReconcilePending = false;
            await this.reconcileDeclaredConnectors(ctx, { fatal: false });
            await this.auditDeclaredConnectors(ctx);
        }).catch((err) => {
            ctx.logger.warn(
                '[Automation] reconciling the connectors after a connector metadata change failed; '
                    + 'the next metadata reload or restart reconciles them.',
                describeThrownForLog(err),
            );
        });
    }

    /**
     * [#21725] Make the engine's registration of each reported flow follow its
     * stored state — what a restart would arm, without the restart:
     *
     *  - **in the view** — re-read through the protocol's execution view, the
     *    one read the `kernel:ready` bind and the `metadata:reloaded` re-sync
     *    make, through the same precedence ({@link resolveFlowContenders}) —
     *    it is registered. `registerFlow` arms it, or, for a `status` of
     *    `'obsolete'` or `'invalid'`, keeps it registered and disarmed, exactly
     *    as the boot registers such a flow;
     *  - **gone from the view** (deleted) — it is unregistered, through
     *    `withdrawFlow` as the re-sync's teardown is. Only a flow this plugin
     *    armed from the view: a flow a caller registered straight into the
     *    engine, with no stored row, is not the store's to take away;
     *  - **gone for one package, held by another** ([#42772]) — the same, for
     *    that package's slot only: the other package's flow stays armed.
     *
     * The read names no organization, as the boot's does, so a mutation never
     * arms a flow beyond the reach the boot gives it. A definition the engine
     * already holds — `PUT /api/v1/automation/:name` judges, then saves, then registers —
     * is not registered a second time. A failed read changes nothing.
     */
    private async syncMutatedFlows(ctx: PluginContext): Promise<void> {
        const names = [...this.pendingFlowMutations];
        this.pendingFlowMutations.clear();
        const engine = this.engine;
        if (!engine || this.destroyed || names.length === 0) return;
        // [#20790] A mutation replayed from a peer replica stored its credentials there.
        await this.loadCredentialIndex(ctx, 'a metadata mutation');
        const defs = await this.readFlowDefsFromProtocol(ctx);
        if (!defs) return;
        const reported = new Set(names);
        const contenders = defs.filter((def) => typeof def?.name === 'string' && reported.has(def.name));
        const armed: string[] = [];
        const unregistered: string[] = [];
        unregistered.push(...this.withdrawSlotsGoneFromView(ctx, engine, contenders));
        // [#31696] A name two packages hold has a winner per package.
        const resolved = new Map<string, FlowPrecedenceWinner[]>();
        for (const entry of this.resolveFlowContenders(ctx, contenders)) {
            resolved.set(entry.name, [...(resolved.get(entry.name) ?? []), entry]);
        }

        for (const name of names) {
            const entries = resolved.get(name);
            if (!entries) {
                const synced = [...this.syncedFlowNames].filter((identity) => parseFlowSlotIdentity(identity).name === name);
                if (synced.length === 0) continue;
                for (const mark of [...this.mutationArmedFlows.keys()]) {
                    if (parseFlowSlotIdentity(mark).name === name) this.mutationArmedFlows.delete(mark);
                }
                unregistered.push(...this.withdrawSyncedSlots(ctx, engine, synced));
                continue;
            }
            for (const entry of entries) {
                const held = heldForWinner(engine, entry);
                const heldIdentity = slotIdentityOf(engine, name, held);
                if (heldIdentity) this.syncedFlowNames.add(heldIdentity);
                if (held && holdsFlowDefinition(engine, name, held, entry.definition)) continue;
                try {
                    const parsed = engine.registerFlow(name, entry.definition as never, armOfWinner(entry), AT_REST_ARMING);
                    const identity = slotIdentityOf(engine, name, parsed);
                    if (identity) this.syncedFlowNames.add(identity);
                    this.mutationArmedFlows.set(winnerMark(entry), stableStringify(entry.definition));
                    armed.push(name);
                } catch (err) {
                    // #5048 — see ./thrown-cause-diagnostics.ts.
                    ctx.logger.warn(
                        '[Automation] a flow changed in the metadata store could not be registered — the engine keeps the '
                            + 'registration it had, if any',
                        { flow: name, ...describeThrownForLog(err) },
                    );
                    // [#23316] With none to keep, the stored flow is readable as refused.
                    engine.recordFlowRefusal(name, err);
                }
            }
        }
        if (armed.length > 0 || unregistered.length > 0) {
            ctx.logger.info(
                `[Automation] Followed a metadata change: registered ${armed.length} flow(s)`
                    + `${armed.length > 0 ? ` (${armed.join(', ')})` : ''}, unregistered ${unregistered.length}`
                    + `${unregistered.length > 0 ? ` (${unregistered.join(', ')})` : ''}`,
            );
        }
    }

    /**
     * [#42772] Withdraw every flow slot whose package `view` no longer serves
     * the name for, while another package still holds it
     * ({@link slotsGoneFromView}): the package's flow was deleted, or the
     * package was disabled. Both syncs that take flows away call it, BEFORE they
     * ask precedence and never after the winners register: while such a slot
     * stands, the engine answers no one owner for the name, so the flow that is
     * left ranks as a stored row and is refused over two slots. A name `view`
     * does not serve at all is each sync's own teardown.
     */
    private withdrawSlotsGoneFromView(
        ctx: PluginContext,
        engine: AutomationEngine,
        view: ReadonlyArray<{ name?: string }>,
    ): string[] {
        const contenders = new Map<string, unknown[]>();
        for (const def of view) {
            if (typeof def?.name !== 'string' || def.name === '') continue;
            contenders.set(def.name, [...(contenders.get(def.name) ?? []), def]);
        }
        const gone = [...contenders].flatMap(([name, items]) => slotsGoneFromView(engine, name, items, this.syncedFlowNames));
        for (const identity of gone) this.mutationArmedFlows.delete(identity);
        return this.withdrawSyncedSlots(ctx, engine, gone);
    }

    /**
     * Withdraw the slots `identities` name, which this plugin armed from the
     * view and the view no longer serves. Answers the flow name of each slot
     * withdrawn; one the engine no longer holds is only forgotten.
     */
    private withdrawSyncedSlots(ctx: PluginContext, engine: AutomationEngine, identities: readonly string[]): string[] {
        const withdrawn: string[] = [];
        for (const identity of identities) {
            this.syncedFlowNames.delete(identity);
            const { packageId, name } = parseFlowSlotIdentity(identity);
            if (engine.getFlowSlot(packageId, name) === null) continue;
            try {
                engine.withdrawFlowSlot(packageId, name);
                withdrawn.push(name);
            } catch (err) {
                ctx.logger.warn('[Automation] a flow the metadata store no longer serves could not be unregistered', {
                    flow: name,
                    ...describeThrownForLog(err),
                });
            }
        }
        return withdrawn;
    }

    async destroy(): Promise<void> {
        // Stop the degraded-instance retry loop first (#3017): mark destroyed so
        // an already-queued reconcile no-ops, and cancel any armed timer.
        this.destroyed = true;
        // [#27428] No peer credential write reconciles after shutdown.
        this.detachCredentialClusterPubSub();
        // [#20790] No credential move after shutdown, and none left in flight.
        this.unsubscribeCryptoProvider?.();
        this.unsubscribeCryptoProvider = undefined;
        await this.credentialMigration.catch(() => undefined);
        // [#21725] No flow sync after shutdown, and none left in flight.
        this.unsubscribeFlowMutations?.();
        this.unsubscribeFlowMutations = undefined;
        this.pendingFlowMutations.clear();
        await this.flowSyncQueue;
        // [ADR-0153 D4] A purge ends after the batch it is in, and its run record says so.
        // [ADR-0153 D7] A pull somebody started gets the time a scheduled one gets.
        await Promise.all([this.syncPurger.stop(), this.syncPullStarter.stop()]);
        // [ADR-0153 D7] No run record is judged after shutdown.
        this.interruptedSyncRuns?.stop();
        this.clearDeclarativeRetryTimer();
        this.degradedInstances.clear();
        // Tear down materialized provider-bound connectors (ADR-0097) — e.g. an
        // MCP connection's close — in reverse registration order, best-effort, so
        // no socket / child process leaks. The engine (and its registry) is dropped
        // right after, so unregistering the connectors themselves is unnecessary.
        // Teardown failures never fail shutdown (swallowed).
        for (const [, tracked] of [...this.materializedConnectors].reverse()) {
            if (!tracked.close) continue;
            try {
                await tracked.close();
            } catch {
                /* best-effort */
            }
        }
        this.materializedConnectors.clear();
        this.engine = undefined;
    }
}
