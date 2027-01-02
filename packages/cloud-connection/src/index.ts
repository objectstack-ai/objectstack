// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/cloud-connection — the runtime-side client for an ObjectStack
 * cloud control plane (cloud ADR-0008).
 *
 * Connects any ObjectStack runtime — vanilla `objectstack dev`, a self-hosted
 * single-environment deployment, or a multi-tenant fleet — to a control plane
 * for package distribution. Capability progresses with binding:
 *
 *   Unbound (anonymous)
 *     - public marketplace browse proxy   (MarketplaceProxyPlugin → /api/v1/marketplace/*)
 *     - install-local: install public packages into THIS runtime's kernel
 *       (MarketplaceInstallLocalPlugin → /api/v1/marketplace/install-local)
 *   Bound (device-code → sys_cloud_connection)
 *     - status / bind/start / bind/poll, org catalog ("Your organization"),
 *       installed views, control-plane installs
 *       (CloudConnectionPlugin → /api/v1/cloud-connection/*)
 *   SPA discovery
 *     - RuntimeConfigPlugin → /api/v1/runtime/config feature flags
 *
 * The mechanism is open; the *policy* (which plan unlocks what, entitlement
 * for paid packages, org catalog filtering) lives server-side in the control
 * plane and — for plan-derived flags — in the host via
 * `RuntimeConfigPluginConfig.resolvePlanFeatures`. `OS_CLOUD_URL=off`
 * disables every remote call (air-gapped installs keep working via inline
 * manifests).
 */

export { DEFAULT_CLOUD_URL, resolveCloudUrl } from './cloud-url.js';
export {
    resolveMarketplacePublicBaseUrl,
    publicMarketplaceKeyForApiPath,
} from './marketplace-public-url.js';
export { MarketplaceProxyPlugin } from './marketplace-proxy-plugin.js';
export type { MarketplaceProxyPluginConfig } from './marketplace-proxy-plugin.js';
export { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
export type { MarketplaceInstallLocalPluginConfig } from './marketplace-install-local-plugin.js';
// [#48201] Keeps which packages are switched off in the shared database, for the host that composes it.
export { SharedPackageStatePlugin } from './shared-package-state.js';
// [#48202] What is installed, for a start that asks the shared database before its kernel stands.
export { databaseIsShared, PackageRecords } from './package-records.js';
export type { PackageRecordDriver } from './package-records.js';
// [#47976] The bound the install door reads a package under, so a client can name it before it sends one.
export { MAX_INSTALL_BODY_BYTES } from './request-json-body.js';
// [#32176] The install-local doors' multi-replica refusal message, spelled once,
// so `os package install`'s pin reads the same text the door answers.
export { multiReplicaInstallLocalRefusalMessage } from './marketplace-install-local-plugin.js';
// The access adjustments a package body carries that an install does not take
// as they are (ADR-0168 D3), the one answer the pair install door's refusals
// read, so `os package export` never presents such a package as installable.
export { pairCarriedAccessAdjustments } from './marketplace-install-local-customization-pair.js';
export type { PairCarriedAccessAdjustment } from './marketplace-install-local-customization-pair.js';

// [#42663] The sentences of an access upgrade refusal's findings, as the
// install-local door words them, so a host's own install door asks for the
// same acknowledgement in the same words.
export { describeAccessFindings } from './access-upgrade-findings.js';
export type { AccessFinding, AccessUpgradeCheckAnswer, AccessUpgradeFindings } from './access-upgrade-findings.js';
// [#31801, cloud#3862] The install door's declared-rename planner, read-only,
// on the kernel service INSTALL_RENAME_PLANNER_SERVICE: what an install of a
// version would carry and refuse on this environment's tables, answered by the
// door's own rule, so a hosted install can ask before it writes.
export { INSTALL_RENAME_PLANNER_SERVICE } from './marketplace-install-declared-renames.js';
// [#31895, cloud#3862] The same planner with no install door: a plugin that
// registers that one service and nothing else (no route, no install ledger),
// for a kernel that does not mount MarketplaceInstallLocalPlugin.
export { MarketplaceInstallRenamePlannerPlugin } from './marketplace-install-rename-planner.js';
export type {
    InstallRenameCarry,
    InstallRenamePlan,
    InstallRenamePlanRequest,
    InstallRenamePlannedCarry,
    InstallRenamePlanner,
    InstallRenameRefusal,
    InstallRenameRefusalReason,
} from './marketplace-install-declared-renames.js';
// [#33724] The NOT NULL relax a package install owes its own declarations
// (`storage: { notNull: false }`): the install door calls it after its schema
// sync, and so can a host's own install door, with the same data engine.
export { declaredNullableColumns, relaxInstallDeclaredNotNull } from './marketplace-install-declared-relaxations.js';
export type {
    InstallRelaxDriver,
    InstallRelaxEngine,
    InstallRelaxEntry,
    InstallRelaxReport,
} from './marketplace-install-declared-relaxations.js';
// [#43574] The one delete loop of a sample-data purge, with the rule that a
// record the seed did not create is never deleted along with a sample row. A
// host whose own purge already holds the sample rows' ids calls it with them.
export { deleteSampleRows } from './marketplace-install-local-purge.js';
export type { DeleteSampleRowsInput, KeptSampleRows, SamplePurgeOutcome } from './marketplace-install-local-purge.js';
export type { RowRef, SeedRowGuardEngine } from './marketplace-install-local-purge-guard.js';
// [#48056] Whether the seed created a row, or somebody else did: the one rule,
// for a host whose own cleanup starts from row ids and must ask it first.
export { readSampleOrigins } from './marketplace-install-local-sample-origin.js';
export type { SampleCandidate, SampleOrigin, SampleOriginEngine } from './marketplace-install-local-sample-origin.js';
// [#43415] Which addresses an app opens to callers who are not signed in, as
// this runtime serves them: a host that installs packages without the
// install-local ledger lists them with the rule the install answer uses.
export { openAddressesOfPackages } from './marketplace-install-local-open-addresses.js';
export type { AnsweredOpenAddress, InstalledOpenAddress, PublicFormServices } from './marketplace-install-local-open-addresses.js';
// cloud ADR-0007 step ⑤ — the local desired-state ledger, exported as a first-class
// seam so hosts/reconcilers can read the same ledger without going through HTTP.
export {
    LocalManifestSource,
    DEFAULT_INSTALLED_PACKAGES_DIR,
    INSTALLED_PACKAGES_HOME_SUBDIR,
    FRESH_HOME_CHANNEL_ENV,
    resolveInstalledPackagesDir,
} from './local-manifest-source.js';
export type { InstalledPackagesLocation, LegacyLedgerAdoption } from './local-manifest-source.js';
// The RETURN CONTRACTS of both read paths are part of that seam. `list()`
// reports what it could NOT read alongside what it could (#5413), so a consumer
// cannot mistake half a ledger for a whole one; `read()` separates "never
// installed" from "installed but unreadable" (#5426), so a consumer that meant
// the first cannot silently answer for the second. Both carry the thrower's own
// object in a `SkippedManifestEntry`.
export type {
    InstalledManifestEntry,
    InstalledManifestListing,
    InstalledManifestLookup,
    SkippedManifestEntry,
} from './local-manifest-source.js';
// [#44895] What a boot that only reads the deployment registered of the ledger, and what it could not.
export type { InstalledPackageNotRead, InstalledPackagesReading } from './installed-packages-reading.js';
// [#48202] What a start mounts because an installed app requires it: the read of the ledger, and what the start tells the door.
export { installedAppsRequiring } from './marketplace-install-local-plugin.js';
export { INSTALLED_APP_CAPABILITIES_SERVICE } from './marketplace-install-local-missing-capabilities.js';
export type { InstalledAppCapabilitiesDeclaration } from './marketplace-install-local-missing-capabilities.js';
export { CloudConnectionPlugin, createCloudConnectionPlugin } from './cloud-connection-plugin.js';
export type { CloudConnectionPluginConfig } from './cloud-connection-plugin.js';
export { RuntimeConfigPlugin } from './runtime-config-plugin.js';
// [#41119] Was this deployment started from a code project? The CLI's serve
// boot registers the declaration; the runtime config serves its presence.
export { CODE_PROJECT_SERVICE, isCodeProjectDeployment } from './runtime-config-code-project.js';
export type { CodeProjectDeclaration } from './runtime-config-code-project.js';
export type { RuntimeConfigPluginConfig, RuntimeFeatureOverrides, RuntimeConfigPlanFeatures, PlatformStage } from './runtime-config-plugin.js';
// #12681 — the SPA's client error-reporting SOURCE carried on that payload,
// and the canonical fail-closed way to read it. The reader is exported
// deliberately: "no DSN means do not send" is a claim about consumer code, and
// a consumer writing its own `?.` chain is one loose truthiness check away
// from re-opening the PII leak on exactly the legacy payloads the guarantee is
// for. (Supersedes the #10805 `isClientErrorReportingAllowed` permission
// reader, removed with the boolean it read.)
export {
    readClientErrorReporting,
    redactDsn,
    CLIENT_ERROR_REPORTING_DSN_ENV,
    CLIENT_ERROR_REPORTING_PII_ENV,
    CLIENT_ERROR_REPORTING_ENVIRONMENT_ENV,
    CLIENT_ERROR_REPORTING_TRACES_RATE_ENV,
    CLIENT_ERROR_REPORTING_REPLAY_RATE_ENV,
    DEFAULT_TRACES_SAMPLE_RATE,
    DEFAULT_REPLAYS_ON_ERROR_SAMPLE_RATE,
} from './telemetry-posture.js';
export type { RuntimeTelemetryPosture, ClientErrorReportingConfig } from './telemetry-posture.js';
// cloud ADR-0008 consumption side — the self-hosted credential ledger (bind
// persists the oscc_ bearer here; forwards present it to the control plane).
export { ConnectionCredentialStore, DEFAULT_CONNECTION_CREDENTIAL_PATH } from './connection-credential-store.js';
export type { StoredConnectionCredential } from './connection-credential-store.js';
// [#31554] Where the binding credential lives for this boot: the file above on a
// single node, the shared encrypted database row when several replicas are
// declared over the Redis cluster driver. A reader outside the plugin asks
// CLOUD_BINDING_CREDENTIAL_SERVICE, never the file.
export {
    CLOUD_BINDING_CREDENTIAL_OBJECT,
    CLOUD_BINDING_CREDENTIAL_SERVICE,
    CLOUD_BINDING_SHARED_CLUSTER_DRIVER,
    SHARED_CREDENTIAL_REFRESH_MS,
    SharedConnectionCredentialLedger,
    SharedCredentialUnavailableError,
    fileCredentialLedger,
    sharesCloudBindingCredential,
} from './connection-credential-ledger.js';
export type {
    BindingCredentialEngine,
    CloudBindingCredentialReader,
    ConnectionCredentialLedger,
} from './connection-credential-ledger.js';
// The one read before the kernel: the host's config reads the shared row for
// the multi-node licence gate, bounded, read-only, and soft on failure.
export { PREBOOT_CREDENTIAL_TIMEOUT_MS, readCloudBindingCredentialBeforeBoot } from './connection-credential-preboot.js';
export type { CloudBindingCredentialBeforeBoot, CloudBindingCredentialBeforeBootOptions } from './connection-credential-preboot.js';
export { SysCloudBindingCredential } from './sys-cloud-binding-credential.object.js';
export { CloudConnectionSettingsPage, CLOUD_CONNECTION_UI_BUNDLE } from './cloud-connection-ui.js';
export { MARKETPLACE_BROWSE_UI_BUNDLE } from './marketplace-ui.js';

// [#48217] What a host registers so an app's page can purge its sample data on a hosted environment.
export { SAMPLE_DATA_CLEANUP_SERVICE } from './cloud-connection-sample-data.js';
export type {
    KeptSampleData, SampleDataCleanup, SampleDataCount, SampleDataPurge, SampleDataRequest,
} from './cloud-connection-sample-data.js';
