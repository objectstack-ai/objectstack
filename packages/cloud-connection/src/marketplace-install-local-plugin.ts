// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MarketplaceInstallLocalPlugin
 *
 * Installs marketplace packages into THIS runtime's kernel as opposed to a
 * remote cloud environment. Conceptually different from cloud install in
 * three important ways:
 *
 *   1. Single target — the local kernel is the only install target; there
 *      is no `sys_environment` picker.
 *   2. Manifests are cached on disk — once installed, the package is
 *      runnable offline. Cloud is only needed during the install action
 *      itself (to fetch the manifest snapshot).
 *   3. Coexists with user-authored apps — the local runtime usually has
 *      its own `objectstack.config.ts` declared apps. Install refuses to
 *      overwrite a manifest_id that's already registered to avoid silently
 *      replacing user code.
 *
 * Endpoints (mounted by `start()` on the `kernel:ready` hook):
 *
 *   POST   /api/v1/marketplace/install-local
 *          body: { packageId: string, versionId?: string }   (default: "latest")
 *          → fetches manifest from cloud, caches to disk, registers via
 *            the kernel's `manifest` service. Returns the installed entry.
 *            The manifest's `id` is parsed through `ManifestSchema.shape.id`
 *            before anything else looks at it; an id the declaration refuses
 *            answers `PLUGIN_MANIFEST_INVALID` (400 for an inline manifest,
 *            502 for a cloud snapshot) and nothing is registered or written.
 *            So is its `namespace`, through `ManifestSchema.shape.namespace`
 *            (#33922): absent is admitted, a value the declaration refuses
 *            answers `PLUGIN_MANIFEST_INVALID` the same way.
 *            A package declaring code this door cannot run answers
 *            `VALIDATION_ERROR` (422) the same way: an enabled job with no
 *            `body`, or one whose `body` the declaration refuses (#21585), and
 *            a hook with no `body` (#21585) — a function-name `handler` is code
 *            no JSON door carries. The package's job bodies are scheduled on
 *            install and on every rehydrate; on a rehydrate, a hook with no
 *            `body` that an older build installed is warned and NOT bound.
 *            A manifest whose `engines.protocol` excludes this runtime's major
 *            answers `OS_PROTOCOL_INCOMPATIBLE` (422) with the handshake's
 *            diagnostic in `error.details`, the answer `POST /api/v1/packages`
 *            gives (ADR-0087 D1, #21762), and nothing is registered or written.
 *            The answer's `hotLoaded` says whether the running kernel's
 *            `manifest.register` resolved (#22695). An inline manifest whose
 *            register throws is refused (`PLUGIN_REGISTER_FAILED`, 422), and
 *            so is a cloud-fetched one whose register the engine REFUSED — a
 *            throw declaring a 4xx status of its own (#31478): a name another
 *            holder holds (its namespace, a position, permission set or
 *            capability name, a bare name; #25366, #31296, #31392), a default
 *            record page, an object another package owns, a picklist or a
 *            bound action's object nobody declares, a body its schema refuses.
 *            No restart heals a refusal, so nothing is registered or written.
 *            A cloud-fetched register failure that declares no 4xx (the
 *            runtime's own fault) takes the lenient path: still installed,
 *            answering `200` with `hotLoaded: false` and the register error's
 *            message as `hotLoadError` — in the ledger, loaded at the next
 *            restart.
 *
 *          [#46064] A menu entry the save door refuses is refused here in both
 *          modes, `422 INVALID_METADATA`, before any write (step 1c-navigation).
 *          [#48059] A `sample: false` dataset on an object its package does not
 *          define is refused in both modes, `422 VALIDATION_ERROR`, before any
 *          write (step 1c-needed-seeds).
 *          [#47696] A flow the automation engine would not register is refused
 *          on a managed install, `422 INVALID_METADATA`, before any write
 *          (step 1c-flows).
 *
 *          `installMode: 'managed' | 'unmanaged'` (ADR-0131 D6; absent means
 *          `managed`, the key parsed against `InstallModeSchema`) chooses
 *          HOW the package is installed, on either source:
 *            - `managed`: everything above — registered as code, ledgered,
 *              upgradeable. Refused `409 RESOURCE_CONFLICT` when a WRITABLE
 *              base holds the package's namespace (an unmanaged copy of it),
 *              naming the base, before any write.
 *            - `unmanaged`: the package's metadata is copied ONCE into a new
 *              writable base in the environment ledger
 *              (`importUnmanagedPackage`): the environment's own metadata,
 *              which the next save edits, followed by no upgrade. The
 *              package's protection lock is not copied, in either spelling
 *              (`_lock`, or a `protection` block on a type that declares
 *              one): the answer's `strippedLocks` names each lock dropped,
 *              with the package's reason (ADR-0010 §3.3 and Phase 4.3; the
 *              ruling on the D6 lock fork, record 6119681934);
 *              nothing is registered, ledgered or rehydrated under the
 *              package's id, and its sample data is not loaded. Refused
 *              `409 UNMANAGED_INSTALL_WALLED_POSTURE` on a deployment whose
 *              REQUESTED tenancy posture walls organizations: after the
 *              payload check, step 1b (package id), the ADR-0131 D3
 *              walled-catalog refusal and step 1c (protocol handshake),
 *              none of which writes, and before any write.
 *              [#30794] `targetNamespace` (optional) renames the copy into
 *              a namespace of its own — the import's rename-on-install:
 *              every copied object name takes it, every reference follows,
 *              and the answer's `installedFrom.namespace` records the
 *              source's. Absent, the copy keeps the package's namespace.
 *              [#30808] `seedSampleData: true` (optional, off by default)
 *              copies the package's sample data too: each seed dataset is
 *              written into the new base as one `seed` item — the copy's seed
 *              receipt in the environment ledger, its `object` following the
 *              rename and its records verbatim — inside the import's
 *              all-or-nothing copy, and the rows are then loaded from those
 *              stored bodies, in load order, owned by the installer
 *              (`owner_id` / `created_by`, ordinary permissions; #30324, #30680).
 *              The answer's `seeded` reports the load. The purge door then
 *              removes exactly those rows for the base's id; the reseed door
 *              loads them again from the same receipt — also how a first load
 *              that failed (`seed-receipt-unread`, `seed-error`) is retried —
 *              and the count door counts them (#31425). Off, the copy loads
 *              none and says so (`seeded.mode: 'skipped'`). Uninstalling the
 *              copy is `DELETE /api/v1/packages/:baseId`, which drops the
 *              copy's object tables with their rows unless `keepData: true`
 *              keeps them all, sample rows included; this door does not purge
 *              on uninstall.
 *          `targetNamespace` beside a `managed` install (or no `installMode`)
 *          answers `400 INVALID_REQUEST` before anything is fetched: a
 *          managed install is never renamed, it keeps its upgrade channel.
 *          So does `seedSampleData` beside one — a managed install always
 *          loads its sample data — and a `seedSampleData` that is not a
 *          boolean.
 *          [#39798, ruling 7591829901 D1] A managed install reads
 *          `earlierSampleData: 'ask' | 'keep'` (absent means `keep`): what it
 *          does about sample rows an EARLIER install of the package left (an
 *          uninstall keeps every record). `keep` loads beside them. `ask`, on
 *          a first install that finds such rows in scope, holds the load and
 *          answers `seeded: { mode: 'skipped', reason: 'earlier-sample-data',
 *          earlierSampleData: { count, locales, kept? } }` (`count` and `kept`
 *          read as in the sample-data count: the rows a purge would delete,
 *          and the ones it would leave); the ledger entry records
 *          it (`sampleDataNotLoaded`) and the installer then keeps them and
 *          loads (the reseed door), clears them (the purge door) and loads, or
 *          stops there. Another value, or the key beside an unmanaged install,
 *          answers `400 INVALID_REQUEST` before anything is written.
 *          A mode the package's `installModes` does not permit answers
 *          `422 INSTALL_MODE_NOT_PERMITTED`, before any write.
 *          Either mode reads the body's `withheldMaps` — the connector header
 *          and environment maps a package export withheld whole (#28640
 *          ruling ③A) — accepts the package, and names each map in its
 *          answer's `withheldMaps` and in one `warn` line; a list the export's
 *          declaration refuses answers `PLUGIN_MANIFEST_INVALID` (400 inline,
 *          502 cloud), before any write.
 *
 *          [ADR-0126 §6 wall 3] A managed RE-install over an installed package
 *          asks the security plugin's access upgrade check
 *          (`security.accessUpgradeCheck`) what the upgrade would un-make: a
 *          switch-off a vendor rename re-enables, a switch, clone reference or
 *          sharing rule row whose name it no longer ships, a sharing rule name
 *          collision, a field deny a customer's set lacks. A finding answers
 *          `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED` with `details.findings`
 *          and the finding set's token, before any write; the same request
 *          with `confirmAccessUpgrade: <token>` installs, and records the
 *          confirmation in the ledger entry. A check that could not read
 *          answers `503 SERVICE_UNAVAILABLE`. Under a wall only the operator
 *          reaches this step (ADR-0131 D12 items 7–8). [ADR-0168 D2, D4] The
 *          same check lists the customer's access adjustments the upgrade
 *          meets, every standing one with the fail-open classes first, in the
 *          refusal's `details.adjustments` and the answer's
 *          `accessAdjustments`. [ruling 7882563871] A fail-open one this
 *          upgrade changes against the installed version is also a finding:
 *          it refuses the upgrade and is in the token; an unchanged one is
 *          listed, never asked.
 *
 *          [epic cloud#3652 D3, #30885] After that check, a field rename the
 *          package declares (`renamedFrom`) is read against the physical
 *          table, before any write: each old column is carried to its new
 *          key right before the new version registers (and put back if the
 *          register fails), and the answer names each in `renamesCarried`. A
 *          declaration the carry cannot honour — the old key a platform
 *          column or still live, claimed twice, both columns present, two old
 *          columns, a destructive type change, an index that cannot follow,
 *          a transport that renames no column, or an extension naming a key
 *          its own package never contributed — answers `422
 *          VALIDATION_ERROR` with `details.refusals`, naming the field, the
 *          old key and the reason. A rename this runtime cannot read the
 *          table for answers `503 SERVICE_UNAVAILABLE`.
 *
 *          [epic cloud#3652 Q3, #30884] Then the same managed RE-install is
 *          compared with the installed version (its ledger entry) by the
 *          package upgrade plan, before any write. A stored field removed while
 *          one is added with nothing linking them (a suspected rename), or a
 *          type change the drift categories call `needs_confirm` or
 *          `destructive`, answers `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`
 *          with `details.findings` and the finding set's token; the same
 *          request with `confirmSchemaUpgrade: <token>` installs and records
 *          the confirmation in the ledger entry. An orphaned install (the
 *          registry serves it, the ledger holds no record) is compared against
 *          the body the registry serves. A record of the installed version
 *          that will not parse, or no installed body anywhere (an entry or an
 *          orphan's registry row carrying none), answers the same 409 with one
 *          finding naming it (`installed_record_unreadable` /
 *          `installed_record_missing`): no comparison ran, and its token admits
 *          the re-install.
 *          Removed fields, `safe` type changes and seed changes are refused by
 *          nothing.
 *
 *          [epic cloud#3652 Q3, #30884] `dryRun: true` answers `200` with the
 *          package upgrade plan — the installed version (its ledger entry)
 *          against this one: objects, fields, type changes, declared and
 *          suspected renames, seed datasets — and the `manifest` service's
 *          readings of this environment (rows in each touched column, rows a
 *          customer edited that the seed replay overwrites), after every
 *          refusal that says the package cannot install at all and before
 *          any confirmation ceremony or write. Nothing is installed or
 *          written. A dry run of an `unmanaged` install or of a
 *          customization pair answers `400 INVALID_REQUEST`, as does a
 *          `dryRun` that is not a boolean.
 *
 *   GET   /api/v1/marketplace/install-local
 *          → lists currently installed marketplace packages. Requires an
 *            authenticated principal (anonymous → 401); `installedBy` and
 *            `storageDir` are served only to a `manage_metadata` holder
 *            (commit 01074e551). The four routes above require `manage_metadata`
 *            outright (#8976). Each entry's `withSampleData` says whether the
 *            caller's own scope — its active organization under a wall —
 *            holds any of the package's seed rows, read from the rows, never
 *            from the install-wide ledger record (#21775). An entry this boot's
 *            rehydrate refused to load is still listed, with a `notLoaded`
 *            marker in place of `withSampleData` carrying the refusal's code
 *            and the declared range, and no seed row is read for it (#21822).
 *
 *   DELETE /api/v1/marketplace/install-local/:manifestId
 *          → refused `409 RESOURCE_CONFLICT`, with the registry's own
 *            sentence and nothing removed, when the running registry would
 *            refuse the uninstall: the package's paired customization package
 *            (`<id>.custom`) is installed (ADR-0146 D3), or another package
 *            extends an object it owns (ADR-0029) (#28511). Otherwise
 *            removes the cached manifest, withdraws the package from the
 *            running kernel through the registry's `uninstallPackage` — the
 *            verb the protocol's own uninstall uses — so its objects answer
 *            404 at once (#21576), and the copies of its objects the install
 *            bridged into the `metadata` service, so the object reads stop
 *            serving them at once too (#24070), then runs the uninstall
 *            cleanups domain plugins registered with the protocol (#21490) —
 *            the package's permission sets and their grants go with it — and
 *            last announces the withdrawal as `metadata:reloaded`, so the
 *            automation engine withdraws the package's flows and unbinds their
 *            triggers at once (#27395); it reports each outcome as `cleanups`,
 *            a refused withdrawal or a re-sync that did not run included.
 *            The entry of a composed artifact (ADR-0130 D4) uninstalls every
 *            package body its install registered, as one unit: an extension
 *            one member contributes to another member's object orders the
 *            withdrawal (the extending module first) rather than refusing it,
 *            and only an extension or pair from outside the unit refuses it.
 *
 * Persistence layout:
 *   <cwd>/.objectstack/installed-packages/<safe-manifest-id>.json
 *   Each file: { packageId, versionId, manifestId, version, manifest, installedAt, installedBy }
 *
 * On `kernel:ready`, the plugin scans the directory and re-registers each
 * cached manifest so installs survive process restarts without further
 * cloud round-trips. An entry whose `engines.protocol` excludes this runtime's
 * major is not loaded: it is reported at `error`, naming the replay command,
 * and the boot continues (ADR-0087 D1, #21762). The GET listing marks it as
 * not loaded for as long as that ledger entry stands (#21822). The reseed and
 * purge doors run the handshake on the entry themselves and refuse such an
 * entry with the install route's `OS_PROTOCOL_INCOMPATIBLE` (422) before any
 * side effect; DELETE and a compatible re-install still act on it (#21834).
 */

import type { Plugin, PluginContext } from '@objectstack/core';
import {
    resolveAuthzContext,
    assembleExecutionContext,
    isAuthzStoreUnavailableError,
    // ADR-0069 — the authentication-policy gate's ONE decision, asked of the
    // posture `resolveInstallPrincipal`'s shared resolver decided (see
    // `refuseHeldSession`).
    evaluateAuthGate,
    type AuthGate,
    // [#23455] The auth service's per-user posture computation, bound for the
    // shared key-admission seam.
    userAuthGateSourceOf,
    // [#23367] The API-key lifecycle policy source, and its branded refusal.
    apiKeyLifecyclePolicySourceOf,
    isApiKeyLifecycleRefusalError,
    // [#16013] The ADMISSION seam's posture derivation, in ONE call — the same
    // symbol `packages/rest`'s seam now imports, for the same reason. It reads
    // the posture IN FORCE off the kernel's `tenancy` service and carries
    // decision-1-option-A's classification (#13906): never-registered is
    // branded and quiet, every other rejection is the outage it is.
    classifyAdmissionTenancyPosture,
    type TenancyPostureSource,
    // [ADR-0141 D5] The rehydrate's dependency order — the sorter, and the
    // readings of a package's id and its declared dependencies it sorts by.
    orderHydrationBatch,
    artifactPackageId,
    declaredDependencyIds,
    credentialUseClientFor,
    transportPeerAddressOf,
    // [#34336, ADR-0130 D4] The one reader of a package-owned collection across
    // both artifact shapes: every seed door reads `data` through it
    // ({@link seedDatasetsOf}).
    resolveStackCollection,
    stackDeclaredCapabilities,
    stackPackageBodies,
    // [#43800] Which language a package declares its text to be written in.
    recordPackageSourceLocales,
} from '@objectstack/core';
import {
    resolveTenancyPosture,
    collectGlobalUniques,
    unconfirmedGlobalUniques,
    recordGlobalUniqueAttestation,
    buildGlobalUniqueStopMessage,
    describeGlobalUniqueFinding,
    postureGatesGlobalUniques,
    GLOBAL_UNIQUE_CONFIRMATION_REQUIRED,
    type GlobalUniqueFinding,
    // [#22258] The in-process session-read rule — both session reads below.
    inProcessSessionReadInput,
    type ScheduledWorkPolicySource,
} from '@objectstack/types';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import {
    ManifestSchema,
    manifestIdRefusal,
    InstallModeSchema,
    resolveInstallModes,
    deriveNamespaceFromPackageId,
    unmanagedInstallValueCarries,
    // [ADR-0146 D3, #30106] The one spelling of the pair suffix: which ids are a
    // base's paired customization package.
    customizationBasePackageId,
    ORGANIZATION_CUSTOMIZATION_NAMESPACE,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
    type InstallMode,
} from '@objectstack/spec/kernel';
// [#28640 ruling ③A] The export's list of the connector maps it withheld whole,
// read by both install modes through its one declaration.
import { PackageExportManifestSchema, type PackageExportManifest } from '@objectstack/spec/api';
// [#21762] ADR-0087 D1's protocol handshake, its brand predicate and the ONE
// answer both package-install doors give its refusal. Imported from the
// producer, never restated: `POST /api/v1/packages` answers through the same
// helper, so the two doors cannot drift apart on the wire. [#21834] The
// sample-data doors answer a refused ledger entry through it too.
import {
    assertProtocolCompat,
    checkProtocolCompat,
    type ProtocolCompatAdmitted,
    // [ADR-0141 D2] The pre-install dependency check: the one predicate and
    // the one answer every package-install door gives its refusal.
    checkDeclaredDependencies,
    DependencyMissingError,
    dependencyMissingAnswer,
    isProtocolIncompatibleError,
    protocolIncompatibleAnswer,
    ProtocolIncompatibleError,
    type ProtocolIncompatibleDiagnostic,
    // `engines.platform` against the running release, right after the handshake.
    assertPlatformRelease,
    checkPlatformRelease,
    describePlatformUnmetAtStart,
    isPlatformIncompatibleError,
    platformIncompatibleAnswer,
    platformUnmetOf,
    // [ADR-0131 D3 · D12 items 7–8] The walled refusal's one predicate: the
    // same sentence, the same rung, as every environment-metadata write door.
    walledCatalogWriteVerdict,
    // [ADR-0146 D10, second rule] The field-patch target check — the judge
    // `os validate` asks and the registry fold names its misses by.
    fieldPatchTargetRefusals,
    fieldPatchTargetRefusalMessage,
    type FieldPatchTargetRefusal,
    // [ADR-0146 D3 · ruling record 6691022506] The installed manifests the
    // override gate's pair lookup reads.
    installedManifestsOf,
    type InstalledManifestLookup,
    // [epic cloud#3652 Q3, #30884] The ONE comparison of two package versions —
    // the one the dry run and `os diff` read — which step 2c′'s verdict reads.
    comparePackageVersions,
    // [epic cloud#3652 Q3, #30884] The ONE schema upgrade verdict and its
    // token — the rule a host's install door applies too, so both doors refuse
    // the same pair of versions with the same findings and the same token.
    schemaUpgradeVerdict,
    installedRecordUnavailableVerdict,
    SCHEMA_UPGRADE_CONFIRMATION_REQUIRED,
    SCHEMA_UPGRADE_CONFIRMATION_STATUS,
    type SchemaUpgradeVerdict,
} from '@objectstack/metadata-core';
import { describeAccessFindings, type AccessFinding, type AccessUpgradeCheckAnswer } from './access-upgrade-findings.js';
import { declaredNullableColumns, relaxInstallDeclaredNotNull, type InstallRelaxEngine } from './marketplace-install-declared-relaxations.js';
import { resolveCloudUrl } from './cloud-url.js';
import { resolveMarketplacePublicBaseUrl } from './marketplace-public-url.js';
import { join } from 'node:path';

import {
    installRecordText,
    LocalManifestSource,
    type InstalledManifestEntry,
    type InstalledManifestListing,
    type LegacyLedgerAdoption,
    type SkippedManifestEntry,
} from './local-manifest-source.js';
import { PackageRecords, sharedDatabaseDriver } from './package-records.js';
import { bringInstallLedgerInStep, dataEngineOf, registerPackageRecordObject, takeInstallsFromTable } from './marketplace-install-local-package-records.js';
import { readInstalledPackages, type InstalledPackagesReading } from './installed-packages-reading.js';
import { ConnectionCredentialStore } from './connection-credential-store.js';
import { MAX_INSTALL_BODY_BYTES, readJsonRequestBodyWithin } from './request-json-body.js';
import { unchangedAdjustmentsIn, unchangedAdjustmentsOf } from './marketplace-install-local-adjustment-record.js';
import { InstallProgressBoard, installProgressPhasesFor, INSTALL_PROGRESS_QUERY_PARAMS } from './marketplace-install-local-progress.js';
import { closedSetAdvisories, logClosedSets, withClosedSets, type InstallClosedSetAdvisory } from './marketplace-install-local-closed-sets.js';
import { missingCapabilityAdvisories, type MissingCapabilityAdvisory, type MissingCapabilityOccasion } from './marketplace-install-local-missing-capabilities.js';
import { heldReadAdvisories, type HeldReadAdvisory } from './marketplace-install-local-held-reads.js';
import { captureInstallFlowAddresses } from './marketplace-install-flow-addresses.js';
import { bodyDeclarations, copiedDeclarations, itemDeclarations, uniqueRuleAdvisories } from './marketplace-install-unique-rules.js';
import { listOpenAddresses, openAddressesAtInstall, recordOpenAddresses } from './marketplace-install-local-open-addresses.js';
import { confirmNeededRows, countSeedRows, matchSeedRows, purgeSeedRows, recordSamplePurge, seedDatasetOfReceiptItem, type KeptSampleRows, type PurgeSeedDataset } from './marketplace-install-local-purge.js';
import { noSampleDataInstallError } from './marketplace-install-local-config-app-refusal.js';
import {
    INSTALL_LOCAL_DOOR_SERVICE, TARGET_NAMESPACE_ON_MANAGED_INSTALL_MESSAGE, grantRefusalEvent, recordUnmanagedImportEvent,
    refusalCodeOf, routeContextOf,
    type InstallLocalDoor, type InstallLocalDoorGrant, type UnmanagedImportAuditEvent, type UnmanagedImportAuditSurface,
} from './install-local-door-service.js';
import {
    UnmanagedCopyRecord,
    findHeldUnmanagedCopy,
    readUnmanagedCopyInstance,
    type UnmanagedCopyInstance,
    type UnmanagedCopyPackageStore,
} from './marketplace-install-local-unmanaged-copies.js';
import { SysUnmanagedCopy } from './sys-unmanaged-copy.object.js';
import { contributeObjectTranslations } from './translations/contribute.js';
import {
    isStampableOwner,
    stampSeedOwner,
    type SeedOwnerStampInput,
    type SeedOwnerStampResult,
} from './marketplace-install-local-seed-owner.js';
import {
    isVersionGapItem,
    pairReplacedAdjustments,
    pairReplacedAdjustmentsSentence,
    heldExtensionFieldsOf, replacedExtensionFields, replacedExtensionFieldsAnswer, replacedExtensionFieldsSentence,
    type HeldExtensionFieldsRegistry,
    pairVersionGapNoticeOf,
    planCustomizationPairInstall,
    type PairInstallItem,
    type PairInstallSubject,
    type PairInstalledAppRegistry,
    type PairVersionGapNotice,
} from './marketplace-install-local-customization-pair.js';
import {
    INSTALL_RENAME_PLANNER_SERVICE,
    carryInstallDeclaredRenames,
    contributionsOf,
    reverseInstallDeclaredRenames,
    type InstallRenameRefusal,
    type InstallRenameTable,
} from './marketplace-install-declared-renames.js';
// [#42788, #44447] The insert path's verdict on supplied values and on the rules, for the sign-up judge.
import { evaluateValidationRules, validateInsertValues } from '@objectstack/objectql';
// [#35390] The engine's capture of one object's stored computed fields, and
// the report of its fill — the walk `os migrate stored-expressions` runs.
// Types only: the door asks the data engine it is handed, by member.
import type { StoredExpressionBackfillReport, StoredExpressionCapture } from '@objectstack/objectql';
// [#31895] The planner's one implementation, shared with the door-less
// MarketplaceInstallRenamePlannerPlugin. Each side of the schema upgrade
// verdict is folded by `packageUpgradeSideOf`, as `planUpgrade` folds it.
import {
    convertPackageBodyForward,
    packageUpgradeSideOf,
    planDeclaredRenames,
    registerInstallRenamePlanner,
} from './marketplace-install-rename-planner.js';
import type {
    AudienceBindingSuggestion, AuthSessionApi, ConnectorCredentialRef, IAuthService, IAutomationService, IHttpServer,
    IFieldFileService, IMetadataService, IObjectQLEngine, ISecurityService, SecurityContext,
} from '@objectstack/spec/contracts';
import { FIELD_FILE_SERVICE } from '@objectstack/spec/contracts';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import type { II18nService } from '@objectstack/spec/contracts';
import { EVERYONE_POSITION } from '@objectstack/spec/identity';
import type {
    DeletePackageRequest,
    UninstallCleanup,
    UninstallCleanupOutcome,
    UninstallDeclared,
    ObjectStackProtocolImplementation,
    PackageWritabilityEngine,
} from '@objectstack/metadata-protocol';
// [ADR-0131 D6] The `unmanaged` install mode's two shared judgements, imported
// from their producer rather than restated: the walled-posture refusal the
// import verb raises (answered here after the payload, id and handshake checks,
// before any write), the read-only-package rule (a namespace held by a WRITABLE base is
// this environment's own metadata), and the client-facing sentence rule.
import { unmanagedInstallPostureRefusal, isWritablePackage, READ_ONLY_PACKAGE_SCOPES, clientFacingFailureText, captureUninstallDeclared, undoableMetaItemSaves, type MetaItemSavesUndo, type UndoableMetaItemSaves } from '@objectstack/metadata-protocol';
// [#48059] Which seed datasets are no sample data, and what a load without the sample data loads.
import { isNeededSeed, neededSeeds, withoutSamples } from '@objectstack/metadata-protocol';
// [ADR-0146 D3, #30106] What a pair-shaped package's manifest must declare —
// the predicate every package install asks of such an id — asked by the pair
// install before the pair's ensure door.
import { customizationPairManifestRefusal } from '@objectstack/metadata-protocol';
import {
    isOrganizationCustomizationManifest,
    organizationCustomizationManifestRefusal,
    organizationCustomizationTypeRefusalMessage,
    platformReservedMarkerRefusal,
} from '@objectstack/metadata-core';
// [ADR-0164 D1, point 1] Step 1c-agent-bounds: every agent the install would
// register, judged by the customer-agent bounds the package build and the
// publish gate run.
import { agentBoundsInstallRefusals, agentSpecInstallRefusal, deliveredAgents, retiredAgentKeyInstallRefusals } from './marketplace-install-local-agent-bounds.js';
// [#46064] The menus of the install, judged as the save door judges them (step 1c-navigation).
import { neededSeedInstallRefusalError, neededSeedInstallRefusals } from './marketplace-install-needed-seeds.js';
import { navigationInstallRefusalError, navigationInstallRefusals } from './marketplace-install-navigation-refusal.js';
// [#47696] The flows of the install, judged as the automation engine registers them (step 1c-flows).
import { flowInstallRefusalError, flowInstallRefusals, type FlowRegistrationJudge } from './marketplace-install-flow-refusal.js';
// [ADR-0015 §10, #44522] An external object's organization scope under a walled posture (step 1c-external-scope).
import { externalScopeInstallRefusals, type ExternalScopeInstallRegistry } from './marketplace-install-local-external-scope.js';
// [ADR-0146 D10] The arrangement keys' install step (1c-arrangement), judged by role.
import { installArrangementRefusals, type ArrangementInstallRegistry, type DeliveredPackageBody } from './marketplace-install-local-arrangement.js';
import { installPairValidationRuleNameRefusals, type PairRuleInstallRegistry } from './marketplace-install-local-pair-validation-rules.js';
// [#42515] The organization customization package, checked whole before its first write.
import {
    addedDetails, addedMeanwhile, causeOf, checkPairItems, createdPairStays, declareFileDependencies, leftBehindSentences, pairCheckFailureBody, pairCheckRefusalBody, plannedObjectsOf,
    removeCreatedPair, fileItemTerms, undoneDetails, undoSentences, wasLiveSentence, type DeclaredFileDependencies,
} from './marketplace-install-local-pair-check.js';
import {
    checkOrganizationCustomizationItems, inOrganizationWriteOrder, nothingWrittenSentence, organizationCheckRefusalBody,
    requestObjectExtensionsOf,
} from './marketplace-install-local-organization-check.js';
import {
    heldTranslationsOf, removeTakenOverTranslations, replacedTranslationTexts, replacedTranslationTextsAnswer, replacedTranslationTextsSentence,
    stayingTranslationsSentence, takenOverTranslationsSentence, withEarlierItemsTakenOver, withTranslationsNamedAsStudioDoes,
} from './marketplace-install-local-translations.js';
// [ADR-0146 D2, #28410] The override write gate's one rule and its item walk,
// asked at the managed install exactly as the publish doors ask them.
import { judgeOverrideWrite, overrideWriteIdentityOf, overrideWriteItemsOf, type OverrideWriteItem, type OverrideWriteRule } from '@objectstack/metadata-protocol';
// [ADR-0146 D10, #28564] The `__c` extension-field reservation's one judge, step 1c'', and
// the arrangement judge beside it (step 1c-arrangement).
import {
    extensionSignUpInstallMessage,
    judgeExtensionFieldSuffix,
    judgeExtensionSignUp,
    judgeRedeclaredOwnerFields,
    redeclaredOwnerFieldInstallMessage,
    type ExtensionSignUpFinding,
    type ObjectOwnerDeclaration,
    type RedeclaredOwnerFieldRefusal,
} from '@objectstack/metadata-protocol';
import { CONNECTOR_ENV_CREDENTIALS_ENV, resolveThrownHttpError, unlistableConnectorEnvCredentialReason, type ThrownHttpError } from '@objectstack/types';
import { shownCredentialReference } from '@objectstack/spec/shared';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import {
    describeSeedTally,
    neededRowsOf,
    packageObjectNames,
    resolveSeedLocaleForPreview,
    SEED_LOCALE_QUERY_PARAMS,
    tallySeedObjects,
    type SeedObjectTally,
} from './marketplace-install-seed-report.js';
import { composedClusterDriver, declaresMultiReplicaOnRedis, MULTI_REPLICA_PACKAGE_CHANGE_REFUSED } from '@objectstack/service-cluster';

/** What the auth service's in-process session read answers, as `AuthSessionApi` declares it. */
type SessionRead = Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>>;

const ROUTE_BASE = '/api/v1/marketplace/install-local';

/**
 * The closed query-parameter set of `GET …/:manifestId/sample-data` (AGENTS.md,
 * route rule 5): it reads none. An unknown name is refused with a located
 * `400`, never ignored — the door has no dry-run switch to mistype.
 */
export const SAMPLE_DATA_COUNT_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/**
 * [#31478] Whether a `manifest.register` failure is the engine REFUSING this
 * package — a throw that declares a 4xx status of its own
 * (`resolveThrownHttpError(err).declaredStatus`), never one this door
 * supplies. Every refusal the registry's package door and the manifest
 * service's seals raise declares one (`422`, ADR-0112): the held names
 * (#25366, #31296, #31392), the default record page, a misplaced default page,
 * an object another package owns, an object name two packages of one
 * artifact or one shared namespace define, a picklist or a bound action's
 * object no loaded package declares, a body its schema refuses. Each is judged
 * before the refused package's own writes stand, and each is a verdict on the
 * body against this environment, so it is the inline branch's answer on this
 * branch too. (A multi-package artifact registers its packages one by one: a
 * member refused after another registered leaves that earlier member in the
 * running kernel, unledgered, exactly as on the inline branch.) Read by the
 * declaration, never by a list of classes or codes, so a refusal the engine
 * gains later is refused here without a change.
 *
 * No restart heals any of them, so the lenient answer ("loads at the next
 * restart") would be false. Measured on a real rehydrate (the `kernel:ready`
 * seals run before it, so a ledger entry is judged as a late artifact):
 *   - a refusal of the body itself (a misplaced default page, two objects of
 *     one name in one artifact, a body its schema refuses) meets the same body
 *     at every boot;
 *   - a refusal naming a holder (an owned object, a default record page, a
 *     held name) meets the same holder at every boot;
 *   - a picklist or bound-action object nobody declares is healed only by
 *     ANOTHER install that brings it — after which installing this package
 *     again succeeds at once — and at a restart only when the ledger happens
 *     to list the bringer first: the rehydrate sorts by declared
 *     `dependencies`, and the reference this refusal names is one the package
 *     did not declare. Declared, it is the pre-install dependency check's
 *     `422` instead.
 *
 * What stays lenient is a failure that declares NO 4xx — an undeclared throw,
 * or a declared 5xx: the runtime's own fault, not a verdict on the package,
 * which the restart (of this build or a fixed one) can heal.
 */
function isDeclaredRegisterRefusal(err: unknown): boolean {
    const declared = resolveThrownHttpError(err).declaredStatus;
    return declared !== undefined && declared >= 400 && declared < 500;
}

/**
 * [#34407, #34432, #34574] The answer to a package body the artifact resolver
 * refuses before any write (`resolveArtifactPackageEntries`, reached through
 * `resolveStackCollection` or the runtime binder's judgements:
 * `INVALID_ARTIFACT_PACKAGES`, `INVALID_ARTIFACT_PACKAGE_ENTRY`,
 * `DUPLICATE_ARTIFACT_PACKAGE`, `CYCLIC_ARTIFACT_PACKAGES`, each an ADR-0112
 * envelope with its declared `status: 422`): that refusal's own declared
 * status and code, the resolver's sentence, its `details` when it states any
 * (a cycle's `details.cycle`), and that nothing was written. The one reader of
 * such a refusal on this door's pre-write steps — the unrunnable-code
 * judgements (1c), the datasource holder (2a), the D5e gate (2b) and the
 * declared renames (2c″) all read the bodies through the resolver, so the same
 * bytes are answered the same way whichever step reads them first.
 *
 * `undefined` for a throw that declares no status below 500 — an undeclared
 * throw or a declared 5xx: the caller rethrows it, never relabels it.
 *
 * [#34583] `side` says whose body was refused. `'incoming'` (every step's
 * default) is the package this request installs. `'installed'` is the copy
 * this system stored at the last install, which a re-install reads to compare
 * against (2c″): the same status, code and `details`, but the sentence names
 * the stored copy and the way out (uninstall it, then install), never the
 * incoming package, whose author would otherwise go fixing an artifact that
 * was never judged.
 */
function declaredRefusalAnswer(
    manifestId: string,
    err: unknown,
    side: 'incoming' | 'installed' = 'incoming',
): { status: number; body: { success: false; error: { code: string; message: string; details?: Record<string, unknown> } } } | undefined {
    const refusal = resolveThrownHttpError(err);
    if (refusal.declaredStatus === undefined || refusal.status >= 500) return undefined;
    const stated = (err as { details?: unknown } | null | undefined)?.details;
    const details = stated !== null && typeof stated === 'object' && !Array.isArray(stated)
        ? stated as Record<string, unknown>
        : undefined;
    const reason = String((err as any)?.message ?? err);
    return {
        status: refusal.status,
        body: {
            success: false,
            error: {
                code: refusal.code,
                message: side === 'installed'
                    ? `The installed copy of package '${manifestId}', stored here by its last install, is refused by this `
                        + `runtime: ${reason} A re-install compares the incoming version with that stored copy, so it cannot `
                        + 'go ahead; the incoming version was not judged. Remove the stored copy first (uninstall '
                        + `'${manifestId}'), then install this version. Nothing was installed or written.`
                    : `Package '${manifestId}' cannot be installed: ${reason} Nothing was installed or written.`,
                ...(details !== undefined ? { details } : {}),
            },
        },
    };
}

/**
 * [#34583, #34846] Both sides of a re-install folded through the artifact
 * resolver FIRST, by the fold the upgrade comparison reads them by
 * ({@link packageUpgradeSideOf}), so a body the resolver refuses is answered
 * ({@link declaredRefusalAnswer}) before any reader that would throw it: the
 * resolver is deterministic over the same bytes, so a reader after this never
 * meets its refusal. Each side on its own, the incoming body first: a refusal
 * of the installed copy (stored by an earlier install, read to compare
 * against) is answered naming that copy, never as "Package 'X' cannot be
 * installed", which blames the incoming one. `installed` `null` (a fresh
 * install) or `undefined` (none can be read) folds no installed side.
 *
 * The one pre-resolve of the two readers of both sides: step 2c″'s declared
 * renames ({@link MarketplaceInstallLocalPlugin.evaluateDeclaredRenames}) and
 * the dry run's `planUpgrade` (`answerUpgradeDryRun`), so a dry-run re-install
 * answers the refusal the real install answers. `undefined` when neither side
 * is refused; an undeclared throw out of the resolver is rethrown, never
 * relabelled.
 */
function upgradeSideRefusal(
    manifestId: string,
    converted: unknown,
    installed: unknown,
): ReturnType<typeof declaredRefusalAnswer> {
    try {
        packageUpgradeSideOf(converted);
    } catch (err: unknown) {
        const refused = declaredRefusalAnswer(manifestId, err, 'incoming');
        if (!refused) throw err;
        return refused;
    }
    if (installed === null || installed === undefined) return undefined;
    try {
        packageUpgradeSideOf(installed);
    } catch (err: unknown) {
        const refused = declaredRefusalAnswer(manifestId, err, 'installed');
        if (!refused) throw err;
        return refused;
    }
    return undefined;
}

/**
 * [#21490] The one `protocol` verb this plugin calls: the runner of the
 * uninstall cleanups domain plugins register through
 * `registerUninstallCleanup` — the same registry, through the same runner,
 * that the protocol's own uninstall (`deletePackage`) runs.
 *
 * The `protocol` slot is uncontracted (`ServiceSlotContracts` leaves it
 * unmapped), so this is a per-consumer narrowing, the shape
 * `PackagesDomainProtocol` gives `deletePackage` in
 * `packages/runtime/src/domains/packages.ts`: the verb's name is this file's,
 * its request and outcome types are the producer's own declared ones — never
 * a restatement here.
 *
 * Optional, and asked as a capability question at the call site: a protocol
 * from a build without the runner holds cleanups this door cannot run, and
 * the uninstall says so instead of answering as if they had run.
 */
type UninstallCleanupRunner = {
    runUninstallCleanups?(
        request: Pick<DeletePackageRequest, 'packageId' | 'actor'> & { declared?: UninstallDeclared },
    ): Promise<UninstallCleanupOutcome[]>;
    /**
     * [#31283] The verb's pre-uninstall guards, asked through the protocol's
     * one runner of them — the runner `deletePackage` asks at its first step.
     */
    runUninstallGuards?: ObjectStackProtocolImplementation['runUninstallGuards'];
    /**
     * [#31283] The verb's `package_uninstall` ledger row (#31186), written
     * through the protocol's one writer of it — the writer `deletePackage`
     * calls at its last step.
     */
    recordPackageUninstall?: ObjectStackProtocolImplementation['recordPackageUninstall'];
};

/** The outcome name this door reports when the runner itself could not run. */
const UNINSTALL_CLEANUP_RUNNER = 'protocol.runUninstallCleanups';

/**
 * [#21576] The outcome name this door reports when the running kernel did not
 * withdraw the uninstalled package — named for the registry verb, as the one
 * above is named for the protocol's.
 */
const REGISTRY_WITHDRAWAL = 'registry.uninstallPackage';

/**
 * [#24070] The outcome name this door reports when the `metadata` service kept
 * a copy of one of the uninstalled package's objects — named for the service
 * verb that withdraws it, as the one above is named for the registry's.
 */
const OBJECT_COPY_WITHDRAWAL = 'metadata.unregister';

/**
 * [#27395] The outcome name this door reports when the running kernel was not
 * told of the withdrawal — named for the event it announces, the re-sync the
 * automation engine withdraws an uninstalled package's flows on.
 */
const KERNEL_RESYNC = 'metadata:reloaded';

/**
 * [#8976] The capability every MUTATING install-local route demands.
 *
 * `manage_metadata` is ADR-0066 D1's authoring capability and the SAME key the
 * platform's other metadata-write doors already require — `PUT`/`DELETE`
 * `/api/v1/meta/:type/:name`, `POST /meta/_migrate-stored`, and since commit b5378550e the
 * publish/rollback promotion verbs. These four routes are a metadata-write door
 * by every measure that matters: `POST` hot-registers an inline manifest's
 * objects into the shared registry and then runs `syncSchemas()` against the
 * shared database. Declaring them operator-grade while enforcing "anyone with a
 * login" is the declared-≠-enforced gap this closes.
 *
 * ⛔ Not a new install-specific capability. Inventing one would leave every
 * existing operator unable to install until an administrator granted a key that
 * did not exist yesterday, and would split "may author metadata" from "may
 * install metadata" — a product decision nobody has made. The shipped
 * `admin_full_access` set carries `manage_metadata`
 * (`PLATFORM_ADMIN_ONLY_CAPABILITIES`, plugin-security), so platform operators
 * pass unchanged; `organization_admin` deliberately does NOT carry it, which is
 * precisely the cross-tenant edge this closes on the walled multi-org shape.
 *
 * Service / operator tokens are exempt EXACTLY as elsewhere, with no special
 * case here: an API key resolves through `resolveAuthzContext`'s key path to its
 * owner's real grants, so a key whose owner holds `manage_metadata` passes this
 * gate and one whose owner does not is refused — the same answer the `/meta`
 * doors give the same credential.
 */
const INSTALL_LOCAL_CAPABILITY = 'manage_metadata';

/**
 * [#21489, #21585] The refusal of a package that declares code this door cannot
 * run — an enabled job with no `body`, with a `body` the declaration refuses or
 * with a `pull` that does not bind, a pull job that declares no organization
 * where the tenancy posture requires one (ADR-0153 D8), a hook with no `body`:
 * `VALIDATION_ERROR` / 422.
 *
 * The code is the standard catalog's input-validation member. The condition is
 * that the install payload fails this door's acceptance rule — every enabled
 * job carries a `body` or a `pull` that binds, and every hook carries a `body`
 * — and the ledger's admission rule sends a generic validation condition to the
 * standard member rather than to a registered synonym (`error-code-ledger.zod.ts`,
 * "Registering a new code"). What the author does instead is the prescription
 * the message carries. `PLUGIN_MANIFEST_INVALID` is deliberately not it: that
 * code answers the manifest's identity at this door, and a handler-form job or
 * hook is a valid manifest — `os validate` passes it and `os start --artifact`
 * runs it. One acceptance rule answers one code, so the off-spec job `body` and
 * the unbindable `pull` (which `os validate` does refuse) are answered by the
 * same refusal as the rest of the rule rather than splitting it.
 *
 * The status is 422, not the 400 / 502 split this door uses for an invalid
 * manifest id: the package is well-formed JSON this door cannot process, which
 * holds whichever branch supplied it — a catalog package declaring a handler job
 * is no upstream fault. 422 derives `VALIDATION_ERROR`
 * (`standardErrorCodeForHttpStatus`), so code and status agree.
 */
/** [#40333] What the item planner names the organization customization package as. */
const ORGANIZATION_CUSTOMIZATION_SUBJECT: PairInstallSubject = {
    noun: 'the organization customization package',
    holder: 'that package',
};

const UNRUNNABLE_REFUSAL_CODE = 'VALIDATION_ERROR';
const UNRUNNABLE_REFUSAL_STATUS = 422;

/**
 * [ADR-0131 D6] The refusal of an install mode the package does not permit:
 * its manifest's `installModes` (read through `resolveInstallModes`, absent
 * meaning `['managed']`) does not list the requested mode. 422 — the request
 * is well formed and the package refuses that way of installing it; the
 * remedy is a permitted mode, named in the message and in
 * `details.permitted`. Its own code because a consumer's branch differs from
 * every other refusal here: retrying with another mode helps, rewriting the
 * package does not need to.
 */
const INSTALL_MODE_NOT_PERMITTED_CODE = 'INSTALL_MODE_NOT_PERMITTED';
const INSTALL_MODE_NOT_PERMITTED_STATUS = 422;

/**
 * [ADR-0126 §6 wall 3] The refusal of an upgrade that would un-make an access
 * choice made in this system — a switch-off a vendor rename re-enables, a
 * switch, clone or sharing rule row whose name the package no longer ships, a
 * declared sharing rule an organization's row already holds, a name a
 * customer's set or rule references and the upgrade drops, a field deny the
 * customer's sets lack. 409: the request is well formed and holds until the
 * caller answers, as the D5e gate's does. Its own code because the caller's
 * branch is its own: the same request with the finding set's token installs,
 * and neither the D5e answer (per-index unique confirmations) nor a conflict
 * (which no confirmation lifts) leads there.
 */
const ACCESS_UPGRADE_CONFIRMATION_REQUIRED = 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED';
const ACCESS_UPGRADE_CONFIRMATION_STATUS = 409;

/**
 * [ADR-0126 §6 wall 3] The service plugin-security registers the access
 * upgrade check under — asked as a capability question, so this package takes
 * no dependency on plugin-security. Without it, a re-install is not checked
 * against the access choices it could un-make, and the door says so once per
 * upgrade.
 */
const ACCESS_UPGRADE_CHECK_SERVICE = 'security.accessUpgradeCheck';

/**
 * [ADR-0168 D2, ruling 7877990623 (S32)] The read-only service this door
 * registers over its ledger for the security plugin's boot report, under the
 * name that report asks for (`access-upgrade-report.ts`): the permission sets
 * each package's last install added to a position the customer adjusted
 * (`InstalledManifestEntry.accessUpgradeVendorAddedSets`). `undefined` for a
 * package the ledger holds no entry for: an app loaded from code.
 */
const ACCESS_UPGRADE_RECORD_SERVICE = 'marketplace.accessUpgradeRecord';

/**
 * [epic cloud#3652 Q3, #30884] The verdict when the ledger holds no installed
 * side to compare: the ledger file would not parse, its entry carries no
 * package body, or neither the ledger nor the registry (an orphaned install's
 * row) holds one. The platform's rule ({@link installedRecordUnavailableVerdict},
 * `@objectstack/metadata-core`) makes it one confirmable finding, never "no
 * finding" (2a, 2b and 2c answer the same way); this door writes the finding's
 * sentence, naming the ledger file it could not read.
 *
 * A rename the incoming version declares is judged before this verdict
 * (step 2c″), on the physical table: with no installed record it is taken as
 * pending, so a transport that cannot carry it refuses, and an extension's
 * rename is refused, since whose earlier key it names cannot be told.
 */
function ledgerRecordUnavailableVerdict(
    manifestId: string,
    failure: { file: string; cause: unknown } | undefined,
): SchemaUpgradeVerdict {
    const consequence = 'so this upgrade cannot be checked for fields it renames or retypes: confirming installs it '
        + 'unchecked, and the install rewrites the record.';
    return installedRecordUnavailableVerdict(manifestId, failure
        ? {
            kind: 'installed_record_unreadable',
            file: failure.file,
            cause: describeLedgerCause(failure.cause),
            describe: `The record of the installed "${manifestId}" (${failure.file}) could not be read `
                + `(${describeLedgerCause(failure.cause)}), ${consequence}`,
        }
        : {
            kind: 'installed_record_missing',
            describe: `This runtime holds no package body of the installed "${manifestId}" (neither its install record `
                + `nor the registry carries one), ${consequence}`,
        });
}

/**
 * [ADR-0168 D2, S32] The `vendor_added_set` findings of the adjustments step
 * 2c listed, as the ledger entry records them; no key when there is none.
 */
function vendorAddedSetsOf(
    adjustments: AccessFinding[] | null | undefined,
    manifestId: string,
): Pick<InstalledManifestEntry, 'accessUpgradeVendorAddedSets'> {
    // A member of a multi-package artifact other than the artifact's own id
    // names its package, so the record resolves to that member.
    const added = (adjustments ?? [])
        .filter((f) => f?.class === 'vendor_added_set' && typeof f.name === 'string' && typeof f.set === 'string')
        .map((f) => ({
            position: f.name as string,
            set: f.set as string,
            ...(typeof f.package === 'string' && f.package !== manifestId ? { package: f.package as string } : {}),
        }));
    return added.length > 0 ? { accessUpgradeVendorAddedSets: added } : {};
}

/**
 * [ADR-0168 D2] The ledger entry that installed `packageId`: its own, or, for a
 * member of a multi-package artifact, the entry of the artifact that carries
 * it (the members are registered under their own ids, the ledger keys the
 * artifact). `undefined` when no entry installed it: an app loaded from code.
 */
function accessUpgradeEntryOf(
    ledger: Pick<LocalManifestSource, 'read' | 'list'>,
    packageId: string,
): { entry: InstalledManifestEntry; ownId: string } | undefined {
    const own = ledger.read(packageId).entry;
    if (own) return { entry: own, ownId: packageId };
    for (const entry of ledger.list().entries) {
        const members = Array.isArray(entry?.manifest?.packages) ? entry.manifest.packages : [];
        if (members.some((m: any) => m?.manifest?.id === packageId)) return { entry, ownId: entry.manifestId };
    }
    return undefined;
}

/** [ADR-0168 D2, S32] The sets the last install of `packageId` added to a position the customer adjusted; `undefined`: no entry. */
function accessUpgradeRecordOf(
    ledger: Pick<LocalManifestSource, 'read' | 'list'>,
    packageId: string,
): Array<{ position: string; set: string }> | undefined {
    const held = accessUpgradeEntryOf(ledger, packageId);
    return held && (held.entry.accessUpgradeVendorAddedSets ?? [])
        .filter((s) => (s.package ?? held.ownId) === packageId)
        .map(({ position, set }) => ({ position, set }));
}

/** The service, narrowed per consumer: the one verb this door calls. */
type AccessUpgradeCheckService = {
    check?(request: { packageId: string; manifest: unknown; previousManifest?: unknown; locale?: string }): Promise<AccessUpgradeCheckAnswer>;
};

/** `type 'name', cell` — how the refusal names a listed adjustment. */
const adjustmentLabel = (f: AccessFinding): string => `${f.type} '${f.name}'${f.cell ? `, ${f.cell}` : ''}`;

/**
 * [ADR-0131 D6] The one verb the `unmanaged` install mode calls: the
 * copy-once import. Typed from the producer's own method signature, the
 * shape `PackagesDomainProtocol` gives its verbs in
 * `packages/runtime/src/domains/packages.ts`, and asked as a capability
 * question at the call site — a protocol from a build without the verb cannot
 * install unmanaged, and the door says so instead of falling back.
 */
type UnmanagedImporter = {
    importUnmanagedPackage?: ObjectStackProtocolImplementation['importUnmanagedPackage'];
};

/**
 * [#30808] The protocol's by-name read, asked for each item of an unmanaged
 * copy's seed receipt — typed from the producer's own method, asked as a
 * capability question at the call site, as {@link UnmanagedImporter} is.
 *
 * Not the list read: a `seed` body declares no `name` (`SeedSchema` is
 * closed and has none), and the list keys every stored item by its body's
 * `name`, so `getMetaItems({ type: 'seed' })` serves no stored seed item at
 * all. The by-name read serves each one.
 */
type UnmanagedCopySeedReader = {
    getMetaItem?: ObjectStackProtocolImplementation['getMetaItem'];
};

/**
 * [#30808] The store read that names the seed items an unmanaged copy's base
 * holds, for a purge, which has no import answer to name them from.
 */
type UnmanagedCopySeedNameStore = Pick<IObjectQLEngine, 'find'>;

/**
 * [#30808] The metadata type an unmanaged copy's seed receipt is stored as:
 * `seed`, the registry's seed-data type (`DEFAULT_METADATA_TYPE_REGISTRY`),
 * which the import writes each dataset as.
 */
const UNMANAGED_COPY_SEED_TYPE = 'seed';

/** The i18n slots already warned about by {@link warnNoPackageTranslationSeam}. */
const warnedNoPackageTranslationSeam = new WeakSet<object>();

/**
 * [#41089] Said once per i18n slot: the registered engine has no
 * `replacePackageTranslations`, so an install can only merge a package's
 * translations over its earlier ones, and an uninstall cannot withdraw them.
 */
function warnNoPackageTranslationSeam(ctx: PluginContext, i18nService: object, packageId: string): void {
    if (warnedNoPackageTranslationSeam.has(i18nService)) return;
    warnedNoPackageTranslationSeam.add(i18nService);
    ctx.logger?.warn?.(
        `[MarketplaceInstallLocal] the registered i18n service has no replacePackageTranslations, so "${packageId}" `
        + 'and every later package install only ADDS translations: a key a new version drops, and every key of an '
        + 'uninstalled package, is still served until the runtime restarts. The built-in engines '
        + '(@objectstack/service-i18n, the core in-memory fallback) replace them at once. Said once for this service.',
    );
}

/** [#30808] The uninstall cleanup that removes the door's record of a copy ({@link UnmanagedCopyRecord}). */
const UNMANAGED_COPY_RECORD_UNINSTALL_CLEANUP = 'install-local:unmanaged-copy-record';

/**
 * [ADR-0146 D2 / D3, #30106] The three verbs a pair install composes, typed
 * from the producer's own method signatures and asked as a capability
 * question at the call site, as {@link UnmanagedImporter} is: the pair's
 * ensure door (its one creation path), the save door each item is written
 * through, and the package delete that undoes a pair this install created.
 */
type CustomizationPairInstaller = {
    ensureCustomizationPackage?: ObjectStackProtocolImplementation['ensureCustomizationPackage'];
    /** [#40333] The organization customization package's ensure door, for its own items branch. */
    ensureOrganizationCustomizationPackage?: ObjectStackProtocolImplementation['ensureOrganizationCustomizationPackage'];
    saveMetaItem?: ObjectStackProtocolImplementation['saveMetaItem'];
    deletePackage?: ObjectStackProtocolImplementation['deletePackage'];
};

/**
 * [ADR-0131 D6] What the managed-after-unmanaged refusal reads off the
 * `objectql` slot: who holds a namespace, and — through ADR-0070's one
 * predicate, whose own structural contract this extends — whether a holder is
 * a writable base. A narrow per-consumer interface, so the lookup carries a
 * contract rather than erasing the slot.
 */
type NamespaceHoldingEngine = PackageWritabilityEngine & {
    registry?: PackageWritabilityEngine['registry'] & {
        getNamespaceOwners?(namespace: string): unknown;
    };
};

/**
 * [ADR-0146 D2, #28410] What the managed install's override gate reads: the
 * registry's package records (each package's declared `dependencies`) and the
 * protocol's per-package item listing (`getMetaItems`, code-registered and
 * authored items alike — a `<base>.custom` an administrator built in Studio
 * holds its items in the store, not the registry).
 */
type OverrideGateEngine = PackageWritabilityEngine & {
    registry?: PackageWritabilityEngine['registry'] & {
        getAllPackages?(): unknown;
        /** [#30542] An installed package's code artifact (`SchemaRegistry#getArtifactItem`). */
        getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
    };
};
type OverrideGateLister = {
    getMetaItems?(request: { type: string; packageId?: string }): Promise<unknown> | unknown;
};

/** One item the managed install refuses under the override write gate. */
export interface OverrideInstallRefusal {
    type: string;
    name: string;
    /** The delivered package the item belongs to — on a multi-package artifact only. */
    packageId?: string;
    rule: OverrideWriteRule;
    message: string;
}

/**
 * One name an installed dependent already holds that this (re)install of its
 * base now ships, undeclared — listed on the answer, never refused: a base
 * upgrade is the vendor's, and the dependent's item is the one to rename (or,
 * in the base's paired `.custom`, to declare).
 */
export interface OverrideUpgradeCollision {
    type: string;
    name: string;
    /** The installed package holding the name. */
    packageId: string;
    rule: OverrideWriteRule;
    message: string;
}

/**
 * [ADR-0146 D3] The sentence a pair install answers for a refusal of the
 * pair's ensure door or of the save door: the refusal's own text when it
 * declared a client status, and `fallback` otherwise. `clientFacingFailureText`
 * reads the declaration off `status`; the ensure door spells its refusals with
 * `statusCode` (`protocol-customization-package.ts`), and its own route,
 * `POST /packages/:id/ensure-customization`, answers them with their text —
 * so this door says what that route says, never "see the log" for a refusal
 * whose remedy is the caller's. A server-band status is withheld, as there.
 */
function pairDoorRefusalText(err: any, resolved: { status: number }, fallback: string): string {
    const quoted = clientFacingFailureText(err, fallback);
    if (quoted !== fallback) return quoted;
    const declared = typeof err?.statusCode === 'number' && err.statusCode === resolved.status;
    return declared && resolved.status >= 400 && resolved.status < 500 && typeof err?.message === 'string' && err.message !== ''
        ? err.message
        : fallback;
}

/**
 * The answer of a managed or pair install the override write gate refused
 * (status `403`): `NOT_OVERRIDABLE`, the publish doors' code, the first item's
 * sentence, and every refusal in `details`. One builder, so both installs that
 * ask the gate answer it alike.
 */
function overrideGateRefusalBody(manifestId: string, refusals: readonly OverrideInstallRefusal[]) {
    const n = refusals.length;
    return {
        success: false,
        error: {
            code: 'NOT_OVERRIDABLE',
            message: `Package '${manifestId}' cannot be installed: ${n} of its item${n > 1 ? 's are' : ' is'} refused by `
                + `the override write gate (ADR-0146 D2). ${refusals[0].message}`
                + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                + ' Nothing was installed or written.',
            details: { refusals },
        },
    };
}

function dependencyIdsOf(manifest: unknown): string[] {
    const declared = (manifest as { dependencies?: unknown } | null | undefined)?.dependencies;
    if (Array.isArray(declared)) return declared.filter((d): d is string => typeof d === 'string' && d !== '');
    return declared !== null && typeof declared === 'object' ? Object.keys(declared) : [];
}

/** A listing answer as an item array: `getMetaItems` answers `{ items }`, a double may answer the array. */
function listedItems(answer: unknown): Record<string, unknown>[] {
    const items = Array.isArray(answer) ? answer : (answer as { items?: unknown } | null | undefined)?.items;
    return Array.isArray(items)
        ? items.filter((i): i is Record<string, unknown> => i !== null && typeof i === 'object' && !Array.isArray(i))
        : [];
}

/**
 * An item's registry identity — `overrideWriteItemsOf`'s: an action is
 * `<objectName>:<name>`, and [#28746] a pair-identified type's item carries its
 * bundle member, through the gate's own `overrideWriteIdentityOf`, so an
 * installed base's listed `en-US` template and an incoming `fr-FR` one are two
 * items here as at the publish doors.
 */
function listedIdentity(type: string, item: Record<string, unknown>): string | undefined {
    const name = typeof item.name === 'string' && item.name !== '' ? item.name : undefined;
    if (name === undefined) return undefined;
    if (type === 'action' && typeof item.objectName === 'string' && item.objectName !== '' && !name.includes(':')) {
        return `${item.objectName}:${name}`;
    }
    return overrideWriteIdentityOf(type, name, item);
}

/** A `{ … }` object — not an array, not null. */
function isPlainObject(value: unknown): value is Record<string, any> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** One entry of an export's `withheldMaps` ({@link PackageExportManifestSchema}). */
type WithheldMap = NonNullable<PackageExportManifest['withheldMaps']>[number];

/**
 * [#28640 ruling ③A] The connector maps the export that produced this body
 * withheld whole — its `withheldMaps`, parsed through the export's own
 * declaration ({@link PackageExportManifestSchema}), by reference. Read by
 * BOTH install modes before any write, so each answer names every map that
 * arrives incomplete instead of letting it read as one the package never had.
 *
 * An absent list is `[]`: a body that is not an export, or an export that
 * withheld nothing. A list the declaration refuses is refused here, the way
 * an invalid `installModes` is ({@link judgeInstallMode}): it can only have
 * been written by hand, and guessing which maps it meant is the silent answer
 * the list exists to replace. The import never refuses a package FOR an
 * incomplete map (the ruling: accept, and name each one).
 */
function judgeWithheldMaps(
    manifest: Record<string, any>,
    manifestId: string,
    invalidManifestStatus: 400 | 502,
): { ok: true; withheldMaps: WithheldMap[] } | { ok: false; status: number; error: { code: string; message: string } } {
    const declared = PackageExportManifestSchema.shape.withheldMaps.safeParse(manifest.withheldMaps);
    if (!declared.success) {
        const [issue] = declared.error.issues;
        return {
            ok: false,
            status: invalidManifestStatus,
            error: {
                code: 'PLUGIN_MANIFEST_INVALID',
                message: `Package '${manifestId}' carries an invalid \`withheldMaps\`: ${issue?.message ?? 'refused by its declaration'}`
                    + `${issue && issue.path.length > 0 ? ` (at \`withheldMaps.${issue.path.join('.')}\`)` : ''}. `
                    + 'Send the list as the package export wrote it, or omit it.',
            },
        };
    }
    return { ok: true, withheldMaps: declared.data ?? [] };
}

/**
 * [#33922, ADR-0048 §2] The package's `namespace`, parsed through its
 * declaration (`ManifestSchema.shape.namespace`, `NAMESPACE_PATTERN`), by
 * reference, ON THE BODY REGISTRATION READS: `manifest` is the body this door
 * hands `manifest.register` (after `normalizeBundle`), and the registry
 * installs it under that body's own top-level `namespace` — the key its install-time namespace
 * gate compares. ⛔ Never a nested read ({@link declaredPackageManifest}): a
 * judge reading any other key than the one registration reads answers about
 * a namespace nothing installs under. `null` admits it; otherwise the refusal
 * sentence.
 *
 * Absent is admitted, as the declaration admits it. Without this, `''`,
 * `'QA_N'` or `'9-Bad Ns!'` registered as written: a namespace no author can
 * declare, and a case variant of an owned one (`QA_N` beside `qa_n`) that the
 * gate's uniqueness comparison never reads as the same namespace.
 *
 * ⛔ Not the members of a multi-package artifact: each `packages[]` entry is
 * already parsed WHOLE through `ArtifactPackageSchema` (the core's
 * `resolveArtifactPackageOrder`, reached here through {@link unrunnableCode}
 * before any write), whose refusal of the same namespace is
 * `INVALID_ARTIFACT_PACKAGE_ENTRY` / 422. A second judge here would move that
 * answer, not close a gap.
 *
 * The sentence is the declaration's own inside the frame an invalid
 * `installModes` is answered with ({@link judgeInstallMode}); no wording is
 * minted.
 */
function namespaceRefusal(manifest: Record<string, any>, manifestId: string): string | null {
    const declared = ManifestSchema.shape.namespace.safeParse(manifest.namespace);
    if (declared.success) return null;
    const [issue] = declared.error.issues;
    return `Package '${manifestId}' declares an invalid \`namespace\`: ${issue?.message ?? 'refused by its declaration'}.`;
}

/**
 * The install door judges the manifest it installs. `manifest` is the ONE
 * flat body this door registers (after `normalizeBundle`): a package declares
 * its manifest once — flat, or nested once under `manifest:` beside its
 * collections — and every judge of the install reads this body's own
 * top-level fields, the ones registration installs. `manifest` is not a
 * package-manifest key (`ManifestSchema` is closed), so a flat body that
 * still carries a `manifest` object declares a second manifest nothing
 * installs: refused, never read. `null` admits the body; otherwise the
 * refusal sentence.
 */
function secondManifestRefusal(manifest: Record<string, any>, manifestId: string): string | null {
    if (!isPlainObject(manifest.manifest)) return null;
    return `Package '${manifestId}' declares its manifest twice: \`manifest\` is not a package-manifest key, and a `
        + 'package body carries its manifest either flat or nested once under `manifest:` beside its collections. '
        + 'Rebuild the package (`os build`) and install the artifact it writes. Nothing was installed or written.';
}

/**
 * [#28640 ruling ③A] The operator's line for an install that received
 * withheld maps: each one named, once, at `warn` — the connector is installed
 * and runs, without the headers or environment variables the export held back.
 */
function withheldMapsLogLine(
    manifestId: string,
    mode: InstallMode | 'into its writable pair',
    withheldMaps: readonly WithheldMap[],
): string {
    const named = withheldMaps.map((m) => `${m.type} '${m.name}' ${m.path}`).join(', ');
    return `[MarketplaceInstallLocal] installed ${manifestId} ${mode} with ${withheldMaps.length} connector map(s) the `
        + `package export withheld whole, each now absent: ${named}. The connector sends none of those headers or `
        + 'environment variables until each map is supplied again where the connector is authored.';
}

/**
 * [#30326] What an install answer carries when ADR-0087 D1's handshake
 * admitted the package WITHOUT checking it: the person who pressed Install is
 * the one who needs to know, and the `warn` line alone reaches only whoever
 * reads the server log. Present on a success answer only then; omitted, not
 * nulled, for a package whose range was checked, so that answer's key set is
 * unchanged.
 *
 * `reason` is the handshake's own verdict, never a second reading of the
 * range: `no-range` (the package declares no `engines.protocol`, nor either
 * legacy spelling) or `unparsed-range` (it declares a range the handshake's
 * grammar does not read). `protocolVersion` is the protocol the package was
 * loaded under unchecked.
 */
export type ProtocolCheckSkipped =
    | { reason: 'no-range'; packageId: string; protocolVersion: string; message: string }
    | {
        reason: 'unparsed-range';
        packageId: string;
        protocolVersion: string;
        requiredRange: string;
        rangeSource: string;
        message: string;
    };

/** [#30326] The notice for a verdict the handshake admitted unchecked; `undefined` for a checked one. */
function protocolCheckSkippedOf(verdict: ProtocolCompatAdmitted, packageId: string): ProtocolCheckSkipped | undefined {
    if (verdict.status === 'ok') return undefined;
    const consequence = `so it was installed under platform protocol ${verdict.protocolVersion} without a compatibility `
        + 'check and may not work on this platform version. A build of the package that declares the protocol it '
        + 'supports (`engines.protocol`) is checked at install.';
    switch (verdict.status) {
        case 'no-range':
            return {
                reason: 'no-range',
                packageId,
                protocolVersion: verdict.protocolVersion,
                message: `Package '${packageId}' does not state which platform protocol it supports, ${consequence}`,
            };
        case 'unparsed-range':
            return {
                reason: 'unparsed-range',
                packageId,
                protocolVersion: verdict.protocolVersion,
                requiredRange: verdict.requiredRange,
                rangeSource: verdict.source,
                message: `Package '${packageId}' states its platform protocol as '${verdict.requiredRange}' `
                    + `(${verdict.source}), which this runtime cannot read, ${consequence}`,
            };
    }
}

/**
 * [ADR-0131 D6] The package manifest an install body DECLARES — where each of
 * the two single-package shapes this door accepts carries it: a compiled
 * artifact (`dist/objectstack.json`, what `os package install <file>` sends)
 * nests it under `manifest:` beside the collections (ADR-0130 D4), and a
 * flattened bundle carries its manifest fields at the top. Read for the keys
 * an install decides by — `installModes`, `namespace` — never a second guess
 * at either: each shape has exactly one place for them. On the install
 * door's one flat body that place is the body itself: a flat body still
 * carrying a `manifest` object is refused before any judge reads it
 * ({@link secondManifestRefusal}).
 */
function declaredPackageManifest(body: Record<string, any>): Record<string, any> {
    return isPlainObject(body.manifest) ? body.manifest : body;
}

/**
 * [ADR-0131 D6] ONE package body, flat — what the `unmanaged` import copies:
 * a compiled artifact's manifest fields beside its collections, the
 * collections winning a key both carry (the assembled stage's `permissions`
 * is the permission-set collection, its `objects` the definitions — the
 * flatten order `AssembledPackageBodySchema` records). A body already flat is
 * returned as it is.
 *
 * [#28604] Also how a LEDGER entry is read wherever a decision reads its
 * manifest keys — the `kernel:ready` rehydrate's handshake and dependency
 * order, and the sample-data doors' handshake: an install before #28535
 * ledgered the body `os package install <file>` sends unflattened (`id` and
 * `version` lifted beside the nested `manifest`), so its `engines` and
 * `dependencies` sit one level down. Total: a ledger value is not
 * shape-checked ({@link LocalManifestSource}), and anything that is not a
 * plain object is handed back as it is.
 */
function flattenPackageBody(body: Record<string, any>): Record<string, any> {
    if (!isPlainObject(body) || !isPlainObject(body.manifest)) return body;
    const { manifest: meta, ...sections } = body;
    return { ...meta, ...sections };
}

/** What this door cannot run in a package, as the runtime binder judges it. */
interface UnrunnableCode {
    jobs: ReadonlyArray<{ name: string; handler?: string; bodyRefusal?: string; pullRefusal?: string }>;
    /**
     * [#32572, ADR-0150 D3] Each job name two or more enabled jobs share, with the binder's own refusal of it
     * (`collectJobNameCollisions`): the sentence naming every job of the name and its holders.
     */
    sharedJobNames: ReadonlyArray<{ name: string; message: string }>;
    /**
     * [ADR-0153 D8] The runtime's own sentence for the enabled pull jobs that declare no `organization` under
     * this deployment's walled tenancy posture (`collectPullJobsWithoutOrganization`); absent when none owes one.
     */
    pullsWithoutOrganization?: string;
    hooks: ReadonlyArray<{ name: string; handler?: string; bodyRefusal?: string }>;
}

/** `'name' (handler 'fn')` / `'name' (no handler)`, comma-joined. */
function describeNamedHandlers(items: ReadonlyArray<{ name: string; handler?: string }>): string {
    return items.map((i) => `'${i.name}' (${i.handler !== undefined ? `handler '${i.handler}'` : 'no handler'})`).join(', ');
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The refusal sentence: everything the door cannot run, why, and the remedies,
 * one clause per kind — a job name two enabled jobs share, a job with no
 * `body`, a job whose `body` the declaration refuses, a job whose `pull` does
 * not bind, a pull job that declares no organization where the tenancy posture
 * requires one, a hook with no `body`, a hook whose `body` does not bind — in one
 * answer, so the author fixes them all in one pass. Each names the item and the function its `handler` declares (or
 * the refusal of its `body` or its `pull`); a shared name is named by the
 * binder's own refusal of it, quoted whole, so its jobs and their holders are
 * the words the bind would have logged.
 */
function describeUnrunnable(manifestId: string, what: UnrunnableCode): string {
    const clauses: string[] = [];
    const jobsWithBadPull = what.jobs.filter((j) => j.pullRefusal !== undefined);
    const jobsWithoutBody = what.jobs.filter((j) => j.pullRefusal === undefined && j.bodyRefusal === undefined);
    const jobsWithBadBody = what.jobs.filter((j) => j.pullRefusal === undefined && j.bodyRefusal !== undefined);
    if (what.sharedJobNames.length > 0) {
        // [#32572] First, as the binder judges it first: a shared name is refused before any job of it is
        // judged by its run form, so no other clause makes its jobs schedulable.
        const one = what.sharedJobNames.length === 1;
        const names = what.sharedJobNames.map((s) => `'${s.name}'`).join(', ');
        clauses.push(
            `${one ? `two or more of its enabled jobs share the name ${names}` : `its enabled jobs share ${what.sharedJobNames.length} names, ${names}`}, `
            + `so this install door cannot run any job of ${one ? 'that name' : 'those names'}: `
            + `${what.sharedJobNames.map((s) => s.message).join(' ')} `
            + `Installed, the package would have none of ${one ? 'them' : 'those jobs'} scheduled, and a job of ${one ? 'that name' : 'one of those names'} `
            + 'that an earlier version of the package scheduled would be cancelled.',
        );
    }
    if (jobsWithoutBody.length > 0) {
        const one = jobsWithoutBody.length === 1;
        clauses.push(
            `${one ? 'its enabled job' : `${jobsWithoutBody.length} of its enabled jobs`} `
            + `${describeNamedHandlers(jobsWithoutBody)} ${one ? 'has' : 'have'} no \`body\`, so this install door cannot run ${one ? 'it' : 'them'}. `
            + "A job's `handler` names a `defineStack({ functions })` entry, which is code: it travels in the artifact's "
            + 'runtime module, never in the package JSON this door installs, so the job would be installed and never run. '
            + 'Give the job a `body` (sandboxed JS, the form hooks and actions use, which travels with the package and runs '
            + 'on every door), or boot the artifact with `os start --artifact`, which loads its runtime module.',
        );
    }
    if (jobsWithBadBody.length > 0) {
        const one = jobsWithBadBody.length === 1;
        const list = jobsWithBadBody.map((j) => `'${j.name}' (${j.bodyRefusal})`).join('; ');
        clauses.push(
            `${one ? 'its enabled job' : `${jobsWithBadBody.length} of its enabled jobs`} ${list} `
            + `${one ? 'has' : 'have'} a \`body\` the declaration refuses, so this install door cannot run ${one ? 'it' : 'them'}: `
            + 'the job would be installed and never scheduled. Correct the `body` to the declared shape (a sandboxed JS '
            + "body; the job's time limit is the job's own `timeoutMs`) — `os validate` reports the same refusal.",
        );
    }
    if (jobsWithBadPull.length > 0) {
        const one = jobsWithBadPull.length === 1;
        const list = jobsWithBadPull.map((j) => `'${j.name}' (${j.pullRefusal})`).join('; ');
        clauses.push(
            `${one ? 'its enabled job' : `${jobsWithBadPull.length} of its enabled jobs`} ${list} `
            + `${one ? 'has' : 'have'} a \`pull\` that does not bind, so this install door cannot run ${one ? 'it' : 'them'}: `
            + 'the job would be installed and never scheduled. Declare the mapping the `pull` names in the package, with '
            + 'a source (a `connectorSource`, or a `datasourceSource` naming the federated object it copies), or correct '
            + 'the `pull` as the refusal says — `os validate` refuses the same `pull`.',
        );
    }
    if (what.pullsWithoutOrganization !== undefined) {
        // The runtime's sentence whole: the boot refuses the same package in the same words.
        clauses.push(what.pullsWithoutOrganization);
    }
    const hooksWithoutBody = what.hooks.filter((h) => h.bodyRefusal === undefined);
    const hooksWithBadBody = what.hooks.filter((h) => h.bodyRefusal !== undefined);
    if (hooksWithoutBody.length > 0) {
        const one = hooksWithoutBody.length === 1;
        clauses.push(
            `${one ? 'its hook' : `${hooksWithoutBody.length} of its hooks`} ${describeNamedHandlers(hooksWithoutBody)} `
            + `${one ? 'has' : 'have'} no \`body\`, so this install door cannot run ${one ? 'it' : 'them'}. `
            + "A hook's `handler` names a function, which is code: it travels in the artifact's runtime module, never in "
            + "the package JSON this door installs, so this door can never bind it to the package's own code. "
            + 'Give the hook a `body` (sandboxed JS, the form actions and jobs use, which travels with the package and '
            + 'runs on every door), or boot the artifact with `os start --artifact`, which loads its runtime module.',
        );
    }
    if (hooksWithBadBody.length > 0) {
        const one = hooksWithBadBody.length === 1;
        const list = hooksWithBadBody.map((h) => `'${h.name}' (${h.bodyRefusal})`).join('; ');
        clauses.push(
            `${one ? 'its hook' : `${hooksWithBadBody.length} of its hooks`} ${list} `
            + `${one ? 'has' : 'have'} a \`body\` that does not bind, so this install door cannot run ${one ? 'it' : 'them'}: `
            + 'the hook would be installed and never fire. Correct the hook as the refusal says; `os validate` reports '
            + 'the same. If the package was exported and the `source` is missing, export it again as a user who may '
            + 'read the code of its hooks.',
        );
    }
    return `Package ${manifestId} was not installed: ${clauses.map((c, i) => (i === 0 ? c : capitalize(c))).join(' ')}`;
}

/**
 * A ledger read failure in the thrower's own words (#5413 / #5426).
 *
 * The `cause` travels from `LocalManifestSource` unwrapped precisely so it can
 * be quoted here rather than replaced by a summary. `.message` first because
 * that is the operational sentence (`EACCES: permission denied, open '…'`);
 * `.name` only when a thrower left the message empty, which is still better
 * than the empty string.
 */
function describeLedgerCause(cause: unknown): string {
    return cause instanceof Error ? (cause.message || cause.name) : String(cause);
}

/** Best-effort manifest id from a registry package entry (shape varies). */
function manifestIdOf(p: any): string | undefined {
    return p?.manifest?.id ?? p?.id ?? p?.manifest?.name ?? undefined;
}

/**
 * [ADR-0130 D4] The package ids one install-local ledger entry installed, in
 * the order its uninstall withdraws them before the registry is asked: the
 * reverse of the order the install registered them (dependents before the
 * packages they declare, `orderHydrationBatch`, the rehydrate's own sorter),
 * read off the entry's stored body the way the rehydrate reads it.
 *
 * A single-package entry is its own id alone. The entry's own id is always a
 * member, last when no body carries it, so the door asks about and withdraws
 * at least what it did before.
 */
function installedUnitPackageIds(manifestId: string, entryManifest: unknown): string[] {
    const body = flattenPackageBody(entryManifest as Record<string, any>);
    if (!Array.isArray(body?.packages)) return [manifestId];
    const nodes = body.packages.flatMap((entry: { manifest?: unknown } | null) => {
        const id = artifactPackageId(entry?.manifest);
        return id === undefined ? [] : [{ item: id, label: id, packageIds: [id], declaredIds: declaredDependencyIds(entry?.manifest) }];
    });
    const ids = [...new Set(orderHydrationBatch<string>(nodes).ordered.reverse())];
    return ids.includes(manifestId) ? ids : [...ids, manifestId];
}

/**
 * [#48202] Which installed apps require each of `capabilities`, read off the
 * ledger the next rehydrate loads, for a start that has not chosen its services
 * yet. Writes nothing. Left out: a file that cannot be read and an app this
 * runtime refuses to load (the rehydrate reports both), and what a package that
 * is switched off (`off`) requires: of an app, its modules can be.
 */
export function installedAppsRequiring(
    entries: readonly InstalledManifestEntry[],
    capabilities: readonly string[],
    off: ReadonlySet<string>,
): Map<string, string[]> {
    const wanted = new Map<string, string[]>();
    for (const entry of entries) {
        try {
            const body = flattenPackageBody(entry.manifest);
            const members = Array.isArray(body.requires) ? [] : stackPackageBodies(body);
            const requires = (members.length > 0 ? members : [body])
                .filter((member) => !off.has(artifactPackageId(member) ?? entry.manifestId))
                .flatMap((member) => stackDeclaredCapabilities(member));
            const asked = capabilities.filter((capability) => requires.includes(capability));
            if (asked.length === 0 || checkProtocolCompat(body).status === 'incompatible') continue;
            for (const capability of asked) wanted.set(capability, [...(wanted.get(capability) ?? []), entry.manifestId]);
        } catch { /* a record of another shape: the rehydrate says what it cannot load */ }
    }
    return wanted;
}

/** The `packages[]` member ids a stored ledger manifest carries, as the ledger wrote them. */
function memberIdsOfManifest(manifest: unknown): string[] {
    const list = (manifest as { packages?: unknown } | null | undefined)?.packages;
    return (Array.isArray(list) ? list : [])
        .map((m: any) => m?.manifest?.id)
        .filter((id: unknown): id is string => typeof id === 'string');
}

/**
 * [M3, S5, N21] One package an artifact delivers that another install unit
 * holds (`409 MANIFEST_CONFLICT`, `details.heldElsewhere[]`). `kind` says which
 * holder, as a fact a reader can branch on; `heldBy` is the same holder in the
 * message's words.
 *
 *   'install'     — another ledger entry, as its own id or a member of its
 *                   artifact (`install` is that entry's manifest id)
 *   'local-code'  — registered before this door rehydrated its installs: the
 *                   host's configuration, or a package the platform registers
 *   'unrecorded'  — registered since, with no ledger entry and not by the
 *                   artifact being installed: an install whose record is gone
 *   'unreadable'  — a ledger file named after the package that cannot be read
 *                   (`file` is its basename)
 */
export interface HeldElsewhere {
    package: string;
    kind: 'install' | 'local-code' | 'unrecorded' | 'unreadable';
    install?: string;
    file?: string;
    /**
     * [S4, ruling 7897899114 「列为已知限制」] Set when the artifact being
     * installed already holds the package too: two installs hold it, a state
     * an earlier version allowed and two concurrent installs can still reach.
     * A known limit: neither install can be upgraded with a version that still
     * delivers the package, and the message names the way out. Not set when
     * this artifact's own ledger file cannot be read.
     */
    alsoHeldBy?: string;
    heldBy: string;
}

/** The remedy sentence for each holder kind a refusal names, once per kind, in a fixed order. */
function heldElsewhereRemedies(held: readonly HeldElsewhere[]): string {
    const kinds = new Set(held.map((h) => h.kind));
    const out: string[] = [];
    if (held.some((h) => h.kind === 'install' && h.alsoHeldBy === undefined)) {
        out.push('Install it through the install that holds it, or uninstall that one first.');
    }
    for (const h of held) {
        if (h.kind !== 'install' || h.alsoHeldBy === undefined) continue;
        // [S4, ruling 7897899114 「列为已知限制」: remove the standalone install]
        // The uninstall it sends the administrator to is refused for three
        // causes, each asked of every package that install carries: the
        // registry's two (`assertPackageUninstallable`: the customization
        // package named for the package, a package extending its objects) and
        // the runtime's dependent-rule guard. An extender the OTHER holder
        // carries is still outside the install being removed, so that holder
        // goes first, whole.
        const p = h.package;
        const standalone = h.install === p || h.alsoHeldBy === p;
        const carrier = h.alsoHeldBy === p ? h.install : h.alsoHeldBy;
        const way = h.install === p
            ? `The way out is to uninstall the standalone install of '${p}', then install this artifact again.`
            : h.alsoHeldBy === p
                ? `The way out is to uninstall this standalone install of '${p}' and upgrade '${p}' through the install of `
                    + `'${h.install}' from then on: installing '${p}' on its own again is refused while that install delivers it.`
                : `The way out is to uninstall the install of '${h.install}', with every package it carries, then install this artifact again.`;
        const blocked = standalone
            ? `a customization package of '${p}' is installed, another package extends its objects, or an active validation `
                + 'rule of another package reads a field it adds.'
            : 'a customization package of any package it carries is installed, a package outside it extends their objects, or '
                + 'an active validation rule of another package reads a field one of them adds.';
        out.push(`'${p}' is already held by two installs here, '${h.install}' and '${h.alsoHeldBy}', so neither can be `
            + `upgraded with a version that still delivers it. ${way} That uninstall is refused, naming what blocks it, `
            + `while ${blocked} A customization package must be deleted first, and the customizations made in it are lost. `
            + `If the package that extends the objects belongs to the install of '${carrier}', uninstall that whole install `
            + 'first, and install it again afterwards. '
            + (standalone
                ? `The uninstall also withdraws '${p}' from the running runtime and revokes the grants that name its permission sets; `
                : `The uninstall also withdraws every package of that install, '${p}' included, from the running runtime and `
                    + 'revokes the grants that name their permission sets; ')
            + `'${p}' is served again once the install that still holds it is upgraded or the runtime restarts, and `
            + 'those grants must be made again.');
    }
    if (kinds.has('local-code')) {
        out.push("Remove it from this runtime's configuration first; a package the platform itself registers cannot be delivered by an install.");
    }
    if (kinds.has('unrecorded')) out.push('Restart this runtime (this door then registers again only what its install records hold), then install again.');
    if (kinds.has('unreadable')) out.push('Repair or remove the unreadable install record file first.');
    return out.join(' ');
}

/**
 * What {@link planUnitWithdrawal} reads off the registry's uninstall refusal
 * (`PackageUninstallExtendedError`, `RESOURCE_CONFLICT` / 409) of one member:
 * its sentence, the packages extending the member's objects, and the
 * member's installed paired customization package. Read by property, as the
 * door reads `code`: the class is unexported.
 */
interface MemberUninstallRefusal {
    message: string;
    extenders?: unknown;
    customizationPackageId?: unknown;
}

/**
 * [ADR-0130 D4, ADR-0029] The order an install-local uninstall withdraws its
 * unit in, or the registry refusal that stops it — decided before anything
 * moves.
 *
 * The registry refuses a package while another package extends an object it
 * owns, or while its paired customization package is installed
 * (`assertPackageUninstallable`, the ONE predicate its own `uninstallPackage`
 * asks). Asked of each member with the whole unit still registered, a refusal
 * whose every cause is another member of the SAME unit is not a refusal of
 * the unit: those members are withdrawn first, extending modules before the
 * package they extend. A cause outside the unit — a package of a different
 * install, a pair this install did not deliver — refuses the whole uninstall
 * with the registry's own sentence, as the single-package door always did; so
 * does a refusal that names no causes to read, and a cycle of members that
 * each extend the other, which no order can withdraw.
 *
 * `base` is {@link installedUnitPackageIds}' order; it decides wherever no
 * extension does. A single-package unit is refused exactly when its registry
 * refuses it: no other member can be a cause.
 */
function planUnitWithdrawal(
    base: readonly string[],
    refusalOf: (packageId: string) => MemberUninstallRefusal | undefined,
): { order: string[] } | { refusal: string } {
    const unit = new Set(base);
    const before = new Map<string, string[]>();
    const refusals = new Map<string, MemberUninstallRefusal>();
    for (const id of base) {
        const refusal = refusalOf(id);
        if (refusal === undefined) continue;
        refusals.set(id, refusal);
        const extenders = Array.isArray(refusal.extenders) ? refusal.extenders : undefined;
        const pair = typeof refusal.customizationPackageId === 'string' ? refusal.customizationPackageId : undefined;
        const causes = [...(extenders ?? []), ...(pair !== undefined ? [pair] : [])];
        if (extenders === undefined || causes.some((cause) => typeof cause !== 'string' || !unit.has(cause))) {
            return { refusal: refusal.message };
        }
        before.set(id, causes as string[]);
    }
    const order: string[] = [];
    const remaining = [...base];
    while (remaining.length > 0) {
        const next = remaining.findIndex((id) => (before.get(id) ?? []).every((cause) => order.includes(cause)));
        if (next === -1) return { refusal: refusals.get(remaining.find((id) => refusals.has(id))!)!.message };
        order.push(...remaining.splice(next, 1));
    }
    return { order };
}

/**
 * [#28039] The datasources a package artifact declares, as `AppPlugin` reads a
 * stack's: a list, or a map keyed by name. The ONE reading for every door of
 * this plugin that judges or connects them — the held-name check (2a), the
 * connect of an install or an upgrade (4b′) and the `kernel:ready` rehydrate.
 *
 * [#34431, ADR-0130 D4] The list is read through `resolveStackCollection`, as
 * the seed datasets are ({@link seedDatasetsOf}): the top-level list when the
 * artifact carries one (a flat bundle, or a composed artifact that still
 * carries its flattened union — read once, never again per package),
 * otherwise every package body's, in the artifact's package order. A composed
 * bundle carries no top-level `datasources`, and a top-level-only read
 * connected none of its package bodies' datasources and judged none of their
 * names. Entries are kept as declared, a name declared twice included, as a
 * flat bundle's pair is: the runtime's path judges the pair.
 *
 * The map form is read at the top level only, where a flat bundle may carry
 * it: a package body's `datasources` is a list by the package entry schema,
 * and the resolver refuses a body that carries a map.
 *
 * @throws The resolver's ADR-0112 refusal for a malformed `packages`
 *   (`INVALID_ARTIFACT_PACKAGES`, `INVALID_ARTIFACT_PACKAGE_ENTRY`, …).
 */
function declaredDatasources(artifact: unknown): any[] {
    const top = isPlainObject(artifact) ? artifact.datasources : undefined;
    if (isPlainObject(top)) return Object.entries(top).map(([name, def]) => ({ name, ...(def as any) }));
    return resolveStackCollection(artifact, 'datasources');
}

/**
 * [#28534] The artifact as this door hands it to the `manifest` service: every
 * `packages[]` entry that states a `source` other than `'marketplace'` states
 * `'marketplace'` instead; every other key, and every entry stating none or
 * `'marketplace'`, is handed through as received (by reference when nothing
 * changes).
 *
 * The `manifest` service stamps an entry's own `source` over the door's
 * (`ArtifactPackageSchema.source`: the producer that MERGED an artifact knows
 * each member's origin — a control plane folding installs into a boot
 * artifact), so a bundle installed here whose member said `'code'` registered
 * that member as the host's own code. Every package this door registers
 * reached the runtime through it, whatever its entry says about how it reached
 * the artifact, so the door's word is the origin; overridden rather than
 * refused because the entry's statement is about the artifact's assembly, not
 * wrong in itself, and because the rehydrate must register a ledger entry
 * written before this rule without refusing it. The rule lives at this door,
 * not in the `manifest` service, so a boot that registers a merged artifact
 * stating no source keeps every member's own statement.
 */
export function asMarketplaceRegistration<T>(artifact: T): T {
    if (!isPlainObject(artifact) || !Array.isArray(artifact.packages)) return artifact;
    const restated = (entry: unknown): boolean =>
        isPlainObject(entry) && entry.source !== undefined && entry.source !== 'marketplace';
    if (!artifact.packages.some(restated)) return artifact;
    return {
        ...artifact,
        packages: artifact.packages.map((entry: unknown) => (restated(entry) ? { ...(entry as object), source: 'marketplace' } : entry)),
    } as T;
}

/**
 * [#35390, #32527 ruling 6816429574 letter A] The stored-expression fill a
 * managed install or upgrade owes: the version it makes live adds a stored
 * computed field (a non-`formula` field declaring `expression`), changes one's
 * expression, stored type or scale, or turns a formula into one, so the
 * object's EXISTING rows are filled with the write's own computation — every
 * row, every organization, under `preserveAudit` — and each field is reported
 * on the answer's `advisories`, as the metadata doors report it
 * (`@objectstack/metadata-protocol`'s `protocol-stored-expression-fill.ts`):
 * the same rule ids, the same element shape. Not opt-in. A boot (and so the
 * rehydrate) never fills: rewriting data nobody ordered is why the backfill
 * is a command (`os migrate stored-expressions`), and that command stays for
 * a database changed outside a door.
 *
 * The walk and its writes are the data engine's (`captureStoredExpressions`,
 * the walk the command runs); this door only decides when, and says what the
 * rows hold.
 */
const STORED_EXPRESSION_FILLED = 'stored-expression-filled';
const STORED_EXPRESSION_FILL_INCOMPLETE = 'stored-expression-fill-incomplete';

/** One element of the install answer's `advisories`: the metadata doors' advisory shape. */
interface InstallStoredExpressionAdvisory {
    rule: typeof STORED_EXPRESSION_FILLED | typeof STORED_EXPRESSION_FILL_INCOMPLETE;
    severity: 'info' | 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
}

/**
 * [ADR-0078 · ADR-0164 D4] The install answer's other `advisories` element: the
 * package delivers agents and this deployment has no AI service, so nothing
 * here runs them. A `warning`, never a refusal: the install stands.
 */
const AGENT_WITHOUT_AI_SERVICE = 'agent-without-ai-service';
interface InstallAgentAdvisory {
    rule: typeof AGENT_WITHOUT_AI_SERVICE;
    severity: 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
}

/**
 * [ADR-0090 D5] The rule id of one element of the install answer's
 * `pendingSuggestions`: a permission set this package declares with
 * `isDefault: true`, suggested for the `everyone` position and NOT accepted.
 */
const AUDIENCE_BINDING_SUGGESTION_PENDING = 'audience-binding-suggestion-pending';

/**
 * One element of the install answer's `pendingSuggestions`: the advisory shape
 * of `advisories` (`rule`, `severity`, `where`, `path`, `message`, `hint`), plus
 * the row's id and the set's name, so a client can accept it without parsing
 * a sentence.
 */
interface InstallPendingSuggestion {
    rule: typeof AUDIENCE_BINDING_SUGGESTION_PENDING;
    severity: 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
    suggestionId: string;
    /** The suggesting package: the install's own id, or a member of the composed artifact it installed. */
    packageId: string;
    permissionSet: string;
    anchor: typeof EVERYONE_POSITION;
}

/**
 * [ADR-0090 D5] The suggestion rows the answer names, as one element each.
 * Only a row the security service holds `pending` for the `everyone` anchor
 * under a package of THIS install's unit (`unit`,
 * {@link installedUnitPackageIds}: the install's id, and every member of a
 * composed artifact): an accepted, dismissed or baseline-observed row asks
 * nothing of anyone, and a row of another install's package is not this one's.
 */
function pendingSuggestionsOf(rows: readonly AudienceBindingSuggestion[], unit: ReadonlySet<string>): InstallPendingSuggestion[] {
    const out: InstallPendingSuggestion[] = [];
    for (const row of rows) {
        if (row?.status !== 'pending' || row.anchor !== EVERYONE_POSITION) continue;
        const packageId = row.package_id;
        if (typeof packageId !== 'string' || !unit.has(packageId)) continue;
        const id = row.id;
        const set = row.permission_set_name;
        if (typeof id !== 'string' || id === '' || typeof set !== 'string' || set === '') continue;
        out.push({
            rule: AUDIENCE_BINDING_SUGGESTION_PENDING,
            severity: 'warning',
            where: `permission set "${set}" · position "${EVERYONE_POSITION}"`,
            path: `permissions.${set}`,
            message: `The package '${packageId}' suggests granting the permission set '${set}' to every signed-in member (the `
                + `Everyone position), and the suggestion is pending: installing never accepts it (ADR-0090 D5). Until `
                + `it is accepted, a member who holds no grant of '${set}' is refused (403) on everything the set grants.`,
            hint: 'A manage_metadata holder (under a walled tenancy posture, the platform operator) accepts it once for '
                + `the whole deployment: Grant on the page of '${packageId}' in the console's Marketplace, or `
                + `POST /api/v1/security/suggested-bindings/${id}/confirm. The acceptance applies at once, with no restart.`,
            suggestionId: id,
            packageId,
            permissionSet: set,
            anchor: EVERYONE_POSITION,
        });
    }
    return out.sort((a, b) => a.permissionSet.localeCompare(b.permissionSet));
}

/** The data-engine member the fill asks, duck-typed: `ObjectQL#captureStoredExpressions`. */
interface StoredExpressionCaptureEngine {
    captureStoredExpressions?(object: string): StoredExpressionCapture;
}

const fillWhere = (object: string, field: string) => `object "${object}" · field "${field}"`;
const fillPath = (object: string, field: string) => `objects.${object}.fields.${field}`;
const fillRows = (n: number) => `${n} row${n === 1 ? '' : 's'}`;
const fillRemedy = (object: string, field: string): string =>
    'Each such row is computed when it is next written. To fill them all at once, run '
    + `\`os migrate stored-expressions --object ${object} --field ${field} --changed --apply\` against the `
    + 'database (its dry run, without --apply, lists them first).';

/**
 * Capture, BEFORE the install registers anything, the stored computed fields
 * of every object the incoming body contributes to — its own objects and the
 * objects its `objectExtensions` extend, across every unit of a composed
 * artifact ({@link contributionsOf}). Empty for an engine without the capture
 * (a metadata-only test double), which fills nothing.
 */
function captureInstallStoredExpressions(engine: unknown, converted: unknown): StoredExpressionCapture[] {
    const capture = (engine as StoredExpressionCaptureEngine | undefined)?.captureStoredExpressions;
    if (typeof capture !== 'function') return [];
    return [...contributionsOf(converted).keys()].map((object) => capture.call(engine, object));
}

/** Each changed field of `capture`, reported unfilled for `why`. */
function unfilledAdvisories(capture: StoredExpressionCapture, why: string, hint: (field: string) => string): InstallStoredExpressionAdvisory[] {
    const { object } = capture;
    return capture.changedFields().map((field) => ({
        rule: STORED_EXPRESSION_FILL_INCOMPLETE,
        severity: 'warning' as const,
        where: fillWhere(object, field),
        path: fillPath(object, field),
        message: `'${object}.${field}' computes a new value in the version this install made live, and the object's `
            + `existing rows were NOT filled with it: ${why}. Until they are written, those rows hold NULL or the old `
            + 'value, and every reader of the column reads it.',
        hint: hint(field),
    }));
}

/**
 * Fill what each capture's object now serves that computes something new,
 * once the install's storage sync ran, and say per field what the rows hold.
 * Nothing for a field the version did not change, and nothing for an object
 * that holds no row (a fresh install's new table): a clean answer stays
 * unchanged. One object's fill failing never fails the install, nor stops the
 * other objects' fills.
 *
 * `storageSyncFailed`: the install's schema sync threw, so a column this
 * version adds may not exist; no fill is attempted and each field is reported
 * unfilled.
 */
async function fillInstallStoredExpressions(
    captures: readonly StoredExpressionCapture[],
    options: { storageSyncFailed?: string; logger?: { info?(m: string): void; warn?(m: string): void } },
): Promise<InstallStoredExpressionAdvisory[]> {
    const advisories: InstallStoredExpressionAdvisory[] = [];
    for (const capture of captures) {
        const { object } = capture;
        if (options.storageSyncFailed !== undefined) {
            advisories.push(...unfilledAdvisories(capture,
                `the schema sync this install ran failed (${options.storageSyncFailed}), so the fill was not attempted`,
                (field) => `Resolve the schema sync failure first. ${fillRemedy(object, field)}`));
            continue;
        }
        let report: StoredExpressionBackfillReport | undefined;
        try {
            report = await capture.fillChanged();
        } catch (err: unknown) {
            // Handed to the caller on the answer it reads; the install itself stands.
            const reason = String((err as Error)?.message ?? err);
            options.logger?.warn?.(`[MarketplaceInstallLocal] the stored-expression fill of '${object}' did not run: ${reason}`);
            advisories.push(...unfilledAdvisories(capture, `the fill did not run (${reason})`, (field) => fillRemedy(object, field)));
            continue;
        }
        if (!report) continue;
        const whole = report.failures.length === 0 && report.skippedRows === 0 && !report.truncated
            && report.unreadableObjects.length === 0;
        if (whole && report.scannedRecords === 0) continue;
        for (const f of report.fields) {
            const concurrent = f.concurrentRows ?? 0;
            const left = Math.max(0, f.nullRows + f.staleRows - f.written - concurrent);
            const meanwhile = concurrent > 0
                ? ` ${fillRows(concurrent)} written by another write while the fill ran computed it there, and were not written over.`
                : '';
            const faulted = f.faultedRows > 0
                ? ` On ${fillRows(f.faultedRows)} the expression does not evaluate, so it computes NULL there, as any write of them stores.`
                : '';
            if (whole || (left === 0 && report.unreadableObjects.length === 0 && !report.truncated)) {
                options.logger?.info?.(
                    `[MarketplaceInstallLocal] filled ${f.object}.${f.field}: ${fillRows(f.written)} of ${report.scannedRecords} written`,
                );
                advisories.push({
                    rule: STORED_EXPRESSION_FILLED,
                    severity: 'info',
                    where: fillWhere(f.object, f.field),
                    path: fillPath(f.object, f.field),
                    message: `'${f.object}.${f.field}' computes a new value in the version this install made live, so the `
                        + `platform filled the object's existing rows: ${fillRows(f.written)} of ${report.scannedRecords} `
                        + `written with the value its expression computes; the others already held it.${meanwhile}${faulted}`,
                    hint: 'Nothing to do: every row holds what a write of it would store.',
                });
                continue;
            }
            const why = [
                report.failures.length > 0 ? `${fillRows(report.failures.length)} refused the write` : '',
                report.skippedRows > 0
                    ? `${fillRows(report.skippedRows)} hold a value that a field which does not evaluate there would replace with NULL`
                    : '',
                report.unreadableObjects.length > 0 || report.truncated ? 'the object\'s rows could not all be read' : '',
            ].filter(Boolean).join('; ');
            options.logger?.warn?.(
                `[MarketplaceInstallLocal] the stored-expression fill of ${f.object}.${f.field} did not finish: `
                + `${fillRows(f.written)} written, ${left > 0 ? `${fillRows(left)} not` : 'others not read'} (${why})`,
            );
            advisories.push({
                rule: STORED_EXPRESSION_FILL_INCOMPLETE,
                severity: 'warning',
                where: fillWhere(f.object, f.field),
                path: fillPath(f.object, f.field),
                message: `'${f.object}.${f.field}' computes a new value in the version this install made live, and the fill `
                    + `of the object's existing rows did not finish: ${fillRows(f.written)} written, `
                    + `${left > 0 ? `${fillRows(left)} not` : 'others not read'} (${why}). Until they are written, those rows `
                    + `hold NULL or the old value, and every reader of the column (filters, sorts, roll-ups, reports) reads it.`
                    + `${meanwhile}${faulted}`,
                hint: fillRemedy(f.object, f.field),
            });
        }
    }
    return advisories;
}

/**
 * [#31425] The package body an unmanaged copy's reseed hands the seed-locale
 * resolution: the copy base's own manifest, as the registry holds it — the
 * copy keeps no ledger body of the source package. `undefined` when the
 * registry cannot answer, and the locale then falls back without it.
 */
function unmanagedCopyBaseManifest(ctx: PluginContext, baseId: string): unknown {
    try {
        return ctx.getService<NamespaceHoldingEngine>('objectql')?.registry?.getPackage?.(baseId)?.manifest;
    } catch {
        return undefined;
    }
}

/**
 * The seed datasets a package body bundles: its `data[]` entries that name an
 * object and carry records. The ONE reading for every seed door of this
 * plugin — the install, the reseed and the upgrade (through
 * `applySideEffects`), the rehydrate's share and its heal, the purge, the
 * sample-data count and the listing's `withSampleData` (#21775).
 *
 * [#34336, ADR-0130 D4] Read through `resolveStackCollection(body, 'data')`:
 * the top-level `data` when the body carries one (a flat bundle, or a composed
 * artifact that still carries its flattened union — read once, never again per
 * package), otherwise every package body's, in the artifact's package order
 * (the dependency order the packages register in). A composed bundle
 * (`dist/objectstack.json` with `packages[]`) carries no top-level `data`, and
 * a top-level-only read answered "no-datasets" for every one of its doors.
 *
 * @throws The resolver's ADR-0112 refusal for a malformed `packages`
 *   (`INVALID_ARTIFACT_PACKAGES`, `INVALID_ARTIFACT_PACKAGE_ENTRY`, …) — the
 *   refusal the `manifest` service raises on the same bytes.
 */
function seedDatasetsOf(body: unknown): PurgeSeedDataset[] {
    return resolveStackCollection(body, 'data')
        .filter((d: any) => d && d.object && Array.isArray(d.records)) as PurgeSeedDataset[];
}

/**
 * [#48059] The sample datasets of `body`, an unmanaged install's package body,
 * by the object names its copy can have under `namespace`: the package's own,
 * and the renamed one (`planNamespaceRename`).
 */
function copiedSamples(body: Record<string, any>, namespace: string): PurgeSeedDataset[] {
    const from = declaredPackageManifest(body).namespace;
    return seedDatasetsOf({ data: body.data }).filter((dataset) => !isNeededSeed(dataset)).flatMap((dataset) => {
        const short = typeof from === 'string' && dataset.object.startsWith(`${from}_`) ? dataset.object.slice(from.length + 1) : dataset.object;
        return [dataset, { ...dataset, object: `${namespace}_${short}` }];
    });
}

/** [#48059] Does the package carry sample data at all? One whose every dataset declares `sample: false` does not. */
const hasSampleData = (datasets: readonly PurgeSeedDataset[]): boolean => datasets.some((dataset) => !isNeededSeed(dataset));

/**
 * [#21822, #31566] The marker the GET listing puts on a ledger entry this
 * boot's `kernel:ready` rehydrate refused to load. A CLOSED union, one arm per
 * refusal the rehydrate records, each arm's members named one by one:
 *
 *   - [#21822] ADR-0087 D1's handshake refused the entry's declared protocol
 *     range: the refusal's `code` and the range the package declares, from the
 *     handshake's own diagnostic, the way `protocolIncompatibleAnswer` names
 *     its `details`;
 *   - [#31566] the engine refused the entry's register
 *     ({@link isDeclaredRegisterRefusal}): the refusal's `code` (the resolver's
 *     ADR-0112 vocabulary member — the engine's own code when it is
 *     registered, otherwise the code its declared status derives, never one
 *     coined here) and its sentence. A refusal judges before any of the
 *     artifact's writes stand, so nothing of the entry is loaded.
 *
 * ⛔ Not a spread of the diagnostic or the error: a member added to either
 * later does not reach the listing without a decision here, and neither does a
 * third arm.
 */
type NotLoadedMarker =
    | {
        code: ProtocolIncompatibleDiagnostic['code'];
        requiredRange: ProtocolIncompatibleDiagnostic['requiredRange'];
    }
    | {
        code: ThrownHttpError['code'];
        message: ThrownHttpError['message'];
    };

/**
 * [ADR-0093 D4/D5, ADR-0105 D1 / #5262] Is an organization wall actually IN
 * FORCE for this boot? Both seeding decisions in this plugin key off it.
 *
 * ⛔ Never `resolveMultiOrgEnabled()`. ADR-0105 D1 demoted that boolean to a
 * back-compat INPUT of `resolveTenancyPosture()`, so it reads `false` on a
 * deployment configured the documented way (`OS_TENANCY_POSTURE=isolated|group`,
 * legacy boolean unset) — and a marketplace install on such a deployment wrote
 * its sample rows with NO `organization_id` at all, landing them outside the
 * wall every subsequent read applies. Same shape as cloud#1020 and #5233.
 *
 * EFFECTIVE, not requested. Both call sites ask "is the per-org replay going to
 * own this seeding instead of me?", and that replay is the enterprise
 * `@objectstack/organizations` middleware on `sys_organization` insert. On a
 * DEGRADED boot that middleware is absent, so deferring to it would strand the
 * data permanently; the `tenancy` service reports the posture in force
 * (`single` there), which correctly hands the work back to the inline path.
 *
 * Falls back to the requested posture when no `tenancy` service is registered
 * (a lean embedding without plugin-auth). Read live — never cached.
 */
function organizationWallActive(ctx: PluginContext): boolean {
    try {
        const tenancy = ctx.getService?.('tenancy') as { posture?: TenancyPosture } | undefined;
        if (tenancy?.posture) return postureEnforcesWall(tenancy.posture);
    } catch {
        /* no `tenancy` service registered — fall through */
    }
    return postureEnforcesWall(resolveTenancyPosture());
}

/**
 * [ADR-0123 D2 / D4] The answer every sample-data door gives a walled session
 * with NO active organization: the standard catalog's `PERMISSION_DENIED` / 403,
 * and one sentence, built here, that names the missing active organization and
 * the remedy.
 *
 * ADR-0123 D1 declares "authenticated, with no active organization" a legal,
 * named state that every subsystem inherits instead of inventing a fourth
 * semantics for it. Sample rows on a walled deployment are tenant-scoped writes,
 * so D2 refuses them loudly, with the catalog code rather than a registered
 * synonym, and D4 requires the message to say what is missing, so the reader
 * does not go looking at permissions, which are fine.
 *
 * Three doors read it: the install's `seeded` report (`mode: 'refused'`, the
 * sentence in `reason`: the package itself is installed, its rows are not),
 * and the reseed and purge refusals (the code, the status and the sentence as
 * the error envelope). The platform's other D2 sentences, the security layer's
 * write wall and the sharing-rule service's, are built inline for one object
 * and one operation; this door's subject is a package's sample data across
 * several objects, so the sentence is this file's own, in the same words.
 */
const NO_ACTIVE_ORGANIZATION_CODE = 'PERMISSION_DENIED';
const NO_ACTIVE_ORGANIZATION_STATUS = 403;

/**
 * The caller one install-local admission resolved: identity and grants off the
 * shared resolver, plus the two postures the doors read.
 */
interface InstallPrincipal {
    userId: string;
    systemPermissions: string[];
    /** [#15204 W2] The ADR-0095 posture rung the resolver derived. */
    posture?: unknown;
    /** [#15204 W2] The EFFECTIVE tenancy posture this admission resolved. */
    tenancyPosture?: TenancyPosture;
    /**
     * ADR-0069: the authentication-policy posture of the principal this
     * admission resolved, present only for one the policy holds — a held
     * session, or (#23455, ruling C′ item 1) an API key whose owner holds an
     * `account`-scope posture. `refuseHeldSession` refuses on it.
     */
    authGate?: AuthGate;
    /** The caller's own execution context, for a read this door makes as them (`closedSetAdvisories`). */
    context?: SecurityContext;
}

/**
 * ADR-0069: the refusal every install-local door gives a principal the
 * authentication policy HOLDS (a session with an expired password, enforced
 * MFA not yet enrolled; an API key whose owner owes that enrolment), right
 * after the 401 and before the caller's capabilities are consulted or the
 * ledger is read. Such a principal is gated out of every protected resource
 * until it remediates, so it gets REST's answer: `403` with the gate's own
 * `code` and `message`, in this plugin's envelope. The consult itself happens
 * once, in `resolveInstallPrincipal`; this only answers on it, in one place,
 * so a door added later cannot copy a weaker answer. Nothing is written, so a
 * held key is served again the moment its owner remediates (ruling C′ item
 * 4). `null` when the principal is not held.
 */
/**
 * [#27237] One connector credential an installed package names, as the install
 * answer reports it. `status` is the automation service's (`set` / `missing` /
 * `rejected`), or `unknown` when it could not be read. Never a value.
 */
export interface InstalledCredentialRef {
    ref: string;
    connectors: string[];
    status: ConnectorCredentialRef['status'] | 'unknown';
    source: ConnectorCredentialRef['source'];
}

/**
 * [#27237] The install answer's sentence for the credentials not set yet.
 * `door: false` when the credential door cannot store any of them — the
 * automation service's listing says none is `writable`, as under the `group` /
 * `isolated` postures, where the door refuses — so the sentence does not send
 * an administrator to a route that will refuse.
 */
export function installedCredentialNote(refs: readonly string[], opts: { door?: boolean } = {}): string {
    const list = refs.map(shownCredentialReference).join(', ');
    return (
        `Connector credential${refs.length === 1 ? '' : 's'} ${list} ${refs.length === 1 ? 'needs' : 'need'} an `
        + "administrator — not set, refused by the upstream, or unreadable now (each entry's `status` says which). The "
        + 'connector instances naming them are installed degraded and materialize once each is set: '
        + (opts.door === false
            ? `as a server environment variable of the same name that the operator lists in ${CONNECTOR_ENV_CREDENTIALS_ENV}, `
                + "or in the host's credential resolver. This environment "
                + 'does not store connector credentials through the credential door.'
            : 'PUT /api/v1/automation/connectors/credential-refs/:ref, or a server environment variable of the same name '
                + `that the operator lists in ${CONNECTOR_ENV_CREDENTIALS_ENV}.`)
        + refs.map(unlistableConnectorEnvCredentialReason).filter((r) => r !== undefined).map((r) => ` But ${r}.`).join('')
    );
}

function refuseHeldSession(c: any, principal: InstallPrincipal): Response | null {
    if (!principal.authGate) return null;
    const { code, message } = principal.authGate;
    return c.json({ success: false, error: { code, message } }, 403);
}

/**
 * [cloud#3814 R6] The refusal the install and uninstall doors give when this
 * deployment declares several replicas over the Redis cluster driver
 * (`declaresMultiReplicaOnRedis`, `@objectstack/service-cluster` — the one
 * condition every multi-replica card keys on), right after the caller is
 * admitted and before the body is read or anything is written.
 *
 * These doors change ONE replica: they load the package into (or withdraw it
 * from) the serving process's kernel alone, and the other replicas learn of it
 * when they next start ([#48201] from the shared database, `package-records.ts`).
 * Until then they would serve different apps. So under declared replicas the
 * change is refused, `409`, with `MULTI_REPLICA_PACKAGE_CHANGE_REFUSED` and the
 * maintenance-window recipe
 * ({@link multiReplicaInstallLocalRefusalMessage}); nothing is written,
 * registered or withdrawn. The cluster service's driver is read here, per
 * request, where the answer is used. `null` on a single node, the in-process
 * driver or any other driver: the door proceeds exactly as before.
 */
function refuseMultiReplicaPackageChange(c: any, ctx: PluginContext, subject: 'Installing' | 'Uninstalling'): Response | null {
    if (!declaresMultiReplicaOnRedis(process.env, composedClusterDriver(ctx))) return null;
    return c.json({
        success: false,
        error: { code: MULTI_REPLICA_PACKAGE_CHANGE_REFUSED, message: multiReplicaInstallLocalRefusalMessage(subject) },
    }, 409);
}

/**
 * [cloud#3814 R6, #32176] The message of the install-local doors' multi-replica
 * refusal, spelled once: the door answers it, and `os package install` prints
 * the door's message verbatim, so the text an operator acts on is this one on
 * every surface.
 *
 * The recipe names only steps that work. Every client of this door —
 * `os package install`, and any deploy script that runs it — posts to this
 * same door, so "run the install" under the declaration is refused again; the
 * declaration has to be lifted for the change, on a deployment scaled to the
 * one replica that makes it. Lifted means `declaresMultiNode`
 * (`@objectstack/service-cluster`) reads false: `OS_CLUSTER_REPLICAS` at 1 and
 * `OS_EXPECT_MULTI_NODE` unset, the two settings it reads. The change then
 * reaches the other replicas when they start: [#48201] they read the installs
 * from the database they share, whatever their own disks hold. A host that
 * names its own ledger directory (`storageDir`) keeps them there and nowhere
 * else, so the recipe names that one exception. The host path itself is never
 * printed: the listing serves it only to a `manage_metadata` holder.
 */
export function multiReplicaInstallLocalRefusalMessage(subject: 'Installing' | 'Uninstalling'): string {
    const what = subject === 'Installing' ? 'the package' : 'the uninstall';
    const change = subject === 'Installing' ? 'install' : 'uninstall';
    return `${subject} a package through install-local was refused: this deployment declares several replicas `
        + '(OS_CLUSTER_REPLICAS greater than 1, or OS_EXPECT_MULTI_NODE=true) on the Redis cluster driver, and '
        + 'install-local changes only the replica that serves the request: until the other replicas restart, they '
        + `would not see ${what}. Every client of this door, \`os package install\` and `
        + 'any script that runs it included, is refused the same way while the declaration stands. Make the change '
        + 'in a maintenance window instead: scale the deployment to one replica and restart it with '
        + `OS_CLUSTER_REPLICAS=1 and OS_EXPECT_MULTI_NODE unset, run the ${change} against that replica, then restore `
        + 'the replica count and the declaration and restart every replica. Each replica reads what is installed from '
        + 'the database when it starts, so they need no shared disk. Only a host that configures its own install '
        + 'directory keeps the installs there, and every replica must then read that one directory. '
        + 'Nothing was installed, uninstalled or written.';
}

/**
 * [#15204 W2] What an admitted mutating request carries past
 * `requireInstallCapability`: the acting user, plus the two inputs ADR-0131
 * D3's refusal needs, both off the admission's single authorization read.
 */
interface InstallAdmission {
    ok: true;
    userId: string;
    /** The caller's ADR-0095 posture rung. */
    callerPosture: unknown;
    /** The EFFECTIVE tenancy posture; `undefined` when no `tenancy` service is registered. */
    tenancyPosture: TenancyPosture | undefined;
    /** The caller's own execution context ({@link InstallPrincipal.context}). */
    context: SecurityContext | undefined;
}

/** The sample-data doors that seed or purge under the caller's active organization. */
type SampleDataDoor = 'install' | 'reseed' | 'purge';

/**
 * [#39798, ruling 7591829901 D1] Sample rows an earlier install of a package
 * left behind, found by an install that asked first (`earlierSampleData:
 * 'ask'`): how many, and the languages (the datasets' `locale` tags) they were
 * found in — empty when only locale-neutral datasets matched. [#43160] `count`
 * is the number a purge now would delete, and `kept` the rows it would leave
 * in place because a record the seed did not create depends on them, both the
 * sample-data count's members; `kept` is absent when none would stay. The rows
 * that are here are the two together.
 */
export interface EarlierSampleData {
    count: number;
    locales: string[];
    kept?: KeptSampleRows;
}

/** How many of an earlier install's sample rows are here: the ones a purge would delete and the ones it would keep. */
function earlierRowsHere(earlier: EarlierSampleData): number {
    return earlier.count + (earlier.kept?.count ?? 0);
}

function noActiveOrganizationRefusal(door: SampleDataDoor): string {
    const subject = door === 'purge' ? 'Purging sample data'
        : door === 'reseed' ? 'Reseeding sample data'
        : 'Seeding the sample data';
    const consequence = door === 'purge'
        ? 'there is no organization to remove its rows from'
        : 'there is no organization to place its rows in';
    const remedy = door === 'install'
        ? 'The package itself is installed. Join or select an active organization, then reseed the sample data.'
        : 'Join or select an active organization and retry.';
    return `${subject} was refused: sample data is scoped to an organization, and this session has no active `
        + `organization, so ${consequence}. ${remedy}`;
}

export interface MarketplaceInstallLocalPluginConfig {
    /** Cloud control-plane base URL. When unset, falls back to OS_CLOUD_URL
     *  and then to the public ObjectStack cloud so a fresh `objectstack dev`
     *  can install from the marketplace without configuration. Set
     *  OS_CLOUD_URL=off to disable (the install endpoint then returns 503). */
    controlPlaneUrl?: string;
    /** Override the on-disk cache directory. Defaults to
     *  `<OS_HOME>/installed-packages` when `OS_HOME` is set, else
     *  `<cwd>/.objectstack/installed-packages` (`resolveInstalledPackagesDir`).
     *  An explicit directory adopts nothing from the working directory. */
    storageDir?: string;
    /** THIS kernel's scheduled-work policy (a value or a resolver), for the
     *  jobs of the packages installed here: hand it the one the kernel's
     *  `AppPlugin` and triggers get. When unset, the deployment's
     *  `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` decides, and unset runs them. */
    scheduledWorkPolicy?: ScheduledWorkPolicySource;
}

// Desired-state entry shape — owned by the LocalManifestSource ledger
// (cloud ADR-0007 step ⑤: the ledger is the named local desired-state owner;
// this plugin is its HTTP mutation surface).
type InstalledEntry = InstalledManifestEntry;

/** The `manifest` service, as the ledger's entries are handed to it. */
interface ManifestRegistrar {
    register(m: any, options?: { source?: 'code' | 'marketplace' }): void | Promise<void>;
}

/**
 * [#30324] The person a seeding door names as the owner of the rows its load
 * creates, or `null` with the reason the door has none (logged, never
 * invented).
 */
interface SeedOwnerOfLoad {
    userId: string | null;
    door: string;
    none?: string;
}

export class MarketplaceInstallLocalPlugin implements Plugin {
    readonly name = 'com.objectstack.runtime.marketplace-install-local';
    readonly version = '1.0.0';

    /**
     * [#30964] Services init() registers on every path (ADR-0116): the in-process install door, [#31801] the
     * read-only declared-rename planner, and [ADR-0168 D2] the read-only record of what each install's upgrade
     * added to an adjusted position.
     */
    readonly providesServices = [INSTALL_LOCAL_DOOR_SERVICE, INSTALL_RENAME_PLANNER_SERVICE, ACCESS_UPGRADE_RECORD_SERVICE];

    /**
     * [#40004, ADR-0116] init() registers `sys_unmanaged_copy` through ObjectQL's `manifest` service, so ObjectQL
     * initializes first when it is composed. Optional on purpose: without it the copy record stays in the ledger
     * directory ({@link registerUnmanagedCopyObject}).
     */
    readonly optionalDependencies = ['com.objectstack.engine.objectql'];

    private readonly cloudUrl: string;
    private readonly ledger: LocalManifestSource;
    /**
     * [#48201] The install records in the shared database, which this ledger's
     * files are then a copy of. Not in use (`shared` is false) on a local
     * database file, where the files are the store.
     */
    private readonly packageRecords: PackageRecords;
    /** [#48201] Whether the host named the ledger directory (`storageDir`). */
    readonly hostNamedStorage: boolean;
    /** [#48201] This kernel's data engine, asked at each use; set by init() and by a reading boot. */
    private packageRecordEngine?: () => unknown;
    private readonly storageDir: string;
    private readonly credentials: ConnectionCredentialStore;
    private readonly scheduledWorkPolicy: ScheduledWorkPolicySource | undefined;
    /**
     * Manifest ids already present in the engine registry at `kernel:ready`,
     * BEFORE this plugin rehydrates its own ledger. These are genuine
     * user/config-defined apps (AppPlugin from objectstack.config.ts). Used by
     * findConflict to tell real local code apart from an orphaned marketplace
     * install whose ledger entry went missing.
     */
    private readonly bootUserCodeIds = new Set<string>();
    /**
     * [S5, contract review 7896477984] Which artifact registered each package
     * id in THIS process: the install door and the rehydrate record every id
     * a successful register delivered (the artifact's own and each
     * `packages[]` member's). {@link packagesHeldElsewhere} reads it to tell a
     * registered package with no ledger entry that this same artifact left
     * behind (a ledger write that failed after the register, a member an
     * upgrade dropped, a partial uninstall) from one another install left: the
     * first is the artifact's own unit, the second is held elsewhere. In
     * memory only: a restart registers nothing the ledger does not record.
     */
    private readonly registeredBy = new Map<string, string>();
    /**
     * [#21822, #31566] What this boot's `kernel:ready` rehydrate refused to
     * load — under ADR-0087 D1's handshake, or because the engine refused its
     * register — keyed by manifest id: the refused entry's `installedAt` and
     * the marker the GET listing serves for it ({@link NotLoadedMarker}).
     *
     * The record of what the rehydrate DID, written by it alone, never a second
     * judgement of the ledger: the listing does not re-run the handshake.
     *
     * `installedAt` names WHICH entry was refused. Only the install door writes
     * a new entry for a manifest id, always with a fresh `installedAt`, and only
     * after the same handshake admitted it. So once a compatible version
     * replaces the refused entry, the record no longer matches the ledger and
     * the listing stops marking it — with no write to this record from the
     * install door or from DELETE.
     */
    private readonly refusedAtRehydrate = new Map<string, { installedAt: string; marker: NotLoadedMarker }>();

    /**
     * [#30808] The unmanaged copies this door made, beside the ledger
     * ({@link UnmanagedCopyRecord}): the only bases its purge reaches without
     * a ledger entry.
     */
    private readonly unmanagedCopies: UnmanagedCopyRecord;
    /**
     * [#40908] The phase each running install has reached, for the caller that
     * started it (`./marketplace-install-local-progress.ts`).
     */
    private readonly installProgress = new InstallProgressBoard();

    /** [#40004] The data engine the copy record is kept in, read at each call; set by init(). */
    private copyRecordEngine?: () => unknown;
    /** [#40004] Where the copy record says a read it swallowed failed; set by init(). */
    private copyRecordLogger?: { warn?(message: string): unknown };

    constructor(config: MarketplaceInstallLocalPluginConfig = {}) {
        this.cloudUrl = resolveCloudUrl(config.controlPlaneUrl);
        this.ledger = new LocalManifestSource(config.storageDir);
        this.storageDir = this.ledger.dir;
        // [#48201] A host that names its own directory keeps its installs there
        // and nowhere else: what it does with them is the host's.
        this.hostNamedStorage = Boolean(config.storageDir);
        this.packageRecords = new PackageRecords(
            () => (this.hostNamedStorage ? undefined : sharedDatabaseDriver(this.packageRecordEngine?.())),
        );
        // [#40004] The records live in the environment's database once init()
        // has registered the object on this kernel's data engine.
        this.unmanagedCopies = new UnmanagedCopyRecord(
            this.storageDir,
            () => this.copyRecordEngine?.(),
            (message) => this.copyRecordLogger?.warn?.(`[MarketplaceInstallLocal] ${message}`),
        );
        this.credentials = new ConnectionCredentialStore();
        this.scheduledWorkPolicy = config.scheduledWorkPolicy;
    }

    init = async (ctx: PluginContext): Promise<void> => {
        // [#40004] The copy record's table, `sys_unmanaged_copy`, registered on
        // this kernel's data engine so every replica and every later container
        // reads the same record ({@link UnmanagedCopyRecord}).
        this.registerUnmanagedCopyObject(ctx);
        // [#48201] `sys_package_record`, where the installs live when the
        // database is one several replicas share.
        if (!this.hostNamedStorage) registerPackageRecordObject(ctx);
        this.packageRecordEngine = () => dataEngineOf(ctx);
        // [#30964] The install door, in process ({@link INSTALL_LOCAL_DOOR_SERVICE}):
        // the cloud-connection door hands it the copy an unmanaged grant asks
        // for. The same handler `POST ${ROUTE_BASE}` mounts at kernel:ready.
        const door: InstallLocalDoor = {
            install: async (request: Request, options?: { grant?: InstallLocalDoorGrant }): Promise<Response> =>
                this.installForGrant(routeContextOf(request), ctx, options?.grant),
            // [#39881] The copy the marketplace listing shows as installed.
            heldUnmanagedCopyOf: (sourcePackageId: string) => findHeldUnmanagedCopy(this.unmanagedCopies, ctx, sourcePackageId),
            takeSharedInstalls: () => this.takeSharedInstalls(ctx),
        };
        ctx.registerService?.(INSTALL_LOCAL_DOOR_SERVICE, door);
        // [ADR-0168 D2, S32] What each install's upgrade added to a position
        // the customer adjusted, read off this door's ledger for the boot's
        // access upgrade report ({@link ACCESS_UPGRADE_RECORD_SERVICE}).
        ctx.registerService?.(ACCESS_UPGRADE_RECORD_SERVICE, {
            vendorAddedSets: (packageId: string): Array<{ position: string; set: string }> | undefined =>
                accessUpgradeRecordOf(this.ledger, packageId),
            // [ADR-0168 D2] The adjusted cells its upgrade left as they were.
            unchangedAdjustments: (packageId: string) => {
                const held = accessUpgradeEntryOf(this.ledger, packageId);
                return held && unchangedAdjustmentsIn(held.entry, held.ownId, packageId);
            },
        });

        // [#31801, cloud#3862] The declared-rename planner, read-only, as its
        // own service: what step 2c″ of the door would carry and refuse for
        // the same two versions ({@link planDeclaredRenames}, the one entry
        // both call). A service apart from the door's, so a reader is never
        // handed the install. [#31895] Registered by the shared module, which
        // MarketplaceInstallRenamePlannerPlugin registers too: whichever of the
        // two initializes first registers it, once.
        registerInstallRenamePlanner(ctx);
    };

    /**
     * [#40004] Register {@link SysUnmanagedCopy} through the `manifest`
     * service and read the copy record through the data engine that holds it.
     * A kernel with no `manifest` service keeps the record under the ledger
     * directory, as before: said once at `info`, with where it is kept, since
     * on a hosted container that directory does not outlive a redeploy.
     */
    private registerUnmanagedCopyObject = (ctx: PluginContext): void => {
        this.copyRecordLogger = ctx.logger;
        let manifest: { register?(m: unknown): void } | undefined;
        try { manifest = ctx.getService<{ register?(m: unknown): void } | undefined>('manifest'); } catch { manifest = undefined; }
        if (typeof manifest?.register !== 'function') {
            ctx.logger?.info?.(
                '[MarketplaceInstallLocal] no manifest service to register sys_unmanaged_copy: the record of the unmanaged '
                + 'copies this door makes is kept under its ledger directory, on this runtime\'s disk only',
            );
            return;
        }
        try {
            manifest.register({
                id: 'com.objectstack.runtime.marketplace-install-local.copies',
                name: 'Unmanaged Copy Record',
                version: '1.0.0',
                type: 'plugin',
                scope: 'system',
                // No `defaultDatasource`: the rows ride the engine's default
                // datasource, the database the package store's base rows are in.
                namespace: 'sys',
                objects: [SysUnmanagedCopy],
            });
        } catch {
            // [#40004] A data engine is composed and refused the object: the
            // record falls back to the ledger directory, which on a hosted
            // container does not outlive a redeploy. Said at `error`, with the
            // consequence and the fix; the registry's own text is not
            // interpolated (this is the line an operator acts on).
            const message = '[MarketplaceInstallLocal] the data engine refused to register sys_unmanaged_copy, so the record of '
                + 'the unmanaged copies this door makes is kept under its ledger directory, on this runtime\'s disk only: '
                + 'after a restart on another disk, or on another replica, a copy is no longer shown as installed and its '
                + 'sample data cannot be purged. Check the engine\'s registration log line for sys_unmanaged_copy and restart.';
            if (typeof ctx.logger?.error === 'function') ctx.logger.error(message);
            else ctx.logger?.warn?.(message);
            return;
        }
        contributeObjectTranslations(ctx);
        this.copyRecordEngine = () => {
            for (const name of ['objectql', 'data']) {
                try {
                    const engine = ctx.getService<{ find?: unknown } | undefined>(name);
                    if (typeof engine?.find === 'function') return engine;
                } catch { /* not registered under this name */ }
            }
            return undefined;
        };
    };

    start = async (ctx: PluginContext): Promise<void> => {
        ctx.hook('kernel:ready', async () => {
            // Snapshot the manifest ids the engine already knows about BEFORE
            // we register anything or rehydrate the ledger — by now AppPlugin
            // has loaded objectstack.config.ts, so whatever is registered here
            // is genuine local/user code. findConflict uses this to avoid
            // misreading an orphaned marketplace install as user code.
            this.captureBootUserCodeIds(ctx);

            // 1. Rehydrate previously installed packages so they survive restart.
            await this.rehydrate(ctx);

            // [#30808] An uninstalled copy leaves the door's record of it.
            this.registerUnmanagedCopyCleanup(ctx);

            // 2. Mount HTTP endpoints.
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
                ctx.logger?.warn?.('[MarketplaceInstallLocal] http-server not available — install endpoints not mounted');
                return;
            }
            if (typeof httpServer.getRawApp !== 'function') {
                ctx.logger?.warn?.('[MarketplaceInstallLocal] http-server missing getRawApp() — install endpoints not mounted');
                return;
            }
            const rawApp = httpServer.getRawApp();

            // [#40908] The install's progress entry is dropped once it answers.
            const postHandler = async (c: any) => {
                try { return await this.handleInstall(c, ctx); } finally { this.installProgress.end(c); }
            };
            const progressHandler = async (c: any) => this.handleInstallProgress(c, ctx);
            const getHandler = async (c: any) => this.handleList(c, ctx);
            const deleteHandler = async (c: any) => this.handleUninstall(c, ctx);

            const reseedHandler = async (c: any) => this.handleReseed(c, ctx);
            const purgeHandler = async (c: any) => this.handlePurge(c, ctx);
            const sampleDataCountHandler = async (c: any) => this.handleSampleDataCount(c, ctx);
            const seedLocaleHandler = async (c: any) => this.handleSeedLocale(c, ctx);

            if (typeof rawApp.post === 'function') rawApp.post(ROUTE_BASE, postHandler);
            if (typeof rawApp.get === 'function') rawApp.get(ROUTE_BASE, getHandler);
            // [#39681] Before `/:manifestId` routes, so `seed-locale` is never read as a manifest id.
            if (typeof rawApp.get === 'function') rawApp.get(`${ROUTE_BASE}/seed-locale`, seedLocaleHandler);
            // [#40908] Before `/:manifestId` routes too, so `progress` is never read as a manifest id.
            if (typeof rawApp.get === 'function') rawApp.get(`${ROUTE_BASE}/progress/:progressId`, progressHandler);
            if (typeof rawApp.get === 'function') rawApp.get(`${ROUTE_BASE}/:manifestId/sample-data`, sampleDataCountHandler);
            if (typeof rawApp.delete === 'function') rawApp.delete(`${ROUTE_BASE}/:manifestId`, deleteHandler);
            if (typeof rawApp.post === 'function') {
                rawApp.post(`${ROUTE_BASE}/:manifestId/reseed-sample-data`, reseedHandler);
                rawApp.post(`${ROUTE_BASE}/:manifestId/purge-sample-data`, purgeHandler);
            }

            ctx.logger?.info?.(`[MarketplaceInstallLocal] mounted at ${ROUTE_BASE} (storage: ${this.storageDir})`);
        });
    };

    /**
     * Re-register every cached manifest with the kernel's manifest service.
     * Safe to call on a kernel that already has the same manifest_id (the
     * underlying ObjectQL registry overwrites by id, but we still warn so
     * a developer can spot the dev-time clash between their config.ts and
     * a marketplace package).
     */
    private rehydrate = async (ctx: PluginContext): Promise<void> => {
        // [#21822] The record describes THIS rehydrate, and nothing older.
        this.refusedAtRehydrate.clear();
        // [#30217] Before the read: the installs an earlier release ledgered in
        // the working directory are copied into the ledger that now follows
        // OS_HOME, once, so they rehydrate here instead of silently vanishing.
        this.adoptLegacyLedger(ctx);
        // [#48201] And before it too: with a shared database the table says
        // what is installed, and this replica's files are brought in step.
        if (this.packageRecords.shared) await bringInstallLedgerInStep(ctx, this.packageRecords, this.ledger);
        const { entries, skipped } = this.readAll();

        // #5413 — BEFORE the early return, not after. A ledger whose entries
        // are ALL corrupt is the worst case of this bug, not an exempt one:
        // every installed app silently missing from the runtime, and an
        // `entries.length === 0` return above this loop would be the one path
        // that still said nothing at all.
        this.warnSkippedLedgerEntries(ctx, skipped, 'that installed app is NOT registered in this runtime');

        if (entries.length === 0) return;

        let manifestService: ManifestRegistrar | null = null;
        try {
            manifestService = ctx.getService('manifest') as any;
        } catch {
            ctx.logger?.warn?.('[MarketplaceInstallLocal] no `manifest` service — rehydrate skipped');
            return;
        }

        const loaded: Array<{ entry: InstalledEntry; unit: string[] }> = [];
        for (const entry of this.inDependencyOrder(ctx, entries)) {
            try {
                // [#21762] ADR-0087 D1: the handshake runs "before loading a
                // package's metadata", and a rehydrate IS a load. An entry whose
                // declared range excludes this runtime's major (installed before
                // the install door checked, or by a runtime of another protocol
                // sharing this ledger) is NOT loaded: nothing is registered,
                // synced, bound or seeded for it, and the boot continues with the
                // rest. Its ledger entry is kept, so DELETE can still remove it
                // and a compatible version can replace it.
                //
                // `checkProtocolCompat` is the handshake's own judge. Only a
                // positive incompatibility is acted on: an absent or
                // unrecognised range rehydrates exactly as it did before.
                // [#28604] Judged on the entry as the install door reads a body
                // ({@link flattenPackageBody}), so an entry ledgered in the
                // CLI's lifted shape before #28535 is judged by the range it
                // nests, exactly as a flat entry with that range is.
                const compat = this.ledgerEntryCompat(entry);
                if (compat.status === 'incompatible') {
                    // [#21822] Recorded where the GET listing reads it, so the
                    // entry is listed as not loaded rather than as installed.
                    this.refusedAtRehydrate.set(entry.manifestId, {
                        installedAt: entry.installedAt,
                        marker: { code: compat.diagnostic.code, requiredRange: compat.diagnostic.requiredRange },
                    });
                    this.reportProtocolIncompatibleEntry(ctx, entry, compat.diagnostic);
                    continue;
                }
                // A release the app does not declare is said, never enforced, at
                // a start (#47767); the listing says it too ({@link handleList}).
                const unmetAtStart = describePlatformUnmetAtStart(entry.manifest, entry.manifestId);
                if (unmetAtStart !== undefined) ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${unmetAtStart}`);
                // ADR-0087 D2 — the ledger entry is data at rest: the body is
                // converted forward ONCE here ({@link convertPackageBodyForward}),
                // and that converted body is what registers, what the binder
                // binds, what the side effects replay and what the heal seeds.
                // The ledger keeps the body as installed, so it converts again
                // at every rehydrate.
                const converted = this.convertPackageBodyForward(ctx, entry.manifest);
                // Awaited: register also bridges the manifest's objects into
                // the metadata service (late-registration bridge in
                // ObjectQLPlugin) — wait for that so metadata consumers see
                // the package as soon as rehydrate reports success.
                // [#23972] Every ledger entry is a marketplace install, so its
                // registry row says so (`source: 'marketplace'`) after a restart
                // exactly as it did when it was installed — every member of a
                // `packages[]` bundle included, whatever its entry states
                // ([#28534], {@link asMarketplaceRegistration}), a ledger entry
                // written before that rule included.
                try {
                    await this.registerLedgerBody(manifestService!, converted);
                    this.noteRegisteredBy(entry.manifestId, converted);
                } catch (err: unknown) {
                    // [#31566] A register the engine REFUSED (a declared 4xx,
                    // {@link isDeclaredRegisterRefusal}) is a ledger entry an
                    // earlier build wrote before the install door refused it
                    // (#31478). It meets the same refusal at every boot, and
                    // nothing of it is loaded — a refused artifact registers
                    // none of its members — so it is recorded where #21822's
                    // refusal is, and the listing marks it not loaded instead
                    // of installed. A fault (no 4xx declared) is not recorded:
                    // the next boot can load it. Either way the catch below
                    // logs it, as before.
                    if (isDeclaredRegisterRefusal(err)) {
                        const refusal = resolveThrownHttpError(err);
                        this.refusedAtRehydrate.set(entry.manifestId, {
                            installedAt: entry.installedAt,
                            marker: { code: refusal.code, message: refusal.message },
                        });
                    }
                    throw err;
                }
                // Sync schemas so the driver creates tables for the newly-
                // registered objects (idempotent — already-synced tables
                // are no-ops).
                try {
                    const ql: any = ctx.getService('objectql');
                    if (ql && typeof ql.syncSchemas === 'function') await ql.syncSchemas();
                } catch { /* non-fatal */ }
                // [#28039] Connect the package's declared datasources — the
                // boot artifact's were connected in `AppPlugin.start`, and this
                // package arrives after it.
                await this.connectDeclaredDatasources(ctx, converted, entry.manifestId, entry.version);
                // [#21321] Bind the package's script-action bodies and body
                // hooks — `register` above makes them declared, not runnable.
                await this.bindArtifactHandlers(ctx, converted, entry.manifestId);
                // Replay translations + register seed datasets, but don't
                // re-run seeding — existing rows are already in the DB from
                // the original install, and multi-tenant orgs will replay
                // via the security middleware on next sys_organization insert.
                await this.applySideEffects(ctx, converted, { seedNow: false });
                // …and when the database no longer has them (the ledger is
                // anchored to <cwd> while the database can be swapped out from
                // under it: `os dev --fresh`, a deleted dev.db, a --database
                // switch), the app is restored WITHOUT its sample data and
                // marked so Setup offers the load (#39798, ruling 7591829901 D2).
                await this.maybeHealSampleData(ctx, entry, converted);
                ctx.logger?.info?.(`[MarketplaceInstallLocal] rehydrated ${entry.manifestId}@${entry.version}`);
                loaded.push({ entry, unit: installedUnitPackageIds(entry.manifestId, entry.manifest) });
                await this.missingCapabilityWarnings(ctx, entry.manifestId, converted, { occasion: 'start' });
                this.heldReadWarnings(ctx, entry.manifestId, converted);
            } catch (err: any) {
                ctx.logger?.error?.(`[MarketplaceInstallLocal] rehydrate failed for ${entry.manifestId}`, err instanceof Error ? err : new Error(String(err)));
            }
        }
        // [#43415] Once every package is registered, so a route two of them
        // declare is read with its final owner.
        await recordOpenAddresses(ctx, { write: this.saveEntry }, loaded);
    };

    /** The ADR-0087 D1 handshake on a ledger entry, read as the install door reads a body (#28604). */
    private ledgerEntryCompat = (entry: InstalledEntry): ReturnType<typeof checkProtocolCompat> =>
        checkProtocolCompat(flattenPackageBody(entry.manifest));

    /** Hand a ledger entry's converted body to the engine, as the marketplace install it is (#23972, #28534). */
    private registerLedgerBody = async (manifestService: ManifestRegistrar, converted: unknown): Promise<void> => {
        await manifestService.register(asMarketplaceRegistration(converted), { source: 'marketplace' });
    };

    /** [#48201] {@link InstallLocalDoor.takeSharedInstalls}. */
    private takeSharedInstalls = async (ctx: PluginContext): Promise<void> => {
        if (!this.packageRecords.shared) return;
        // Before the directory exists: the earlier ledger is copied only then.
        this.adoptLegacyLedger(ctx);
        await takeInstallsFromTable(ctx, this.packageRecords, this.ledger);
    };

    /**
     * [#44895] Register the installed packages on a boot that reads this
     * deployment and serves nothing ({@link readInstalledPackages}): the same
     * ledger, order, handshake, conversion and registration as {@link rehydrate},
     * and none of its other effects. Writes nothing, and answers which packages
     * it could not register instead of logging them. Call it where the served
     * boot rehydrates, on `kernel:ready`. Throws when the ledger directory
     * cannot be listed or this kernel takes no manifest.
     */
    registerInstalledPackagesForReading = async (ctx: PluginContext): Promise<InstalledPackagesReading> => {
        const manifestService = ctx.getService<ManifestRegistrar>('manifest');
        // [#48201] This boot may run where the server's files are not: a
        // migration job on a disk of its own reads the shared records.
        this.packageRecordEngine = () => dataEngineOf(ctx);
        const ledger = this.packageRecords.shared ? await this.packageRecords.readingLedger(this.ledger) : this.ledger;
        const reading = await readInstalledPackages({
            listing: ledger.listWithoutAdopting(),
            order: (entries) => this.inDependencyOrder(ctx, entries),
            load: async (entry) => {
                const compat = this.ledgerEntryCompat(entry);
                if (compat.status === 'incompatible') return { incompatible: compat.diagnostic.message };
                await this.registerLedgerBody(manifestService, this.convertPackageBodyForward(ctx, entry.manifest));
                return {};
            },
        });
        return ledger === this.ledger ? reading : { ...reading, readFrom: `the database and ${this.ledger.dir}` };
    };

    /**
     * [ADR-0141 D5] The ledger's entries in `manifest.dependencies` order, not
     * the order the directory lists them in: a standalone module read before
     * the artifact carrying its parent met the namespace gate — and the
     * `kernel:ready` seals — with that parent absent. Each entry is one node
     * (an artifact may carry several packages), so a declared id resolves to
     * the entry that carries that package and an id declared between packages
     * of one entry is no edge. A cycle between entries keeps listed order for
     * its members and is reported by name; it never stops the rehydrate.
     */
    private inDependencyOrder(ctx: PluginContext, entries: InstalledManifestEntry[]): InstalledManifestEntry[] {
        const { ordered, cycles } = orderHydrationBatch(entries.map((entry) => {
            // [#28604] Read as the install door reads a body, so a lifted
            // entry's nested `dependencies` order it as a flat entry's do.
            const body = flattenPackageBody(entry.manifest);
            const bodies: unknown[] = Array.isArray(body?.packages)
                ? body.packages.map((p: { manifest?: unknown } | null) => p?.manifest)
                : [body];
            return {
                item: entry,
                label: entry.manifestId,
                packageIds: bodies.map((body) => artifactPackageId(body)).filter((id): id is string => id !== undefined),
                declaredIds: bodies.flatMap((body) => declaredDependencyIds(body)),
            };
        }));
        for (const members of cycles) {
            ctx.logger?.error?.(
                `[MarketplaceInstallLocal] installed apps ${members.map((m) => `'${m}'`).join(', ')} declare each other in a `
                + 'dependency cycle (manifest.dependencies), so no order puts each after the packages it declares. They '
                + 'rehydrate in listed order for this boot (ADR-0141 D5); a namespace they share may be refused. Remove the '
                + 'declaration that closes the cycle and reinstall.',
            );
        }
        return ordered;
    }

    /**
     * Rehydrate-time restore of a package into a database that holds none of
     * its rows (the "installed app, empty database" case: `os dev --fresh`, a
     * deleted dev.db, a `--database` switch — the ledger is anchored to <cwd>
     * while the database can be swapped out from under it).
     *
     * [#39798, ruling 7591829901 D2 「恢复应用,不装示例」] The app is restored
     * (the rehydrate above registered it and created its tables); its sample
     * data is NOT seeded. A boot has no admin to ask and no organization
     * language it can trust yet, and an admin who reset the database to start
     * over did not ask for demo rows in a language nobody chose. Instead the
     * ledger entry records `sampleDataNotLoaded: { reason: 'restored' }`, the
     * listing answers it, and Setup offers the one-click load — the reseed
     * door, which seeds in the organization's language.
     *
     * [#48059] The datasets that are no sample data (`sample: false`) are seeded
     * here: the app needs their rows on every installation.
     *
     * Marked only when:
     *   • the cached manifest bundles seed datasets, AND
     *   • the user never explicitly purged them (`sampleDataPurged` — an empty
     *     database after a purge is the desired state, nothing to offer), AND
     *   • single-tenant mode (multi-tenant seeding is owned by the per-org
     *     replay on sys_organization insert), AND
     *   • EVERY seeded object is empty. One surviving row anywhere means the
     *     install-time rows (or the user's own data) are still present.
     *
     * `converted` is the entry's manifest as rehydrate converted it — the one the
     * package registered.
     *
     * Never throws — a ledger that cannot be written logs and leaves the boot
     * untouched.
     */
    private maybeHealSampleData = async (ctx: PluginContext, entry: InstalledEntry, converted: any): Promise<void> => {
        // [#34336] Every package body's datasets, through the one reader. The
        // register above already judged these bytes, so a refusal here is not
        // expected; it is said once and the boot continues unhealed.
        let datasets: PurgeSeedDataset[];
        try {
            datasets = seedDatasetsOf(converted);
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] sample-data heal for ${entry.manifestId} skipped: its seed datasets could not be read: ${err?.message ?? err}`);
            return;
        }
        const needed = neededSeeds(datasets);
        if (datasets.length === 0) return;
        if (entry.sampleDataPurged === true && needed.length === 0) return;
        if (organizationWallActive(ctx)) {
            ctx.logger?.info?.(`[MarketplaceInstallLocal] organization wall active — sample-data heal for ${entry.manifestId} left to per-org replay`);
            return;
        }

        let ql: any;
        try { ql = ctx.getService('objectql'); } catch { return; }
        if (!ql || typeof ql.find !== 'function') return;

        // Emptiness probe: any row in any seeded object → nothing to heal.
        const objects = [...new Set(datasets.map((d: any) => String(d.object)))];
        for (const object of objects) {
            try {
                const rows = await ql.find(object, { limit: 1, context: { isSystem: true } } as any);
                const first = Array.isArray(rows) ? rows[0] : rows?.items?.[0];
                if (first !== undefined && first !== null) return;
            } catch { /* unknown/missing table reads as empty — keep probing */ }
        }

        // [#48059] The app needs these on every installation, this one too. The
        // language is the one a load with no organization and no person
        // resolves: the environment's setting, then the app's default.
        if (needed.length > 0) {
            try {
                const s = await this.runInlineSeed(ctx, needed, 'honour', undefined, { app: converted }, {
                    userId: null, door: 'restore', none: 'a restart has no person',
                }, String(converted?.id ?? entry.manifestId));
                ctx.logger?.info?.(`[MarketplaceInstallLocal] restored the seed rows ${entry.manifestId} needs: inserted=${s.inserted} skipped=${s.skipped} errors=${s.errors}`);
                if (s.errors > 0) ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${entry.manifestId}: ${s.errors} seed row(s) the app needs could not be restored: ${s.errorSample ?? 'no reason given'}`);
            } catch (err: any) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${entry.manifestId}: the seed rows the app needs could not be restored: ${err?.message ?? err}`);
            }
        }
        if (entry.sampleDataPurged === true || !hasSampleData(datasets)) return;

        entry.withSampleData = false;
        entry.sampleDataNotLoaded = { reason: 'restored' };
        try {
            await this.saveEntry(entry);
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${entry.manifestId}: restored without its sample data, and the install record could not be updated to say so (${err?.message ?? err}); Setup may not offer the load until it is`);
        }
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] restored ${entry.manifestId} into a database that holds none of its rows; its `
            + 'sample data was not loaded. Load it from Setup → Installed apps, in the organization\'s language.',
        );
    };

    /**
     * Merge `datasets` onto the SHARED `seed-datasets` service via the runtime's
     * register-once-then-mutate helper (#3453), so THIS package's seeds accumulate
     * alongside every config app's and every other package's rather than clobbering
     * them — a per-org replayer replays the whole union on the next
     * `sys_organization` insert. Resolved lazily through `@objectstack/runtime` and
     * guarded: a runtime that predates the
     * helper — or a test that mocks the module without it — falls back to an
     * equivalent inline merge. Returns the post-merge total for the log line.
     *
     * ⚠️ [#9070] This merge is only half of the contract, and the missing half used
     * to be assumed rather than provided: the docblock said "the per-org replayer
     * (AppPlugin)" as if one always existed. It does not. `registerSeedReplayerOnce`
     * lives in AppPlugin's seeder path, so on a host runtime that declares no seed
     * data of its own — `objects: []`, no `data`, which is precisely the shape a
     * marketplace install targets — `seed-datasets` ends up populated and
     * `seed-replayer` absent. The middleware then finds datasets, finds no replayer,
     * logs `datasets present but no replayer registered`, and every organization
     * founded after the install boots EMPTY. The merge landed and the consumer never
     * did. {@link registerSeedReplayerIntoKernel} is that consumer; the two are
     * called together so the split cannot recur.
     */
    //
    // [#35109] `owner` is the package id: the merge REPLACES what an earlier
    // merge of the same package put on the shared list (an upgrade, a reinstall,
    // a reseed, a rehydrate), so the list holds the installed version's datasets
    // only and an organization founded after an upgrade replays no superseded set.
    private mergeSeedDatasetsIntoKernel = async (ctx: PluginContext, datasets: any[], owner: string): Promise<number> => {
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.mergeSeedDatasets === 'function') {
                const list = mod.mergeSeedDatasets(ctx, datasets, owner);
                return Array.isArray(list) ? list.length : datasets.length;
            }
        } catch { /* fall through to the inline merge below */ }
        return this.mergeSeedDatasetsInline(ctx, datasets, owner);
    };

    /**
     * [#35375] Take an uninstalled package's datasets off the shared
     * `seed-datasets` list: the owner-keyed merge under the id the install
     * merged them under, with nothing to put back. Never throws — the
     * uninstall has already happened; a failure is logged with what it costs.
     */
    private withdrawSeedDatasets = async (ctx: PluginContext, manifestId: string): Promise<void> => {
        try {
            await this.mergeSeedDatasetsIntoKernel(ctx, [], manifestId);
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but its seed datasets stay on the shared replay list `
                + 'until the next restart, so an organization founded before then still replays them. '
                + `Cause: ${err?.message ?? err}`,
            );
        }
    };

    /**
     * [#41089] Take an uninstalled package's translations out of the i18n
     * slot, through its `replacePackageTranslations` seam with nothing to put
     * back. A slot without the seam cannot withdraw them: they are served
     * until the next restart, and the warning says so. Never throws — the
     * uninstall has already happened.
     */
    private withdrawTranslations = (ctx: PluginContext, manifestId: string): void => {
        let i18nService: II18nService | undefined;
        try { i18nService = ctx.getService<II18nService>('i18n'); } catch { return; /* no slot — nothing was loaded */ }
        if (!i18nService) return;
        try {
            i18nService.setPackageSourceLocale?.(manifestId, undefined);
            if (typeof i18nService.replacePackageTranslations === 'function') {
                i18nService.replacePackageTranslations(manifestId, {});
            } else {
                warnNoPackageTranslationSeam(ctx, i18nService, manifestId);
            }
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but its translations are still served until the next restart. `
                + `Cause: ${err?.message ?? err}`,
            );
        }
    };

    /**
     * Fallback for {@link mergeSeedDatasetsIntoKernel} when the runtime helper is
     * unavailable (older build / mocked module). Same register-once-then-mutate:
     * read the live list through the context's OWN resolver first — a standard
     * PluginContext has no `.kernel`, which is precisely why the old
     * `(ctx as any).kernel` read clobbered instead of accumulating — push in place,
     * and register only when the service does not yet exist so a second source
     * cannot trip the duplicate-register throw. Returns the post-merge total.
     *
     * [#35109] Replaces `owner`'s earlier entries as the runtime helper does, on
     * the one owner index the helper keeps on the array (the same registry
     * symbol): removed by reference, latest first, and the new entries put where
     * the first of them stood.
     */
    private mergeSeedDatasetsInline = (ctx: PluginContext, datasets: any[], owner: string): number => {
        const c = ctx as any;
        const current = this.readSharedSeedDatasets(ctx);
        if (datasets.length === 0 && !Array.isArray(current)) return 0;
        const list: any[] = Array.isArray(current) ? current : [];
        const ownersKey = Symbol.for('objectstack.seed-datasets.owners');
        let owners = (list as any)[ownersKey] as Map<string, unknown[]> | undefined;
        if (!(owners instanceof Map)) Object.defineProperty(list, ownersKey, { value: owners = new Map(), enumerable: false });
        const stale = new Map<unknown, number>();
        for (const entry of owners.get(owner) ?? []) stale.set(entry, (stale.get(entry) ?? 0) + 1);
        let at = list.length;
        for (let i = list.length - 1; i >= 0 && stale.size > 0; i--) {
            const left = stale.get(list[i]);
            if (left === undefined) continue;
            if (left > 1) stale.set(list[i], left - 1);
            else stale.delete(list[i]);
            list.splice(i, 1);
            at = i;
        }
        list.splice(at, 0, ...datasets);
        if (datasets.length > 0) owners.set(owner, [...datasets]);
        else owners.delete(owner);
        if (!Array.isArray(current)) {
            if (typeof c?.kernel?.registerService === 'function') c.kernel.registerService('seed-datasets', list);
            else if (typeof c?.registerService === 'function') c.registerService('seed-datasets', list);
        }
        return list.length;
    };

    /**
     * Read the LIVE shared `seed-datasets` array, or `undefined` when nothing has
     * registered one yet. Resolution order is load-bearing and mirrors the runtime
     * helper: the context's OWN resolver first — a standard `PluginContext` has no
     * `.kernel` handle at all, which is exactly why the old `(ctx as any).kernel`
     * read was always `undefined` (#3453) — with the raw-kernel handle second for
     * the rare embedding that passes a bare kernel as `ctx`. Both throw when the
     * service is unregistered; swallowed and reported as absent.
     */
    private readSharedSeedDatasets = (ctx: PluginContext): any[] | undefined => {
        const c = ctx as any;
        if (typeof c?.getService === 'function') {
            try { const v = c.getService('seed-datasets'); if (Array.isArray(v)) return v; } catch { /* absent */ }
        }
        if (typeof c?.kernel?.getService === 'function') {
            try { const v = c.kernel.getService('seed-datasets'); if (Array.isArray(v)) return v; } catch { /* absent */ }
        }
        return undefined;
    };

    /**
     * [#9070] Register the per-organization `seed-replayer` callable alongside the
     * dataset merge, through the runtime's `registerSeedReplayerOnce` helper.
     *
     * This is the consumer half of {@link mergeSeedDatasetsIntoKernel}. Without it a
     * walled deployment installs an app and then hands every organization founded
     * afterwards an EMPTY copy of it: the org-scoping middleware reads
     * `seed-datasets`, finds the union it needs, finds no `seed-replayer`, and does
     * nothing. The installer's own organization is the only one that ever gets rows,
     * and it gets them from the install-time inline seed rather than from the replay.
     *
     * Register-ONCE is the whole safety argument, and it belongs to the helper rather
     * than to a caller-side "is there one already?" test: a host that already has a
     * replayer (any `AppPlugin` app with seed data) keeps it, and the incumbent reads
     * the same live shared list, so it replays this package's datasets too. Nothing
     * is displaced and nothing is duplicated — which is why this can be called
     * unconditionally on both the install and the rehydrate path.
     *
     * Guarded exactly like {@link mergeSeedDatasetsIntoKernel}: an older runtime
     * build — or a test that mocks `@objectstack/runtime` without the helper, which
     * five sibling suites in this package do — falls back to the inline equivalent.
     * The fallback is not decoration: a silent no-op there would restore the very
     * defect this method exists to close, and it would be invisible.
     *
     * Returns `true` when it newly registered, `false` when a replayer was already
     * present, so the caller can log "reused" rather than "registered".
     */
    private registerSeedReplayerIntoKernel = async (ctx: PluginContext): Promise<boolean> => {
        const replayer = this.buildSeedReplayer(ctx);
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.registerSeedReplayerOnce === 'function') {
                return mod.registerSeedReplayerOnce(ctx, replayer) === true;
            }
        } catch { /* fall through to the inline registration below */ }
        return this.registerSeedReplayerInline(ctx, replayer);
    };

    /**
     * Fallback for {@link registerSeedReplayerIntoKernel}, mirroring the runtime's
     * `registerSeedReplayerOnce` byte for byte in behaviour: probe first, register
     * only on absence, and treat a lost check→register race (the duplicate-register
     * throw) as "already present". Best-effort throughout — a replay concern must
     * never tear down an install.
     */
    private registerSeedReplayerInline = (ctx: PluginContext, replayer: unknown): boolean => {
        const c = ctx as any;
        const alreadyRegistered = (): boolean => {
            if (typeof c?.getService === 'function') {
                try { if (c.getService('seed-replayer') !== undefined) return true; } catch { /* absent */ }
            }
            if (typeof c?.kernel?.getService === 'function') {
                try { if (c.kernel.getService('seed-replayer') !== undefined) return true; } catch { /* absent */ }
            }
            return false;
        };
        if (alreadyRegistered()) return false;
        try {
            if (typeof c?.kernel?.registerService === 'function') { c.kernel.registerService('seed-replayer', replayer); return true; }
            if (typeof c?.registerService === 'function') { c.registerService('seed-replayer', replayer); return true; }
        } catch { /* concurrent register — treat as already present */ }
        return false;
    };

    /**
     * The `(organizationId) => Promise<summary>` callable registered above — the
     * narrow surface the org-scoping middleware invokes on a `sys_organization`
     * insert, so that package never has to import `@objectstack/runtime`.
     *
     * Two properties it must have, both learned from the AppPlugin replayer it
     * mirrors (`packages/runtime/src/app-plugin.ts`):
     *
     *   • It reads the LIVE shared list on every call, never a snapshot captured
     *     when the closure was built. An organization founded after a LATER
     *     marketplace install must still replay that install's seeds — the whole
     *     point of accumulating one union (#3453).
     *   • `errors` is the loader's ERROR ARRAY, not a count. The consumer reports
     *     `summary?.errors?.length` and samples `summary?.errors?.slice(0, 5)`;
     *     handing it a number makes both read as "0 error(s)" through optional
     *     chaining — a machine-readable summary that lies about a failed replay
     *     rather than one that reports it.
     *
     * Never throws: a composition gap (no objectql/metadata) answers the zero
     * summary and says so once, exactly like the AppPlugin replayer, leaving the
     * middleware's own fallbacks to decide what to do about it.
     */
    private buildSeedReplayer = (ctx: PluginContext) => {
        const empty = () => ({ inserted: 0, updated: 0, skipped: 0, errors: [] as any[] });
        // [#30281] `options.userId` is the organization's founder when the
        // org-scoping middleware knows one — the AppPlugin replayer's shape.
        // [#34405] `options.reseed` is the deliberate re-seed the AppPlugin
        // replayer takes too: every missing row, whatever the landed-key record
        // says. Every other replay honours that record.
        return async (organizationId: string, options?: { userId?: string; reseed?: boolean }) => {
            if (!organizationId) return empty();
            const datasetsNow = this.readSharedSeedDatasets(ctx);
            if (!Array.isArray(datasetsNow) || datasetsNow.length === 0) return empty();
            // Both slots' declared contracts, not `any` (#4127/#4251): these
            // lookups are NEW code, so they carry the contract rather than
            // riding this file's grandfathered entry in
            // `scripts/slot-lookup-baseline.json` — the same spelling the
            // session-resolver below uses for `objectql`. Split declaration and
            // lookup is the FOURTH erasure shape, and an untyped `let` erases
            // the slot just as `const ql: any = …` does.
            let ql: IObjectQLEngine | undefined;
            let metadata: IMetadataService | undefined;
            try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }
            try { metadata = ctx.getService<IMetadataService>('metadata'); } catch { /* no metadata service */ }
            if (!ql || !metadata) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] seed-replayer: objectql/metadata unavailable — org ${organizationId} not seeded`);
                return empty();
            }
            // [#30281] The locale is resolved per organization: its setting,
            // then the founder's language. No app default rung — the shared
            // list is every installed package's datasets, and no one package's
            // declared default speaks for the union.
            // [#30324] The founder owns the rows: the organization's first
            // admin, the one person this door is handed. With none, the rows
            // keep no owner, as before.
            const s = await this.runInlineSeed(ctx, datasetsNow, options?.reseed === true ? 'reseed' : 'honour', organizationId, { userId: options?.userId }, {
                userId: options?.userId ?? null,
                door: 'per-organization seed replay',
                none: `the replay of organization ${organizationId} names no founder`,
            });
            return { inserted: s.inserted, updated: s.updated, skipped: s.skipped, errors: s.errorList };
        };
    };

    /**
     * [#31481, cloud#3624 ruling A「两边审计」] The in-process door's install.
     * Without a `grant` it is {@link handleInstall}, exactly. With one (the
     * cloud-connection door's copy of an unmanaged grant), a refusal the
     * unmanaged copy did not already audit hands the `audit` slot one
     * `package_unmanaged_import` failure event with the answer's code and
     * status: a refusal before the import runs (the install capability, the
     * body, the manifest fetch, the walled catalog, the handshake, the mode,
     * and every other step) would otherwise leave the control plane's grant
     * row with no outcome in the environment. A throw is audited the same
     * way, with the status it resolves to, and then rethrown. The import's
     * own success and failure events ({@link installUnmanaged}) are not
     * written twice.
     */
    private installForGrant = async (c: any, ctx: PluginContext, grant: InstallLocalDoorGrant | undefined): Promise<Response> => {
        if (!grant) return this.handleInstall(c, ctx);
        const call = { audited: false, grant };
        this.grantCalls.set(c, call);
        let answer: Response;
        try {
            answer = await this.handleInstall(c, ctx);
        } catch (err) {
            if (!call.audited) {
                const resolved = resolveThrownHttpError(err, 500);
                await this.recordUnmanagedImport(c, ctx, grantRefusalEvent(grant, resolved.code, resolved.status));
            }
            throw err;
        }
        if (!answer.ok && !call.audited) {
            const errorCode = (await refusalCodeOf(answer)) ?? 'PLUGIN_INSTALL_FAILED';
            await this.recordUnmanagedImport(c, ctx, grantRefusalEvent(grant, errorCode, answer.status));
        }
        return answer;
    };

    /**
     * [#31481] The grant-path calls in flight, by route context: whether the
     * call's audit event was handed, and [#31963] the grant itself, which an
     * inline manifest on that call must match.
     */
    private readonly grantCalls = new WeakMap<object, { audited: boolean; grant: InstallLocalDoorGrant }>();

    private handleInstall = async (c: any, ctx: PluginContext): Promise<Response> => {
        // [#8976] The sharpest of the four: this door accepts an INLINE manifest
        // and turns it into `syncSchemas()` against the shared database.
        // `admission`, not `gate` — `gate` is taken further down by the ADR-0120
        // D5e global-unique CEREMONY, which is a data-shape question the caller
        // answers about their own manifest. Two different words for two
        // different gates: one decides who may knock, the other what they may
        // bring. Conflating them is how the ceremony came to look like an
        // authorization test in the first place.
        const admission = await this.requireInstallCapability(c, ctx, 'Installing a package');
        if (!admission.ok) return admission.response;
        const userId = admission.userId;

        // [cloud#3814 R6] Declared replicas over the Redis driver: this door
        // would install into one replica only. Refused before the body is read.
        {
            const refused = refuseMultiReplicaPackageChange(c, ctx, 'Installing');
            if (refused) return refused;
        }

        // [#23914] A declared JSON body that does not parse is refused 400,
        // never read as no body (`./request-json-body.ts`).
        // [#47976] Held to this door's own bound, not the transport's: a whole
        // package. Nothing is read for a caller the admission above refused.
        const read = await readJsonRequestBodyWithin(c, MAX_INSTALL_BODY_BYTES);
        if (!read.ok && read.tooLarge) return c.json({ success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: read.message } }, 413);
        if (!read.ok) return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: read.message } }, 400);
        const body: any = read.body;

        // 0. [ADR-0131 D6] ⭐ THE REQUESTED INSTALL MODE, parsed against the
        //    manifest key's own enum (`InstallModeSchema`, by reference — never
        //    a copy of the two spellings). Absent means `managed`, the mode
        //    every install took before the key existed. Answered before the
        //    cloud round-trip: a request this door cannot read is refused
        //    without fetching anything.
        const requestedMode = body?.installMode === undefined
            ? { success: true as const, data: 'managed' as InstallMode }
            : InstallModeSchema.safeParse(body.installMode);
        if (!requestedMode.success) {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: `\`installMode\` must be 'managed' or 'unmanaged', received ${JSON.stringify(body.installMode)}. `
                        + 'Omit it for a managed install.',
                },
            }, 400);
        }
        const installMode: InstallMode = requestedMode.data;

        // 0'. [epic cloud#3652 Q3, #30884] ⭐ `dryRun: true` answers the
        //     package upgrade plan and writes nothing (step 2a′ below). Read
        //     here with the mode, before anything is fetched: a key this door
        //     cannot read is refused, never read as "install for real", and a
        //     dry run of an `unmanaged` install (a copy, which follows no
        //     upgrade, and whose branch below writes) is refused rather than
        //     run.
        if (body?.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: `\`dryRun\` must be true or false, received ${JSON.stringify(body.dryRun)}. Nothing was installed or written.`,
                },
            }, 400);
        }
        const dryRun = body?.dryRun === true;
        if (dryRun && installMode === 'unmanaged') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: 'A dry run previews a managed install or upgrade; an `unmanaged` install is a copy that follows no '
                        + 'upgrade, so there is no plan to preview. Omit `dryRun`, or omit `installMode`. Nothing was installed '
                        + 'or written.',
                },
            }, 400);
        }

        // 0″. [#30794] ⭐ RENAME-ON-INSTALL IS UNMANAGED ONLY. A `targetNamespace`
        //     renames the copy an `unmanaged` install writes; a MANAGED install
        //     is the package itself, registered under the namespace it ships
        //     and upgraded through it, so it is never renamed — refused here,
        //     before the cloud round-trip, never ignored. The value itself is
        //     judged by the import, against the manifest key's own declaration.
        const targetNamespace: unknown = body?.targetNamespace;
        if (targetNamespace !== undefined && installMode !== 'unmanaged') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: TARGET_NAMESPACE_ON_MANAGED_INSTALL_MESSAGE,
                },
            }, 400);
        }

        // 0‴. [#30808] THE SAMPLE-DATA COPY IS UNMANAGED ONLY, and asked for.
        //     A managed install loads the package's sample data on every
        //     install, so a switch beside one would be a key that changes
        //     nothing — refused, never ignored, as `targetNamespace` is.
        const seedSampleData: unknown = body?.seedSampleData;
        if (seedSampleData !== undefined && typeof seedSampleData !== 'boolean') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: `\`seedSampleData\` must be true or false, received ${JSON.stringify(seedSampleData)}. Nothing was installed or written.`,
                },
            }, 400);
        }
        if (seedSampleData !== undefined && installMode !== 'unmanaged') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: '`seedSampleData` chooses whether an unmanaged copy takes the package\'s sample data, and this '
                        + 'install is managed: a managed install always loads it. Install with `installMode: \'unmanaged\'` '
                        + 'to take a copy, or omit `seedSampleData`. Nothing was installed or written.',
                },
            }, 400);
        }

        // 0⁗. [#39798, ruling 7591829901 D1 「安装前询问」] What a managed
        //     install does about sample rows an EARLIER install of the package
        //     left behind (an uninstall keeps every record). `keep` — and
        //     absence, the API's behaviour — loads this install's sample data
        //     beside them. `ask` holds the load when such rows are found, so the
        //     admin chooses: keep them and load (the reseed door), clear them and
        //     load (the purge door's counted confirm, then the reseed door), or
        //     no sample data. Nothing is deleted or overwritten by this door.
        const earlierSampleData: unknown = body?.earlierSampleData;
        if (earlierSampleData !== undefined && earlierSampleData !== 'ask' && earlierSampleData !== 'keep') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: `\`earlierSampleData\` must be 'ask' or 'keep', received ${JSON.stringify(earlierSampleData)}. `
                        + 'Omit it to keep earlier sample rows and load this install\'s beside them. Nothing was installed or written.',
                },
            }, 400);
        }
        if (earlierSampleData !== undefined && installMode === 'unmanaged') {
            return c.json({
                success: false,
                error: {
                    code: 'INVALID_REQUEST',
                    message: '`earlierSampleData` says what a managed install does about sample rows an earlier install left '
                        + 'behind, and this install is an unmanaged copy, whose sample data `seedSampleData` chooses. Omit '
                        + '`earlierSampleData`. Nothing was installed or written.',
                },
            }, 400);
        }

        // [#40908] The caller's own progress id, when it sent one: the phases
        //     below are readable at `GET …/progress/:progressId` while this
        //     request is open, by this caller only. A malformed id is ignored
        //     — it decides nothing about the install — and the caller reads
        //     the 404 an older runtime answers.
        this.installProgress.begin(c, body?.progressId, userId, installProgressPhasesFor({
            installMode, dryRun, seedSampleData: seedSampleData === true,
        }));

        // ── Offline path: an inline manifest was supplied (file import). ──
        // Bypass the cloud-fetch entirely; no OS_CLOUD_URL required.
        const inlineManifest = body?.manifest && typeof body.manifest === 'object' ? body.manifest : null;
        // [#31963] On the grant path ({@link installForGrant}) an inline
        // manifest is the control plane's grant answer, not the caller's file:
        // it is upstream input, answered with the fetched snapshot's statuses
        // (502 where a caller's file answers 400), and it must be the manifest
        // the grant is for (step 1b′ below). No HTTP caller reaches this: the
        // grant rides only the in-process door's `install(request, { grant })`.
        const grantedInline = inlineManifest ? this.grantCalls.get(c)?.grant : undefined;
        const callerManifest = inlineManifest !== null && grantedInline === undefined;

        // A COMPILED stack bundle (`dist/objectstack.json`, what publish
        // uploads as the version payload) nests its meta under `.manifest`:
        //   { manifest: { id, namespace, version, … }, objects, views, … }
        // while ObjectQL's registerApp expects the FLAT app shape (top-level
        // id + sections). Flatten when detected — otherwise every install of
        // a published compiled bundle dies with "Invalid manifest payload".
        //
        // [#28535] ⭐ Detected by the nested `manifest` object ALONE, through
        // the one flatten this door already owns (`flattenPackageBody`). The
        // detection used to also require NO top-level `id`/`name`, and
        // `os package install <file>` (every published CLI) lifts `id` and
        // `version` to the top beside the nested `manifest` — so that body
        // was never flattened, and every key the checks below read at the
        // manifest top level (`engines` for the ADR-0087 handshake,
        // `dependencies` for the ADR-0141 check) stayed one level down: a
        // package built for another protocol installed with a "declares no
        // engines.protocol range" warning. The door reads the shape it
        // receives; it does not depend on which sender built it.
        const normalizeBundle = (m: unknown): any => (isPlainObject(m) ? flattenPackageBody(m) : m);

        let manifest: any;
        let resolvedVersionId: string;
        let version: string;
        let packageId: string;

        if (inlineManifest) {
            manifest = normalizeBundle(inlineManifest);
            // The package id on this branch IS the manifest's declared id, so
            // it is assigned below, once the id gate has parsed it — there is
            // no second, looser derivation of it here.
            packageId = '';
            version = String(manifest.version ?? 'unknown');
            resolvedVersionId = String(body?.versionId ?? version);
        } else {
            if (!this.cloudUrl) {
                return c.json({ success: false, error: { code: 'MARKETPLACE_UNAVAILABLE', message: 'OS_CLOUD_URL not configured.' } }, 503);
            }
            packageId = String(body?.packageId ?? '').trim();
            const versionId = String(body?.versionId ?? 'latest').trim() || 'latest';
            if (!packageId) {
                return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: 'packageId is required.' } }, 400);
            }

            // 1. Fetch manifest snapshot — prefer public R2 fast-path so
            //    install works even when cloud is asleep or down. Fall back
            //    to cloud on miss/error.
            let payload: any;
            const publicBase = resolveMarketplacePublicBaseUrl();
            const fetchAttempts: { label: string; url: string }[] = [];
            if (publicBase) {
                fetchAttempts.push({
                    label: 'public-r2',
                    url: `${publicBase}/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(versionId)}/manifest.json`,
                });
            }
            fetchAttempts.push({
                label: 'cloud',
                url: `${this.cloudUrl}/api/v1/marketplace/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(versionId)}/manifest`,
            });

            // Credential for the CLOUD attempt: the env→cloud service key
            // (cloud-hosted) or the bound oscc_ bearer (self-hosted). With it
            // the catalog also serves the caller's OWN org/private packages —
            // anonymous fetches keep getting public/listed only. The public
            // R2 fast-path stays anonymous (it only ever holds public).
            const cloudCredential = (process.env.OS_CLOUD_API_KEY ?? '').trim()
                || this.credentials.read()?.runtimeToken
                || '';

            let lastErrStatus = 0;
            let lastErrText = '';
            for (const attempt of fetchAttempts) {
                try {
                    const headers: Record<string, string> = { Accept: 'application/json' };
                    if (attempt.label === 'cloud' && cloudCredential) headers.Authorization = `Bearer ${cloudCredential}`;
                    const resp = await fetch(attempt.url, { headers });
                    if (!resp.ok) {
                        lastErrStatus = resp.status;
                        lastErrText = (await resp.text().catch(() => '')).slice(0, 200);
                        // 404 from public R2 is not fatal — fall through to cloud.
                        if (attempt.label === 'public-r2' && resp.status === 404) {
                            ctx.logger?.info?.(`[MarketplaceInstallLocal] public-r2 miss for ${packageId}@${versionId}, falling back to cloud`);
                            continue;
                        }
                        if (attempt.label === 'public-r2' && resp.status >= 500) {
                            ctx.logger?.warn?.(`[MarketplaceInstallLocal] public-r2 ${resp.status}, falling back to cloud`);
                            continue;
                        }
                        break; // cloud non-ok → surface error
                    }
                    payload = await resp.json();
                    lastErrStatus = 0;
                    break;
                } catch (err: any) {
                    if (attempt.label === 'public-r2') {
                        ctx.logger?.warn?.(`[MarketplaceInstallLocal] public-r2 fetch error: ${err?.message ?? err}, falling back to cloud`);
                        continue;
                    }
                    return c.json({
                        success: false,
                        error: { code: 'CLOUD_FETCH_FAILED', message: err?.message ?? String(err) },
                    }, 502);
                }
            }
            if (!payload) {
                return c.json({
                    success: false,
                    error: { code: 'CLOUD_FETCH_FAILED', message: `Cloud returned ${lastErrStatus}: ${lastErrText}` },
                }, lastErrStatus === 404 ? 404 : 502);
            }

            const data = payload?.data ?? payload;
            manifest = normalizeBundle(data?.manifest);
            resolvedVersionId = String(data?.version_id ?? versionId);
            version = String(data?.version ?? 'unknown');
        }

        if (!manifest || typeof manifest !== 'object') {
            return c.json({ success: false, error: { code: 'PLUGIN_MANIFEST_INVALID', message: 'Invalid manifest payload.' } }, callerManifest ? 400 : 502);
        }
        this.installProgress.mark(c, 'check');

        // 1b. [#19576] ⭐ THE DOOR PARSES THE PACKAGE ID — through its
        //     declaration, `ManifestSchema.shape.id`, by reference: never a
        //     copy of the grammar, so a future move of the reverse-domain rule
        //     reaches this door with no further edit.
        //
        //     Before this, the id was `String(manifest?.id ?? manifest?.name)`
        //     and nothing parsed it, so an id the declaration refuses
        //     (`late-app`, `com.example.my_erp`, a number, a manifest carrying
        //     only a `name`) installed cleanly and became the key for the
        //     ledger file and for every `:manifestId` route. The other two
        //     package-install doors — `POST /api/v1/packages`
        //     (`packages/runtime/src/domains/packages.ts`) and the protocol
        //     install primitive — already refuse those ids. This door never
        //     calls the primitive, so neither of their gates covered it.
        //
        //     ⛔ `manifest.name` is NOT an id. `ManifestSchema` declares `id`,
        //     and `name` is a display label with no pattern at all; falling
        //     back to it is exactly how a label became a ledger key.
        //
        //     ⭐ HERE, AND ONLY HERE: this is the one point where both branches
        //     — the inline manifest (after `normalizeBundle` has flattened a
        //     compiled bundle) and the cloud-fetched snapshot — have
        //     converged, and it sits ahead of the collision check, the posture
        //     gate, the hot-register and the ledger write, so none of them
        //     ever sees an unparsed id. Validity is answered BEFORE collision.
        //
        //     ⛔ Rehydrate and the three `:manifestId` routes (DELETE,
        //     reseed, purge) are deliberately NOT gated: they act on ledger
        //     entries that already exist, and gating them would strand an
        //     entry an older build installed under a now-refused id — it could
        //     no longer be healed or removed. Such an entry still rehydrates
        //     and can still be deleted; it cannot be RE-installed under that
        //     id.
        //
        //     The status follows the split this door already makes for an
        //     invalid manifest: caller input answers 400, an upstream snapshot
        //     502. The sentence is the declaration's own, surfaced rather than
        //     reworded. A non-string id fails the leg's type check first,
        //     whose generic sentence names neither the key nor the form, so
        //     that case is answered with `manifestIdRefusal` directly — the
        //     same helper the leg's own pattern refusal is built from.
        const rawId: unknown = manifest.id;
        const declaredId = ManifestSchema.shape.id.safeParse(rawId);
        if (!declaredId.success) {
            const [issue] = declaredId.error.issues;
            const message = typeof rawId === 'string' && issue?.message
                ? issue.message
                : manifestIdRefusal('manifest.id', rawId);
            return c.json({ success: false, error: { code: 'PLUGIN_MANIFEST_INVALID', message } }, callerManifest ? 400 : 502);
        }
        const manifestId = declaredId.data;
        if (inlineManifest) packageId = manifestId;

        // 1b″. [#33922, ADR-0048 §2] ⭐ THE DOOR PARSES THE PACKAGE NAMESPACE —
        //      through its declaration, `ManifestSchema.shape.namespace`, by
        //      reference ({@link namespaceRefusal}), right after the id and at
        //      the same converged point, judged on the body registration reads,
        //      so neither the registry's install-time namespace gate nor the
        //      ledger write ever sees a namespace no author can declare. Before
        //      this, `''`, `'QA_N'` and `'9-Bad Ns!'` installed with a 200, and
        //      `QA_N` beside an owner of `qa_n` passed the gate, whose
        //      uniqueness comparison never read the two as one namespace. An
        //      absent namespace is admitted, as the declaration admits it.
        //      The id gate's status split (400 caller input, 502 upstream
        //      snapshot) and its rehydrate exemption (an entry an older build
        //      ledgered under such a namespace still loads and can be removed).
        {
            const refusal = namespaceRefusal(manifest, manifestId);
            if (refusal !== null) {
                return c.json({ success: false, error: { code: 'PLUGIN_MANIFEST_INVALID', message: refusal } }, callerManifest ? 400 : 502);
            }
        }

        // 1b‴. ⭐ THE DOOR JUDGES THE MANIFEST IT INSTALLS ({@link secondManifestRefusal}):
        //      every judge below reads this flat body's own top-level fields,
        //      the ones registration installs, so a body that declares a
        //      second manifest is refused here, at the same converged point and
        //      with the id gate's status split, before any judgement of the
        //      package and before any write.
        {
            const refusal = secondManifestRefusal(manifest, manifestId);
            if (refusal !== null) {
                return c.json({ success: false, error: { code: 'PLUGIN_MANIFEST_INVALID', message: refusal } }, callerManifest ? 400 : 502);
            }
        }

        // 1b⁗. [#40601] ⭐ THE PLATFORM'S MARKERS ARE NOT AN AUTHOR'S. A
        //      platform package loads in-process and never arrives through
        //      this door, so a package declaring a platform-reserved namespace
        //      (`ManifestSchema.namespace`: "base", "system", "sys"),
        //      `scope: 'system'` or an id under `com.objectstack.` is an
        //      author's package readers would take for the platform's. Before
        //      this, the namespace-ownership check below skipped those
        //      namespaces ("nothing held") and the package installed. Refused
        //      `INVALID_REQUEST` with the markers named, with the id gate's
        //      status split, before any judgement or write — the package
        //      itself and every package a composed artifact bundles.
        {
            const bundled: unknown[] = Array.isArray(manifest.packages)
                ? manifest.packages.map((entry: unknown) => (isPlainObject(entry) && isPlainObject((entry as any).manifest) ? (entry as any).manifest : undefined))
                : [];
            // The registry is read for the pair exemption only: the id of an
            // installed platform package's `.custom` pair is not a marker.
            let registry: { getPackage?(id: string): any } | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry; } catch { /* no data engine — nothing installed */ }
            for (const candidate of [manifest, ...bundled]) {
                if (candidate === undefined) continue;
                const refusal = platformReservedMarkerRefusal(candidate, {
                    packageId: candidate === manifest ? manifestId : undefined,
                    installed: (id) => registry?.getPackage?.(id),
                    // [#40333, ADR-0146 D3 merge questions 20/22] The organization
                    // customization package arrives here as its export, and is
                    // routed below to its own items branch — never registered
                    // as code. Admitted only with its declared namespace.
                    admitOrganizationCustomization: true,
                });
                if (refusal !== undefined) {
                    return c.json({
                        success: false,
                        error: { code: 'INVALID_REQUEST', message: refusal.message, details: refusal.details },
                    }, callerManifest ? 400 : 502);
                }
            }
        }

        // 1b′. [#31963, cloud#3624 ruling A] ⭐ THE GRANT GOVERNS THE COPY. A
        //      grant-path inline manifest is copied only when it declares the
        //      package and version the control plane granted: the cloud
        //      branch fetches by the granted version, and this branch must
        //      not copy anything else. Asked here, right after the id is
        //      parsed and before every later step reads or writes anything;
        //      the refusal is the fetched snapshot's invalid-manifest answer,
        //      and {@link installForGrant} audits it as every grant refusal.
        if (grantedInline !== undefined) {
            const grantedId = grantedInline.manifestId;
            const grantedVersion = grantedInline.version;
            if (grantedId === undefined || grantedVersion === undefined || manifestId !== grantedId || version !== grantedVersion) {
                const named = (id: string | undefined, v: string | undefined): string =>
                    `'${id ?? '(no manifest id)'}'@${v ?? '(no version)'}`;
                return c.json({
                    success: false,
                    error: {
                        code: 'PLUGIN_MANIFEST_INVALID',
                        message: `The control plane granted ${named(grantedId, grantedVersion)}, but the manifest it answered `
                            + `declares ${named(manifestId, version)}. Only the granted package and version are copied. `
                            + 'Nothing was copied.',
                    },
                }, 502);
            }
        }

        // [ADR-0131 D12 items 7–8] Under a wall, installing, upgrading or
        // replacing a package is the operator's. Asked before any later step
        // of this install reads or writes anything.
        {
            const walled = this.refuseWalledCatalogPackage(c, ctx, 'Installing', manifestId, admission);
            if (walled) return walled;
        }

        // 1c. [#21762] ⭐ ADR-0087 D1'S PROTOCOL HANDSHAKE, before anything is
        //     registered, written or synced: the same `assertProtocolCompat`
        //     the other package-install door (`POST /api/v1/packages`) and the
        //     protocol install primitive run. Before this, a manifest whose
        //     `engines.protocol` excludes this runtime's major answered 200 here:
        //     registered, its ledger entry written, its schemas synced, while
        //     the other door refused the same manifest with a 422.
        //
        //     The refusal is that door's answer, from the one shared helper:
        //     422 `OS_PROTOCOL_INCOMPATIBLE`, the error's own message, and the
        //     diagnostic's five fields in `error.details`. It is 422 on BOTH
        //     branches: a package built for another protocol is a body this
        //     runtime cannot load, not an upstream fault, whichever branch
        //     supplied it (the unrunnable-code refusal below reasons the same).
        //
        //     After the id gate, so the diagnostic names a parsed id. Ahead of
        //     the unrunnable-code judgement, which reads the package's jobs and
        //     hooks with THIS runtime's binder: ADR-0087 D1 checks "before
        //     loading a package's metadata". An absent or unrecognised range is
        //     admitted with a warning, as at every seam the handshake guards.
        //
        //     [#30326] The log line is the operator's; the verdict it admitted
        //     the package under is also the answer's: every success answer
        //     below carries `protocolCheckSkipped` when the check did not run.
        let protocolCheckSkipped: ProtocolCheckSkipped | undefined;
        try {
            const admitted = assertProtocolCompat(manifest, undefined, (m) => ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${m}`));
            protocolCheckSkipped = protocolCheckSkippedOf(admitted, manifestId);
        } catch (err) {
            if (!isProtocolIncompatibleError(err)) throw err;
            const refusal = protocolIncompatibleAnswer(err);
            return c.json({
                success: false,
                error: { code: refusal.code, message: refusal.message, details: refusal.details },
            }, refusal.status);
        }

        // 1c-platform. `engines.platform`, of the app and of each of its packages,
        //      against the running release, minor and patch included (#47767):
        //      ahead of every read of the content, so a package built for a
        //      newer minor is refused with the two versions and not for the
        //      first key this release does not know.
        try {
            assertPlatformRelease(manifest, undefined, (m) => ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${m}`));
        } catch (err) {
            if (!isPlatformIncompatibleError(err)) throw err;
            const refusal = platformIncompatibleAnswer(err);
            return c.json({
                success: false,
                error: { code: refusal.code, message: refusal.message, details: refusal.details },
            }, refusal.status);
        }

        // 1c'. [ADR-0141 D2] ⭐ THE PRE-INSTALL DEPENDENCY CHECK, beside the
        //     handshake and as early — before the manifest service sees the
        //     artifact, so a refused install registers, writes and syncs
        //     nothing. Every package this act delivers is judged on its OWN
        //     `manifest.dependencies`: the entries of `packages[]` for a
        //     multi-package artifact, the manifest itself otherwise. A
        //     dependency the same artifact delivers — one of those packages;
        //     never the wrapper's own id, which names no package unless one of
        //     them carries it — is judged for presence only; any other
        //     must be installed in this runtime's registry at a version inside
        //     its range. The refusal is the other install doors' answer, from
        //     the one shared helper, 422 on both branches: a dependency this
        //     environment lacks is the environment's state against a body as
        //     delivered, never an upstream fault.
        //
        //     ⛔ Not at the `kernel:ready` rehydrate, which re-registers what an
        //     install already admitted while the boot is still filling the
        //     registry (AGENTS.md, *Startup registry reads*).
        {
            const entries = Array.isArray(manifest.packages)
                ? manifest.packages
                    .map((entry: unknown) => (isPlainObject(entry) && isPlainObject(entry.manifest) ? entry.manifest : undefined))
                    .filter((m: unknown): m is Record<string, any> => m !== undefined)
                : [manifest];
            let registry: { getPackage?(id: string): any } | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry; } catch { /* no data engine — nothing installed */ }
            const unmet = checkDeclaredDependencies({
                delivered: entries,
                getInstalled: (id) => registry?.getPackage?.(id),
            });
            if (unmet.length > 0) {
                const refusal = dependencyMissingAnswer(new DependencyMissingError(unmet));
                return c.json({
                    success: false,
                    error: { code: refusal.code, message: refusal.message, details: refusal.details },
                }, refusal.status);
            }
        }

        // 1c''. [ADR-0146 D10, #28564] ⭐ THE `__c` EXTENSION-FIELD RESERVATION,
        //     at the dependency check's position and for the same reason: before
        //     the manifest service sees the artifact, so a refused install
        //     registers, writes and ledgers nothing, on the managed and the
        //     unmanaged branch alike. Every package this act delivers (each
        //     `packages[]` entry under its own id, the body itself otherwise) is
        //     judged by the save door's judge (`judgeExtensionFieldSuffix`): a
        //     field spelled `__c` only in a base's paired `.custom`, and every
        //     `objectExtensions[].fields` key of a `.custom` pair suffixed. The
        //     answer is this door's own body refusal, `VALIDATION_ERROR` / 422
        //     (the unrunnable-code refusal's code and status), one row per field
        //     in `details.refusals`. No code is minted.
        {
            const bodies: Array<{ id: unknown; body: Record<string, any> }> = Array.isArray(manifest.packages)
                ? manifest.packages
                    .filter((entry: unknown) => isPlainObject(entry) && isPlainObject((entry as any).manifest))
                    .map((entry: any) => ({ id: manifestIdOf(entry.manifest), body: flattenPackageBody(entry.manifest) }))
                : [{ id: manifestId, body: flattenPackageBody(manifest) }];
            const refusals = bodies.flatMap(({ id, body }) => judgeExtensionFieldSuffix({
                packageId: typeof id === 'string' ? id : undefined,
                objects: body.objects,
                objectExtensions: body.objectExtensions,
            }));
            if (refusals.length > 0) {
                const n = refusals.length;
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: ${refusals[0].message}`
                            + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                            + ' Nothing was installed or written.',
                        details: { refusals },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
        }

        // 1c-upgrade-scripts. [#48137] A PACKAGE WITH UPGRADE SCRIPTS IS REFUSED
        //     while this platform has no runner for them: admitted, it would
        //     put the new version over rows its scripts were written to
        //     correct, and nothing would say so. The unmanaged mode is refused
        //     too, so the answer does not depend on it. This block goes when
        //     the runner lands.
        {
            const scriptsOf = (body: unknown): unknown[] =>
                isPlainObject(body) && Array.isArray((body as any).upgradeScripts) ? (body as any).upgradeScripts : [];
            const delivered: unknown[] = [manifest, ...(Array.isArray(manifest.packages)
                ? manifest.packages.map((entry: unknown) => (isPlainObject(entry) ? (entry as any).manifest : undefined))
                : [])];
            const scripts = [...new Set(delivered
                .flatMap((body) => [...scriptsOf(body), ...scriptsOf(isPlainObject(body) ? flattenPackageBody(body as any) : undefined)])
                .map((script) => String(isPlainObject(script) ? (script as any).name : script)))];
            if (scripts.length > 0) {
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: it carries upgrade scripts (${scripts.join(', ')}), `
                            + 'and this platform release does not run them yet, so the rows they correct would stay wrong. '
                            + 'Install it on a release that runs upgrade scripts. Nothing was installed or written.',
                        details: { upgradeScripts: scripts },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
        }

        // 1c-arrangement. [ADR-0146 D10] ⭐ THE WHOLE ARRANGEMENT OF AN EXTENDED
        //     OBJECT is the paired `.custom` package's, judged where the `__c`
        //     reservation is and for the same reason: before the manifest
        //     service sees the artifact, so a refused install registers, writes
        //     and ledgers nothing. Every package this act delivers is judged by
        //     the save door's judge (`judgeExtensionArrangement`):
        //     `fieldGroups` or `relatedLists` on an `objectExtensions` entry of
        //     a package that is not a `.custom` pair is refused, with the
        //     prescription naming `place`; on a `.custom` package that is not
        //     the extended object's pair it is refused naming the pair
        //     (`installArrangementRefusals`). The answer is this door's own
        //     body refusal, `VALIDATION_ERROR` / 422, one row per key in
        //     `details.refusals`. No code is minted.
        {
            const bodies: DeliveredPackageBody[] = Array.isArray(manifest.packages)
                ? manifest.packages
                    .filter((entry: unknown) => isPlainObject(entry) && isPlainObject((entry as any).manifest))
                    .map((entry: any) => ({
                        id: manifestIdOf(entry.manifest),
                        body: flattenPackageBody(entry.manifest),
                        declared: declaredPackageManifest(entry.manifest),
                    }))
                : [{ id: manifestId, body: flattenPackageBody(manifest), declared: declaredPackageManifest(manifest) }];
            let registry: ArrangementInstallRegistry | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as ArrangementInstallRegistry | undefined; } catch { /* no data engine — only delivered owners are known */ }
            const refusals = installArrangementRefusals(bodies, registry);
            if (refusals.length > 0) {
                const n = refusals.length;
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: ${refusals[0].message}`
                            + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                            + ' Nothing was installed or written.',
                        details: { refusals },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
        }

        // 1c-pair-rules. [ruling 7411414171 (B)] ⭐ A CUSTOMER'S VALIDATION RULE
        //     on another package's object carries no package rule's name and
        //     ends in `__c`, judged where the two steps above are and for the
        //     same reason: before the manifest service or the pair's ensure
        //     door sees the artifact, so a refused install writes nothing (the
        //     save door asked it only item by item, after earlier items of an
        //     existing pair were written). The save door's judge
        //     (`judgePairValidationRuleNames`), with the package rules read as
        //     that door reads them (`installPairValidationRuleNameRefusals`).
        //     The answer is this door's own body refusal, `VALIDATION_ERROR` /
        //     422, one row per rule in `details.refusals`. No code is minted.
        {
            const bodies: DeliveredPackageBody[] = Array.isArray(manifest.packages)
                ? manifest.packages
                    .filter((entry: unknown) => isPlainObject(entry) && isPlainObject((entry as any).manifest))
                    .map((entry: any) => ({
                        id: manifestIdOf(entry.manifest),
                        body: flattenPackageBody(entry.manifest),
                        declared: declaredPackageManifest(entry.manifest),
                    }))
                : [{ id: manifestId, body: flattenPackageBody(manifest), declared: declaredPackageManifest(manifest) }];
            let registry: PairRuleInstallRegistry | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as PairRuleInstallRegistry | undefined; } catch { /* no data engine — only delivered rules are known */ }
            const refusals = installPairValidationRuleNameRefusals(bodies, registry);
            if (refusals.length > 0) {
                const n = refusals.length;
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: ${refusals[0].message}`
                            + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                            + ' Nothing was installed or written.',
                        details: { refusals },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
        }

        // 1c-agent-bounds. [ADR-0164 D1, point 1 「三处都拦」] ⭐ EVERY AGENT
        //     THE INSTALL WOULD REGISTER STAYS WITHIN THE CUSTOMER-AGENT
        //     BOUNDS, judged where the three steps above are and for the same
        //     reason: before the manifest service sees the artifact, so a
        //     refused install registers, writes and ledgers nothing, on the
        //     managed and the unmanaged branch alike. Which agents is the
        //     registration's own answer — the flat body, each `packages[]`
        //     body, each body's nested `plugins[]`, and the residual top level
        //     of a multi-package artifact, each under the name it registers
        //     under (`name`, else `id`) — and the judge is the one the package
        //     build and the publish gate run: see
        //     `marketplace-install-local-agent-bounds.ts`. Every delivered
        //     package is judged whatever its manifest `scope` says: a platform
        //     package loads in-process and never arrives here. The skills an
        //     agent may name are the ones the install delivers and the
        //     deployment's (the protocol's listing, registered and stored
        //     alike); a name in neither is refused only when that listing
        //     answered. The answer is this door's own body refusal,
        //     `VALIDATION_ERROR` / 422, one row per broken bound in
        //     `details.refusals`.
        //
        //     [#40906] The body judged is the CONVERTED one — the body that
        //     registers — so this step reads what the registration reads. An
        //     older package's agent that still carries the retired `access` /
        //     `permissions` arrives with both keys deleted by the forward
        //     conversion and installs; read raw, the residual rule's at-rest
        //     package read refused that body, and the fallback judged the
        //     whole top level, a body's agent twice. An agent that keeps a key
        //     after the conversion (a floor past the retirement, or no declared
        //     range, which the registration does not convert) is refused here,
        //     on both branches, in the agent schema's own tombstone words: the
        //     registration does not parse an agent body, and the unmanaged
        //     copy converts each item whatever the floor, so neither branch
        //     would refuse it later.
        //     ADR-0087 D2 — converted forward ONCE here
        //     ({@link convertPackageBodyForward}): the converted body is also
        //     what [#41203] the unrunnable-code judgements (1d), the datasource
        //     holder (2a) and the D5e gate (2b) read through the artifact
        //     resolver, so a composed artifact's older entry is judged as it
        //     registers, never refused raw; what the access check compares
        //     (2c), what registers (3), what
        //     the binder binds (4c) and what the side effects replay (5). The
        //     ledger entry (4) keeps the body as installed, and rehydrate
        //     converts it again at every boot.
        const converted = this.convertPackageBodyForward(ctx, manifest);
        {
            const delivered = deliveredAgents(converted);
            if (delivered.agents.length > 0) {
                let listed: unknown[] | undefined;
                let lister: OverrideGateLister | undefined;
                try { lister = ctx.getService<OverrideGateLister>('protocol'); } catch { /* no protocol service: no listing */ }
                if (typeof lister?.getMetaItems === 'function') {
                    try {
                        listed = listedItems(await lister.getMetaItems({ type: 'skill' }));
                    } catch (err) {
                        // Said, because the unknown-skill bound is skipped for
                        // this install: a skill no delivered package holds is
                        // then not judged.
                        ctx.logger?.warn?.(
                            `[MarketplaceInstallLocal] ${manifestId}: the deployment's skill listing failed, so an agent's skill `
                            + `that no delivered package holds is not judged by this install: ${err instanceof Error ? err.message : String(err)}`,
                        );
                    }
                }
                // [#40906] A retired key the conversion left (a floor past the
                // retirement, or no declared range) is refused first, in the
                // agent schema's own tombstone words; its row carries no hint.
                const refusals: Array<{ message: string; hint?: string }> = [
                    ...retiredAgentKeyInstallRefusals(delivered),
                    ...agentBoundsInstallRefusals(delivered, listed),
                ];
                if (refusals.length > 0) {
                    const n = refusals.length;
                    const first = refusals[0]!;
                    return c.json({
                        success: false,
                        error: {
                            code: UNRUNNABLE_REFUSAL_CODE,
                            message: `Package '${manifestId}' cannot be installed: `
                                + (first.hint !== undefined ? `${first.message}. ${first.hint}` : first.message)
                                + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                                + ' Nothing was installed or written.',
                            details: { refusals },
                        },
                    }, UNRUNNABLE_REFUSAL_STATUS);
                }
                // [#41204] Managed only: the registration stores an agent body
                // unparsed, so each delivered agent is parsed whole here by the
                // save door's agent schema and refused with the save door's
                // code and status, as the unmanaged copy (which writes through
                // that door, and is not judged here) is refused.
                const invalid = installMode === 'unmanaged' ? undefined : agentSpecInstallRefusal(delivered);
                if (invalid !== undefined) {
                    return c.json({
                        success: false,
                        error: {
                            code: 'INVALID_METADATA',
                            message: `Package '${manifestId}' cannot be installed: ${invalid.message}`
                                + `${/[.!?]$/.test(invalid.message) ? '' : '.'} Nothing was installed or written.`,
                            details: {
                                failedItem: { type: 'agent', name: invalid.agent },
                                path: invalid.path,
                                ...(invalid.packageId !== undefined ? { packageId: invalid.packageId } : {}),
                            },
                        },
                    }, 422);
                }
            }
        }

        // 1c-navigation. [#46064] A menu entry the save door refuses is
        //     refused here, in both modes, with that door's code and finding:
        //     see `marketplace-install-navigation-refusal.ts`.
        {
            const error = navigationInstallRefusalError(
                manifestId, navigationInstallRefusals(converted, { contributions: installMode !== 'unmanaged' }),
            );
            if (error !== undefined) return c.json({ success: false, error }, 422);
        }

        // 1c-needed-seeds. [#48059] A package marks as needed only data of its
        //     own objects: see `marketplace-install-needed-seeds.ts`.
        {
            const error = neededSeedInstallRefusalError(manifestId, neededSeedInstallRefusals(converted));
            if (error !== undefined) return c.json({ success: false, error }, 422);
        }

        // 1c-flows. [#47696] A flow the automation engine would not register is
        //     refused here, on a managed install, in the engine's own words:
        //     see `marketplace-install-flow-refusal.ts`. An unmanaged copy and
        //     a customization pair write each flow through the save door, which
        //     refuses it there and answers for every item at once.
        if (installMode !== 'unmanaged' && customizationBasePackageId(manifestId) === null) {
            let automation: FlowRegistrationJudge | undefined;
            let registry: ExternalScopeInstallRegistry | undefined;
            try { automation = ctx.getService<FlowRegistrationJudge>('automation'); } catch { /* no automation service: no flow registers, none is judged */ }
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as ExternalScopeInstallRegistry | undefined; } catch { /* no data engine: only the delivered objects are known */ }
            const error = flowInstallRefusalError(manifestId, flowInstallRefusals(converted, automation, registry));
            if (error !== undefined) return c.json({ success: false, error }, 422);
        }

        // 1c-external-scope. [ADR-0015 §10, #44522] ⭐ UNDER A WALLED POSTURE
        //     AN EXTERNAL OBJECT STATES ITS ORGANIZATION SCOPE, judged where the
        //     steps above are and for the same reason: before the manifest
        //     service sees the artifact, so a refused install registers, writes
        //     and ledgers nothing. Before this, such a package installed with a
        //     200, its object answered no rows, and the next boot was refused by
        //     name. The verdict is the save door's own finding, read on the
        //     converted body, for every object the registration registers: see
        //     `marketplace-install-local-external-scope.ts`. The answer is this
        //     door's own body refusal, `VALIDATION_ERROR` / 422, one row per
        //     object in `details.refusals`. No code is minted.
        {
            let registry: ExternalScopeInstallRegistry | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as ExternalScopeInstallRegistry | undefined; } catch { /* no data engine — only delivered extensions are known */ }
            const refusals = externalScopeInstallRefusals(converted, { get: (name) => ctx.getService(name) }, registry);
            if (refusals.length > 0) {
                const n = refusals.length;
                const first = refusals[0]!;
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: ${first.message}`
                            + (first.hint !== undefined ? ` ${first.hint}` : '')
                            + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
                            + ' Nothing was installed or written.',
                        details: { refusals },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
        }

        // 1e. [ADR-0131 D6] ⭐ THE INSTALL MODE — after the payload, id, D3
        //     walled-catalog and handshake checks and before every other
        //     judgement of the package and any write, because nothing an
        //     author changes in the package answers either refusal:
        //       - the package must PERMIT the requested mode: its manifest's
        //         `installModes`, parsed by reference
        //         (`ManifestSchema.shape.installModes`) and read through the one
        //         resolver, absent meaning `['managed']`;
        //       - `unmanaged` is refused on a deployment whose REQUESTED tenancy
        //         posture walls organizations (`group`, `isolated`, or an
        //         unrecognised value, read fail-closed). Requested, never in
        //         force (`classifyAdmissionTenancyPosture` answers `single` on a
        //         degraded walled boot and would admit an editable shared copy
        //         into a deployment its operator declared multi-tenant) — the
        //         posture the D5e gate below reads too. The refusal is the
        //         import verb's own, through the same function, so its code,
        //         status and sentence are one.
        //     Both on both branches, before any write.
        const modeRefusal = this.judgeInstallMode(manifest, manifestId, installMode, callerManifest ? 400 : 502);
        if (modeRefusal) return c.json({ success: false, error: modeRefusal.error }, modeRefusal.status as any);

        // 1d. [#21489] ⭐ CODE THIS DOOR CANNOT RUN IS REFUSED, not installed.
        //     A job runs on a JSON door only through its sandboxed `body`; its
        //     deprecated `handler` names a `defineStack({ functions })` entry,
        //     which is code and travels only in the artifact's runtime module —
        //     never in the package this door receives. Before this, such a
        //     package installed with a 200 and its job was declared and never
        //     scheduled, hot or after a restart, with nothing anywhere saying so.
        //
        //     [#21585] The same rule, completed:
        //       - a job whose `body` the declaration refuses (an expression body,
        //         a `body.timeoutMs`) is judged by whether it BINDS, not by
        //         whether it is present — it used to install and never run;
        //       - a hook with no `body`: its function-name `handler` can never
        //         name the package's own code on this door, so it installed and
        //         either never fired or bound by name to code the package does
        //         not ship;
        //       - a job whose `pull` does not bind (a mapping the package does
        //         not declare, one with no `connectorSource`): judged by the
        //         binder's own `judgeJobPull` — it used to install and never be
        //         scheduled.
        //     …and a hook whose `body` does not bind (no `source`, as in an
        //     export by someone who may not read it, or a target or a grant the
        //     bind refuses), judged by the bind's own `judgeHookBody` — it used
        //     to install and never fire.
        //     [#32572, ADR-0150 D3] …and a job name two or more ENABLED jobs
        //     share: the binder refuses the name at bind (the job service keys
        //     a job by its name and would keep only the later), schedules none
        //     of its jobs and cancels the one an earlier version ran — while
        //     this door answered 200. Judged by the binder's own
        //     `collectJobNameCollisions` for the id the binder schedules under
        //     (`manifestId`), and named by its refusal: every job of the name
        //     and its holders, the residual included. A disabled twin collides
        //     with nothing, as at bind.
        //     [ADR-0153 D8] …and an enabled pull job that declares no
        //     `organization` under a walled tenancy posture, whatever the
        //     scheduled-work switch says: installed, a boot artifact of the
        //     same shape refuses the boot, and this door's rehydrate never
        //     arms the job. Judged by the runtime's one judge
        //     (`collectPullJobsWithoutOrganization`), in the boot's sentence.
        //     The judgements are the runtime binder's own, so the door and the
        //     binder cannot disagree about what this door can run.
        //
        //     Answered here, beside the id gate and ahead of the collision check,
        //     the posture gate, the hot-register and the ledger write, so a
        //     refused install leaves the runtime exactly as it found it and the
        //     author can add the body and retry. Only an ENABLED job is judged:
        //     a disabled one is never scheduled on any door; every hook is
        //     judged, since a hook has no on/off switch. ⛔ Rehydrate is not
        //     gated, for the id gate's reason: an entry an older build installed
        //     still rehydrates — its unrunnable job is reported, not run (an
        //     unbindable `pull` is warned by the binder and NOT scheduled), and
        //     its hook with no `body`, or one that does not bind, is logged and NOT bound
        //     ({@link bindArtifactHandlers}).
        //     [#34574] The binder's judgements read every package body of a
        //     composed bundle through the artifact resolver, so over a runtime
        //     that carries them THIS is the first step to resolve the
        //     packages. A `packages` the resolver refuses — not a list, a
        //     malformed entry, a duplicate id, packages that depend on each
        //     other in a cycle — is answered here with that refusal
        //     ({@link declaredRefusalAnswer}), as 2a, 2b and 2c″ answer it.
        //     Before, the refusal left the door as a throw, and the transport,
        //     which renders no `422`, answered `500 INTERNAL_ERROR`. An
        //     undeclared throw stays a throw.
        let unrunnable: UnrunnableCode;
        try {
            unrunnable = await this.unrunnableCode(ctx, converted, manifestId);
        } catch (err: unknown) {
            const refused = declaredRefusalAnswer(manifestId, err);
            if (!refused) throw err;
            return c.json(refused.body, refused.status);
        }
        if (unrunnable.jobs.length > 0 || unrunnable.sharedJobNames.length > 0
            || unrunnable.pullsWithoutOrganization !== undefined || unrunnable.hooks.length > 0) {
            return c.json({
                success: false,
                error: {
                    code: UNRUNNABLE_REFUSAL_CODE,
                    message: describeUnrunnable(manifestId, unrunnable),
                },
            }, UNRUNNABLE_REFUSAL_STATUS);
        }

        // 1d'. [#28640 ruling ③A] THE MAPS THE EXPORT WITHHELD, read for both
        //     modes before any write: each answer names every connector map
        //     that arrives incomplete ({@link judgeWithheldMaps}). Accepted,
        //     never refused for, as the ruling has it; only a list the export's
        //     declaration refuses is.
        const withheld = judgeWithheldMaps(manifest, manifestId, callerManifest ? 400 : 502);
        if (!withheld.ok) return c.json({ success: false, error: withheld.error }, withheld.status as any);
        const { withheldMaps } = withheld;

        // ── [#40333, ADR-0146 D3 merge questions 20–22] THE ORGANIZATION
        //    CUSTOMIZATION PACKAGE is installed as what it is, never as code:
        //    the target's own writable package, created by its ensure door
        //    when absent, holding every item of the body as a stored item
        //    written through the save door ({@link installOrganizationCustomization}).
        //    Asked here, before the unmanaged copy, the pair branch, the
        //    conflict check and every later step of the managed install:
        //    those register, ledger and sync a package as code, and none of
        //    them is this package's. ⛔ Never carried inside a multi-package
        //    artifact, never copied unmanaged (the copy would be a second
        //    package under the platform prefix), never dry-run (a dry run
        //    previews a package's install or upgrade).
        {
            const bundledOrg = Array.isArray(manifest.packages)
                && manifest.packages.some((entry: unknown) => isPlainObject(entry)
                    && isOrganizationCustomizationManifest(declaredPackageManifest(((entry as any).manifest ?? {}) as Record<string, any>)));
            const isOrg = isOrganizationCustomizationManifest(declaredPackageManifest(manifest));
            if (Array.isArray(manifest.packages) && (isOrg || bundledOrg)) {
                return c.json({
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Package '${manifestId}' cannot be installed: it carries the organization customization `
                            + `package '${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}' inside a multi-package artifact. That `
                            + 'package is installed on its own, from its own export, so that its items are written into the '
                            + 'deployment\'s writable package (ADR-0146 D3). Nothing was installed or written.',
                        details: { packageId: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID },
                    },
                }, UNRUNNABLE_REFUSAL_STATUS);
            }
            if (isOrg) {
                if (installMode === 'unmanaged' || dryRun) {
                    return c.json({
                        success: false,
                        error: {
                            code: 'INVALID_REQUEST',
                            message: `Package '${manifestId}' is the deployment's organization customization package `
                                + `(ADR-0146 D3): ${installMode === 'unmanaged'
                                    ? 'it is never copied unmanaged — its items are written into the one such package '
                                        + 'this deployment holds. Omit `installMode: \'unmanaged\'`.'
                                    : 'a dry run previews a package install or upgrade, not this package. Omit `dryRun`.'} `
                                + 'Nothing was installed or written.',
                        },
                    }, 400);
                }
                return this.installOrganizationCustomization(c, ctx, {
                    manifest,
                    manifestId,
                    version,
                    versionId: resolvedVersionId,
                    userId,
                    withheldMaps,
                    protocolCheckSkipped,
                });
            }
        }

        // ── [ADR-0131 D6] The `unmanaged` install: a copy, not a registration.
        //    The package's metadata is copied ONCE into a new writable base in
        //    the environment ledger by the import verb, and the steps below —
        //    the conflict check, the D5e gate, `manifest.register`, the ledger
        //    entry, the schema sync, the binder, `applySideEffects` — are the
        //    MANAGED install's and never run for it: nothing is registered or
        //    recorded under the package's own id, so nothing upgrades it and no
        //    boot rehydrates it. Its items are the environment's own from here.
        if (installMode === 'unmanaged') {
            return this.installUnmanaged(c, ctx, {
                manifest,
                manifestId,
                version,
                versionId: resolvedVersionId,
                userId,
                withheldMaps,
                protocolCheckSkipped,
                ...(targetNamespace !== undefined ? { targetNamespace } : {}),
                seedSampleData: seedSampleData === true,
            });
        }

        // ── [ADR-0146 D2 / D3, #30106] A base's PAIRED CUSTOMIZATION PACKAGE
        //    is installed as what it is, never as code: the target's own
        //    writable pair, created by its ensure door when absent, holding
        //    every item of the body as a stored item written through the save
        //    door ({@link installCustomizationPair}). Registered as code, a
        //    pair served none of its overrides, listed none on the
        //    customization read and left the pair read-only, while this door
        //    answered success. Asked here, before the conflict check and every
        //    later step of the managed install: those steps register, ledger
        //    and sync the package as code, and none of them is a pair's.
        //    ⛔ A multi-package artifact never carries a pair: each pair is
        //    installed from its own export, after its base.
        const pairBaseId = customizationBasePackageId(manifestId);
        const bundledPairs: string[] = Array.isArray(manifest.packages)
            ? manifest.packages
                .map((entry: unknown) => (isPlainObject(entry) && isPlainObject((entry as any).manifest) ? manifestIdOf((entry as any).manifest) : undefined))
                .filter((id: unknown): id is string => typeof id === 'string' && customizationBasePackageId(id) !== null)
            : [];
        if (Array.isArray(manifest.packages) && (pairBaseId !== null || bundledPairs.length > 0)) {
            const named = pairBaseId !== null ? [manifestId, ...bundledPairs] : bundledPairs;
            return c.json({
                success: false,
                error: {
                    code: UNRUNNABLE_REFUSAL_CODE,
                    message: `Package '${manifestId}' cannot be installed: it carries the paired customization `
                        + `package${named.length > 1 ? 's' : ''} ${named.map((id) => `'${id}'`).join(', ')} inside a `
                        + 'multi-package artifact. A pair is installed on its own, from its own export, after its base '
                        + '(ADR-0146 D3), so that its items are written into the writable pair. Nothing was installed or '
                        + 'written.',
                    details: { pairs: named },
                },
            }, UNRUNNABLE_REFUSAL_STATUS);
        }
        if (pairBaseId !== null) {
            // [#30884] The pair's branch registers and writes on its own path;
            // the upgrade plan previews a package's own data schema, not a
            // pair's, so a dry run of it is refused rather than run.
            if (dryRun) {
                return c.json({
                    success: false,
                    error: {
                        code: 'INVALID_REQUEST',
                        message: `Package '${manifestId}' is a customization pair over '${pairBaseId}': a dry run previews `
                            + 'a package install or upgrade, not a pair. Omit `dryRun`. Nothing was installed or written.',
                    },
                }, 400);
            }
            return this.installCustomizationPair(c, ctx, {
                manifest,
                manifestId,
                baseId: pairBaseId,
                version,
                versionId: resolvedVersionId,
                userId,
                withheldMaps,
                protocolCheckSkipped,
            });
        }

        // 1f. [ADR-0131 D6] ⭐ A MANAGED INSTALL NEVER TAKES OVER AN UNMANAGED
        //     COPY, on BOTH branches, before any write. A copy keeps the
        //     package's namespace under a writable base of its own, so a
        //     WRITABLE package holding this package's namespace is this
        //     environment's own metadata under the names the package ships.
        //     Registering the package over it would hand the namespace to code:
        //     on the inline branch the registry's namespace gate throws, but the
        //     cloud-fetched branch registers LENIENTLY (the ledger entry is
        //     written with `hotLoaded: false`), and at the next boot the
        //     package's definitions win and the copied, customer-edited items
        //     stop being served. So the door refuses first, naming the base.
        //     ⛔ Only a WRITABLE holder: a namespace held by another code
        //     package is the registry's namespace gate's, which both branches
        //     answer `422` at the register below (#31392).
        const copyBase = this.findEnvironmentBaseHoldingNamespace(ctx, manifest, manifestId);
        if (copyBase) {
            return c.json({
                success: false,
                error: {
                    code: 'RESOURCE_CONFLICT',
                    message: `Package '${manifestId}' cannot be installed managed: its namespace '${copyBase.namespace}' is held by `
                        + `the writable base '${copyBase.base}' — an unmanaged install of this package, or a base authored `
                        + 'in this system — whose items are this system\'s own metadata. A managed '
                        + 'install would hand that namespace to the package and stop serving them. Keep the copy (it follows '
                        + `no upgrade), or uninstall the base '${copyBase.base}' first; its items go with it.`,
                    details: { namespace: copyBase.namespace, base: copyBase.base },
                },
            }, 409);
        }

        // 2. Conflict check — refuse to overwrite user-authored apps
        const conflict = this.findConflict(ctx, manifestId);
        if (conflict === 'user-code') {
            return c.json({
                success: false,
                error: {
                    code: 'MANIFEST_CONFLICT',
                    message: `manifest_id "${manifestId}" is already defined by this runtime's local code. Refusing to overwrite. Uninstall the local definition first.`,
                },
            }, 409);
        }

        // 2·. [M3, contract review 7890281103] ⭐ ONE PACKAGE, ONE INSTALL
        //     UNIT. An artifact that delivers a package another install unit
        //     holds here (another ledger entry, as its own id or a member of
        //     its artifact; local code; an unrecorded install; a ledger file
        //     named after the package that cannot be read) is refused
        //     `409 MANIFEST_CONFLICT` before any write. Two units holding one
        //     id would each keep a body of it, so an upgrade through either
        //     would be compared with a version that may no longer be in force,
        //     and its access upgrade record would land in one unit and be read
        //     from the other.
        const { held: heldElsewhere, ownLeftovers } = this.packagesHeldElsewhere(ctx, manifestId, converted);
        if (heldElsewhere.length > 0) {
            return c.json({
                success: false,
                error: {
                    code: 'MANIFEST_CONFLICT',
                    message: `Package '${manifestId}' cannot be installed: it delivers `
                        + heldElsewhere.map((h) => `'${h.package}', which ${h.heldBy} holds`).join('; ')
                        + `. A package is held by one install at a time. ${heldElsewhereRemedies(heldElsewhere)} `
                        + 'Nothing was installed or written.',
                    details: { manifestId, heldElsewhere },
                },
            }, 409);
        }
        // [M4, contract review 7898641877] An install that re-delivers its own
        // leftovers (packages it registered in this process whose record is
        // gone) replaces bodies in force, so it is an upgrade even when the
        // artifact's own id has no ledger entry and no registry row: the access
        // and schema gates run. With no installed body for the artifact the
        // schema gate answers its `installed_record_missing` finding, whose
        // token admits the re-install, confirmed and recorded.
        const upgrade = conflict === 'marketplace' || ownLeftovers.length > 0;

        // 2a. [#28039] The package's datasources are registered as code and
        //     connected in step 4b′, so a name another holder already owns —
        //     the host's `default`, a datasource created in Setup or another
        //     package's — is refused here, before any write: connecting would
        //     hand the package's objects that holder's pool (the connect is
        //     idempotent on the name), and recording the name as code would
        //     make the holder's own datasource read-only to the admin door.
        //     [#28143] Judged by the runtime's ONE judge, which reads the data
        //     engine as well (a driver the legacy `onEnable` bridge registered
        //     has no metadata item), and a holder that cannot be read refuses
        //     `503`: a check that did not run is never taken for "no holder".
        //     [#34431] The names are every package body's on a composed
        //     bundle, so a `packages` the resolver refuses is answered here
        //     with that refusal, before any write
        //     ({@link declaredRefusalAnswer}), as 2b and 2c″ answer it. An
        //     undeclared throw stays a throw.
        let heldDatasource: Awaited<ReturnType<MarketplaceInstallLocalPlugin['findHeldDatasourceName']>>;
        try {
            heldDatasource = await this.findHeldDatasourceName(ctx, converted, manifestId);
        } catch (err: unknown) {
            const refused = declaredRefusalAnswer(manifestId, err);
            if (!refused) throw err;
            return c.json(refused.body, refused.status);
        }
        if (heldDatasource && 'reading' in heldDatasource) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] install of ${manifestId} refused: whether another holder owns its datasource `
                + `'${heldDatasource.name}' could not be judged — ${heldDatasource.reading} could not be read (${heldDatasource.error})`,
            );
            return c.json({
                success: false,
                error: {
                    code: 'SERVICE_UNAVAILABLE',
                    message: `Package '${manifestId}' cannot be installed now: it declares the datasource '${heldDatasource.name}', `
                        + `and whether another holder already owns that name could not be checked (${heldDatasource.reading} `
                        + 'could not be read). A check that did not run is never taken for "no holder". Nothing was installed '
                        + 'or written. Retry once that store answers.',
                    details: { datasource: heldDatasource.name, reading: heldDatasource.reading },
                },
            }, 503);
        }
        if (heldDatasource) {
            return c.json({
                success: false,
                error: {
                    code: 'RESOURCE_CONFLICT',
                    message: `Package '${manifestId}' cannot be installed: it declares the datasource '${heldDatasource.name}', `
                        + `and ${heldDatasource.holder} already holds that name in this system. Rename the package's datasource, `
                        + 'or remove the one holding the name first.',
                    details: { datasource: heldDatasource.name },
                },
            }, 409);
        }

        // 2a′. [epic cloud#3652 Q3, #30884] ⭐ THE DRY RUN answers here,
        //      after every refusal that says this package cannot install at
        //      all (payload, id, wall, handshake, dependencies, mode, code it
        //      cannot run, namespace, conflict, datasource holder) and before
        //      the first confirmation ceremony (2b) and the first write (3):
        //      the plan is what an installer reads before deciding, so it is
        //      answered whether or not a ceremony would stop the install.
        if (dryRun) return this.answerUpgradeDryRun(c, ctx, { manifest, manifestId, version, upgrade });

        // 2b. [ADR-0120 D5e] `isolated`-posture gate on installation-wide
        //     uniques. Runs BEFORE hot-register and before anything is written
        //     to the ledger: a stopped install must leave the runtime exactly as
        //     it found it, so the installer can rewrite the metadata and retry
        //     without an uninstall in between.
        //
        //     #5426 — `.entry` alone, on purpose. A ledger file that will not
        //     parse is treated here exactly as "no previous attestation", so a
        //     corrupt entry makes the gate ASK AGAIN rather than skip: the
        //     fail-safe direction (worst case, a one-time ceremony is repeated;
        //     the case that must never happen — an installation-wide unique
        //     going unconfirmed because its record was unreadable — cannot).
        //     Conflating the two nulls is the right call at THIS call site; it
        //     is now made here, in the open, instead of by the ledger for
        //     everyone.
        const previousLookup = this.ledger.read(manifestId);
        const previousEntry = previousLookup.entry;
        //
        //     [#34407] The gate reads every package body's objects, so a
        //     `packages` the resolver refuses (ADR-0112 `code` + its declared
        //     4xx status, the refusal the `manifest` service raises on the same
        //     bytes) is answered here, before anything is written — never
        //     thrown out of the door ({@link declaredRefusalAnswer}). An
        //     undeclared throw stays a throw.
        let gate: ReturnType<MarketplaceInstallLocalPlugin['evaluateGlobalUniqueGate']>;
        try {
            gate = this.evaluateGlobalUniqueGate(converted, previousEntry, body, userId);
        } catch (err: unknown) {
            const refused = declaredRefusalAnswer(manifestId, err);
            if (!refused) throw err;
            return c.json(refused.body, refused.status);
        }
        if (gate.blocked) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] install of ${manifestId} stopped by the ADR-0120 D5e posture gate ` +
                `(${gate.pending.length} unconfirmed installation-wide unique(s))`,
            );
            return c.json({
                success: false,
                error: {
                    code: GLOBAL_UNIQUE_CONFIRMATION_REQUIRED,
                    message: buildGlobalUniqueStopMessage(manifestId, gate.pending),
                    // Machine-readable so an AI installer can decide per index
                    // instead of re-parsing the prose it was handed.
                    details: {
                        posture: gate.posture,
                        findings: gate.pending.map((f) => ({
                            id: f.id,
                            object: f.object,
                            kind: f.kind,
                            ...(f.name ? { name: f.name } : {}),
                            columns: f.columns,
                            spelling: f.spelling,
                            describe: describeGlobalUniqueFinding(f),
                        })),
                        confirmWith: {
                            body: { confirmGlobalUniques: gate.pending.map((f) => f.id) },
                            cli: 'os package install … --confirm-global-uniques',
                        },
                    },
                },
            }, 409);
        }

        // ADR-0087 D2 — the fetched bundle is a published artifact, so it was
        // converted forward ONCE, at step 1c-agent-bounds above (`converted`);
        // that body is what the access check compares (2c), what registers
        // (3), what the binder binds (4c) and what the side effects replay (5).

        // 2c. [ADR-0126 §6 wall 3] ⭐ AN UPGRADE NEVER UN-MAKES AN ACCESS
        //     CHOICE UNCONFIRMED. On a re-install over an installed package —
        //     a fresh install has no choice of the customer's to un-make — the
        //     security plugin's check compares the customer's switch-offs,
        //     clones and sharing rule rows against the registry as the incoming
        //     version would leave it, and answers what THIS upgrade would
        //     create. Any finding stops the install `409
        //     ACCESS_UPGRADE_CONFIRMATION_REQUIRED` until the same call carries
        //     the finding set's token; a check that could not read answers 503.
        //     Before any write, after the D5e gate, so a stopped install leaves
        //     the runtime as it found it. Who can reach this step is the door's
        //     admission's: under a wall, the operator alone (the D12 refusal
        //     above); under `single`, a `manage_metadata` holder.
        let accessUpgradeConfirmation: InstalledEntry['accessUpgradeConfirmation'];
        let accessAdjustments: AccessFinding[] | null | undefined;
        let closedSets: InstallClosedSetAdvisory[] = [];
        if (upgrade) {
            // [#42711] The findings are read by the person confirming, so they
            // are said in the language their console asks in; a caller that
            // names none (the CLI) reads English.
            const readerLocale = preferredLocaleFromHeader(c.req?.raw?.headers?.get?.('accept-language'));
            const access = await this.evaluateAccessUpgradeGate(ctx, manifestId, converted, previousEntry, body, userId, readerLocale, admission.context);
            if (access.refusal) return c.json(withClosedSets(access.refusal.body, access.closedSets), access.refusal.status);
            accessUpgradeConfirmation = access.confirmation;
            accessAdjustments = access.adjustments;
            closedSets = access.closedSets ?? [];
        }

        // 2c″. [epic cloud#3652 D3 「写进清单 renamedFrom」, #30885] ⭐ A DECLARED
        //      RENAME CARRIES ITS VALUES, OR IS REFUSED BEFORE ANY WRITE. Each
        //      field this package declares `renamedFrom` on is read against
        //      the physical table by the driver's own rule
        //      ({@link evaluateDeclaredRenames}); a declaration it cannot
        //      honour is refused `422 VALIDATION_ERROR`, naming the field, the
        //      old key and the reason; [#34432] a body the artifact resolver
        //      refuses is answered with that refusal's own status and code, as
        //      at 2b, and only a table that could not be read answers 503.
        //      Asked before 2c′, so a refusal no token
        //      answers is never preceded by a 409 asking for one. The carry
        //      itself runs right before step 3, the last moment the running
        //      version still serves the old key.
        const declaredRenames = await this.evaluateDeclaredRenames(
            ctx,
            manifestId,
            converted,
            upgrade ? this.installedPackageSide(ctx, manifestId, previousLookup) : null,
        );
        if (declaredRenames.refusal) return c.json(declaredRenames.refusal.body, declaredRenames.refusal.status);

        // 2c′. [epic cloud#3652 Q3 「默认拒绝，需显式映射（推荐）」, #30884;
        //      ruling record 6709061297] ⭐ AN UPGRADE NEVER CHANGES A STORED
        //      FIELD SILENTLY. On a managed re-install, the package upgrade
        //      plan of the installed version (its ledger entry) against this
        //      one decides, before any write: a declared rename (`renamedFrom`)
        //      is step 2c″'s, above, and no finding here; an undeclared
        //      suspected rename, a record of the installed version this step
        //      cannot read, or a `needs_confirm`
        //      / `destructive` type change is refused `409
        //      SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the same call
        //      carries the finding set's token. After the access gate (2c),
        //      which answers its own token first; removed fields and seed
        //      changes are the dry run's to report, never refused.
        let schemaUpgradeConfirmation: InstalledEntry['schemaUpgradeConfirmation'];
        if (upgrade) {
            const schema = await this.evaluateSchemaUpgradeGate(ctx, manifestId, converted, previousLookup, body, userId);
            if (schema.refusal) return c.json(withClosedSets(schema.refusal.body, closedSets), schema.refusal.status);
            schemaUpgradeConfirmation = schema.confirmation;
        }

        // 2d. [ADR-0146 D2, #28410] ⭐ THE OVERRIDE WRITE GATE. A managed
        //     install registers the package's items as code, past every publish
        //     door, so the gate those doors ask is asked here, on the converted
        //     body, before any write: only the base's paired `<base>.custom`
        //     declares an override, a dependent's item bearing a name its
        //     closure ships is refused (rename), and a declaration the gate does
        //     not admit is refused — `403 NOT_OVERRIDABLE`, the publish doors'
        //     code and status, one sentence per item in `details`. On a base
        //     (re)install, the names installed dependents already hold that
        //     this version now ships are listed on the answer
        //     (`overrideCollisions`), never refused.
        const overrideGate = await this.evaluateOverrideWriteGate(ctx, manifestId, converted);
        if (overrideGate.refusals.length > 0) return c.json(overrideGateRefusalBody(manifestId, overrideGate.refusals), 403);

        // 2e. [ADR-0146 D10, second rule] ⭐ THE FIELD-PATCH TARGET CHECK,
        //     beside the override gate and before any write: a patch naming a
        //     field its target does not have, or an option value its field does
        //     not have, would change nothing and say nothing. Refused
        //     `VALIDATION_ERROR` with this door's body-refusal status
        //     (`UNRUNNABLE_REFUSAL_STATUS`, 422, as 1c'' answers) on both
        //     branches, every refusal located in `details.refusals`. The target
        //     is the OWNER's declaration (ADR-0141 D2 admitted the base first)
        //     or one this artifact delivers: a patch reaches the owner's own
        //     fields only, so a field another installed extension adds is
        //     refused here as the fold would skip it.
        const patchTargetRefusals = this.fieldPatchTargetRefusalsOf(ctx, converted);
        if (patchTargetRefusals.length > 0) {
            return c.json({
                success: false,
                error: {
                    code: UNRUNNABLE_REFUSAL_CODE,
                    message: fieldPatchTargetRefusalMessage(manifestId, patchTargetRefusals),
                    details: { refusals: patchTargetRefusals },
                },
            }, UNRUNNABLE_REFUSAL_STATUS);
        }

        // 2e'. [ADR-0146 D10, second rule] ⭐ THE DISPLAY-PROPERTY WHITELIST,
        //     beside the target check and before any write: an
        //     `objectExtensions[].fields` entry naming a field the extended
        //     object's owner declares replaces that field whole, so it is
        //     refused when it changes anything outside the whitelist, with the
        //     prescription naming `fieldPatches`. The save doors' judge
        //     (`judgeRedeclaredOwnerFields`), this door's body-refusal envelope
        //     (`VALIDATION_ERROR` / 422), every refusal in `details.refusals`.
        const redeclaredRefusals = this.redeclaredOwnerFieldRefusalsOf(ctx, converted, manifestId);
        if (redeclaredRefusals.length > 0) {
            return c.json({
                success: false,
                error: {
                    code: UNRUNNABLE_REFUSAL_CODE,
                    message: redeclaredOwnerFieldInstallMessage(manifestId, redeclaredRefusals),
                    details: { refusals: redeclaredRefusals },
                },
            }, UNRUNNABLE_REFUSAL_STATUS);
        }

        // 2e''. [#42788] ⭐ AN EXTENSION THAT WOULD STOP PEOPLE FROM SIGNING UP:
        //     a field or unique index on a table the sign-in library writes,
        //     which that library's own writes cannot satisfy. Refused in the
        //     same envelope, before any write; the judge is `os validate`'s.
        const signUpRefusals = this.extensionSignUpRefusalsOf(ctx, converted, manifestId);
        if (signUpRefusals.length > 0) {
            return c.json({
                success: false,
                error: {
                    code: UNRUNNABLE_REFUSAL_CODE,
                    message: extensionSignUpInstallMessage(manifestId, signUpRefusals),
                    details: { refusals: signUpRefusals },
                },
            }, UNRUNNABLE_REFUSAL_STATUS);
        }

        // 2f. [cloud#3652 D3, #30885] Carry each declared rename step 2c″
        //     planned: the old column renamed to the new key, values and all,
        //     one call per table through the driver (one transaction, or one
        //     atomic ALTER on MySQL). A table that fails puts back the tables
        //     already carried, and nothing was installed: the version that
        //     serves finds its columns where it left them. A register that
        //     fails below puts them back too.
        let carried: Awaited<ReturnType<typeof carryInstallDeclaredRenames>> = [];
        const reverseFailed = (t: InstallRenameTable, err: unknown): void => {
            ctx.logger?.error?.(
                `[MarketplaceInstallLocal] could not put back the declared rename(s) carried on ${t.table} for ${manifestId}: `
                + `${t.carries.map((r) => `${r.from} → ${r.to}`).join(', ')} stay carried — ${String((err as Error)?.message ?? err)}`,
            );
        };
        if (declaredRenames.tables.length > 0) {
            try {
                carried = await carryInstallDeclaredRenames(declaredRenames.tables, reverseFailed);
            } catch (err: any) {
                const refusals = Array.isArray(err?.refusals) ? err.refusals as Array<Record<string, unknown>> : undefined;
                if (refusals) {
                    return c.json({
                        success: false,
                        error: {
                            code: UNRUNNABLE_REFUSAL_CODE,
                            message: `Upgrading "${manifestId}" is refused: ${String(err.message)}`,
                            details: { manifestId, refusals },
                        },
                    }, UNRUNNABLE_REFUSAL_STATUS);
                }
                return c.json({
                    success: false,
                    error: {
                        code: 'INTERNAL_ERROR',
                        message: `Installing "${manifestId}" failed while carrying its declared rename(s): `
                            + `${String(err?.message ?? err)}. Each table's carry is all or none, and the tables already `
                            + 'carried were put back: nothing was installed, and the installed version serves as before.',
                    },
                }, 500);
            }
        }
        const renamesCarried = carried.flatMap(({ table, carries }) =>
            carries.map((r) => ({ object: table.object, table: r.table, from: r.from, to: r.to })));
        for (const r of renamesCarried) {
            ctx.logger?.info?.(
                `[MarketplaceInstallLocal] ${manifestId}: carried the declared rename ${r.object}.${r.from} → ${r.object}.${r.to} `
                + `(table ${r.table}): the values now serve '${r.to}'`,
            );
        }

        // 2g. [#35390, #32527 ruling 6816429574 letter A] Capture the stored
        //     computed fields of every object this version contributes to,
        //     BEFORE the register makes it live, so step 4d can fill what it
        //     changed ({@link fillInstallStoredExpressions}). Reads only the
        //     definitions the registry serves now; no row.
        let storedExpressionEngine: unknown;
        try { storedExpressionEngine = ctx.getService('objectql'); } catch { /* no data engine: nothing to fill */ }
        const storedExpressionCaptures = captureInstallStoredExpressions(storedExpressionEngine, converted);

        // 2h. [#44414] Which flows answer at their bare address before the register.
        const endedFlowAddresses = captureInstallFlowAddresses(ctx, c, manifestId);

        this.installProgress.mark(c, 'register');
        // 3. Hot-register FIRST so a malformed inline manifest fails the
        //    install loudly rather than persisting a broken record that
        //    would also fail on every subsequent rehydrate.
        //
        //    [#22695] What this step did is RECORDED here and carried to the
        //    answer: `hotLoadError` stays `undefined` exactly when the
        //    register resolved, and the answer's `hotLoaded` is derived from
        //    it — never a literal. Before this, `hotLoaded: true` was written
        //    unconditionally, so the lenient path below answered that the
        //    running kernel held a package it did not, and the console read
        //    that answer as "the app should now appear".
        let hotLoadError: string | undefined;
        try {
            const manifestService = ctx.getService('manifest') as any;
            // Awaited: register also bridges the manifest's objects into the
            // metadata service — a caller that reads metadata right after a
            // 200 (AI describe_object, Studio object list) must see them.
            // [#23972] The registry row records where this package came
            // from: the marketplace (`source: 'marketplace'`) — for every
            // member of a `packages[]` bundle too, whatever its entry states
            // ([#28534], {@link asMarketplaceRegistration}).
            await manifestService.register(asMarketplaceRegistration(converted), { source: 'marketplace' });
            this.noteRegisteredBy(manifestId, converted);
        } catch (err: any) {
            const registerError = String(err?.message ?? err);
            // For offline file imports we treat a register failure as a hard
            // failure (don't persist). Cloud installs historically tolerated
            // this (the on-disk record survives a restart), so that path stays
            // lenient for a fault — never for a refusal (#31478, below).
            // [#30885] Whatever the branch, the version that still serves is
            // the installed one: the columns step 2f carried go back to it.
            await reverseInstallDeclaredRenames(carried, reverseFailed);
            renamesCarried.length = 0;
            if (inlineManifest) {
                return c.json({
                    success: false,
                    error: { code: 'PLUGIN_REGISTER_FAILED', message: `Failed to register imported manifest: ${registerError}` },
                }, 422);
            }
            // [#25366, #31296, #31392, #31478] …EXCEPT a refusal: a register
            // failure that declares a 4xx status of its own is the engine's
            // verdict on this body against this environment (see
            // {@link isDeclaredRegisterRefusal}), and no restart heals it, so
            // the lenient answer ("loads at the next restart") would be false.
            // Measured on a real restart (#25366, #31478): the rehydrate logs
            // the same refusal and the package is not loaded at all — its
            // earlier version neither, since the ledger entry that named it
            // was overwritten.
            // The engine refused before any of its own writes stood, and
            // nothing of this door's is written yet, so the cloud branch
            // refuses exactly as the inline branch does — `422
            // PLUGIN_REGISTER_FAILED` with the engine's sentence — and the
            // installer corrects the body or the environment and retries.
            if (isDeclaredRegisterRefusal(err)) {
                return c.json({
                    success: false,
                    error: { code: 'PLUGIN_REGISTER_FAILED', message: `Package '${manifestId}' cannot be installed: ${registerError}` },
                }, 422);
            }
            // [#22695, #31478] The lenient path is what remains: a register
            // failure that declares no 4xx — an undeclared throw or a declared
            // 5xx, the runtime's own fault rather than a verdict on the
            // package — is ledgered and loads at the next restart, and the
            // caller is TOLD: the answer carries `hotLoaded: false` and this
            // message, so a reader can say "installed, loads at the next
            // restart" instead of a false success.
            hotLoadError = registerError;
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] hot-register failed for ${manifestId} (will load on next restart): ${registerError}`);
        }

        // [#43415] Which addresses the version just registered opens to callers
        //     who are not signed in. A version the kernel could not load opens
        //     none until the restart, which records them.
        const openAddresses = await openAddressesAtInstall(
            ctx, manifestId, hotLoadError === undefined ? installedUnitPackageIds(manifestId, manifest) : [], previousEntry,
        );

        // 4. Persist on disk
        const entry: InstalledEntry = {
            packageId,
            versionId: resolvedVersionId,
            manifestId,
            version,
            manifest,
            installedAt: new Date().toISOString(),
            installedBy: userId,
            withSampleData: false,
            // [ADR-0120 D5e] Carry the attestation across the reinstall so the
            // ceremony is not re-run for constraints already answered for, and
            // fold in whatever this install confirmed.
            ...(gate.attestation ? { globalUniqueAttestation: gate.attestation } : {}),
            // [ADR-0126 §6 wall 3] The confirmation step 2c admitted, recorded.
            ...(accessUpgradeConfirmation ? { accessUpgradeConfirmation } : {}),
            // [#30884] The confirmation step 2c′ admitted, recorded.
            ...(schemaUpgradeConfirmation ? { schemaUpgradeConfirmation } : {}),
            // [ADR-0168 D2, ruling 7877990623 (S32)] The sets this upgrade added
            // to an adjusted position, as step 2c listed them: the boot report
            // replays them until the next install replaces this entry.
            ...vendorAddedSetsOf(accessAdjustments, manifestId),
            // [ADR-0168 D2] And the adjustments it left as they were, for Setup's upgrade notices.
            ...unchangedAdjustmentsOf(accessAdjustments, manifestId, previousEntry),
            ...openAddresses.record,
        };
        try {
            await this.saveEntry(entry);
        } catch (err: any) {
            return c.json({
                success: false,
                error: { code: 'MARKETPLACE_STORAGE_FAILED', message: `Failed to persist manifest: ${err?.message ?? err}` },
            }, 500);
        }

        this.installProgress.mark(c, 'migrate');
        // 4b. Sync schemas to physical tables — registerApp only adds the
        //     object definitions to the in-memory registry; the driver
        //     must be asked to materialize tables/columns before any seed
        //     insert (or user write) succeeds.
        //     [#35390] A failed sync is recorded for step 4d, which then
        //     fills nothing and says so on the answer.
        let storageSyncFailed: string | undefined;
        try {
            const ql: any = ctx.getService('objectql');
            if (ql && typeof ql.syncSchemas === 'function') {
                await ql.syncSchemas();
                ctx.logger?.info?.(`[MarketplaceInstallLocal] syncSchemas() ran after registering ${manifestId}`);
            }
        } catch (err: any) {
            storageSyncFailed = String(err?.message ?? err);
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] syncSchemas failed for ${manifestId}: ${err?.message ?? err}`);
        }

        // 4b″. [#33724] The NOT NULL relax this package's own declarations
        //     owe (`storage: { notNull: false }` in words), after the additive
        //     sync above: a package object is sealed, so no publish of it can
        //     ask, and this install is the deliberate act (ADR-0113 D5). Only
        //     when the running kernel serves the new version — on the lenient
        //     path nothing of it is registered, and the restart's rehydrate is
        //     a boot, which never relaxes a column.
        if (hotLoadError === undefined) {
            await this.relaxDeclaredNotNull(ctx, manifestId, converted);
        }

        // 4b′. [#28039] Register, record and connect the package's declared
        //     datasources through the runtime's ONE path — the call
        //     `AppPlugin.start` makes for a boot artifact — after the schema
        //     sync, where the boot connects them too. Only for a package the
        //     running kernel holds: on the lenient path nothing of it is
        //     registered until the restart's rehydrate, which connects them.
        const datasources = hotLoadError === undefined
            ? await this.connectDeclaredDatasources(ctx, converted, manifestId, version)
            : undefined;

        // 4c. [#21321] Bind the package's script-action bodies and body hooks
        //     through the runtime's ONE binder — the call `AppPlugin.start`
        //     makes for a boot artifact. A reinstall replaces the previous
        //     version's set rather than adding to it.
        await this.bindArtifactHandlers(ctx, converted, manifestId);

        // 4d. [#35390, #32527 ruling 6816429574 letter A] Fill the existing
        //     rows of each stored computed field this version made live —
        //     added, its expression changed, or turned from a formula — once,
        //     every row, every organization, under `preserveAudit`, reported
        //     per field on the answer's `advisories`. After the schema sync
        //     (the column exists), the datasources (the rows can be read) and
        //     the handler bind (each write is one of this version's), and
        //     BEFORE the seed: a freshly created table holds no row and the
        //     answer stays clean, and seeded rows are computed by their own
        //     writes. What is filled is what the registry SERVES now that the
        //     capture did not: on the lenient path a register that threw
        //     after serving part of the version fills that part, and one that
        //     served none of it fills nothing. Never fails the install.
        const storedExpressionAdvisories = await fillInstallStoredExpressions(storedExpressionCaptures, {
            storageSyncFailed,
            logger: ctx.logger,
        });

        // 5. Replicate the AppPlugin start-time side-effects that the
        //    `manifest` service does NOT do on its own:
        //      • load translation bundles into the i18n service
        //      • stash seed datasets on the kernel + run them now so the
        //        installed app has demo data on first paint.
        // [#39798 D1] Asked only on a FIRST install (no ledger entry before
        // this one, and none unreadable): over an installed package the rows in
        // scope are its own current samples, which an upgrade replays as always.
        const holdOnEarlierRows = earlierSampleData === 'ask' && !previousEntry && !previousLookup.failure;
        this.installProgress.mark(c, 'seed');
        const seededSummary = await this.applySideEffects(ctx, converted, {
            seedNow: true,
            c,
            userId,
            ...(holdOnEarlierRows ? { holdOnEarlierRows } : {}),
            // [#47863] A purge from before the record kept one: this entry's
            // flag is the one trace of it, and the new entry replaces it.
            ...(previousEntry?.sampleDataPurged === true && !previousEntry.samplePurgeRecorded ? { purgedBefore: true } : {}),
        });
        const heldOver = seededSummary.seeded.earlierSampleData;
        if (heldOver) {
            entry.withSampleData = false;
            // The ledger records what was found, not what a purge would delete.
            entry.sampleDataNotLoaded = { reason: 'earlier-sample-data', count: earlierRowsHere(heldOver), locales: heldOver.locales };
            try {
                await this.saveEntry(entry);
            } catch { /* non-fatal — the answer carries the count either way */ }
        }
        // `skipped` counts too: an all-skip run means the rows are ALREADY in
        // the database (e.g. a reinstall/upgrade over live sample data) — the
        // install carries sample data either way. Leaving the flag false here
        // is what made older ledgers claim "no sample data" over a seeded DB.
        // [#34405] A row the landed-key record keeps out (a person deleted it)
        // is in `skipped` too, and is not there: it is taken off again. The
        // listing reads the rows, not this flag.
        // [#48121] So is a row held back because the samples were purged.
        // [#48059] So are the rows that are no sample data.
        const keptOut = (seededSummary.seeded.objects ?? []).reduce((sum, tally) => sum + (tally.sample === false ? 0 : tally.withdrawn + tally.heldBack), 0);
        const needed = neededRowsOf(seededSummary.seeded.objects);
        const seededRows = (seededSummary.seeded.inserted ?? 0) + (seededSummary.seeded.updated ?? 0) + (seededSummary.seeded.skipped ?? 0) - keptOut
            - needed.inserted - needed.updated - needed.skipped;
        if (seededSummary.seeded.mode === 'inline' && seededRows > 0) {
            entry.withSampleData = true;
            entry.sampleDataPurged = false;
            try {
                await this.saveEntry(entry);
            } catch { /* non-fatal — entry already on disk */ }
        } else if (previousEntry?.sampleDataPurged === true) {
            // [#47863] Still purged: the next boot offers no load of it either.
            // Recorded by this install at the latest ({@link applySideEffects}),
            // where there is one organization.
            entry.sampleDataPurged = true;
            if (previousEntry.samplePurgeRecorded || seededSummary.seeded.mode === 'inline') entry.samplePurgeRecorded = true;
            try {
                await this.saveEntry(entry);
            } catch { /* non-fatal — entry already on disk */ }
        }

        this.installProgress.mark(c, 'finish');
        // 6. [#21322] Re-run the boot's `kernel:ready` sweeps for a package that
        //    arrived after them — LAST, after the seed, because that is where
        //    the boot runs them: a record-change flow bound before the seed
        //    would fire on every seeded row, which no boot does.
        await this.announceHotInstall(ctx, manifestId);

        // 7. [#27237] Which connector credentials the package names, and which
        //    are not set yet — after the re-sync above, so the listing reads
        //    what the reconcile it triggered saw.
        const described = await this.describeInstalledCredentialRefs(ctx, converted);
        const credentialRefs = described?.entries;
        const unsetRefs = (credentialRefs ?? []).filter((r) => r.status !== 'set').map((r) => r.ref);
        // The door is named only when it can store one of them: a listing that
        // says none is writable (a walled posture) gets the other places.
        const door = described?.writable === undefined || unsetRefs.some((r) => described.writable!.has(r));
        if (withheldMaps.length > 0) ctx.logger?.warn?.(withheldMapsLogLine(manifestId, 'managed', withheldMaps));

        // 7b. [ADR-0078 · ADR-0164 D4] The delivered agents nothing here runs.
        logClosedSets(ctx, manifestId, closedSets);
        const advisories = [
            ...closedSets,
            ...storedExpressionAdvisories,
            // A hot load that failed synced no schema: nothing was built, so there is nothing to name.
            ...(hotLoadError === undefined ? await uniqueRuleAdvisories(ctx, manifestId, bodyDeclarations(converted)) : []),
            ...await this.warnAgentsWithoutAiService(ctx, manifestId, converted),
            ...await this.missingCapabilityWarnings(ctx, manifestId, converted),
            ...this.heldReadWarnings(ctx, manifestId, converted),
            ...endedFlowAddresses(),
        ];

        // 8. [ADR-0090 D5] The package's `isDefault` permission sets still
        //    waiting for an acceptance — LAST, once everything above has made
        //    the version live, so the reconcile the listing runs reads what
        //    the security catalog serves now.
        const pendingSuggestions = await this.describePendingSuggestions(ctx, manifestId, manifest, converted);

        return c.json({
            success: true,
            data: {
                manifestId,
                version,
                versionId: resolvedVersionId,
                installedAt: entry.installedAt,
                // [#22695] Whether step 3's register resolved — `false` only on
                // the lenient path, where the package is in the ledger and the
                // running kernel does not hold it until the next restart.
                hotLoaded: hotLoadError === undefined,
                // The register error's message, beside `hotLoaded: false` and
                // ONLY there: omitted, not nulled, on a hot-loaded install, so
                // the success answer's key set is unchanged.
                ...(hotLoadError !== undefined ? { hotLoadError } : {}),
                // [#27237] Omitted, not emptied, for a package whose connectors
                // name no credential, so that answer's key set is unchanged.
                ...(credentialRefs !== undefined ? { credentialRefs } : {}),
                // [#28039] Each declared datasource's connect verdict — `connected`,
                // or the connection service's named non-`ok` status (a credential
                // it cannot resolve is `failed-credentials`). Omitted for a package
                // that declares none, so that answer's key set is unchanged.
                ...(datasources !== undefined ? { datasources } : {}),
                ...(unsetRefs.length > 0 ? { credentialNote: installedCredentialNote(unsetRefs, { door }) } : {}),
                // [#28640 ruling ③A] Each connector map the package export
                // withheld whole, so it arrived absent. Omitted when there are
                // none, so that answer's key set is unchanged.
                ...(withheldMaps.length > 0 ? { withheldMaps } : {}),
                // [#30326] The handshake admitted the package without checking
                // it (no `engines.protocol`, or a range it cannot read): the
                // installer is told, not only the server log. Omitted when the
                // range was checked, so that answer's key set is unchanged.
                ...(protocolCheckSkipped !== undefined ? { protocolCheckSkipped } : {}),
                upgradedFrom: upgrade ? 'previous-marketplace-version' : null,
                // [ADR-0146 D2, #28410] Names installed dependents already held,
                // undeclared, that this version now ships (step 2d). Omitted when
                // there are none, so that answer's key set is unchanged.
                ...(overrideGate.collisions.length > 0 ? { overrideCollisions: overrideGate.collisions } : {}),
                // [cloud#3652 D3, #30885] Each declared rename step 2f carried:
                // the object, its table, the old key and the new. Omitted when
                // none was, so that answer's key set is unchanged.
                ...(renamesCarried.length > 0 ? { renamesCarried } : {}),
                // [ADR-0168 D2, D4] The customer's access adjustments this
                // upgrade met (step 2c), the fail-open classes first; `null`
                // when they could not be read. Omitted when there are none,
                // so that answer's key set is unchanged.
                ...(accessAdjustments !== undefined ? { accessAdjustments } : {}),
                // [#35390] Each stored computed field whose existing rows step
                // 4d filled, or did not finish filling — the metadata doors'
                // `advisories`, same rule ids and element shape — and one more
                // when the package's agents will not run here (step 7b), and one
                // per unique rule the stored rows keep out of force. First,
                // each permission set this upgrade leaves granting nothing
                // (step 2c, `closedSetAdvisories`).
                // Omitted when there is none, so that answer's key set is
                // unchanged.
                ...(advisories.length > 0 ? { advisories } : {}),
                // [ADR-0090 D5] Each `isDefault` set of this package the
                // `everyone` position waits on: pending, never accepted by the
                // install, with where it is accepted. Omitted when there is
                // none, so that answer's key set is unchanged.
                ...(pendingSuggestions.length > 0 ? { pendingSuggestions } : {}),
                // [#43415] Each address the package opens to callers who are not
                // signed in; over an installed version, `new` marks the added
                // ones; `null` when they could not be read. Omitted when there
                // is none, so that answer's key set is unchanged.
                ...openAddresses.answer,
                translationsLoaded: seededSummary.translationsLoaded,
                seeded: seededSummary.seeded,
                // #6721: the RESOLVED ledger directory on THIS host — the same
                // value the GET listing serves (`handleList`), from the same
                // field. It is here because the installer is remote: `os package
                // install` never touches this machine's disk, so without it the
                // CLI can only describe the directory by literal, and that
                // literal is wrong the moment a host configures `storageDir`.
                // Keep the two endpoints reading `this.storageDir` — a second
                // derivation is how they diverged in the first place.
                storageDir: this.storageDir,
                // [#22695] The note makes the same claim `hotLoaded` does, so it
                // follows the same record: it never says "now available" over a
                // kernel that does not hold the package.
                // [ADR-0090 D5] …and it does not say "available" to everyone
                // while the `everyone` position still waits on a suggestion.
                note: hotLoadError === undefined
                    ? (pendingSuggestions.length > 0
                        ? 'App is now available in this runtime to the members who hold one of its permission sets. '
                            + 'Every other signed-in member is refused until a pending suggestion is accepted '
                            + '(`pendingSuggestions` names each and where to accept it). Refresh the console to see the app in '
                            + 'the app switcher.'
                        : 'App is now available in this runtime. Refresh the console to see it in the app switcher.')
                    : 'App installed and cached on this runtime, but the running kernel could not load it '
                        + '(`hotLoadError` says why). The runtime registers it again at its next restart.',
            },
        }, 200);
    };

    /**
     * `GET /…/installed` — the console's "Installed Apps" list.
     *
     * #5413: the WIRE SHAPE is deliberately unchanged. A corrupt ledger entry
     * is reported to the operator's log, not to the HTTP client — putting it in
     * the response body is a separate decision about this endpoint's schema and
     * is explicitly NOT made here. What the fix removes is the case where a
     * short list was served with `success: true` and nobody, anywhere, could
     * have known.
     *
     * ## [commit 01074e551] Authenticated floor + field narrowing — the posture, ruled
     *
     * #8976 gated the four MUTATING doors and left this read as the only
     * anonymous door on the surface: `handleList` opened on `this.readAll()`,
     * resolved no identity at all, and served the whole ledger with `200` to
     * anyone who could reach the port — including `installedBy` (a platform
     * user id, enumerated across every install) and `storageDir` (an absolute
     * filesystem path on the host). Maintainer ruling 2026-08-16, Option 3:
     *
     *   caller                                items  total  installedBy  storageDir
     *   anonymous                              ——     ——        ——           ——      → 401
     *   authenticated, no `manage_metadata`    ✔      ✔         ✘            ✘       → 200
     *   authenticated, `manage_metadata`       ✔      ✔         ✔            ✔       → 200
     *
     * **Why a floor and not the write doors' 403.** The console's Setup →
     * "Installed Apps" page is a real, signed-in consumer that ships to
     * non-operator users; demanding `manage_metadata` for the whole read would
     * have withdrawn a shipped page rather than closed a hole. What is genuinely
     * operator-grade is not "which packages are installed" — it is **who
     * installed them and where they live on this host**, so those two fields,
     * and only those two, follow the capability the write doors demand.
     *
     * **Omitted, not nulled.** A narrowed caller's entry simply has no
     * `installedBy` key. `null` would be a claim about the ledger (installed by
     * nobody) instead of a fact about the caller, and the console already
     * renders that line conditionally.
     *
     * ⛔ The mount stays unconditional — cloud#1287 moved it out of the
     * `marketplaceUrl` ternary precisely so air-gapped boxes stop 404ing. The
     * answer to an unauthorized read is a refusal, never an absent route.
     *
     * Identity comes from {@link resolveInstallPrincipal} — the SAME resolver
     * the four mutating doors use, not a second session read. Two auth
     * mechanisms in one file is how the next gap gets created, and this file has
     * already produced one.
     *
     * ## [#21775] `withSampleData` is the caller's own scope, read from its rows
     *
     * Each entry's `withSampleData` answers "does MY scope hold this package's
     * sample data?" — derived per request by {@link sampleDataInScope}, never
     * read from the ledger's install-wide record of the same name.
     *
     * ## [#21822] An entry the rehydrate refused is listed, marked not loaded
     *
     * The `kernel:ready` rehydrate keeps an entry whose declared protocol range
     * excludes this runtime in the ledger, and loads none of it. The listing
     * served it like any installed package, so the console's Installed Apps
     * said "installed" while only a boot log line said otherwise. It is listed
     * still — DELETE and a compatible re-install act on it, and omitting it
     * would leave the operator nothing to uninstall from — with a marker:
     *
     *   { …, "installedAt": "…", "notLoaded": { "code": "OS_PROTOCOL_INCOMPATIBLE", "requiredRange": "^16" } }
     *
     * read from what the rehydrate recorded ({@link refusedAtRehydrate}).
     * [#31566] An entry whose register the engine refused at the rehydrate (an
     * earlier build ledgered it) is marked the same way, with that refusal's
     * code and sentence ({@link NotLoadedMarker}):
     *
     *   { …, "notLoaded": { "code": "INVALID_METADATA", "message": "Page \"…\" of package \"…\": …" } }
     *
     * `notLoaded` stands in place of `withSampleData`: none of the package's
     * objects are registered, so no seed row is read for it and the listing
     * makes no claim about its rows — omitted, not `false`, for the reason
     * `installedBy` is omitted above. A loaded entry is served exactly as before,
     * with no `notLoaded` key. The marker is served to every authenticated
     * caller: it says what the runtime holds, not who installed it or where.
     */
    private handleList = async (c: any, ctx: PluginContext): Promise<Response> => {
        // Before the ledger is touched, exactly as the mutating doors refuse
        // before any work: a refused caller must not be able to learn what is
        // installed from timing or from a downstream storage error.
        const principal = await this.resolveInstallPrincipal(c, ctx);
        if (!principal) return this.refuseUnauthenticated(c);
        const held = refuseHeldSession(c, principal);
        if (held) return held;
        const operator = principal.systemPermissions.includes(INSTALL_LOCAL_CAPABILITY);

        const { entries, skipped } = this.readAll();
        this.warnSkippedLedgerEntries(ctx, skipped, 'it is MISSING from the installed-apps list served to the console');
        const notLoaded = new Map<string, NotLoadedMarker>();
        for (const e of entries) {
            const marker = this.notLoadedMarker(e);
            if (marker) notLoaded.set(e.manifestId, marker);
        }
        const loaded = entries.filter((e) => !notLoaded.has(e.manifestId));
        const withSampleData = await this.sampleDataInScope(c, ctx, loaded);
        const openAddresses = await listOpenAddresses(ctx, loaded.map((entry) => (
            { entry, unit: installedUnitPackageIds(entry.manifestId, entry.manifest) }
        )));
        return c.json({
            success: true,
            data: {
                items: entries.map(e => {
                    const marker = notLoaded.get(e.manifestId);
                    const platformUnmet = marker ? undefined : platformUnmetOf(checkPlatformRelease(e.manifest));
                    return {
                        packageId: e.packageId,
                        versionId: e.versionId,
                        manifestId: e.manifestId,
                        version: e.version,
                        installedAt: e.installedAt,
                        ...(marker ? { notLoaded: marker } : { withSampleData: withSampleData.has(e.manifestId) }),
                        // [#39798] Sample data deliberately not loaded (a boot
                        // restore, or an install that found earlier rows and
                        // asked): Setup says so and offers the load. Only while
                        // the caller's scope holds none of the package's rows.
                        ...(!marker && e.sampleDataNotLoaded && !withSampleData.has(e.manifestId)
                            ? { sampleDataNotLoaded: e.sampleDataNotLoaded }
                            : {}),
                        // [#47767] The app runs here, and declares a release this
                        // one is not: the values its page words it from. Omitted
                        // otherwise, so that entry's key set is unchanged.
                        ...(platformUnmet ? { platformUnmet } : {}),
                        ...(operator ? { installedBy: e.installedBy } : {}),
                        // [#43415] The addresses the package opens now to callers
                        // who are not signed in, to every caller like the marker:
                        // `/openapi.json` lists the same ones. `null`: they could
                        // not be read, now or at the install.
                        ...(openAddresses.has(e.manifestId) ? { openAddresses: openAddresses.get(e.manifestId) } : {}),
                    };
                }),
                total: entries.length,
                ...(operator ? { storageDir: this.storageDir } : {}),
            },
        }, 200);
    };

    /**
     * [#21822] The not-loaded marker for a listed ledger entry, or `undefined`
     * for one this boot loaded. Marked only when the rehydrate refused THIS
     * entry: same manifest id, same `installedAt` (see {@link refusedAtRehydrate}).
     */
    private notLoadedMarker = (entry: InstalledEntry): NotLoadedMarker | undefined => {
        const refused = this.refusedAtRehydrate.get(entry.manifestId);
        if (!refused || refused.installedAt !== entry.installedAt) return undefined;
        return { ...refused.marker };
    };

    /**
     * [#21775] The listed entries whose sample data is in the CALLER'S scope —
     * the set the listing answers each entry's `withSampleData` from.
     *
     * ## The rows are the authority, not the ledger
     *
     * The ledger's `withSampleData` / `sampleDataPurged` are install-time
     * records: one value per install, flipped by whichever organization seeded
     * or purged last. Under an organization wall sample data is per
     * organization — the install, the reseed and the purge each act in the
     * caller's active organization, and the per-organization replay seeds every
     * new one — so the listing that read the record told organization B "no
     * sample data" after a purge in organization A, while B held every one of
     * its seed rows. The ledger shape stays as it is; the listing stops reading
     * it.
     *
     * ## Present = at least one seed row, identified the purge's way
     *
     * An entry is in the set when {@link matchSeedRows} — the purge's own
     * identification (each dataset's `externalId`), read-only — finds at least
     * ONE of the package's seed rows in scope. Not "all", and not a count: the
     * console reads the flag to enable its purge item and to word its reseed
     * item ("Add sample data" / "Reseed again"), and the purge has work to do
     * exactly when one seed row is there. A seed record the purge could not
     * identify either (no key value, a key two rows carry) is not evidence of
     * presence; the purge reports those when it runs.
     *
     * ## Scope — the purge's
     *
     * Under a wall, the caller's active organization, from the same
     * `organizationWallActive` + `resolveActiveOrgId` pair the purge scopes
     * with. Without a wall the deployment is one logical tenant and the match is
     * table-wide, as the purge's is, so the derived answer is the one the
     * ledger records after an install that seeded, a purge and a reseed. Where
     * a door's write did not land whole — a purge the engine refused for some
     * rows, rows deleted by hand — the rows answer and the record does not.
     *
     * A walled session with NO active organization reads nothing: every entry
     * answers `false`, HTTP 200, and no row is read (ADR-0123 D2 — a
     * tenant-scoped read resolves to nothing, not an error). The doors that
     * would act on that answer, reseed and purge, refuse the same session with
     * D2's write refusal.
     *
     * ## When the rows cannot be read
     *
     * No metadata service, a dependency graph that does not build, an object
     * whose rows the engine will not return: the entry answers `false`, and why
     * is logged at `warn` — once per entry per request, the way this door
     * reports a corrupt ledger entry — to the operator, with the wire shape
     * unchanged.
     */
    private sampleDataInScope = async (c: any, ctx: PluginContext, entries: InstalledEntry[]): Promise<Set<string>> => {
        const present = new Set<string>();
        // [#34336] A ledger body whose `packages` the resolver refuses answers
        // `false` with the reason at `warn`, as every other unread entry does —
        // never a refusal of the whole listing.
        const unreadBodies: Array<{ manifestId: string; why: string }> = [];
        const seeded = entries
            .map((entry) => {
                try {
                    // [#41203] Converted as the reseed converts it: the ledger
                    // keeps the body as installed (ADR-0087 D2).
                    return { entry, datasets: seedDatasetsOf(this.convertPackageBodyForward(ctx, entry.manifest)) };
                } catch (err: any) {
                    unreadBodies.push({ manifestId: entry.manifestId, why: `its seed datasets could not be read: ${err?.message ?? err}` });
                    return { entry, datasets: [] as PurgeSeedDataset[] };
                }
            })
            .filter(({ datasets }) => hasSampleData(datasets));
        for (const { manifestId, why } of unreadBodies) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: the installed-apps listing could not read this package's `
                + `seed rows (${why}), so it answers withSampleData: false for it`,
            );
        }
        if (seeded.length === 0) return present;

        let organizationId: string | undefined;
        if (organizationWallActive(ctx)) {
            const resolved = await this.resolveActiveOrgId(c, ctx);
            // [ADR-0123 D2] No organization, so no organization's rows to read.
            if (!resolved) return present;
            organizationId = resolved;
        }

        const unread = (manifestId: string, why: string): void => {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: the installed-apps listing could not read this package's `
                + `seed rows (${why}), so it answers withSampleData: false for it`,
            );
        };
        let ql: IObjectQLEngine | undefined;
        let metadata: IMetadataService | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }
        try { metadata = ctx.getService<IMetadataService>('metadata'); } catch { /* no metadata service */ }
        if (!ql || !metadata) {
            for (const { entry } of seeded) {
                unread(entry.manifestId, 'the data engine (objectql) or the metadata service is not available on this runtime');
            }
            return present;
        }

        for (const { entry, datasets } of seeded) {
            try {
                // The graph the purge reads its order and its reference keys
                // from: the loader's own, over the package's seeded objects.
                const { SeedLoaderService } = await import('@objectstack/runtime');
                const loader = new (SeedLoaderService as any)(ql, metadata, ctx.logger);
                const graph = await loader.buildDependencyGraph([...new Set(datasets.map((d) => String(d.object)))]);
                const failedReads: string[] = [];
                const match = await matchSeedRows({
                    engine: ql,
                    datasets,
                    graph,
                    organizationId,
                    firstOnly: true,
                    report: (problem) => {
                        if (problem.kind === 'read') failedReads.push(`${problem.object}: ${problem.detail}`);
                    },
                });
                if (match.rows.length + match.unclear.length > 0) present.add(entry.manifestId);
                else if (failedReads.length > 0) unread(entry.manifestId, failedReads.join('; '));
            } catch (err: any) {
                unread(entry.manifestId, String(err?.message ?? err));
            }
        }
        return present;
    };

    private handleUninstall = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Uninstalling a package');
        if (!admission.ok) return admission.response;
        // [cloud#3814 R6] Declared replicas over the Redis driver: this door
        // would withdraw the package from one replica only. Refused before
        // the ledger is read.
        {
            const refused = refuseMultiReplicaPackageChange(c, ctx, 'Uninstalling');
            if (refused) return refused;
        }
        const manifestId = String(c.req.param?.('manifestId') ?? c.req.params?.manifestId ?? '').trim();
        if (!manifestId) {
            return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: 'manifestId path param required.' } }, 400);
        }
        if (!this.ledger.has(manifestId)) {
            return c.json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `No marketplace install for ${manifestId}.` } }, 404);
        }
        // [ADR-0131 D12 items 7–8] Under a wall, uninstalling a package is the
        // operator's: it removes the package's metadata from every
        // organization. Asked before the ledger is touched.
        {
            const walled = this.refuseWalledCatalogPackage(c, ctx, 'Uninstalling', manifestId, admission);
            if (walled) return walled;
        }
        // [#31283] THE UNINSTALL VERB'S PRE-UNINSTALL GUARDS, ASKED BEFORE
        // ANYTHING MOVES. This door cannot delegate to `deletePackage` (it
        // answers `success: false` for a package with no stored rows, and
        // drops the tables of the objects it removes), so it asks the verb's
        // guards through the protocol's one runner of them
        // (`runUninstallGuards`) — the runtime's dependent-rule refusal (#31232:
        // an active validation rule of another enabled package reads a field
        // this package adds through `objectExtensions`) among them — and holds
        // no copy of any verdict. A refusal is the request's, spelled as the
        // guard spelled it (`code`, `status`, `message`), with nothing moved.
        //
        // [ADR-0130 D4] The install entry of a composed artifact installed
        // every package body the artifact carries, so its uninstall is that
        // same unit: each member is asked and, below, withdrawn. A
        // single-package entry is its own id alone, as before.
        const unit = installedUnitPackageIds(manifestId, this.ledger.read(manifestId).entry?.manifest);
        for (const memberId of unit) {
            const refused = await this.askUninstallGuards(c, ctx, memberId, unit, admission.userId);
            if (refused) return refused;
        }
        // [#28511, ADR-0146 D3] THE REGISTRY'S UNINSTALL REFUSAL, ASKED BEFORE
        // THE LEDGER WRITE. The withdrawal below asks the registry to
        // uninstall the package, and the registry refuses a base whose paired
        // customization package (`<base>.custom`) it holds, or a package
        // owning an object another package extends (ADR-0029). Met only
        // there, that refusal came after the ledger entry was gone: the door
        // answered 200 with a failed `registry.uninstallPackage` outcome, the
        // base stayed registered until the restart, and the restart then
        // dropped it from under its pair. So the same question is asked here,
        // of the same registry and the same id the withdrawal uninstalls,
        // through `assertPackageUninstallable` — the ONE predicate
        // `uninstallPackage` itself asks, which mutates nothing — and its
        // refusal is the request's: its own `409 RESOURCE_CONFLICT` and its
        // sentence, with nothing moved (the ledger entry, the registration and
        // the pair stay as they were).
        //
        // ⛔ A refusal check ahead of the ledger write, not a reversal of
        // #21576's ledger-then-withdraw order: an uninstall the registry would
        // let go still removes the ledger entry first. No `objectql` registry,
        // or one that does not carry the method (an engine double), is not
        // asked, and the door behaves as before: anything the withdrawal then
        // meets is reported on `cleanups`. A throw that is not the coded
        // refusal is left to the withdrawal the same way, never answered as a
        // conflict it is not.
        //
        // [ADR-0130 D4] Asked of every member of the unit, with the whole unit
        // still registered: a refusal caused only by other members of the
        // same install (a module extending the app's objects) orders the
        // withdrawal — those members go first — instead of refusing it; a
        // cause outside the unit refuses it as before ({@link planUnitWithdrawal}).
        let withdrawalOrder = unit;
        {
            let registry: { assertPackageUninstallable?(id: string): void } | undefined;
            try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as typeof registry; } catch { /* no data engine — nothing registered */ }
            if (typeof registry?.assertPackageUninstallable === 'function') {
                const ask = registry.assertPackageUninstallable.bind(registry);
                const planned = planUnitWithdrawal(unit, (memberId) => {
                    try {
                        ask(memberId);
                        return undefined;
                    } catch (err: any) {
                        return err?.code === 'RESOURCE_CONFLICT' && err?.status === 409
                            ? { message: String(err.message), extenders: err.extenders, customizationPackageId: err.customizationPackageId }
                            : undefined;
                    }
                });
                if ('refusal' in planned) {
                    return c.json({
                        success: false,
                        error: { code: 'RESOURCE_CONFLICT', message: planned.refusal },
                    }, 409);
                }
                withdrawalOrder = planned.order;
            }
        }
        // [#31283] The version this uninstall removes, for the package's ledger row.
        const removedVersion = this.ledger.read(manifestId).entry?.version;
        try {
            await this.dropEntry(manifestId);
        } catch (err: any) {
            return c.json({ success: false, error: { code: 'MARKETPLACE_STORAGE_FAILED', message: err?.message ?? String(err) } }, 500);
        }
        // [#21576] Only now — the ledger entry is gone, so the package will not
        // come back at the next restart — withdraw it from the running kernel,
        // and then [#21490] revoke what its metadata granted. Never before: an
        // uninstall whose ledger write failed above leaves the package
        // installed, and it must stay registered and keep its grants.
        //
        // The withdrawal goes FIRST, with no `await` between it and the
        // `dropEntry` that settled, for the same reason `deletePackage` withdraws before it runs
        // the cleanups: from the moment the uninstall is durable, nothing that
        // reads "registered packages" can see this one again. The cleanups
        // await the store row by row; were the package still registered while
        // they ran, another request's hot install announcing
        // `metadata:reloaded` in that window would re-project the very sets
        // they had just selected and removed. The cleanups lose nothing by
        // going second: `deletePackage` already runs every registered cleanup
        // after its withdrawal, and `security.package-permissions` reads no
        // registry: it selects by package id in the store, and by the names
        // handed to it. [ADR-0090 D5] Those names are captured just before the
        // withdrawal releases them — synchronously, so still no `await` before
        // it, at the same point and through the same helper as
        // `deletePackage` — and the cleanup revokes the grants naming them.
        //
        // [#24070] The registry is one of the two places the install put the
        // package's objects: its `manifest.register` also bridged a copy of
        // each into the `metadata` service, which the object reads serve. The
        // copies go right after the registry half and before the cleanups —
        // only once the registry withdrew, so a refused withdrawal leaves the
        // package whole, as loaded as it was.
        //
        // [ADR-0130 D4] Every member of the unit, in the planned order: each
        // one's names captured, then each withdrawn — all synchronously, still
        // no `await` between the ledger removal and the last withdrawal. A
        // member whose withdrawal is refused keeps its own copies and its
        // overrides; the others' go.
        let registry: unknown;
        try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry; } catch { /* no data engine — nothing registered */ }
        const declared = new Map(withdrawalOrder.map((memberId) => [memberId, captureUninstallDeclared(registry, memberId)]));
        const refusedWithdrawals = new Map<string, UninstallCleanupOutcome>();
        for (const memberId of withdrawalOrder) {
            const refused = this.withdrawFromRunningKernel(ctx, memberId);
            if (refused) refusedWithdrawals.set(memberId, refused);
        }
        const withdrawn = withdrawalOrder.filter((memberId) => !refusedWithdrawals.has(memberId));
        const withdrawal = refusedWithdrawals.size > 0;
        // The registry verb reaches no executable handler: the package's
        // script-action handlers, body hooks and functions this door's install
        // bound on the engine ({@link bindArtifactHandlers}) go right after the
        // registry half withdrew, through the binder's own inverse — never on
        // a refused withdrawal, which leaves the package loaded and running.
        // They are bound once for the whole install, under its entry's id.
        if (!withdrawal) await this.unbindArtifactHandlers(ctx, manifestId);
        // [#35375] …and its seed datasets leave the shared `seed-datasets` list
        // the per-organization replay reads, so an organization founded before
        // the next restart replays none of them. The install merged them under
        // its entry's id (a composed artifact's every package body's under that
        // one id, {@link applySideEffects}), so one owner-keyed merge with
        // nothing to put back takes them all off. Never on a refused
        // withdrawal: the package stays loaded until the restart, its datasets
        // with it.
        if (!withdrawal) await this.withdrawSeedDatasets(ctx, manifestId);
        // [#41089] …and its translations leave the i18n slot, under the id the
        // install loaded them under ({@link applySideEffects}), so its labels,
        // help texts and option names stop being served with no restart. Never
        // on a refused withdrawal, for the same reason as the datasets.
        if (!withdrawal) this.withdrawTranslations(ctx, manifestId);
        const copies: UninstallCleanupOutcome[] = [];
        for (const memberId of withdrawn) {
            const kept = await this.withdrawObjectCopies(ctx, memberId);
            if (kept) copies.push(kept);
            // [#24182] …and the copies of OTHER packages' objects that this one's
            // extensions rewrote: the bridge that wrote them restores the owner's
            // definition (`manifest.restoreExtendedObjectCopies`, never rejects).
            let manifestService: { restoreExtendedObjectCopies?(id: string): Promise<void> } | undefined;
            try { manifestService = ctx.getService('manifest') as typeof manifestService; } catch { /* no engine — nothing bridged */ }
            await manifestService?.restoreExtendedObjectCopies?.(memberId);
        }
        const cleanups = [...refusedWithdrawals.values(), ...copies];
        for (const memberId of withdrawalOrder) {
            cleanups.push(...await this.runUninstallCleanups(ctx, memberId, admission.userId, declared.get(memberId)));
        }
        // [#27395] LAST — after the registry withdrawal and the cleanups, never
        // before, for the window described above — announce the withdrawal as
        // `metadata:reloaded`, the re-sync the install's hot load announces, so
        // the consumers that hold what they read from a package re-read it now
        // that it is gone. ⛔ Nothing here withdraws a flow or unbinds a trigger
        // itself: the uninstall drives the one teardown a reload drives. Not
        // when the registry refused: the package is still registered, so a
        // re-sync would only read it back.
        // [ADR-0130 D4] Once, for the install, when any member was withdrawn.
        const resync = withdrawn.length > 0 ? await this.announceUninstall(ctx, manifestId) : undefined;
        if (resync) cleanups.push(resync);
        // [#31283] The package's own `package_uninstall` ledger row (#31186),
        // written once the uninstall is durable — the ledger entry is gone —
        // through the protocol's one writer of it (`recordPackageUninstall`),
        // never on a refusal above. `itemsRemoved` / `itemsFailed` count the
        // stored `sys_metadata` items an uninstall removes: an install-local
        // package is registered from its ledger entry and has none.
        await this.recordUninstall(ctx, manifestId, removedVersion, admission.userId);
        const keptCopies = copies.length > 0;
        const withdrawals = refusedWithdrawals.size + copies.length + (resync ? 1 : 0);
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] uninstalled ${manifestId} (cached manifest removed; `
            + (withdrawalOrder.length > 1 ? `the package bodies it installed: ${withdrawalOrder.join(', ')}; ` : '')
            + (withdrawal && withdrawn.length > 0 ? `withdrawn: ${withdrawn.join(', ')}; ` : '')
            + (withdrawal
                ? 'the running kernel did NOT withdraw it, so it stays loaded until the next restart; '
                : keptCopies || resync
                    ? 'withdrawn from the running kernel\'s registry, but '
                        + [
                            ...(keptCopies ? ['the metadata service kept copies of its objects'] : []),
                            ...(resync ? ['the automation engine can still hold its flows'] : []),
                        ].join(' and ')
                        + ' until the next restart; '
                    : 'withdrawn from the running kernel; ')
            + `${cleanups.length - withdrawals} uninstall cleanup(s) ran)`,
        );
        return c.json({
            success: true,
            data: {
                manifestId,
                cleanups,
                note: withdrawal
                    ? 'Cached manifest removed, and the uninstall cleanups this runtime\'s plugins registered ran — each one\'s outcome is in `cleanups`. The running kernel did not withdraw the package, so it stays loaded until the next restart; that is the `registry.uninstallPackage` entry in `cleanups`.'
                    : keptCopies || resync
                        ? 'Cached manifest removed, the package withdrawn from the running kernel\'s registry, and the uninstall cleanups this runtime\'s plugins registered ran — each one\'s outcome is in `cleanups`.'
                            + (keptCopies
                                ? ' The metadata service kept copies of the package\'s objects, so the object listing and reads keep serving them until the next restart; that is the `metadata.unregister` entry in `cleanups`.'
                                : '')
                            + (resync
                                ? ' The running kernel\'s re-sync did not run, so the automation engine can still hold the package\'s flows — triggerable by name, their triggers armed — until the next restart; that is the `metadata:reloaded` entry in `cleanups`.'
                                : '')
                        : 'Cached manifest removed, the package withdrawn from the running kernel, and the uninstall cleanups this runtime\'s plugins registered ran — each one\'s outcome is in `cleanups`.',
            },
        }, 200);
    };

    /**
     * [#27395] Announce an uninstall this door just completed to the running
     * kernel as `metadata:reloaded` — the re-sync signal
     * {@link announceHotInstall} announces for an install, with the same
     * payload — so every consumer that holds what it read from a package
     * re-reads a kernel that no longer has it:
     *
     *   - `service-automation` re-syncs its flows from the protocol
     *     (`resyncFlowsFromProtocol`) and withdraws each flow it armed that the
     *     protocol's view no longer lists — the uninstalled package's, which
     *     the registry withdrawal took out of that view — and `withdrawFlow`
     *     unbinds each one's record or schedule trigger in the same step.
     *
     * Before this, the door withdrew the package from the registry and the
     * engine never heard of it: `GET /meta/flow/NAME` answered 404 while
     * `GET /automation/NAME` still answered `active`, and the trigger door, a
     * record write or a schedule still ran the uninstalled package's flow
     * until an unrelated reload — a view publish, another package's install —
     * cleared it. ⛔ No engine-side list of the package's flows is kept or
     * withdrawn here: a second teardown is how the two would drift.
     *
     * Never throws: the uninstall has already happened. Two answers:
     *   - `undefined` — announced, and every subscriber returned;
     *   - one failed outcome named {@link KERNEL_RESYNC}, when the context
     *     cannot announce or a subscriber threw. It rides on `cleanups`, the
     *     way a refused registry withdrawal does, and the operator log says
     *     what it costs and the remedy; the cause is logged, never put on the
     *     wire. A FUNCTIONAL degradation, so `warn` — the level the install's
     *     announce failure uses.
     */
    private announceUninstall = async (
        ctx: PluginContext,
        manifestId: string,
    ): Promise<UninstallCleanupOutcome | undefined> => {
        const failed: UninstallCleanupOutcome = {
            name: KERNEL_RESYNC,
            success: false,
            removed: 0,
            error: 'the running kernel did not re-sync — the automation engine can still hold the package\'s flows until the next restart',
        };
        const cost = 'its flows can stay registered in the automation engine — triggerable by name, their record and '
            + 'schedule triggers still armed — until the runtime restarts. The outcome is on the response (`cleanups`). '
            + 'Remedy: restart the runtime — the ledger entry is already gone, so the restart does not bring the package back.';
        if (typeof ctx.trigger !== 'function') {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but this kernel context cannot announce `
                + `metadata:reloaded — ${cost}`,
            );
            return failed;
        }
        try {
            await ctx.trigger('metadata:reloaded', { changed: [`app/${manifestId}`] });
            return undefined;
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but the metadata:reloaded re-sync FAILED `
                + `(${err?.message ?? err}) — ${cost}`,
            );
            return failed;
        }
    };

    /**
     * [#21576] Withdraw a package this door just removed from its ledger from
     * the running kernel — through `SchemaRegistry.uninstallPackage`, the ONE
     * verb the protocol's own uninstall (`deletePackage`) withdraws a package
     * with, on the same registry: the `objectql` engine's, which is the engine
     * the protocol is assembled over and the registry this door's install
     * registers into (the `manifest` service's `registerApp`).
     *
     * Before this, the door left the package registered until the next
     * restart, and every reader of "registered packages" kept answering as if
     * it were installed. One of them re-created a ghost grant: another
     * package's hot install announces `metadata:reloaded`, `plugin-security`
     * re-runs its declared-permission seeding over every registered package,
     * and the uninstalled package's permission set came back as a fresh
     * `managed_by: package` row that outlived the restart as an orphan
     * (ADR-0090: "No ghost grants"). Withdrawing the registration — not
     * teaching that one reader to skip it — makes every such reader right.
     *
     * What the verb withdraws, all of it re-added by a later install of the
     * same id (`registerApp`): the package's object contributions (so its
     * objects answer 404 at once instead of after a restart), its namespace,
     * every metadata item it shipped, its boot disable seed, and its package
     * record. Its tables and rows are untouched. [#24070] The verb reaches the
     * registry only: the copies of the package's objects that the install's
     * register bridged into the `metadata` service are
     * {@link withdrawObjectCopies}'s, which the door runs right after this.
     *
     * Never throws: the uninstall has already happened. Two answers:
     *   - `undefined` — withdrawn, or nothing to withdraw: no `objectql`
     *     engine, or a registry that does not hold the package (a cloud
     *     install whose hot-register failed, a rehydrate that failed);
     *   - one failed outcome named {@link REGISTRY_WITHDRAWAL}, when the
     *     registry refused (ADR-0029: another package extends an object this
     *     one owns) or could not be asked. It rides on `cleanups`, the way a
     *     failed cleanup does, and the operator log says what it costs and
     *     the remedy; the cause is logged, never put on the wire.
     */
    private withdrawFromRunningKernel = (
        ctx: PluginContext,
        manifestId: string,
    ): UninstallCleanupOutcome | undefined => {
        let ql: IObjectQLEngine | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine — nothing registered */ }
        const registry = ql?.registry;
        if (!registry) return undefined;
        try {
            if (registry.getPackage(manifestId) === undefined) return undefined;
            registry.uninstallPackage(manifestId);
            return undefined;
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but the running kernel did not withdraw it `
                + `(${err?.message ?? err}) — it stays registered until the next restart: its objects keep answering, `
                + 'and every reader of the registered packages still counts it, so a later hot install can re-project '
                + 'its permission sets. The outcome is on the response (`cleanups`). Remedy: remove what blocks the '
                + 'withdrawal (the cause in parentheses names it) and restart the runtime — the ledger entry is '
                + 'already gone, so the restart does not bring the package back.',
            );
            return {
                name: REGISTRY_WITHDRAWAL,
                success: false,
                removed: 0,
                error: 'the running kernel did not withdraw the package — it stays loaded until the next restart',
            };
        }
    };

    /**
     * [#24070] Withdraw the copies of an uninstalled package's objects from the
     * `metadata` service — the half of what the install put in the running
     * kernel that {@link withdrawFromRunningKernel}'s registry verb cannot
     * reach. The door runs it right after that verb has withdrawn.
     *
     * The install's `manifest.register` does two things: `registerApp` puts the
     * package in the registry and, on a started kernel, the ObjectQL plugin
     * bridges each of the package's objects into the `metadata` service, as a
     * copy stamped with the package's id (`_packageId`), so every reader of
     * that service sees them. Nothing took those copies out again. The metadata
     * protocol's `GET /meta/object` merges the service's listing into its
     * answer, and `GET /meta/object/NAME` reads the service before the
     * registry, so both kept serving every object of the uninstalled package
     * until a restart — while its data route already answered 404, and its
     * `app` and `permission` items, which nothing copies into the service,
     * were already gone.
     *
     * What is withdrawn is what the bridge itself counts as the package's own
     * copy, the predicate it re-registers by on a hot upgrade: an `object` whose
     * `_packageId` is this package's id. And only under the two conditions the
     * ObjectQL plugin's own copy-follow takes before it removes a copy, because
     * `unregister` also deletes through the service's writable `datasource:`
     * loaders: the registry no longer serves the name, and the removal is
     * silent to the service's watchers (`notify: false`), as the bridge's
     * register was. A same-name copy the package never bridged — an authored
     * one, or another package's — is not this uninstall's, and stays.
     *
     * Never throws: the uninstall has already happened. Two answers:
     *   - `undefined` — every such copy withdrawn, or nothing to withdraw: no
     *     `metadata` service, no `objectql` registry (so nothing was bridged),
     *     or no copy stamped with the package's id;
     *   - one failed outcome named {@link OBJECT_COPY_WITHDRAWAL}, when the
     *     service could not be listed or refused to remove a copy; `removed`
     *     counts the copies that did go. It rides on `cleanups`, the way a
     *     refused registry withdrawal does, and the operator log names the
     *     objects kept, what it costs and the remedy; the cause is logged,
     *     never put on the wire.
     */
    private withdrawObjectCopies = async (
        ctx: PluginContext,
        manifestId: string,
    ): Promise<UninstallCleanupOutcome | undefined> => {
        let metadata: IMetadataService | undefined;
        let registry: IObjectQLEngine['registry'] | undefined;
        try { metadata = ctx.getService<IMetadataService>('metadata'); } catch { /* no metadata service — nothing bridged */ }
        try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry; } catch { /* no data engine — nothing bridged */ }
        if (!metadata || !registry) return undefined;

        let removed = 0;
        const kept: string[] = [];
        let cause: unknown;
        try {
            for (const copy of await metadata.list('object')) {
                const name = (copy as { name?: unknown } | null)?.name;
                if (typeof name !== 'string' || (copy as { _packageId?: unknown })._packageId !== manifestId) continue;
                if (registry.getObject(name) !== undefined) continue;
                try {
                    await metadata.unregister('object', name, { notify: false });
                    removed++;
                } catch (err) {
                    kept.push(name);
                    cause ??= err;
                }
            }
        } catch (err) {
            cause = err;
        }
        if (cause === undefined) return undefined;

        const what = kept.length > 0
            ? `kept its copies of object(s) ${kept.map((n) => `'${n}'`).join(', ')}`
            : 'could not be listed, so its copies of the package\'s objects were not withdrawn';
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] uninstalled ${manifestId} and withdrew it from the registry, but the metadata `
            + `service ${what} (${(cause as { message?: unknown })?.message ?? cause}) — GET /api/v1/meta/object and `
            + 'GET /api/v1/meta/object/NAME keep serving them until the next restart, while their data route already '
            + 'answers 404. The outcome is on the response (`cleanups`). Remedy: restart the runtime — the ledger entry '
            + 'is already gone, so the restart does not bring the package back.',
        );
        return {
            name: OBJECT_COPY_WITHDRAWAL,
            success: false,
            removed,
            error: 'the metadata service kept copies of the package\'s objects — the object reads serve them until the next restart',
        };
    };

    /**
     * [#31283] Ask the uninstall verb's pre-uninstall guards about `manifestId`
     * through the protocol's one runner of them (`runUninstallGuards`), and
     * answer the first refusal as this request's: `{ success: false, error:
     * { code, message } }` under the guard's `status`. `undefined` when no
     * guard refuses.
     *
     * No `protocol` service, or a protocol from a build without the runner,
     * holds no guard this door can ask, and the door behaves as before — the
     * capability question {@link runUninstallCleanups} asks of its runner. A
     * throw that is not a coded client refusal is the guard's failure to
     * judge: it propagates, as it does out of `deletePackage`, and the
     * uninstall does not proceed.
     */
    private askUninstallGuards = async (
        c: any,
        ctx: PluginContext,
        manifestId: string,
        leaving: readonly string[],
        actor: string,
    ): Promise<Response | undefined> => {
        let protocol: UninstallCleanupRunner | undefined;
        try { protocol = ctx.getService<UninstallCleanupRunner>('protocol'); } catch { /* no protocol service */ }
        if (typeof protocol?.runUninstallGuards !== 'function') return undefined;
        try {
            await protocol.runUninstallGuards({ packageId: manifestId, leaving, ...(actor ? { actor } : {}) });
            return undefined;
        } catch (err: any) {
            const status = err?.status;
            if (typeof err?.code === 'string' && typeof status === 'number' && ((status >= 400 && status < 500) || err.code === 'SERVICE_UNAVAILABLE')) {
                return c.json({ success: false, error: { code: err.code, message: String(err.message) } }, status);
            }
            throw err;
        }
    };

    /**
     * [#31283] Write the package's `package_uninstall` ledger row through the
     * protocol's one writer of it (`recordPackageUninstall`). No `protocol`
     * service, or a protocol from a build without the writer, has no row to
     * write; the writer itself never throws.
     */
    private recordUninstall = async (
        ctx: PluginContext,
        manifestId: string,
        version: string | undefined,
        actor: string,
    ): Promise<void> => {
        let protocol: UninstallCleanupRunner | undefined;
        try { protocol = ctx.getService<UninstallCleanupRunner>('protocol'); } catch { /* no protocol service */ }
        if (typeof protocol?.recordPackageUninstall !== 'function') return;
        await protocol.recordPackageUninstall({
            packageId: manifestId,
            ...(version ? { version } : {}),
            ...(actor ? { actor } : {}),
            itemsRemoved: 0,
            itemsFailed: 0,
        });
    };

    /**
     * [#21490] Run the protocol's registered uninstall cleanups for a package
     * this door just removed from its ledger — ADR-0086 D3's data-plane
     * revocation, which ADR-0090 states as "(removing its sets by `packageId`,
     * ADR-0086 D3) revokes it everywhere at once. No ghost grants."
     *
     * Before this, the door removed the ledger entry and nothing else: the
     * package's object answered 404 after a restart, while its `managed_by:
     * package` `sys_permission_set` row — and every grant of it — survived.
     * `plugin-security` registers exactly that revocation
     * (`security.package-permissions`); only the protocol's own uninstall ran it.
     *
     * ⛔ No second revocation path lives here. The cleanups are whatever domain
     * plugins registered with the protocol, run by the protocol's own runner —
     * this door knows no table, and a cleanup registered tomorrow fires here
     * with no edit to this file.
     *
     * The request:
     *   - `packageId` is the MANIFEST id, never the ledger's `packageId`. The
     *     registry, and so every row a domain plugin stamped for the package,
     *     knows the package by `manifest.id`; the ledger's `packageId` is the
     *     marketplace catalog's id on a cloud install and can differ from it.
     *   - no `organizationId`: an install-local package is installed for the
     *     whole runtime (the ledger is per runtime, and the rehydrate registers
     *     it for every tenant), so its revocation is too.
     *   - `actor` is the operator the admission resolved.
     *
     * What comes back is reported, never swallowed — on the response, as the
     * protocol's own uninstall reports it (`cleanups`). Never throws: the
     * uninstall has already happened, so a cleanup that could not run is an
     * outcome, not a failed request. Three answers:
     *   - no `protocol` service — no cleanup registry exists, so none is
     *     registered and none is owed: `[]`;
     *   - a protocol without the runner, or a runner that throws — one failed
     *     outcome named {@link UNINSTALL_CLEANUP_RUNNER}, so the caller can
     *     tell "nothing to revoke" from "the revocation never ran";
     *   - otherwise the runner's outcomes, verbatim.
     */
    private runUninstallCleanups = async (
        ctx: PluginContext,
        manifestId: string,
        actor: string,
        declared?: UninstallDeclared,
    ): Promise<UninstallCleanupOutcome[]> => {
        let protocol: UninstallCleanupRunner | undefined;
        try { protocol = ctx.getService<UninstallCleanupRunner>('protocol'); } catch { /* no protocol service */ }
        if (!protocol) return [];

        const notRun = (error: string): UninstallCleanupOutcome[] => [
            { name: UNINSTALL_CLEANUP_RUNNER, success: false, removed: 0, error },
        ];
        let outcomes: UninstallCleanupOutcome[];
        if (typeof protocol.runUninstallCleanups !== 'function') {
            outcomes = notRun(
                'this runtime\'s protocol cannot run uninstall cleanups — upgrade @objectstack/metadata-protocol '
                + 'alongside @objectstack/cloud-connection',
            );
        } else {
            try {
                outcomes = await protocol.runUninstallCleanups({ packageId: manifestId, actor, ...(declared ? { declared } : {}) });
            } catch (err: any) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] the uninstall cleanups of ${manifestId} could not be run: ${err?.message ?? err}`);
                outcomes = notRun('the uninstall cleanups could not be run');
            }
        }

        const failed = outcomes.filter((o) => o.success !== true);
        if (failed.length > 0) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but ${failed.length} uninstall cleanup(s) did not `
                + `complete (${failed.map((o) => o.name).join(', ')}) — what they revoke, such as the package's `
                + 'permission sets and their grants, SURVIVES the uninstall. Each outcome is on the response '
                + '(`cleanups`). Remedy: once the cause is fixed, install the package again and uninstall it again — '
                + 'the cleanups re-select by package id, so a second pass removes whatever the first could not.',
            );
        }
        return outcomes;
    };

    /**
     * [ADR-0126 §6 wall 3] Step 2c of {@link handleInstall}: ask the security
     * plugin's access upgrade check what replacing the installed package with
     * `converted` would un-make, and decide.
     *
     * - **No check service** (no security plugin composed): the re-install is
     *   not checked against the access choices it could un-make. The upgrade
     *   proceeds, and one `warn` line says no check ran.
     * - **Stopped** (a store the comparison reads did not answer, or the check
     *   threw): `503 SERVICE_UNAVAILABLE`, nothing written. A comparison that
     *   did not run is never taken for "no finding".
     * - **Clean**: the upgrade proceeds unchanged.
     * - **Findings**: `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`, naming each,
     *   unless `body.confirmAccessUpgrade` is the finding set's token. A token
     *   is the confirmation of the findings it names: one that no longer
     *   matches (the findings changed since it was issued) is refused again
     *   with the fresh set, and a bare `true` confirms nothing.
     *
     * [ADR-0168 D2, D4] Either way the check lists the customer's access
     * adjustments the upgrade meets — every standing one, the fail-open
     * classes first, each with its sentence — as `adjustments` (`null`: they
     * could not be read). The refusal carries them in `details.adjustments`
     * and the install's answer as `accessAdjustments`.
     *
     * [ruling 7882563871, 「全部列出,只确认有变化的」] A fail-open adjustment
     * (`orphan_tightening_lost`, `in_force_wider_than_app`) this upgrade
     * changes against the installed version is also among the findings
     * (`findings.adjustments`, `kind: 'access-adjustment'`): it refuses, and
     * the token covers it, so a token issued before it changed is stale. The
     * refusal names each one, and names the listed fail-open adjustments that
     * are unchanged and so need no acknowledgement. Every other adjustment is
     * listed only.
     *
     * [ADR-0168 D4.7] A permission set this upgrade leaves granting nothing
     * refuses nothing either, and is said: `closedSets`, which the install's
     * answer carries in `advisories`, and an upgrade stopped here or at the
     * schema gate in the refusal ({@link withClosedSets}).
     *
     * [#42711] `readerLocale`, the request's `Accept-Language`, is the language
     * the check says each finding and adjustment in; the token does not depend
     * on it.
     */
    private evaluateAccessUpgradeGate = async (
        ctx: PluginContext,
        manifestId: string,
        converted: unknown,
        previousEntry: InstalledEntry | null | undefined,
        body: any,
        userId: string,
        readerLocale: string | undefined,
        caller: SecurityContext | undefined,
    ): Promise<{
        refusal?: { body: Record<string, unknown>; status: 409 | 503 };
        confirmation?: InstalledEntry['accessUpgradeConfirmation'];
        /** The access adjustments the check listed; absent when no check ran or it lists none. */
        adjustments?: AccessFinding[] | null;
        /** The permission sets this upgrade leaves granting nothing, each a warning; absent when no check ran. */
        closedSets?: InstallClosedSetAdvisory[];
    }> => {
        let checker: AccessUpgradeCheckService | undefined;
        try { checker = ctx.getService<AccessUpgradeCheckService>(ACCESS_UPGRADE_CHECK_SERVICE); } catch { /* not composed */ }
        if (typeof checker?.check !== 'function') {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] upgrade of ${manifestId}: no access upgrade check ran — this composition has no `
                + `'${ACCESS_UPGRADE_CHECK_SERVICE}' service (the security plugin), so this re-install is not checked `
                + 'against the access choices it could un-make. Compose the security plugin to have upgrades checked.',
            );
            return {};
        }
        let answer: AccessUpgradeCheckAnswer;
        try {
            answer = await checker.check({
                packageId: manifestId,
                manifest: converted,
                ...(previousEntry?.manifest ? { previousManifest: this.convertPackageBodyForward(ctx, previousEntry.manifest) } : {}),
                ...(readerLocale !== undefined ? { locale: readerLocale } : {}),
            });
        } catch (err: any) {
            answer = { outcome: 'stopped', reading: 'the access upgrade check', error: String(err?.message ?? err) };
        }
        // An older security plugin sends no `adjustments`: nothing is listed.
        const listed = answer.outcome !== 'stopped' && answer.adjustments !== undefined
            && (answer.adjustments === null || answer.adjustments.length > 0)
            ? { adjustments: answer.adjustments } : {};
        // [ADR-0168 D4.7] The sets this upgrade leaves granting nothing: warned
        // about, never refused on (ruling 7882563871).
        const closedSets = answer.outcome === 'stopped'
            ? [] : await closedSetAdvisories(ctx, manifestId, converted, answer.adjustments, caller);
        const installs = { ...listed, closedSets };
        if (answer.outcome === 'clean') return installs;
        if (answer.outcome === 'stopped') {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] upgrade of ${manifestId} refused: the access upgrade check could not read `
                + `${answer.reading}${answer.error ? ` (${answer.error})` : ''}`,
            );
            return {
                refusal: {
                    status: 503,
                    body: {
                        success: false,
                        error: {
                            code: 'SERVICE_UNAVAILABLE',
                            message: `Upgrading "${manifestId}" is refused: the check that compares this system's access `
                                + `choices with the upgrade could not read ${answer.reading}, and a comparison that did not `
                                + 'run is never taken for "no finding". Nothing was installed or written. Retry once that '
                                + 'store answers.',
                            details: { manifestId, reading: answer.reading, ...(answer.stop ? { stop: answer.stop } : {}) },
                        },
                    },
                },
            };
        }

        const findingSet = answer.findingSet;
        const token = body?.confirmAccessUpgrade;
        if (typeof token === 'string' && token === findingSet) {
            const confirmedAt = new Date().toISOString();
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] upgrade of ${manifestId} confirmed by ${userId} over its access findings `
                + `(${findingSet}); the boot report raises whatever still stands`,
            );
            return { confirmation: { findingSet, confirmedBy: userId, confirmedAt }, ...installs };
        }
        const findings = describeAccessFindings(answer.findings);
        const adjustments = 'adjustments' in listed ? listed.adjustments : undefined;
        const asked = findings.filter((f) => f.kind === 'access-adjustment').length;
        const unchanged = (adjustments ?? []).filter((f) => f?.acknowledgement?.required === false);
        const adjustmentNote = adjustments === null
            ? ' The customer\'s access adjustments this upgrade meets could not be read.'
            : adjustments !== undefined
                ? ` ${adjustments.length} access adjustment(s) made in this system stand beside the upgrade, listed in `
                    + '`details.adjustments` (those that need review first); the upgrade keeps each. '
                    + (asked > 0
                        ? `${asked} of them this upgrade changes compared with the installed version: they are among the `
                            + 'findings above, and this confirmation covers them.'
                        : 'None of them is part of this confirmation.')
                    + (unchanged.length > 0
                        ? ` Unchanged from the installed version, so needing no acknowledgement: `
                            + `${unchanged.map(adjustmentLabel).join('; ')}.`
                        : '')
                : '';
        const stale = token !== undefined
            ? ' The confirmation sent does not confirm these findings: a confirmation is the finding set\'s token from '
                + 'this refusal, it no longer matches once the findings change, and `true` confirms nothing.'
            : '';
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] upgrade of ${manifestId} stopped: ${findings.length} access finding(s) unconfirmed `
            + `(${findingSet})`,
        );
        return {
            closedSets,
            refusal: {
                status: ACCESS_UPGRADE_CONFIRMATION_STATUS,
                body: {
                    success: false,
                    error: {
                        code: ACCESS_UPGRADE_CONFIRMATION_REQUIRED,
                        message: `Upgrading "${manifestId}" would change what access choices made in this system cover — `
                            + `${findings.length} finding(s): ${findings.map((f) => f.describe).join(' ')} `
                            + 'Nothing was installed or written. Review each finding; to upgrade anyway, send the same '
                            + `request with "confirmAccessUpgrade": "${findingSet}".${stale}${adjustmentNote}`,
                        details: {
                            manifestId,
                            findingSet,
                            findings,
                            ...listed,
                            confirmWith: {
                                body: { confirmAccessUpgrade: findingSet },
                                cli: `os package install … --confirm-access-upgrade ${findingSet}`,
                            },
                        },
                    },
                },
            },
        };
    };

    /**
     * [epic cloud#3652 Q3, #30884] The installed version's body, converted
     * forward as the registry reads it: the ledger entry's; for an orphaned
     * install (no ledger file, the registry still serves the package —
     * findConflict step 3) the body the registry serves. `undefined` when
     * neither holds one: a ledger file that will not parse, an entry or a
     * registry row carrying no body.
     */
    private installedPackageSide = (
        ctx: PluginContext,
        manifestId: string,
        previous: ReturnType<LocalManifestSource['read']>,
    ): unknown => {
        const installedBody = previous.entry?.manifest
            ?? (previous.entry === null && previous.failure === undefined ? this.registeredPackageBody(ctx, manifestId) : undefined);
        return installedBody ? this.convertPackageBodyForward(ctx, installedBody) : undefined;
    };

    /**
     * [epic cloud#3652 D3, #30885] Step 2c″ of {@link handleInstall}: the
     * declared renames this install carries, read before any write
     * ({@link planInstallDeclaredRenames}: the driver's rule on the physical
     * table, and the door's own on whose key it is). `installed` is the
     * installed version's body (`null` on a fresh install, `undefined` when
     * none can be read).
     *
     * - **A refusal**: `422 VALIDATION_ERROR` (this door's body refusal),
     *   each in `details.refusals` with its object, field, old key(s) and
     *   reason. No token answers it: the package must change.
     * - **A body the artifact resolver refuses** (a composed artifact whose
     *   `packages` is not a list, or one of whose entries the entry contract
     *   refuses): that refusal's own declared status and code
     *   ({@link declaredRefusalAnswer}, step 2b's reader), before any table is
     *   read. An undeclared throw out of the resolver is rethrown, never
     *   relabelled. [#34583] When the refused body is the installed copy,
     *   the same status and code, with a sentence naming that stored copy
     *   and the way out, never the incoming package.
     * - **A reading that failed** (the table could not be read): `503
     *   SERVICE_UNAVAILABLE`, never taken for "nothing to carry".
     * - Otherwise the tables to carry, which step 2f carries.
     */
    private evaluateDeclaredRenames = async (
        ctx: PluginContext,
        manifestId: string,
        converted: unknown,
        installed: unknown,
    ): Promise<{ refusal?: { body: Record<string, unknown>; status: number }; tables: InstallRenameTable[] }> => {
        // [#34432] The bodies the plan reads, resolved FIRST through the fold
        // the plan reads them by ({@link packageUpgradeSideOf}: the
        // `resolveStackCollection` reads of `objects`, `objectExtensions` and
        // `data`), so a body the resolver refuses is told apart from a table
        // that could not be read: the resolver is deterministic over the same
        // bytes, so the plan below never meets its refusal, and what the plan
        // throws is answered as the table read's. Without this, the
        // resolver's 422 was answered as the 503 below and its author was told
        // to retry once the database answers.
        // [#34583] Each side on its own, the incoming body first
        // ({@link upgradeSideRefusal}).
        const sideRefused = upgradeSideRefusal(manifestId, converted, installed);
        if (sideRefused) return { tables: [], refusal: sideRefused };
        let plan: { tables: InstallRenameTable[]; refusals: InstallRenameRefusal[] };
        try {
            plan = await planDeclaredRenames(ctx, manifestId, converted, installed);
        } catch (err: any) {
            return {
                tables: [],
                refusal: {
                    status: 503,
                    body: {
                        success: false,
                        error: {
                            code: 'SERVICE_UNAVAILABLE',
                            message: `Installing "${manifestId}" is stopped: the tables its declared rename(s) carry could not `
                                + `be read (${String(err?.message ?? err)}), so whether each old column is there to carry `
                                + 'cannot be told. Nothing was installed or written. Retry once the database answers.',
                        },
                    },
                },
            };
        }
        if (plan.refusals.length === 0) return { tables: plan.tables };
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] install of ${manifestId} refused: ${plan.refusals.length} declared rename(s) `
            + `cannot be carried (${plan.refusals.map((r) => `${r.object}.${r.field}: ${r.reason}`).join(', ')})`,
        );
        return {
            tables: [],
            refusal: {
                status: UNRUNNABLE_REFUSAL_STATUS,
                body: {
                    success: false,
                    error: {
                        code: UNRUNNABLE_REFUSAL_CODE,
                        message: `Installing "${manifestId}" is refused: ${plan.refusals.length} declared field rename(s) `
                            + `cannot be carried. ${plan.refusals.map((r) => r.message).join(' ')} Nothing was installed or `
                            + 'written: no column was renamed, added or dropped.',
                        details: { manifestId, refusals: plan.refusals },
                    },
                },
            },
        };
    };


    /**
     * [#33724] Step 4b″ of {@link handleInstall}: relax the NOT NULL columns
     * the installing package's own body declares nullable
     * ({@link relaxInstallDeclaredNotNull}). Reports what it did in the log:
     * each relax applied (the driver's own line), each object whose driver has
     * no relax door, each one the database could not take, and any failure — never the install's answer, which the
     * schema sync above does not fail either.
     */
    private relaxDeclaredNotNull = async (ctx: PluginContext, manifestId: string, converted: unknown): Promise<void> => {
        let engine: InstallRelaxEngine | undefined;
        try { engine = ctx.getService('objectql') as InstallRelaxEngine | undefined; } catch { /* no data engine */ }
        try {
            const report = await relaxInstallDeclaredNotNull({ manifestId, incoming: converted, engine });
            const declared = declaredNullableColumns(converted);
            for (const object of report.unsupported) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] ${manifestId}: ${object} declares \`storage: { notNull: false }\` on `
                    + `${(declared.get(object) ?? []).join(', ')}, and its driver has no NOT NULL relax, so the column stays `
                    + `as the database has it; relax it with "os migrate apply" if it is NOT NULL`,
                );
            }
            for (const d of report.skipped) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] ${manifestId}: ${d.object}.${d.column ?? ''} declares \`storage: { notNull: false }\`, `
                    + `and its column stays NOT NULL: ${d.message ?? 'the database did not apply the relax'}`,
                );
            }
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: relaxing the NOT NULL columns its declaration makes nullable failed, `
                + `so they stay NOT NULL; relax them with "os migrate apply": ${err?.message ?? err}`,
            );
        }
    };

    /**
     * [epic cloud#3652 Q3, #30884] Step 2c′ of {@link handleInstall}: the
     * schema upgrade verdict ({@link schemaUpgradeVerdict}) of the installed
     * version — its ledger entry, converted forward as the registry reads it —
     * against `converted`, and what it decides.
     *
     * - **The installed side** is the ledger entry's body; for an orphaned
     *   install (no ledger file, the registry still serves the package) it is
     *   the body the registry serves ({@link registeredPackageBody}).
     * - **No installed body** (the ledger file would not parse, its entry
     *   carries no body, or neither the ledger nor the registry holds one): no
     *   comparison can run, and one that did not run is never taken for "no
     *   finding" — the 409 below with one finding, `installed_record_unreadable`
     *   (its `file` and `cause`) or `installed_record_missing`. Its token admits
     *   the re-install, which rewrites the record, confirmed and recorded.
     * - **A declared rename** is no finding here: step 2c″
     *   ({@link evaluateDeclaredRenames}), asked first, carries its column or
     *   refuses it (#30885, lifting #30884's interim 501).
     * - **No finding**: the upgrade proceeds unchanged.
     * - **Findings**: `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, naming each,
     *   unless `body.confirmSchemaUpgrade` is the finding set's token. A token
     *   that no longer matches (the findings changed since it was issued) is
     *   refused again with the fresh set, and a bare `true` confirms nothing.
     *
     * Both refusals carry, per finding, the rows the installed column holds
     * when this runtime's `manifest` service answers `planUpgrade` (C3); the
     * verdict itself never reads them.
     */
    private evaluateSchemaUpgradeGate = async (
        ctx: PluginContext,
        manifestId: string,
        converted: unknown,
        previous: ReturnType<LocalManifestSource['read']>,
        body: any,
        userId: string,
    ): Promise<{
        refusal?: { body: Record<string, unknown>; status: 409 };
        confirmation?: InstalledEntry['schemaUpgradeConfirmation'];
    }> => {
        // The installed side: the ledger entry's body; for an orphaned install
        // (no ledger file, the registry still serves the package — findConflict
        // step 3) the body the registry serves. With neither — a ledger file
        // that will not parse, an entry or a registry row carrying no body —
        // the verdict is the one finding that says so, confirmable like any
        // other, never "no finding". [#34583] The fold below meets no resolver
        // refusal: step 2c″, asked first over the same two bodies, answered
        // either side's refusal and returned.
        const installed = this.installedPackageSide(ctx, manifestId, previous);
        const verdict = installed === undefined
            ? ledgerRecordUnavailableVerdict(manifestId, previous.failure)
            : schemaUpgradeVerdict(manifestId, comparePackageVersions(packageUpgradeSideOf(installed), packageUpgradeSideOf(converted)));
        const { findingSet } = verdict;
        if (verdict.findings.length === 0) return {};

        const token = body?.confirmSchemaUpgrade;
        if (typeof token === 'string' && token === findingSet) {
            const confirmedAt = new Date().toISOString();
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] upgrade of ${manifestId} confirmed by ${userId} over its schema findings `
                + `(${findingSet}): ${verdict.findings.length} finding(s) install as the additive schema sync leaves them`,
            );
            return { confirmation: { findingSet, confirmedBy: userId, confirmedAt } };
        }

        const rows = installed === undefined ? undefined : await this.readSchemaUpgradeRows(ctx, manifestId, installed, converted);
        const findings = verdict.findings.map((f) => {
            if (f.kind !== 'type_change' && f.kind !== 'suspected_rename') return f;
            const installedKey = f.kind === 'type_change' ? (f.renamedFrom ?? f.field) : f.field;
            const key = `${f.object}.${installedKey}`;
            if (!rows?.has(key)) return f;
            const held = rows.get(key) ?? null;
            return {
                ...f,
                rows: held,
                ...(held !== null ? { describe: `${f.describe} ${held} row(s) hold a value in ${key}.` } : {}),
            };
        });

        const stale = token !== undefined
            ? ' The confirmation sent does not confirm these findings: a confirmation is the finding set\'s token from '
                + 'this refusal, it no longer matches once the findings change, and `true` confirms nothing.'
            : '';
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] upgrade of ${manifestId} stopped: ${findings.length} schema finding(s) unconfirmed `
            + `(${findingSet})`,
        );
        return {
            refusal: {
                status: SCHEMA_UPGRADE_CONFIRMATION_STATUS,
                body: {
                    success: false,
                    error: {
                        code: SCHEMA_UPGRADE_CONFIRMATION_REQUIRED,
                        message: installed === undefined
                            ? `Upgrading "${manifestId}" is refused: ${findings.map((f) => f.describe).join(' ')} Nothing was `
                                + 'installed or written. To re-install anyway, send the same request with '
                                + `"confirmSchemaUpgrade": "${findingSet}".${stale}`
                            : `Upgrading "${manifestId}" would change stored fields in a way the schema sync does not `
                                + `carry — ${findings.length} finding(s): ${findings.map((f) => f.describe).join(' ')} `
                                + 'Nothing was installed or written. If a field was renamed, declare the old key in the new '
                                + 'field\'s `renamedFrom` and rebuild the package; to upgrade anyway, accepting each finding as '
                                + `listed, send the same request with "confirmSchemaUpgrade": "${findingSet}".${stale}`,
                        details: {
                            manifestId,
                            findingSet,
                            findings,
                            confirmWith: {
                                body: { confirmSchemaUpgrade: findingSet },
                                cli: `os package install … --confirm-upgrade ${findingSet}`,
                            },
                        },
                    },
                },
            },
        };
    };

    /**
     * [epic cloud#3652 Q3, #30884 · ruling record 6709061297, C3] The rows the
     * installed columns a schema refusal names hold, by `object.field` (the
     * INSTALLED key), from the `manifest` service's `planUpgrade` — the dry
     * run's own reading. `undefined` when this runtime answers no
     * `planUpgrade` or the reading threw: a refusal then names its findings
     * without counts, and is the same refusal either way.
     */
    private readSchemaUpgradeRows = async (
        ctx: PluginContext,
        manifestId: string,
        installed: unknown,
        converted: unknown,
    ): Promise<Map<string, number | null> | undefined> => {
        let service: { planUpgrade?: (installed: unknown, incoming: unknown) => Promise<unknown> } | undefined;
        try { service = ctx.getService('manifest') as typeof service; } catch { /* no manifest service */ }
        if (typeof service?.planUpgrade !== 'function') return undefined;
        try {
            const reading = await service.planUpgrade(installed, converted) as {
                environment?: { columns?: Array<{ object: string; field: string; rows: number | null }> };
            };
            const out = new Map<string, number | null>();
            for (const column of reading?.environment?.columns ?? []) out.set(`${column.object}.${column.field}`, column.rows);
            return out;
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] upgrade of ${manifestId}: the rows behind its schema findings could not be read `
                + `(${String(err?.message ?? err)}); the refusal names its findings without row counts`,
            );
            return undefined;
        }
    };

    /**
     * [ADR-0120 D5e] Decide whether this install must stop for the
     * `isolated`-posture confirmation, and what attestation the ledger entry
     * should carry afterwards.
     *
     * The three outcomes, in the order they are checked:
     *
     * 1. **Not `isolated`** — no findings are decision points at all. Under
     *    `single` there is one customer; under `group` the installation IS the
     *    customer company, which is exactly what `'global'` means there. The
     *    previous attestation (if any) is carried through untouched rather than
     *    dropped: a posture may flip back, and a confirmation already given is
     *    still a fact about the posture it was given under.
     * 2. **Every finding already answered for** — proceed silently. This is the
     *    "之后不复问" half of the decision, and it is why the record lives in the
     *    durable ledger rather than in memory.
     * 3. **Something unanswered** — stop, unless THIS request confirms it.
     *
     * Whatever this returns as `attestation` is written into the install
     * manifest in ADR-0104 attestation style — the fact affirmed, by whom, when,
     * and under which posture — so the ceremony is evidence, not a dismissed
     * prompt.
     *
     * `confirmGlobalUniques` accepts either `true` (confirm everything the gate
     * lists, the shape a CLI `--confirm-global-uniques` produces) or an explicit
     * array of finding ids. The array form is the per-index ceremony the ADR
     * asks for: confirming two of three constraints still stops on the third,
     * so an installer cannot blanket-approve a list it did not read by echoing
     * back one id.
     */
    private evaluateGlobalUniqueGate = (
        manifest: any,
        previous: InstalledEntry | null,
        body: any,
        installerId: string | null,
    ): {
        blocked: boolean;
        posture: string;
        pending: GlobalUniqueFinding[];
        attestation?: InstalledEntry['globalUniqueAttestation'];
    } => {
        const posture = resolveTenancyPosture();
        const carried = previous?.globalUniqueAttestation;
        if (!postureGatesGlobalUniques(posture)) {
            return { blocked: false, posture, pending: [], ...(carried ? { attestation: carried } : {}) };
        }

        // [#34407, ADR-0130 D4] The objects of every package this artifact
        // delivers, through the one reader of a package-owned collection: the
        // top-level `objects` when the body carries them (a flat bundle, or a
        // composed artifact's flattened union — read once), otherwise every
        // package body's, in package order. A composed bundle carries no
        // top-level `objects`, so the top-level read listed nothing and its
        // installation-wide uniques installed unasked. The resolver's refusal
        // of a malformed `packages` propagates to the caller, which answers it.
        const findings = collectGlobalUniques(resolveStackCollection(manifest, 'objects'));
        const pending = unconfirmedGlobalUniques(findings, carried, posture);
        if (pending.length === 0) {
            return { blocked: false, posture, pending: [], ...(carried ? { attestation: carried } : {}) };
        }

        const raw = body?.confirmGlobalUniques;
        const confirmedIds =
            raw === true
                ? pending.map((f) => f.id)
                : Array.isArray(raw)
                  ? pending.filter((f) => raw.includes(f.id)).map((f) => f.id)
                  : [];
        const stillPending = pending.filter((f) => !confirmedIds.includes(f.id));
        if (stillPending.length > 0) {
            return { blocked: true, posture, pending: stillPending };
        }

        return {
            blocked: false,
            posture,
            pending: [],
            attestation: recordGlobalUniqueAttestation(carried, confirmedIds, posture, installerId),
        };
    };

    /**
     * [ADR-0131 D6] Judge the requested install mode against the package and
     * the deployment — step 1e of {@link handleInstall}. `null` admits it;
     * otherwise the refusal to answer with, before anything is written.
     *
     * 1. The package's `installModes`, parsed through its declaration by
     *    reference: a value the declaration refuses answers
     *    `PLUGIN_MANIFEST_INVALID` with the declaration's own sentence, at the
     *    status this door gives an invalid manifest (400 inline, 502 for a
     *    cloud snapshot) — the id gate's split.
     * 2. The requested mode must be one the package permits
     *    ({@link resolveInstallModes}; absent means `['managed']`):
     *    `INSTALL_MODE_NOT_PERMITTED` / 422, naming the permitted modes.
     * 3. `unmanaged` on a deployment whose REQUESTED tenancy posture walls
     *    organizations: the import verb's own refusal
     *    (`UNMANAGED_INSTALL_WALLED_POSTURE` / 409), from the same function.
     */
    private judgeInstallMode = (
        manifest: Record<string, any>,
        manifestId: string,
        installMode: InstallMode,
        invalidManifestStatus: 400 | 502,
    ): { status: number; error: { code: string; message: string; details?: Record<string, unknown> } } | null => {
        const declared = ManifestSchema.shape.installModes.safeParse(declaredPackageManifest(manifest).installModes);
        if (!declared.success) {
            const [issue] = declared.error.issues;
            return {
                status: invalidManifestStatus,
                error: {
                    code: 'PLUGIN_MANIFEST_INVALID',
                    message: `Package '${manifestId}' declares an invalid \`installModes\`: ${issue?.message ?? 'refused by its declaration'}`
                        + `${issue && issue.path.length > 0 ? ` (at \`installModes.${issue.path.join('.')}\`)` : ''}.`,
                },
            };
        }
        const permitted = resolveInstallModes({ installModes: declared.data });
        if (!permitted.includes(installMode)) {
            const others = permitted.map((m) => `'${m}'`).join(' or ');
            return {
                status: INSTALL_MODE_NOT_PERMITTED_STATUS,
                error: {
                    code: INSTALL_MODE_NOT_PERMITTED_CODE,
                    message: `Package '${manifestId}' cannot be installed ${installMode}: it permits only ${others} `
                        + `(its manifest's \`installModes\`${declared.data === undefined ? ', absent, which means [\'managed\']' : ''}). `
                        + `Install it ${permitted.length === 1 ? permitted[0] : `with \`installMode\` ${others}`} instead.`,
                    details: { installMode, permitted: [...permitted] },
                },
            };
        }
        if (installMode === 'unmanaged') {
            const walled = unmanagedInstallPostureRefusal(manifestId) as (Error & { code?: string; status?: number; details?: Record<string, unknown> }) | null;
            if (walled) {
                return {
                    status: walled.status ?? 409,
                    error: {
                        code: String(walled.code),
                        message: walled.message,
                        ...(walled.details ? { details: walled.details } : {}),
                    },
                };
            }
        }
        return null;
    };

    /**
     * [ADR-0146 D10, second rule] Step 2e of {@link handleInstall}: every
     * `objectExtensions[].fieldPatches` entry the converted body carries —
     * each `packages[]` entry's, or the body's own — judged against its target
     * by `@objectstack/metadata-core`'s `fieldPatchTargetRefusals`. A target
     * this artifact delivers is read off its body; any other is the owner's
     * declaration the registry holds (`getObjectOwner`, keyed by the object
     * name, which is the registry key), never the resolved object: that one
     * carries every installed extension's fields, and a patch reaches the
     * owner's own fields only (ADR-0146 D10). The stored declaration carries
     * the platform columns the registry injects at registration (`created_at`
     * and the rest), so a patch of one is admitted here, as the fold applies
     * it, while `os validate` (the authored declaration) refuses it. A target
     * neither knows is not judged here: the extension then registers against
     * an owner that is not loaded, which the registry already reports.
     */
    private fieldPatchTargetRefusalsOf = (ctx: PluginContext, converted: Record<string, any>): FieldPatchTargetRefusal[] => {
        const multi = Array.isArray(converted.packages);
        const bodies: Array<{ body: Record<string, any>; prefix: string }> = multi
            ? converted.packages.flatMap((entry: unknown, index: number) =>
                isPlainObject(entry) && isPlainObject(entry.manifest)
                    ? [{ body: entry.manifest as Record<string, any>, prefix: `packages[${index}].manifest.` }]
                    : [])
            : [{ body: flattenPackageBody(converted), prefix: '' }];
        if (!bodies.some(({ body }) => Array.isArray(body.objectExtensions))) return [];
        const delivered = new Map<string, unknown>();
        for (const { body } of bodies) {
            const objects = body.objects;
            const list = Array.isArray(objects) ? objects : isPlainObject(objects) ? Object.entries(objects).map(([name, o]) => (isPlainObject(o) ? { name, ...o } : o)) : [];
            for (const object of list) if (isPlainObject(object) && typeof object.name === 'string') delivered.set(object.name, object);
        }
        let registry: { getObjectOwner?(fqn: string): { definition?: unknown } | undefined } | undefined;
        try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as typeof registry; } catch { /* no data engine — only delivered targets are known */ }
        const getTarget = (name: string): unknown => delivered.get(name) ?? registry?.getObjectOwner?.(name)?.definition;
        return bodies.flatMap(({ body, prefix }) => fieldPatchTargetRefusals(body.objectExtensions, getTarget, prefix));
    };

    /**
     * [ADR-0146 D10, second rule] Step 2e' of {@link handleInstall}: every
     * `objectExtensions[].fields` entry the converted body carries — each
     * `packages[]` entry's under its own id, or the body's own under
     * `manifestId` — judged by `@objectstack/metadata-protocol`'s
     * `judgeRedeclaredOwnerFields` against the extended object's owner: a
     * package of this artifact that declares it, otherwise the installed owner
     * the registry holds (`getObjectOwner`: its own declaration and package,
     * never the resolved object, which carries every installed extension's
     * fields). An extension of an object its own package owns, and a target
     * neither knows, are not judged.
     */
    private redeclaredOwnerFieldRefusalsOf = (
        ctx: PluginContext,
        converted: Record<string, any>,
        manifestId: string,
    ): RedeclaredOwnerFieldRefusal[] => this.objectExtensionSubjectsOf(ctx, converted, manifestId).flatMap((subject) => judgeRedeclaredOwnerFields(subject));

    /**
     * [#42788] Step 2e'' of {@link handleInstall}: the same bodies and owners as
     * {@link redeclaredOwnerFieldRefusalsOf}, judged by
     * `@objectstack/metadata-protocol`'s `judgeExtensionSignUp`. Its warnings go
     * to the log, one line each: the install stands, and a hook of the package
     * or this environment's boot decides whether sign-up does.
     */
    private extensionSignUpRefusalsOf = (
        ctx: PluginContext,
        converted: Record<string, any>,
        manifestId: string,
    ): ExtensionSignUpFinding[] => this.objectExtensionSubjectsOf(ctx, converted, manifestId).flatMap((subject) => {
        const { refusals, warnings } = judgeExtensionSignUp({ ...subject, checkValues: validateInsertValues, checkRules: evaluateValidationRules });
        for (const warning of warnings) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${manifestId}: ${warning.path}: ${warning.message}`);
        }
        return refusals;
    });

    /** What an `objectExtensions` judge is asked per package body: its id, its extensions and hooks, its path prefix, the owner of an object by name. */
    private objectExtensionSubjectsOf = (
        ctx: PluginContext,
        converted: Record<string, any>,
        manifestId: string,
    ): Array<{
        packageId: string | undefined; objectExtensions: unknown; hooks: unknown; at: string;
        ownerOf: (name: string) => ObjectOwnerDeclaration | undefined;
    }> => {
        const bodies: Array<{ id: string | undefined; body: Record<string, any>; prefix: string }> = Array.isArray(converted.packages)
            ? converted.packages.flatMap((entry: unknown, index: number) => {
                if (!isPlainObject(entry) || !isPlainObject(entry.manifest)) return [];
                const id = manifestIdOf(entry.manifest);
                return [{ id: typeof id === 'string' ? id : undefined, body: entry.manifest as Record<string, any>, prefix: `packages[${index}].manifest.` }];
            })
            : [{ id: manifestId, body: flattenPackageBody(converted), prefix: '' }];
        if (!bodies.some(({ body }) => Array.isArray(body.objectExtensions))) return [];
        const delivered = new Map<string, ObjectOwnerDeclaration>();
        for (const { id, body } of bodies) {
            const objects = body.objects;
            const list = Array.isArray(objects) ? objects : isPlainObject(objects) ? Object.entries(objects).map(([name, o]) => (isPlainObject(o) ? { name, ...o } : o)) : [];
            for (const object of list) {
                if (isPlainObject(object) && typeof object.name === 'string' && !delivered.has(object.name)) {
                    delivered.set(object.name, { packageId: id, definition: object });
                }
            }
        }
        let registry: { getObjectOwner?(fqn: string): { packageId?: string; definition?: unknown } | undefined } | undefined;
        try { registry = ctx.getService<IObjectQLEngine>('objectql')?.registry as typeof registry; } catch { /* no data engine — only delivered owners are known */ }
        const ownerOf = (name: string): ObjectOwnerDeclaration | undefined => {
            const own = delivered.get(name);
            if (own) return own;
            const installed = registry?.getObjectOwner?.(name);
            return installed ? { packageId: installed.packageId, definition: installed.definition } : undefined;
        };
        return bodies.map(({ id, body, prefix }) => ({
            packageId: id, objectExtensions: body.objectExtensions, hooks: body.hooks, ownerOf, at: prefix,
        }));
    };

    /**
     * [ADR-0146 D2, ruling A on #28390; #28410] THE OVERRIDE WRITE GATE at the
     * managed install — the door a package's items enter through as code
     * (`manifest.register`), so the publish doors never see them. The rule is
     * the publish doors' own (`judgeOverrideWrite`), over the walk `os
     * validate` takes (`overrideWriteItemsOf`):
     *
     *  - `refusals` — the incoming package's items the gate refuses: an
     *    undeclared same name a read-only package in its dependency closure
     *    ships, or an `overrides` declaration the gate does not admit (a
     *    dependent declaring, a base outside the closure, an excluded type,
     *    an object, a flow or action while their channel waits). A `.custom`
     *    package's admitted declarations install as at publish.
     *  - `collisions` — on a (re)install of a base, the names an installed
     *    dependent (a package whose closure holds this one) already holds,
     *    undeclared, that this version now ships. Listed on the answer, never
     *    refused (see {@link OverrideUpgradeCollision}).
     *
     * The card placed this gate point at `installPackage`; that door takes a
     * manifest and no items (`PackageInstallManifestSchema`), and the
     * unmanaged install copies through the save door (already gated), so the
     * managed install is where a package's items arrive unjudged.
     *
     * Reads nothing it cannot: with no `objectql` registry or no protocol
     * listing, the gate has no closure to judge and answers empty.
     */
    private evaluateOverrideWriteGate = async (
        ctx: PluginContext,
        manifestId: string,
        converted: Record<string, any>,
    ): Promise<{ refusals: OverrideInstallRefusal[]; collisions: OverrideUpgradeCollision[] }> => {
        const none = { refusals: [], collisions: [] };
        let ql: OverrideGateEngine | undefined;
        let lister: OverrideGateLister | undefined;
        try { ql = ctx.getService<OverrideGateEngine>('objectql'); } catch { return none; }
        try { lister = ctx.getService<OverrideGateLister>('protocol'); } catch { return none; }
        const registry = ql?.registry;
        if (!registry || typeof lister?.getMetaItems !== 'function') return none;
        const getMetaItems = lister.getMetaItems.bind(lister);
        // The packages this install delivers — each `packages[]` entry of a
        // multi-package artifact (ADR-0130 D4), or the body itself — judged
        // each under its own id. A delivered package is in no registry yet: its
        // dependencies and its items are read off the body, and it registers
        // read-only, so it is a base a sibling's closure can hold.
        const delivered = new Map<string, { manifest: unknown; dependencies: string[]; items: OverrideWriteItem[] }>();
        const entries: Record<string, any>[] = Array.isArray(converted.packages)
            ? converted.packages
                .map((entry: unknown) => (isPlainObject(entry) && isPlainObject(entry.manifest) ? entry.manifest : undefined))
                .filter((m: unknown): m is Record<string, any> => m !== undefined)
            : [flattenPackageBody(converted)];
        for (const body of entries) {
            const id = entries.length === 1 && !Array.isArray(converted.packages) ? manifestId : manifestIdOf(body);
            if (typeof id !== 'string' || id === '') continue;
            const manifest = declaredPackageManifest(body);
            delivered.set(id, { manifest, dependencies: dependencyIdsOf(manifest), items: overrideWriteItemsOf(body) });
        }
        // The manifests the pair lookup reads: a delivered package's own,
        // else the installed one — who may declare an override of a base is
        // its App's pair (`pairOf`).
        const installedRegistry = installedManifestsOf(registry);
        const manifestOf: InstalledManifestLookup = (id) => {
            const local = delivered.get(id)?.manifest;
            return isPlainObject(local) ? local : installedRegistry(id);
        };
        const dependenciesOf = (id: string): string[] => delivered.get(id)?.dependencies
            ?? dependencyIdsOf((registry.getPackage?.(id) as { manifest?: unknown } | undefined)?.manifest);
        const closureOf = (id: string): string[] => {
            const seen = new Set<string>();
            const queue = [...dependenciesOf(id)];
            while (queue.length > 0) {
                const next = queue.shift()!;
                if (next === id || seen.has(next)) continue;
                seen.add(next);
                queue.push(...dependenciesOf(next));
            }
            return [...seen];
        };
        // One listing per (type, package), read once; a delivered package's
        // own items are read off its body.
        const held = new Map<string, Promise<Map<string, unknown>>>();
        const heldBy = (type: string, packageId: string): Promise<Map<string, unknown>> => {
            const key = `${type}\u0000${packageId}`;
            let read = held.get(key);
            if (!read) {
                const local = delivered.get(packageId);
                read = local
                    ? Promise.resolve(new Map(local.items.filter((i) => i.type === type).map((i) => [i.identity, i.item])))
                    : (async () => {
                        const byIdentity = new Map<string, unknown>();
                        let answer: unknown;
                        try { answer = await getMetaItems({ type, packageId }); } catch { return byIdentity; }
                        for (const item of listedItems(answer)) {
                            const owner = item._packageId;
                            if (typeof owner === 'string' && owner !== packageId) continue;
                            const identity = listedIdentity(type, item);
                            if (identity !== undefined) byIdentity.set(identity, item);
                        }
                        return byIdentity;
                    })();
                held.set(key, read);
            }
            return read;
        };
        const isBase = (id: string): boolean => delivered.has(id) || !isWritablePackage(ql, id);
        // [#30542] An installed base's own item is its code artifact, the one
        // the protocol door judges a declared action override against
        // (`overrideWriteVerdict`'s `baseItemOf`). The listing is not: once
        // the base's declared override is armed, it serves the override under
        // the base's envelope, so a re-install of the pair was judged against
        // its own previous version, and a v2 that relaxes a v1 tightening
        // back to the base's own gates was refused. A registry that answers
        // no artifact leaves the listed item.
        const artifactOf = (item: OverrideWriteItem, base: string): unknown => {
            const artifact = registry.getArtifactItem?.(item.type, item.name, base);
            return isPlainObject(artifact) && artifact._packageId === base && listedIdentity(item.type, artifact) === item.identity
                ? artifact
                : undefined;
        };

        const refusals: OverrideInstallRefusal[] = [];
        for (const [packageId, pkg] of delivered) {
            const closure = closureOf(packageId);
            const bases = closure.filter(isBase);
            for (const item of pkg.items) {
                const shippers: string[] = [];
                // [#30065] …and each shipper's own item, what a declared
                // action override is judged against.
                const shipped = new Map<string, unknown>();
                // [#30623] …and each base's items of this type, what the
                // ships-no-such-item refusal names an action's object from.
                const listed = new Map<string, unknown[]>();
                for (const base of bases) {
                    const byIdentity = await heldBy(item.type, base);
                    listed.set(base, [...byIdentity.values()]);
                    const held = byIdentity.get(item.identity);
                    if (held !== undefined) {
                        shippers.push(base);
                        shipped.set(base, (delivered.has(base) ? undefined : artifactOf(item, base)) ?? held);
                    }
                }
                const verdict = judgeOverrideWrite(
                    { type: item.type, name: item.name, packageId, item: item.item },
                    {
                        dependencies: closure, shippers, baseItemOf: (base) => shipped.get(base),
                        baseItemsOf: (base) => listed.get(base) ?? [], installed: manifestOf,
                    },
                );
                if (verdict.verdict === 'refuse') {
                    refusals.push({
                        type: item.type, name: item.name,
                        ...(delivered.size > 1 ? { packageId } : {}),
                        rule: verdict.rule, message: verdict.message,
                    });
                }
            }
        }

        const collisions: OverrideUpgradeCollision[] = [];
        const installed = registry.getAllPackages?.();
        const installedIds = (Array.isArray(installed) ? installed : [])
            .map((p) => manifestIdOf(p))
            .filter((id): id is string => typeof id === 'string' && !delivered.has(id));
        for (const [baseId, base] of delivered) {
            for (const dependent of installedIds) {
                const dependentClosure = closureOf(dependent);
                if (!dependentClosure.includes(baseId)) continue;
                for (const item of base.items) {
                    const holding = (await heldBy(item.type, dependent)).get(item.identity);
                    if (holding === undefined) continue;
                    const verdict = judgeOverrideWrite(
                        { type: item.type, name: item.name, packageId: dependent, item: holding },
                        { dependencies: dependentClosure, shippers: [baseId], installed: manifestOf },
                    );
                    if (verdict.verdict === 'refuse') {
                        collisions.push({ type: item.type, name: item.name, packageId: dependent, rule: verdict.rule, message: verdict.message });
                    }
                }
            }
        }
        return { refusals, collisions };
    };

    /**
     * [ADR-0131 D6] The WRITABLE package holding this package's namespace, if
     * any — step 1f of {@link handleInstall}, the managed-after-unmanaged
     * refusal. An `unmanaged` install keeps the package's namespace under a
     * new writable base, so a writable holder is environment metadata under
     * the names the package ships. Read-only, so it is asked before any write.
     *
     * The namespace is the one the package DECLARES ({@link declaredPackageManifest}),
     * or the one derived from its id when it declares none — the derivation
     * the copy took. A shareable platform namespace (`base`, `system`, `sys`)
     * is never one package's. "Writable" is ADR-0070's one predicate
     * ({@link isWritablePackage}), the rule the authoring path enforces.
     */
    private findEnvironmentBaseHoldingNamespace = (
        ctx: PluginContext,
        manifest: Record<string, any>,
        manifestId: string,
    ): { base: string; namespace: string } | null => {
        const declared = declaredPackageManifest(manifest).namespace;
        const namespace = typeof declared === 'string' && declared !== ''
            ? declared
            : deriveNamespaceFromPackageId(manifestId);
        if (!namespace || namespace === 'base' || namespace === 'system' || namespace === 'sys') return null;
        let ql: NamespaceHoldingEngine | undefined;
        try { ql = ctx.getService<NamespaceHoldingEngine>('objectql'); } catch { return null; /* no data engine — nothing is held */ }
        const owners: unknown = ql?.registry?.getNamespaceOwners?.(namespace);
        if (!Array.isArray(owners)) return null;
        for (const owner of owners) {
            if (typeof owner !== 'string' || owner === manifestId) continue;
            if (isWritablePackage(ql, owner)) return { base: owner, namespace };
        }
        return null;
    };

    /**
     * [ADR-0131 D6] The `unmanaged` install: the package's metadata copied
     * ONCE into a new writable base by the protocol's
     * `importUnmanagedPackage` — every item through the save door a Studio
     * edit takes, `organization_id` NULL, the environment's own metadata from
     * its first byte, and
     * all or nothing (a write failure deletes the base).
     *
     * What this door does around the verb, and why:
     *  - it hands the verb ONE flat package body ({@link flattenPackageBody});
     *  - the verb owns every refusal it can judge before the base exists
     *    (uncopyable content, collisions, an owned namespace, an existing
     *    target) and this door answers each with the verb's own code and
     *    status, the message when the verb declared it a refusal, and
     *    `details`; any other message is withheld and logged, at any
     *    status, so the log line the answer points at exists;
     *  - translation bundles are COPIED by the verb as `translation` items, so
     *    they reload at every boot with the environment's translations — this
     *    install writes no ledger entry for a rehydrate to replay;
     *  - seed data is loaded only when the request asks (`seedSampleData`,
     *    #30808). Asked, the verb writes each dataset into the base as a
     *    `seed` item — the seed receipt — and this door loads the rows from
     *    those stored bodies ({@link loadUnmanagedCopySeeds}), owned by the
     *    installer; the purge door removes exactly them by the same receipt,
     *    since the reseed / purge doors' install-ledger entry is one this
     *    install never writes. Not asked, only the datasets that are no sample
     *    data (`sample: false`, #48059) are written and loaded; without one,
     *    nothing is, and the answer says so (`seeded.mode: 'skipped'`) when the
     *    package declares any;
     *  - `installedFrom` — the source package id and version, for information
     *    only (ADR-0131 D6: "provenance recorded for information only") — is
     *    on the answer and on the operator log line, at `info`;
     *  - `strippedLocks` — every protection lock the package shipped, in
     *    either spelling, and the copy does not keep, with the package's
     *    reason — is the verb's own
     *    list, relayed as the verb states it, so the installer reads why the
     *    vendor locked an item before editing it;
     *  - `notes` — each change the verb made to an item it did copy (a form
     *    written without a public link another form holds, #43630) — is the
     *    verb's own list too, relayed as it states it; absent when it states none;
     *  - `withheldMaps` — every connector map the package export withheld
     *    whole, read by {@link handleInstall} before the verb runs — is on the
     *    answer and on a `warn` line: the copy carries each map absent.
     */
    private installUnmanaged = async (
        c: any,
        ctx: PluginContext,
        args: {
            manifest: Record<string, any>; manifestId: string; version: string; versionId: string; userId: string | null;
            /** [#28640 ruling ③A] The connector maps the export withheld ({@link judgeWithheldMaps}). */
            withheldMaps: readonly WithheldMap[];
            /** [#30326] The handshake admitted the package unchecked ({@link protocolCheckSkippedOf}). */
            protocolCheckSkipped: ProtocolCheckSkipped | undefined;
            /** [#30794] The namespace the copy is renamed into, as the request wrote it; the import judges it. */
            targetNamespace?: unknown;
            /** [#30808] The request asked for the package's sample data. */
            seedSampleData: boolean;
        },
    ): Promise<Response> => {
        const { manifest, manifestId, version, versionId, userId, withheldMaps, protocolCheckSkipped, targetNamespace, seedSampleData } = args;
        let protocol: UnmanagedImporter | undefined;
        try { protocol = ctx.getService<UnmanagedImporter>('protocol'); } catch { /* no protocol service */ }
        if (!protocol || typeof protocol.importUnmanagedPackage !== 'function') {
            return c.json({
                success: false,
                error: {
                    code: 'SERVICE_UNAVAILABLE',
                    message: `Package '${manifestId}' cannot be installed unmanaged on this runtime: its metadata protocol `
                        + 'has no copy-once import. Install it managed, or upgrade @objectstack/metadata-protocol alongside '
                        + '@objectstack/cloud-connection.',
                },
            }, 503);
        }

        const packageBody = flattenPackageBody(manifest);
        // [#48059] Without the sample data the copy still takes the datasets that
        // are none: it holds them as `seed` items, and they load below.
        const neededData = !seedSampleData && Array.isArray(packageBody.data) ? neededSeeds(packageBody.data) : [];
        const loadsSeeds = seedSampleData || neededData.length > 0;
        this.installProgress.mark(c, 'copy');
        let result: Awaited<ReturnType<NonNullable<UnmanagedImporter['importUnmanagedPackage']>>>;
        try {
            result = await protocol.importUnmanagedPackage({
                manifest: neededData.length > 0 ? { ...packageBody, data: neededData } : packageBody,
                ...(targetNamespace !== undefined ? { targetNamespace } : {}),
                ...(userId ? { actor: userId } : {}),
                // [#30808] Door-stated, like `actor`: the seed data, as `seed` items.
                ...(loadsSeeds ? { seedData: true } : {}),
            } as Parameters<NonNullable<UnmanagedImporter['importUnmanagedPackage']>>[0]);
        } catch (err: any) {
            const resolved = resolveThrownHttpError(err, 500);
            // [#29822] One rule, whatever the status: the fallback sentence
            // promises a log line, so whenever it IS the answer, the line is
            // written. `clientFacingFailureText` quotes only a refusal that
            // declared a 4xx `status`; a 4xx this door resolves from another
            // declaration (`statusCode`, the validation shape) gets the
            // fallback too, and used to get no log line. A quoted reason
            // needs no log line: the caller already has it.
            const fallback = `The unmanaged install of '${manifestId}' failed; the reason is in the server log.`;
            const message = clientFacingFailureText(err, fallback);
            if (message === fallback) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] the unmanaged install of ${manifestId} failed (${resolved.status} `
                    + `${resolved.code}): ${err?.message ?? err}`,
                );
            }
            const details = isPlainObject(err?.details) ? err.details : undefined;
            // [#30964] The environment's half of "both sides audited": the copy failed.
            await this.recordUnmanagedImport(c, ctx, {
                action: 'package_unmanaged_import',
                packageId: manifestId,
                ...(version ? { version } : {}),
                ...(userId ? { actor: userId } : {}),
                ...(typeof details?.targetPackageId === 'string' ? { targetPackageId: details.targetPackageId } : {}),
                outcome: 'failure',
                errorCode: resolved.code,
                status: resolved.status,
            });
            return c.json({
                success: false,
                error: {
                    code: resolved.code,
                    message,
                    ...(details ? { details } : {}),
                },
            }, resolved.status as any);
        }

        // [#30964] The environment's half of "both sides audited": the copy
        // landed — the new base, its namespace, what was copied.
        await this.recordUnmanagedImport(c, ctx, {
            action: 'package_unmanaged_import',
            packageId: manifestId,
            ...((result.sourceVersion ?? version) ? { version: result.sourceVersion ?? version } : {}),
            ...(userId ? { actor: userId } : {}),
            targetPackageId: result.targetPackageId,
            namespace: result.namespace,
            ...(result.sourceNamespace !== undefined ? { sourceNamespace: result.sourceNamespace } : {}),
            copiedCount: result.copiedCount,
            outcome: 'success',
        });

        // [#30794] A renamed copy's provenance carries the namespace its names
        // came from beside the package and version: `installedFrom.namespace`
        // → the answer's `namespace` is the mapping the rename applied.
        // Omitted when the copy kept the source's namespace, so that answer's
        // key set is unchanged.
        const installedFrom = {
            packageId: result.sourcePackageId,
            ...(result.sourceVersion !== undefined ? { version: result.sourceVersion } : {}),
            ...(result.sourceNamespace !== undefined ? { namespace: result.sourceNamespace } : {}),
        };
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] installed ${manifestId} unmanaged: ${result.copiedCount} item(s) copied into the `
            + `environment base '${result.targetPackageId}' (namespace '${result.namespace}'`
            + `${result.sourceNamespace !== undefined ? `, renamed from '${result.sourceNamespace}'` : ''}), installed from `
            + `${installedFrom.packageId}${installedFrom.version ? `@${installedFrom.version}` : ''}`
            + `${userId ? ` by ${userId}` : ''}. Nothing is registered under '${manifestId}'; the copy follows no upgrade.`,
        );
        if (withheldMaps.length > 0) ctx.logger?.warn?.(withheldMapsLogLine(manifestId, 'unmanaged', withheldMaps));
        await this.warnAgentsWithoutAiService(ctx, manifestId, manifest);
        // [#30808] The door's record of this copy, in the same act — before
        // any row is loaded, so a load that fails partway is still purgeable —
        // tied to the base instance the package store now holds
        // ({@link UnmanagedCopyRecord}). A record that cannot be written
        // leaves the copy unreachable by the purge (its 404), never reachable
        // by mistake; the installer is told in the answer (`copyRecord`), the
        // operator in the log.
        let copyRecordFailure: string | undefined;
        let copyRecordSaid: string | undefined;
        const tie = this.unmanagedCopyInstance(ctx, result.targetPackageId, result.baseInstance);
        if ('failure' in tie) {
            copyRecordFailure = tie.failure;
            copyRecordSaid = 'the import did not answer with the new base\'s stored row';
        } else {
            try {
                await this.unmanagedCopies.write({
                    baseId: result.targetPackageId,
                    sourcePackageId: result.sourcePackageId,
                    ...(result.sourceVersion !== undefined ? { sourceVersion: result.sourceVersion } : {}),
                    seeded: loadsSeeds,
                    copiedAt: new Date().toISOString(),
                    ...(userId ? { copiedBy: userId } : {}),
                    ...(tie.instance !== undefined ? { instance: tie.instance } : {}),
                });
            } catch (err: any) {
                copyRecordFailure = `it could not be written to ${this.unmanagedCopies.where()}: ${err?.message ?? err}`;
                copyRecordSaid = `it could not be written to ${this.unmanagedCopies.where()}`;
            }
        }
        if (copyRecordFailure !== undefined) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] the record of the unmanaged copy '${result.targetPackageId}' was not kept: `
                + `${copyRecordFailure}. Its sample data cannot be purged through this door.`,
            );
        }
        const declaresSeeds = unmanagedInstallValueCarries(packageBody.data);
        // [#30808] Asked for: the rows, from the receipt the verb just wrote.
        if (loadsSeeds) this.installProgress.mark(c, 'seed');
        const seeded = loadsSeeds
            ? await this.loadUnmanagedCopySeeds(c, ctx, {
                manifest, targetPackageId: result.targetPackageId, copied: result.copied, userId,
                ...(seedSampleData ? {} : { samplesLeftOut: copiedSamples(packageBody, result.namespace) }),
            })
            : declaresSeeds
                ? {
                    mode: 'skipped' as const,
                    reason: 'an unmanaged install copies metadata, not data: the package\'s sample data was not loaded',
                }
                : undefined;
        const advisories = [
            ...await uniqueRuleAdvisories(ctx, manifestId, copiedDeclarations(ctx, result.copied)),
            ...await this.missingCapabilityWarnings(ctx, manifestId, packageBody, { occasion: 'unmanaged-copy' }),
            ...this.heldReadWarnings(ctx, manifestId, packageBody),
        ];
        return c.json({
            success: true,
            data: {
                // Each unique rule the database does not keep because stored rows
                // repeat the key, [#48202] the services the package requires that
                // this server does not run, and [#48213] the bodies that hold
                // records its database cannot hold. Omitted when there is none.
                ...(advisories.length > 0 ? { advisories } : {}),
                manifestId,
                version,
                versionId,
                installMode: 'unmanaged',
                installedAt: new Date().toISOString(),
                installedFrom,
                targetPackageId: result.targetPackageId,
                namespace: result.namespace,
                copiedCount: result.copiedCount,
                copied: result.copied,
                strippedLocks: result.strippedLocks,
                // [#43630] Each change the copy made to an item it copied
                // (today a form written without a public link another form
                // holds), relayed as the import states it. Omitted when the
                // import states none, so that answer's key set is unchanged.
                ...(result.notes !== undefined && result.notes.length > 0 ? { notes: result.notes } : {}),
                // [#28640 ruling ③A] Each connector map the package export
                // withheld whole, so its copy carries it absent. Omitted when
                // there are none, so that answer's key set is unchanged.
                ...(withheldMaps.length > 0 ? { withheldMaps: [...withheldMaps] } : {}),
                // [#30326] Omitted when the handshake checked the package's range.
                ...(protocolCheckSkipped !== undefined ? { protocolCheckSkipped } : {}),
                ...(seeded !== undefined ? { seeded } : {}),
                // [#30808] Omitted when the door's record of the copy was
                // kept, so that answer's key set is unchanged.
                ...(copyRecordFailure !== undefined
                    ? {
                        copyRecord: {
                            written: false,
                            message: `This door's record of the copy '${result.targetPackageId}' was not kept (${copyRecordSaid}), `
                                + 'so its sample data cannot be purged through `POST /marketplace/install-local/:id/purge-sample-data`. '
                                + 'The copy itself is installed.',
                        },
                    }
                    : {}),
                note: `The package's metadata is now this system's own, in the base '${result.targetPackageId}', `
                    + 'and it follows no upgrade. Refresh the console to see it.',
            },
        }, 200);
    };

    /**
     * [#30808] The seed receipt of an unmanaged copy: the `seed` items its base
     * holds in the environment ledger — what the import wrote when the install
     * asked for the sample data ({@link installUnmanaged}) — each projected to
     * the dataset it declares (the members `SeedSchema` declares, so the
     * served envelope's keys never reach the loader).
     *
     * `names` are the receipt's item names: the import's own answer on an
     * install, or {@link unmanagedCopySeedNames} on a purge. Each body is read
     * through the protocol's by-name read, scoped to the base. `failure` says
     * why the receipt could not be read whole — an item that is not served, or
     * not a dataset, fails it — and is never folded into "no sample data".
     */
    private readUnmanagedCopySeedReceipt = async (
        ctx: PluginContext,
        packageId: string,
        names: readonly string[],
    ): Promise<{ datasets: PurgeSeedDataset[]; failure?: undefined } | { datasets?: undefined; failure: string }> => {
        let protocol: UnmanagedCopySeedReader | undefined;
        try { protocol = ctx.getService<UnmanagedCopySeedReader>('protocol'); } catch { /* no protocol service */ }
        if (!protocol || typeof protocol.getMetaItem !== 'function') {
            return { failure: 'the metadata protocol is not available on this runtime' };
        }
        const datasets: PurgeSeedDataset[] = [];
        for (const name of names) {
            let answer: unknown;
            try {
                answer = await protocol.getMetaItem({ type: UNMANAGED_COPY_SEED_TYPE, name, packageId });
            } catch (err: any) {
                return { failure: `the seed item '${name}' of the base '${packageId}' could not be read: ${err?.message ?? err}` };
            }
            const dataset = seedDatasetOfReceiptItem((answer as { item?: unknown } | null)?.item);
            if (!dataset) return { failure: `the base '${packageId}' serves no dataset under the seed item '${name}'` };
            datasets.push(dataset);
        }
        return { datasets };
    };

    /**
     * [#30808] The names of the `seed` items an unmanaged copy's base holds —
     * its active rows in the environment's metadata store, read as the system
     * (the purge door already authorized the caller). Only the names: each
     * body is read through the protocol ({@link readUnmanagedCopySeedReceipt}).
     */
    private unmanagedCopySeedNames = async (
        ctx: PluginContext,
        packageId: string,
    ): Promise<{ names: string[]; failure?: undefined } | { names?: undefined; failure: string }> => {
        let store: UnmanagedCopySeedNameStore | undefined;
        try { store = ctx.getService<UnmanagedCopySeedNameStore>('objectql'); } catch { /* no data engine */ }
        if (!store || typeof store.find !== 'function') return { failure: 'the data engine is not available on this runtime' };
        try {
            const rows = await store.find('sys_metadata', {
                where: { type: UNMANAGED_COPY_SEED_TYPE, package_id: packageId, state: 'active' },
                fields: ['name'],
                context: { isSystem: true },
            });
            const list: unknown[] = Array.isArray(rows) ? rows : Array.isArray((rows as any)?.records) ? (rows as any).records : [];
            return { names: [...new Set(list.map((row: any) => row?.name).filter((n): n is string => typeof n === 'string'))] };
        } catch (err: any) {
            return { failure: `the base's seed items could not be listed: ${err?.message ?? err}` };
        }
    };

    /**
     * [#30808 · #30324 option C · #30680 answer A] The rows of an unmanaged
     * copy's sample data, loaded from the seed receipt the import just wrote
     * ({@link readUnmanagedCopySeedReceipt}) — the stored bodies, so the rows
     * are exactly what the purge later matches — through the one seed run the
     * managed install takes ({@link runInlineSeed}): multi-pass, so a lookup
     * between seeded rows resolves in load order, and the rows it creates
     * owned by the installer (`owner_id` / `created_by`), ordinary
     * permissions, no sample-data read rule. Rows the package wrote for
     * different personas collapse to that one owner.
     *
     * Never throws: the copy already landed, so a load that could not run is
     * reported in the answer's `seeded` (`mode: 'skipped'` with the reason, or
     * `'refused'` for a walled session with no active organization), as the
     * managed install reports its own.
     */
    private loadUnmanagedCopySeeds = async (
        c: any,
        ctx: PluginContext,
        args: {
            manifest: Record<string, any>; targetPackageId: string; copied: ReadonlyArray<{ type: string; name: string }>; userId: string | null;
            /** [#48059] The sample datasets the request did not ask for, by the copy's object names. */
            samplesLeftOut?: readonly unknown[];
        },
    ): Promise<{ mode: 'inline' | 'skipped' | 'refused'; inserted?: number; updated?: number; skipped?: number; errors?: number; reason?: string; errorSample?: string }> => {
        const { manifest, targetPackageId, copied, userId } = args;
        const appId = String(manifest?.id ?? targetPackageId);
        const receiptNames = copied.filter((item) => item.type === UNMANAGED_COPY_SEED_TYPE).map((item) => item.name);
        if (receiptNames.length === 0) return { mode: 'skipped', reason: 'no-datasets' };
        const receipt = await this.readUnmanagedCopySeedReceipt(ctx, targetPackageId, receiptNames);
        if (receipt.failure !== undefined) {
            const reason = receipt.failure;
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: the unmanaged copy's sample data was not loaded — ${reason}`);
            return { mode: 'skipped', reason: `seed-receipt-unread: ${reason}` };
        }
        return this.seedUnmanagedCopy(c, ctx, {
            app: manifest, appId, targetPackageId, userId, door: 'install',
            datasets: args.samplesLeftOut ? withoutSamples(receipt.datasets, args.samplesLeftOut) : receipt.datasets,
        });
    };

    /**
     * [#30808, #31425] The one seed run of an unmanaged copy's sample data,
     * from datasets read off its seed receipt: the install's first load
     * ({@link loadUnmanagedCopySeeds}) and the reseed of a recorded copy
     * ({@link handleReseed}), which is also how a first load that failed is
     * retried. Under an organization wall the caller's active organization, a
     * walled session with none `refused`; the rows it creates owned by
     * `userId` ({@link runInlineSeed}). Never throws: a run that threw is
     * `skipped` with its `seed-error` reason.
     */
    private seedUnmanagedCopy = async (
        c: any,
        ctx: PluginContext,
        args: {
            /** The package body whose `i18n.defaultLocale` the seed locale falls back to, when there is one. */
            app: unknown;
            appId: string;
            targetPackageId: string;
            datasets: PurgeSeedDataset[];
            userId: string | null;
            door: 'install' | 'reseed';
        },
    ): Promise<{ mode: 'inline' | 'skipped' | 'refused'; inserted?: number; updated?: number; skipped?: number; errors?: number; reason?: string; errorSample?: string }> => {
        const { app, appId, targetPackageId, datasets, userId, door } = args;
        let organizationId: string | undefined;
        if (organizationWallActive(ctx)) {
            const resolved = await this.resolveActiveOrgId(c, ctx);
            if (!resolved) {
                const reason = noActiveOrganizationRefusal(door);
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: ${reason}`);
                return { mode: 'refused', reason };
            }
            organizationId = resolved;
        }
        try {
            // [#47863] An unmanaged install loads samples only when its request
            // asks for them, so over a purge it is the person loading them again.
            // [#48059] A copy made without them ends no purge.
            const again = door === 'reseed' || hasSampleData(datasets) && await this.samplesPurged(ctx, targetPackageId, organizationId);
            const s = await this.runInlineSeed(ctx, datasets, again ? 'reseed' : 'honour', organizationId, {
                ...(userId ? { userId } : {}),
                app,
            }, {
                userId,
                door: door === 'install' ? 'unmanaged install' : 'reseed of an unmanaged copy',
                none: 'the request names no person',
            }, targetPackageId);
            ctx.logger?.info?.(
                `[MarketplaceInstallLocal] sample data of the unmanaged copy '${targetPackageId}'${door === 'reseed' ? ' (reseed)' : ''}`
                + `${organizationId ? ` (org=${organizationId})` : ''}: `
                + `inserted=${s.inserted} updated=${s.updated} skipped=${s.skipped} errors=${s.errors}`,
            );
            return {
                mode: 'inline',
                inserted: s.inserted,
                updated: s.updated,
                skipped: s.skipped,
                errors: s.errors,
                ...(s.errorSample !== undefined ? { errorSample: s.errorSample } : {}),
                // [#48059] Says which of them are no sample rows; absent when all are.
                ...(s.objects.some((tally) => tally.sample === false) ? { objects: s.objects } : {}),
            };
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] seed run failed for the unmanaged copy '${targetPackageId}': ${err?.message ?? err}`);
            return { mode: 'skipped', reason: `seed-error: ${err?.message ?? err}` };
        }
    };

    /**
     * [ADR-0146 D2 / D3, #30106] The install of a base's paired customization
     * package `<base>.custom` — what `GET /packages/<base>.custom/export`
     * wrote on another environment — into THIS environment's own writable
     * pair. The body's items become items of the pair exactly as Studio makes
     * them: stored rows bound to the pair, each written through the save door,
     * so every read that serves a declared override serves it, the
     * customization read lists it, and an administrator here keeps
     * customizing. The module header of
     * `marketplace-install-local-customization-pair.ts` says why a pair is never
     * registered as code.
     *
     * In order, no item written before step 5 (a runtime whose protocol
     * lacks the pair's ensure door, the save door or the package delete is
     * answered `503` after the refusals of step 3):
     *  1. the body is converted forward ({@link convertPackageBodyForward}, as a
     *     managed install converts its artifact) and walked into its items
     *     ({@link planCustomizationPairInstall}); a key with no item form, a
     *     nameless item or two items claiming one name refuse it whole;
     *  2. the override write gate and the field-patch target check — the
     *     managed install's steps 2d and 2e, the same answers;
     *  3. the pair here: its manifest must declare what the ensure door
     *     writes (`customizationPairManifestRefusal`, the predicate every
     *     package install asks of a pair-shaped id); a pair already installed
     *     READ-ONLY — registered as code by an earlier install through this
     *     door (until a restart, even once uninstalled), or provided by this
     *     runtime's code — is refused before the ensure door is asked, naming
     *     the uninstall and restart that clear it; otherwise the ensure door answers the
     *     writable pair, creating it when absent (ADR-0146 D3: its one
     *     creation path), and its refusals are answered as it states them;
     *  4. THE CHECK, whole body ([#44074]
     *     `marketplace-install-local-pair-check.ts`): the save door is asked
     *     about every item, in load order, before one is written, and is told
     *     the items before it, so items of one body may need each other. Any
     *     refusal answers the first one's status and code and lists every
     *     refused item (`details.refused`); no item is written. [#46731] The
     *     packages the file declares and the pair does not are declared on the
     *     pair first, taken back by a refusal, and named in the answer
     *     (`addedDependencies`);
     *  5. every item, in load order, through `saveMetaItem` with `mode:
     *     'publish'` and the pair as its package — the save door a Studio edit
     *     takes, which judges each item as it judges that edit.
     *
     * [S43, ruling A] An adjustment that names content the app installed here
     * lacks (a pair made on a newer version) is refused as before, never held
     * dormant; the refusal of step 1 or 2e, or of step 4 or 5 for that item, also names the
     * version gap and says to upgrade the app first (`details.versionGap`,
     * `pairVersionGapNoticeOf`).
     *
     * [#44074] A refused install changes nothing. A write can still fail
     * after a clean check (two items of the body conflict with each other, the
     * store fails): it answers failure, never success, naming the item, with
     * the save's own code and status, and what this install wrote is put back
     * (`undoableMetaItemSaves`): an item it replaced to the version it
     * replaced, an item it made is removed. What could not be put back, or
     * was changed by somebody since and is therefore left, is named in the
     * answer (`details.undone`). A pair THIS install created is deleted again
     * after a refused check and after a failed write alike.
     *
     * Nothing is registered as code, ledgered under the pair's id or
     * rehydrated at boot: the pair's rows and its `sys_packages` record are its
     * persistence, as on the environment that authored it. An item the pair
     * already holds that the body does not carry is left as it is — the install
     * writes the package's items, and deletes one kind alone: [#46793] the
     * translation item an earlier install named after the package, once its
     * language is written under the names Studio gives a rename
     * (`marketplace-install-local-translations.ts`). An item it carries is saved
     * whole over the pair's row of that name, so each access adjustment it
     * replaces with another value is logged once every item is written, and
     * listed in the answer (`replacedAdjustments`), and so is each field it
     * removes or retypes (`replacedFields`) and each translated text it takes
     * away (`replacedTexts`). Seed `data` is not loaded
     * (it is data, not an item), and the answer says so.
     */
    private installCustomizationPair = async (
        c: any,
        ctx: PluginContext,
        args: {
            manifest: Record<string, any>; manifestId: string; baseId: string;
            version: string; versionId: string; userId: string | null;
            /** [#28640 ruling ③A] The connector maps the export withheld ({@link judgeWithheldMaps}). */
            withheldMaps: readonly WithheldMap[];
            /** [#30326] The handshake admitted the package unchecked ({@link protocolCheckSkippedOf}). */
            protocolCheckSkipped: ProtocolCheckSkipped | undefined;
        },
    ): Promise<Response> => {
        const { manifest, manifestId, baseId, version, versionId, userId, withheldMaps, protocolCheckSkipped } = args;
        const refuse = (status: number, code: string, message: string, details?: Record<string, unknown>) =>
            c.json({ success: false, error: { code, message, ...(details ? { details } : {}) } }, status as any);

        // 1. The body, converted forward, walked into its items.
        let ql: PackageWritabilityEngine | undefined;
        try { ql = ctx.getService<PackageWritabilityEngine>('objectql'); } catch { /* no data engine */ }
        const converted = flattenPackageBody(this.convertPackageBodyForward(ctx, manifest));
        // [S43, ruling A] What the body's adjustments name that the app
        // installed here lacks: a refusal below says so, and to upgrade first.
        const versionGap = pairVersionGapNoticeOf(ql?.registry as PairInstalledAppRegistry | undefined, baseId, converted);
        const plan = planCustomizationPairInstall(converted);
        if (!plan.ok) {
            const shown = plan.problems.slice(0, 5).join('; ');
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                `Package '${manifestId}' cannot be installed as the paired customization package of '${baseId}': `
                + `${shown}${plan.problems.length > 5 ? ` (+${plan.problems.length - 5} more)` : ''}. Nothing was installed `
                + `or written.${versionGap ? ` ${versionGap.describe}` : ''}`,
                { problems: [...plan.problems], ...(versionGap ? { versionGap } : {}) });
        }

        // 2. The managed install's 2d, 2e, 2e' and 2e'', before any write.
        const overrideGate = await this.evaluateOverrideWriteGate(ctx, manifestId, converted);
        if (overrideGate.refusals.length > 0) return c.json(overrideGateRefusalBody(manifestId, overrideGate.refusals), 403);
        const patchTargetRefusals = this.fieldPatchTargetRefusalsOf(ctx, converted);
        if (patchTargetRefusals.length > 0) {
            // [S43, ruling A] A patch on a field the installed app lacks: the
            // refusal also names the version gap, as step 1's does.
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                fieldPatchTargetRefusalMessage(manifestId, patchTargetRefusals)
                + (versionGap ? ` ${versionGap.describe}` : ''),
                { refusals: patchTargetRefusals, ...(versionGap ? { versionGap } : {}) });
        }
        const redeclaredRefusals = this.redeclaredOwnerFieldRefusalsOf(ctx, converted, manifestId);
        if (redeclaredRefusals.length > 0) {
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                redeclaredOwnerFieldInstallMessage(manifestId, redeclaredRefusals), { refusals: redeclaredRefusals });
        }
        const signUpRefusals = this.extensionSignUpRefusalsOf(ctx, converted, manifestId);
        if (signUpRefusals.length > 0) {
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                extensionSignUpInstallMessage(manifestId, signUpRefusals), { refusals: signUpRefusals });
        }

        // 3. The pair here: declared as the ensure door writes it, writable.
        const getInstalled = (id: string) => ql?.registry?.getPackage?.(id);
        const manifestRefusal = customizationPairManifestRefusal(declaredPackageManifest(converted), getInstalled);
        if (manifestRefusal !== undefined) {
            return refuse(400, 'PLUGIN_MANIFEST_INVALID', `${manifestRefusal} Nothing was installed or written.`);
        }
        if (!isWritablePackage(ql, manifestId)) {
            // Asked BEFORE the ensure door, which would otherwise create a
            // pair row here only to answer it read-only. An uninstall through
            // this door withdraws a package from the registry, but the
            // engine keeps its code registration until a restart — the
            // signal `isWritablePackage` reads first — so a pair installed
            // as code stays read-only until then.
            // Read-only by its manifest scope is an installed app's posture;
            // read-only with neither that scope, a ledger entry nor a boot
            // registration is a code registration this door made and
            // withdrew — even when the pair's ensure door has been asked
            // since, which records the pair without lifting it.
            const ledgered = this.ledger.has(manifestId);
            const scope = (getInstalled(manifestId) as { manifest?: { scope?: unknown } } | undefined)?.manifest?.scope;
            const readOnlyByScope = typeof scope === 'string' && READ_ONLY_PACKAGE_SCOPES.includes(scope);
            const withdrawn = !ledgered && !this.bootUserCodeIds.has(manifestId) && !readOnlyByScope;
            return refuse(409, 'RESOURCE_CONFLICT', ledgered
                ? `Package '${manifestId}' is installed here as code, by an earlier install of it through this door, so `
                    + 'its items are read-only and none of its overrides is served. Uninstall it '
                    + `(\`DELETE ${ROUTE_BASE}/${manifestId}\`), restart this runtime (the uninstall withdraws the package, `
                    + 'but its code registration stays until a restart), and install it again: a paired customization '
                    + `package is installed into the writable pair of '${baseId}' (ADR-0146 D3). Nothing was installed or written.`
                : withdrawn
                    ? `Package '${manifestId}' was installed here as code earlier and has been uninstalled, but its code `
                        + 'registration stays in this runtime until it restarts, so the pair is still read-only. Restart '
                        + `this runtime and install it again: it is then installed into the writable pair of '${baseId}' `
                        + '(ADR-0146 D3). Nothing was installed or written.'
                    : `Package '${manifestId}' is provided read-only here — by this runtime's code or an installed app — so `
                        + `its items cannot be written into it. The paired customization package of '${baseId}' is a `
                        + 'writable package (ADR-0146 D3): remove the read-only one first. Nothing was installed or written.',
                { packageId: manifestId });
        }
        // 3b. The doors the write takes — asked once every refusal the body
        //     and this environment decide has been asked.
        let protocol: CustomizationPairInstaller | undefined;
        try { protocol = ctx.getService<CustomizationPairInstaller>('protocol'); } catch { /* no protocol service */ }
        const ensure = protocol?.ensureCustomizationPackage;
        const save = protocol?.saveMetaItem;
        const remove = protocol?.deletePackage;
        if (typeof ensure !== 'function' || typeof save !== 'function' || typeof remove !== 'function') {
            return refuse(503, 'SERVICE_UNAVAILABLE',
                `Package '${manifestId}' is the paired customization package of '${baseId}', and this runtime cannot `
                + 'install it: its metadata protocol has no ensure door for the pair or no save door for its items. '
                + 'Upgrade @objectstack/metadata-protocol alongside @objectstack/cloud-connection. Nothing was installed '
                + 'or written.');
        }

        // 3c. [ADR-0168 D2] The access adjustments the pair holds here that the
        //     body's rows replace with another value: read before anything is
        //     written, said once every item is ({@link pairReplacedAdjustments}).
        const heldExtensions = (ql?.registry as { getObjectExtensionsOf?(id: string): unknown } | undefined)
            ?.getObjectExtensionsOf?.(manifestId);
        const replacedAdjustments = pairReplacedAdjustments(plan.items, (target) => (Array.isArray(heldExtensions)
            ? heldExtensions.find((row: unknown) => isPlainObject(row) && row.extend === target) as Record<string, unknown> | undefined
            : undefined));
        //     …and the fields those rows remove or retype ({@link replacedExtensionFields}).
        const replacedFields = replacedExtensionFields(
            plan.items, heldExtensionFieldsOf(ql?.registry as HeldExtensionFieldsRegistry | undefined, manifestId));

        // 3d. [#46793] The file's translations under the names Studio gives a
        //     rename, the item an earlier install named after the package taken
        //     over, and the texts held here that both take away.
        const named = withTranslationsNamedAsStudioDoes(plan.items);
        let heldTranslations: readonly unknown[];
        try {
            heldTranslations = await heldTranslationsOf(protocol as ObjectStackProtocolImplementation, manifestId, plan.items);
        } catch (err: any) {
            const resolved = resolveThrownHttpError(err, 500);
            ctx.logger?.error?.(`[MarketplaceInstallLocal] reading the translations ${manifestId} holds for its install failed: ${err?.message ?? err}`);
            return refuse(resolved.status, resolved.code, `Package '${manifestId}' cannot be installed: the translations it holds here could not `
                + `be read (${clientFacingFailureText(err, 'the reason is in the server log')}). Nothing was installed or written.`);
        }
        const { items, takenOver } = withEarlierItemsTakenOver(plan.items, named, heldTranslations);
        const replacedTexts = replacedTranslationTexts(items, heldTranslations);

        let created: boolean;
        try {
            const ensured = await ensure.call(protocol, { basePackageId: baseId });
            created = ensured.created === true;
            if (ensured.writable !== true) {
                return refuse(409, 'RESOURCE_CONFLICT',
                    `Package '${manifestId}' is installed here read-only, so its items cannot be written into it. The `
                    + `paired customization package of '${baseId}' is a writable package (ADR-0146 D3): remove the `
                    + 'read-only one first. Nothing was installed or written.',
                    { packageId: manifestId });
            }
        } catch (err: any) {
            const resolved = resolveThrownHttpError(err, 500);
            const fallback = `The paired customization package '${manifestId}' could not be ensured; the reason is in the server log.`;
            const message = pairDoorRefusalText(err, resolved, fallback);
            if (message === fallback) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] ensuring ${manifestId} for its install failed (${resolved.status} `
                    + `${resolved.code}): ${err?.message ?? err}`);
            }
            return refuse(resolved.status, resolved.code,
                `Package '${manifestId}' cannot be installed: ${message} Nothing was installed or written.`);
        }

        // 4. [#44074] The whole body, asked of the save door before its first
        //    write. The save door judges an item against its package, so the
        //    ensure door ran first; a pair it created goes again.
        // The slot holds the class: only it carries the doors asked for above.
        const facade = protocol as ObjectStackProtocolImplementation;
        const saves = undoableMetaItemSaves(facade, manifestId);
        // [#46731] The packages the file declares: the door judges each item by them.
        let declared: DeclaredFileDependencies;
        try {
            declared = await declareFileDependencies(facade, manifestId,
                () => (getInstalled(manifestId) as { manifest?: unknown } | undefined)?.manifest, declaredPackageManifest(converted));
        } catch (err: any) {
            const resolved = resolveThrownHttpError(err, 500);
            ctx.logger?.error?.(`[MarketplaceInstallLocal] declaring the dependencies of ${manifestId} for its install failed: ${err?.message ?? err}`);
            const residue = created ? await removeCreatedPair(remove.bind(protocol), manifestId, userId) : undefined;
            if (residue !== undefined) this.logCreatedPairResidue(ctx, manifestId, residue);
            return refuse(resolved.status, resolved.code, `Package '${manifestId}' cannot be installed: its dependencies could not be `
                + `declared (${clientFacingFailureText(err, 'the reason is in the server log')}). None of its items was written.`);
        }
        const takeBackDependencies = async () => {
            // A pair this install created is gone by now, unless something kept it.
            const why = declared.added.length === 0 || getInstalled(manifestId) === undefined ? undefined : await declared.undo();
            if (why !== undefined) {
                ctx.logger?.error?.(`[MarketplaceInstallLocal] the install of ${manifestId} failed, and the dependencies it added stay `
                    + `declared (${declared.added.join(', ')}): ${why}. Remove them from the package's dependencies.`);
            }
        };
        const check = await checkPairItems({
            protocol: facade, packageId: manifestId, items, actor: userId, refusalText: pairDoorRefusalText,
        });
        if (check.outcome !== 'clean') {
            // Nothing was written, so whatever the created pair holds is somebody else's.
            const { added, unread } = created ? await addedMeanwhile(saves) : { added: [] };
            const residue = created && added.length === 0
                ? unread ?? await removeCreatedPair(remove.bind(protocol), manifestId, userId) : undefined;
            if (residue !== undefined) this.logCreatedPairResidue(ctx, manifestId, residue);
            await takeBackDependencies();
            const pair = { ...(residue !== undefined ? { residue } : {}), added };
            if (check.outcome === 'refused') {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] the install of ${manifestId} into the pair of '${baseId}' was refused `
                    + `before anything was written: ${check.refused.map(({ refusal }) => `${refusal.type} '${refusal.name}' (${refusal.path}) `
                        + `${refusal.code}`).join(', ')}.`);
                return c.json(pairCheckRefusalBody({
                    packageId: manifestId, items, refused: check.refused, pair,
                    versionGapOf: (item) => (isVersionGapItem(versionGap, item) ? versionGap : undefined),
                }), check.refused[0].status as any);
            }
            const resolved = resolveThrownHttpError(check.error, 500);
            ctx.logger.error(`[MarketplaceInstallLocal] the check of ${manifestId} before its install failed at ${check.item.type} `
                + `'${check.item.name}' (${resolved.status} ${resolved.code}): ${(check.error as Error | undefined)?.message ?? check.error}`);
            return c.json(pairCheckFailureBody({
                packageId: manifestId, items, item: check.item, code: resolved.code, pair,
            }), resolved.status as any);
        }

        // 5. Every item, through the save door. A refusal here came after a
        //    clean check: two items of the body conflict, something changed in
        //    between, or the store failed. What was written is put back.
        const endedFlowAddresses = captureInstallFlowAddresses(ctx, c, manifestId);
        const written: Array<{ type: string; name: string }> = [];
        const emptied = new Map<string, string | undefined>();
        const planned = plannedObjectsOf(items);
        for (const [at, entry] of items.entries()) {
            try {
                const saved = await saves.save({
                    type: entry.type,
                    name: entry.name,
                    item: entry.item,
                    mode: 'publish',
                    packageId: manifestId,
                    ...planned,
                    ...fileItemTerms(entry.type),
                    ...(userId ? { actor: userId } : {}),
                });
                written.push({ type: entry.type, name: entry.name });
                if (entry.type === 'translation' && takenOver.has(entry.name)) emptied.set(entry.name, saved.version);
            } catch (err: any) {
                const notWritten = items.slice(at + 1).map((i) => ({ type: i.type, name: i.name }));
                // Logged here, at `error`, with the save's own words: the
                // install the operator asked for did not land. The answer says
                // the same, but its text withholds a reason the save door did
                // not declare.
                const status = resolveThrownHttpError(err, 500);
                ctx.logger.error(
                    `[MarketplaceInstallLocal] the install of ${manifestId} into the pair of '${baseId}' failed: `
                    + `${entry.type} '${entry.name}' (${entry.path}) was refused by the save door (${status.status} `
                    + `${status.code}): ${err?.message ?? err}. The ${written.length} item(s) written before it are put back`
                    + `${created ? ', and the pair this install created is removed again' : ''}. Correct the item and install the `
                    + 'package again.',
                );
                try {
                    return await this.pairInstallWriteFailure(c, ctx, remove.bind(protocol), {
                        manifestId, baseId, created, userId, err, failed: entry, written, notWritten, saves,
                        ...(isVersionGapItem(versionGap, entry) ? { versionGap } : {}),
                    });
                } finally {
                    await takeBackDependencies();
                }
            }
        }
        // [#46793] Last, because a removal cannot be put back: the emptied items
        // an earlier install left. One that stays holds no text.
        const stay = await removeTakenOverTranslations(facade, manifestId, emptied, userId);
        if (stay.length > 0) ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: ${stayingTranslationsSentence(stay)}`);
        const gone = [...emptied.keys()].filter((name) => !stay.some((one) => one.name === name));
        const kept = written.filter(({ type, name }) => type !== 'translation' || !gone.includes(name));
        const goneSentence = gone.length > 0 ? ` ${takenOverTranslationsSentence(gone)}` : '';
        const staySentence = stay.length > 0 ? ` ${stayingTranslationsSentence(stay)}` : '';
        if (replacedAdjustments.length > 0) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: `
                + pairReplacedAdjustmentsSentence(manifestId, replacedAdjustments));
        }
        if (replacedFields.length > 0) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: `
                + replacedExtensionFieldsSentence(manifestId, replacedFields));
        }
        if (replacedTexts.length > 0) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: `
                + replacedTranslationTextsSentence(manifestId, replacedTexts));
        }

        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] installed ${manifestId} into the writable pair of '${baseId}'`
            + `${created ? ', created by its ensure door,' : ''}: ${kept.length} item(s) written through the save door`
            + `${userId ? ` by ${userId}` : ''}. Nothing is registered as code or ledgered under '${manifestId}'.`
            + `${declared.added.length > 0 ? ` The pair now declares ${declared.added.join(', ')}, as the file does.` : ''}${goneSentence}`,
        );
        if (withheldMaps.length > 0) ctx.logger?.warn?.(withheldMapsLogLine(manifestId, 'into its writable pair', withheldMaps));
        await this.warnAgentsWithoutAiService(ctx, manifestId, manifest);
        const advisories = [...await uniqueRuleAdvisories(ctx, manifestId, itemDeclarations(items)), ...endedFlowAddresses()];
        return c.json({
            success: true,
            data: {
                // Each unique rule the database does not keep because stored rows
                // repeat the key. Omitted when there is none.
                ...(advisories.length > 0 ? { advisories } : {}),
                manifestId,
                version,
                versionId,
                installedAt: new Date().toISOString(),
                // What a pair install did, in place of a managed install's
                // `hotLoaded` / `storageDir`: the pair the items went into.
                customizationPair: { basePackageId: baseId, packageId: manifestId, created, writable: true },
                // [#46731] The dependencies the pair took over from the file. Omitted when none was new.
                ...(declared.added.length > 0 ? { addedDependencies: [...declared.added] } : {}),
                writtenCount: kept.length,
                written: kept,
                // [ADR-0168 D2] The access adjustments this install replaced
                // with another value (step 3c). Omitted when none was, so that
                // answer's key set is unchanged.
                ...(replacedAdjustments.length > 0
                    ? { replacedAdjustments, replacedAdjustmentsNote: pairReplacedAdjustmentsSentence(manifestId, replacedAdjustments) }
                    : {}),
                // The fields it removed or retyped (step 3c), omitted the same way.
                ...replacedExtensionFieldsAnswer(manifestId, replacedFields),
                // [#46793] The translated texts it took away, omitted the same way.
                ...replacedTranslationTextsAnswer(manifestId, replacedTexts),
                // [#28640 ruling ③A] Omitted when the export withheld none.
                ...(withheldMaps.length > 0 ? { withheldMaps: [...withheldMaps] } : {}),
                // [#30326] Omitted when the handshake checked the package's range.
                ...(protocolCheckSkipped !== undefined ? { protocolCheckSkipped } : {}),
                ...(plan.carriesSeedData
                    ? {
                        seeded: {
                            mode: 'skipped',
                            reason: 'a paired customization package installs its items, not data: its sample data was not loaded',
                        },
                    }
                    : {}),
                note: `The package's items are items of the writable pair '${manifestId}' of '${baseId}': served now, and `
                    + `editable here. Refresh the console to see them.${goneSentence}${staySentence}`,
            },
        }, 200);
    };

    /**
     * [#40333, ADR-0146 D3 merge questions 18, 20–22] Install the
     * organization customization package's export into THIS deployment's one
     * such package — its items, never its code. Mirrors
     * {@link installCustomizationPair}:
     *  1. the body is converted forward and walked into its items
     *     ({@link planCustomizationPairInstall}); a key with no item form, a
     *     nameless item or two items claiming one name refuse it whole;
     *  2. THE TYPE GATE, whole body: an item of a type the package does not
     *     take refuses the body, every such item named — nothing is written
     *     (merge question 18);
     *  3. the manifest is the export's, judged on the keys that describe the
     *     package (`organizationCustomizationManifestRefusal`, `export`
     *     shape): an export writes no `type` or `scope`;
     *  4. the ensure door answers the package, creating it when absent (its
     *     one creation path, merge question 20), its refusals answered as
     *     it states them;
     *  5. THE CHECK, whole body ([#42515, ruling 7968260606]
     *     `marketplace-install-local-organization-check.ts`): the save door is
     *     asked about every item before one is written. Any refusal answers
     *     one `422 INVALID_METADATA` listing every refused item and, for a
     *     permission set, every object it grants on that is missing here
     *     (`details.refused`); no item is written;
     *  6. every item through `saveMetaItem` with `mode: 'publish'` and the
     *     package as its package — object extensions, permission sets,
     *     positions, views, then translations — stating the objects the platform's own sets grant on here
     *     (`inheritedGrantObjects`) and the file's object extensions
     *     (`requestObjectExtensions`), as the check did. An item is saved
     *     whole over the held one of its name, so the answer names what that
     *     takes away: a removed or retyped field (`replacedFields`) and a
     *     translated text the file does not carry (`replacedTexts`).
     *
     * The install writes the package's items; it deletes none — an item the
     * package already holds that the body does not carry stays (merge
     * question 22). ⛔ The package is never deleted, created by this install
     * or not: it is never uninstalled (merge question 21), and an empty
     * package is the ensure door's own state. A write that fails after the
     * check passed (a store failure, or something changed in between) answers
     * failure, naming the item, with the save's own code and status, and lists
     * what was written (it stays published) and what was not. Nothing is
     * registered as code, ledgered or rehydrated at boot, and no install
     * disables it. Seed `data` is not loaded.
     */
    private installOrganizationCustomization = async (
        c: any,
        ctx: PluginContext,
        args: {
            manifest: Record<string, any>; manifestId: string;
            version: string; versionId: string; userId: string | null;
            /** [#28640 ruling ③A] The connector maps the export withheld ({@link judgeWithheldMaps}). */
            withheldMaps: readonly WithheldMap[];
            /** [#30326] The handshake admitted the package unchecked ({@link protocolCheckSkippedOf}). */
            protocolCheckSkipped: ProtocolCheckSkipped | undefined;
        },
    ): Promise<Response> => {
        const { manifest, manifestId, version, versionId, userId, withheldMaps, protocolCheckSkipped } = args;
        const refuse = (status: number, code: string, message: string, details?: Record<string, unknown>) =>
            c.json({ success: false, error: { code, message, ...(details ? { details } : {}) } }, status as any);
        const opening = `Package '${manifestId}' cannot be installed as the deployment's organization customization package`;

        // 1. The body, converted forward, walked into its items.
        const converted = flattenPackageBody(this.convertPackageBodyForward(ctx, manifest));
        const plan = planCustomizationPairInstall(converted, ORGANIZATION_CUSTOMIZATION_SUBJECT);
        if (!plan.ok) {
            const shown = plan.problems.slice(0, 5).join('; ');
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                `${opening}: ${shown}${plan.problems.length > 5 ? ` (+${plan.problems.length - 5} more)` : ''}. Nothing was `
                + 'installed or written.',
                { problems: [...plan.problems] });
        }

        // 2. The type gate, the whole body before any write.
        const wrongTypes = plan.items.flatMap((entry) => {
            const message = organizationCustomizationTypeRefusalMessage(entry.type, entry.name, 'install', entry.item);
            return message === undefined ? [] : [{ entry, message }];
        });
        if (wrongTypes.length > 0) {
            const named = wrongTypes.map(({ entry }) => `${entry.type} '${entry.name}' (\`${entry.path}\`)`);
            return refuse(UNRUNNABLE_REFUSAL_STATUS, UNRUNNABLE_REFUSAL_CODE,
                `${opening}: it takes positions, permission sets, views, object extensions and translations of Users and Organizations only (ADR-0146 D3), and the body carries `
                + `${named.slice(0, 5).join(', ')}${named.length > 5 ? ` (+${named.length - 5} more)` : ''}. Remove them from `
                + 'the body, or install them in another package. Nothing was installed or written.',
                { problems: wrongTypes.map(({ entry, message }) => `\`${entry.path}\`: ${message}`) });
        }

        // 3. The manifest, as the export writes it.
        const manifestRefusal = organizationCustomizationManifestRefusal(declaredPackageManifest(converted), { shape: 'export' });
        if (manifestRefusal !== undefined) {
            return refuse(400, 'PLUGIN_MANIFEST_INVALID', manifestRefusal.replace(/Nothing was installed\.$/, 'Nothing was installed or written.'));
        }

        // 4. The doors the write takes.
        let protocol: CustomizationPairInstaller | undefined;
        try { protocol = ctx.getService<CustomizationPairInstaller>('protocol'); } catch { /* no protocol service */ }
        const ensure = protocol?.ensureOrganizationCustomizationPackage;
        const save = protocol?.saveMetaItem;
        if (typeof ensure !== 'function' || typeof save !== 'function') {
            return refuse(503, 'SERVICE_UNAVAILABLE',
                `Package '${manifestId}' is the deployment's organization customization package, and this runtime cannot `
                + 'install it: its metadata protocol has no ensure door for it or no save door for its items. Upgrade '
                + '@objectstack/metadata-protocol alongside @objectstack/cloud-connection. Nothing was installed or written.');
        }
        let created: boolean;
        try {
            const ensured = await ensure.call(protocol, {});
            created = ensured.created === true;
            if (ensured.writable !== true) {
                return refuse(409, 'RESOURCE_CONFLICT',
                    `Package '${manifestId}' is installed here read-only, so its items cannot be written into it. The `
                    + 'organization customization package is a writable package (ADR-0146 D3). Nothing was installed or written.',
                    { packageId: manifestId });
            }
        } catch (err: any) {
            const resolved = resolveThrownHttpError(err, 500);
            const fallback = `The organization customization package '${manifestId}' could not be ensured; the reason is in the server log.`;
            const message = pairDoorRefusalText(err, resolved, fallback);
            if (message === fallback) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] ensuring ${manifestId} for its install failed (${resolved.status} `
                    + `${resolved.code}): ${err?.message ?? err}`);
            }
            return refuse(resolved.status, resolved.code,
                `Package '${manifestId}' cannot be installed: ${message} Nothing was installed or written.`);
        }

        // 5. The whole package, asked of the save door before its first write.
        //    One order here and in the writes below ({@link inOrganizationWriteOrder}).
        const items = inOrganizationWriteOrder(withTranslationsNamedAsStudioDoes(plan.items));
        let engine: unknown;
        try { engine = ctx.getService('objectql'); } catch { /* no data engine: no catalog, so nothing extra is accepted */ }
        // The fields the body's object extensions remove or retype here, read
        // before the first write ({@link replacedExtensionFields}).
        const replacedFields = replacedExtensionFields(
            items, heldExtensionFieldsOf((engine as { registry?: HeldExtensionFieldsRegistry } | undefined)?.registry, manifestId));
        const check = await checkOrganizationCustomizationItems({
            // The slot holds the class: only it carries the two doors asked for above.
            protocol: protocol as ObjectStackProtocolImplementation,
            engine, packageId: manifestId, items, actor: userId, refusalText: pairDoorRefusalText,
        });
        if (check.outcome === 'refused') {
            return c.json(organizationCheckRefusalBody({
                packageId: manifestId, itemCount: items.length, refused: check.refused, packageCreated: created,
            }), 422);
        }
        if (check.outcome === 'failed') {
            const resolved = resolveThrownHttpError(check.error, 500);
            ctx.logger.error(`[MarketplaceInstallLocal] the check of ${manifestId} before its install failed (${resolved.status} `
                + `${resolved.code}): ${(check.error as Error | undefined)?.message ?? check.error}`);
            return refuse(resolved.status, resolved.code,
                `Package '${manifestId}' was not installed: its items could not be checked; the reason is in the server log. `
                + nothingWrittenSentence(created));
        }

        // 6. Every item through the save door. A refusal here came after the
        //    check passed: something changed in between, or the store failed.
        const written: Array<{ type: string; name: string }> = [];
        for (const [at, entry] of items.entries()) {
            try {
                await save.call(protocol, {
                    type: entry.type,
                    name: entry.name,
                    item: entry.item,
                    mode: 'publish',
                    packageId: manifestId,
                    inheritedGrantObjects: check.inheritedGrantObjects, requestObjectExtensions: requestObjectExtensionsOf(items),
                    ...fileItemTerms(entry.type), ...(userId ? { actor: userId } : {}),
                });
                written.push({ type: entry.type, name: entry.name });
            } catch (err: any) {
                const notWritten = items.slice(at + 1).map((i) => ({ type: i.type, name: i.name }));
                // What was written stays published, so the fields it took are gone too.
                const wrote = (r: { type: string; name: string }) => written.some((w) => w.type === r.type && w.name === r.name);
                const replacedSoFar = replacedFields.filter(wrote);
                const textsSoFar = check.replacedTexts.filter(wrote);
                const resolved = resolveThrownHttpError(err, 500);
                ctx.logger.error(
                    `[MarketplaceInstallLocal] the install of ${manifestId} failed: ${entry.type} '${entry.name}' `
                    + `(${entry.path}) was refused by the save door (${resolved.status} ${resolved.code}): ${err?.message ?? err}. `
                    + `The package is kept${created ? ' (created by this install; it is never uninstalled)' : ''}: `
                    + `${written.length} item(s) written before it stay published, ${notWritten.length} were not written. `
                    + `${replacedSoFar.length > 0 ? `${replacedExtensionFieldsSentence(manifestId, replacedSoFar)} ` : ''}`
                    + `${textsSoFar.length > 0 ? `${replacedTranslationTextsSentence(manifestId, textsSoFar)} ` : ''}`
                    + 'Correct the item and install the package again.',
                );
                const reason = pairDoorRefusalText(err, resolved, 'the reason is in the server log');
                const cause = isPlainObject(err?.details) ? err.details : undefined;
                return c.json({
                    success: false,
                    error: {
                        code: resolved.code,
                        message: `Package '${manifestId}' was not fully installed: ${entry.type} '${entry.name}' `
                            + `(\`${entry.path}\`) could not be written — ${reason.replace(/[.\s]+$/, '')}. The package is kept — `
                            + 'it is never uninstalled (ADR-0146 D3) — so the items written before this one stay published '
                            + '(`details.written`), and the rest were not written (`details.notWritten`). Correct the item and '
                            + 'install again: every item is written again.',
                        details: {
                            failed: { type: entry.type, name: entry.name, path: entry.path },
                            written: [...written],
                            notWritten,
                            ...replacedExtensionFieldsAnswer(manifestId, replacedSoFar),
                            ...replacedTranslationTextsAnswer(manifestId, textsSoFar),
                            ...(cause ? { cause } : {}),
                        },
                    },
                }, resolved.status as any);
            }
        }
        if (replacedFields.length > 0) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: `
                + replacedExtensionFieldsSentence(manifestId, replacedFields));
        }
        if (check.replacedTexts.length > 0) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] install of ${manifestId}: `
                + replacedTranslationTextsSentence(manifestId, check.replacedTexts));
        }

        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] installed ${manifestId} into the deployment's organization customization package`
            + `${created ? ', created by its ensure door,' : ''}: ${written.length} item(s) written through the save door`
            + `${userId ? ` by ${userId}` : ''}. Nothing is registered as code or ledgered under '${manifestId}'.`,
        );
        const advisories = await uniqueRuleAdvisories(ctx, manifestId, itemDeclarations(items));
        return c.json({
            success: true,
            data: {
                // Each unique rule the database does not keep because stored rows
                // repeat the key. Omitted when there is none.
                ...(advisories.length > 0 ? { advisories } : {}),
                manifestId,
                version,
                versionId,
                installedAt: new Date().toISOString(),
                organizationCustomization: {
                    packageId: manifestId,
                    namespace: ORGANIZATION_CUSTOMIZATION_NAMESPACE,
                    created,
                    writable: true,
                },
                writtenCount: written.length,
                written,
                ...replacedExtensionFieldsAnswer(manifestId, replacedFields),
                ...replacedTranslationTextsAnswer(manifestId, check.replacedTexts),
                ...(withheldMaps.length > 0 ? { withheldMaps: [...withheldMaps] } : {}),
                ...(protocolCheckSkipped !== undefined ? { protocolCheckSkipped } : {}),
                ...(plan.carriesSeedData
                    ? {
                        seeded: {
                            mode: 'skipped',
                            reason: 'the organization customization package installs its items, not data: its sample data was not loaded',
                        },
                    }
                    : {}),
                note: `The package's items are items of the deployment's organization customization package '${manifestId}': `
                    + 'served now, and editable here. An item it already held that this body does not carry is kept. '
                    + 'Refresh the console to see them.',
            },
        }, 200);
    };

    /**
     * [ADR-0146 D3, #30106] The answer of a pair install whose item `failed`
     * at its write — failure, never success, with the save's own code and
     * status, naming the item.
     *
     * [#44074] What this install wrote is put back first, and the answer says
     * so in words and in `details.undone`: `written` lists the items the
     * install had written, not items that are live now. A pair the install
     * `created` is deleted again, so nothing of the package remains, unless
     * somebody changed or added one of its items meanwhile, or people hold
     * one: then the other items are taken back one by one, and the pair stays
     * with what was left. What a save changed beside its item and is not as it
     * was is named in both cases (`details.undone.leftBehind`).
     */
    private pairInstallWriteFailure = async (
        c: any,
        ctx: PluginContext,
        deletePackage: NonNullable<CustomizationPairInstaller['deletePackage']>,
        args: {
            manifestId: string; baseId: string; created: boolean; userId: string | null; err: any;
            failed: PairInstallItem;
            written: ReadonlyArray<{ type: string; name: string }>;
            notWritten: ReadonlyArray<{ type: string; name: string }>;
            saves: UndoableMetaItemSaves;
            /** [S43, ruling A] The failed item names content the app installed here lacks. */
            versionGap?: PairVersionGapNotice;
        },
    ): Promise<Response> => {
        const { manifestId, baseId, created, userId, err, failed, written, notWritten, saves, versionGap } = args;
        const resolved = resolveThrownHttpError(err, 500);
        // The caller logged the save's own words at `error` before handing
        // the failure here, so the fallback's promise of a log line holds.
        const fallback = 'the reason is in the server log';
        const reason = pairDoorRefusalText(err, resolved, fallback);
        // A pair nobody else touched goes whole. When that cannot be read, the
        // items are taken back one by one, each compared before it is touched.
        const { added, unread } = created ? await addedMeanwhile(saves) : { added: [] };
        const deleteWhole = created && added.length === 0 && unread === undefined;
        const untouched = deleteWhole && (await saves.keptItems().then((kept) => kept.length === 0, () => false));
        let undo: MetaItemSavesUndo | undefined = untouched ? undefined : await saves.undo({
            ...(userId ? { actor: userId } : {}),
            message: `put back: the install of package '${manifestId}' was not completed`,
        });
        let outcome: string;
        if (deleteWhole && (undo === undefined || undo.notUndone.length === 0)) {
            const residue = await removeCreatedPair(deletePackage, manifestId, userId);
            if (residue !== undefined) this.logCreatedPairResidue(ctx, manifestId, residue);
            // The items went with the package: what they changed beside themselves is settled now.
            undo ??= { restored: [], removed: [], notUndone: [], leftBehind: await saves.afterPackageDeleted() };
            outcome = (residue === undefined
                ? 'The package did not exist here before, and it was removed again with everything this install had written.'
                : `The package did not exist here before, and it could NOT be fully removed (${residue}): delete the package `
                    + `'${manifestId}' to finish.`)
                + `${wasLiveSentence(written)}${leftBehindSentences(undo.leftBehind)}`;
        } else {
            outcome = undoSentences(undo!, written);
            if (created && unread !== undefined) this.logCreatedPairResidue(ctx, manifestId, unread);
            if (created) {
                outcome += unread === undefined ? ` ${createdPairStays(manifestId, added)}`
                    : ` The package '${manifestId}' did not exist here before; it stays, because ${unread}.`;
            }
        }
        for (const item of undo!.notUndone) {
            ctx.logger?.error?.(`[MarketplaceInstallLocal] the install of ${manifestId} failed, and ${item.type} '${item.name}' was not put `
                + `back (${item.reason})${item.error !== undefined ? `: ${(item.error as Error | undefined)?.message ?? item.error}` : ''}.`);
        }
        for (const left of undo!.leftBehind) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] the install of ${manifestId} failed, and beside ${left.type} '${left.name}' this stays `
                + `as it left it: ${left.what}${left.error !== undefined ? ` (${(left.error as Error | undefined)?.message ?? left.error})` : ''}.`);
        }
        return c.json({
            success: false,
            error: {
                code: resolved.code,
                message: `Package '${manifestId}' was not installed into the pair of '${baseId}': ${failed.type} `
                    + `'${failed.name}' (\`${failed.path}\`) could not be written — ${reason.replace(/[.\s]+$/, '')}.`
                    + `${versionGap ? ` ${versionGap.describe}` : ''} ${outcome} ${resolved.status >= 500
                        ? 'Install again once the cause is resolved.' : 'Correct the item and install again.'}`,
                details: {
                    failed: { type: failed.type, name: failed.name, path: failed.path },
                    written: [...written],
                    notWritten: [...notWritten],
                    undone: undoneDetails(undo!),
                    ...addedDetails(added),
                    ...causeOf(err),
                    ...(versionGap ? { versionGap } : {}),
                },
            },
        }, resolved.status as any);
    };

    /** A pair a failed install created and could not remove: this environment holds what the install answered it did not leave. */
    private logCreatedPairResidue = (ctx: PluginContext, manifestId: string, residue: string): void => {
        ctx.logger?.error?.(
            `[MarketplaceInstallLocal] the install of ${manifestId} failed and the pair it created was NOT fully `
            + `removed (${residue}): this environment still holds a partial '${manifestId}' while the install `
            + `answered failure. Delete the package '${manifestId}' to remove it.`,
        );
    };

    /**
     * [M2/M3, contract reviews 7889587738 and 7890281103] Each package this
     * artifact delivers (its own id and every `packages[]` member) that
     * ANOTHER install unit holds here: another ledger entry (its own id, or an
     * artifact that carries it as a member), this runtime's local code, a
     * registered package no ledger entry accounts for, or a ledger file named
     * after the package that cannot be read. A package id belongs to one
     * install unit, so the access upgrade check has one installed version to
     * compare and the S32 record one entry to land in. The unit this artifact
     * re-installs (its own ledger entry, with the members it stored) is not
     * another, unless another entry holds the package too (the known limit,
     * {@link HeldElsewhere.alsoHeldBy}). An unreadable `packages[]` names
     * nothing here: the resolver's own refusal answers it before this step.
     *
     * [N17] Known limit: a ledger file that cannot be read is seen by its file
     * name alone. A package only that file's artifact carried, and that this
     * process never registered, is not seen here, and the install is admitted.
     * What the file carried cannot be known, so the one way to close this
     * would refuse every install while any record file is unreadable.
     */
    private packagesHeldElsewhere = (
        ctx: PluginContext,
        manifestId: string,
        converted: unknown,
    ): { held: HeldElsewhere[]; ownLeftovers: string[] } => {
        let members: Array<Record<string, unknown>>;
        try { members = stackPackageBodies(converted); } catch { return { held: [], ownLeftovers: [] }; }
        const delivered = [...new Set([manifestId, ...members.map((m) => m.id).filter((id): id is string => typeof id === 'string' && id !== '')])];
        const own = this.ledger.read(manifestId).entry;
        const ownUnit = new Set<string>(own ? [manifestId, ...memberIdsOfManifest(own.manifest)] : [manifestId]);
        const listing = this.ledger.list();
        const others = listing.entries.filter((e) => e.manifestId !== manifestId);
        // [N17] A ledger file that cannot be read is an install this door
        // cannot see into: the package its file is named after is held by it,
        // and any member it carried goes unseen (the known limit above).
        const unreadable = new Set(listing.skipped.map((s) => s.file));
        const held: HeldElsewhere[] = [];
        const ownLeftovers: string[] = [];
        for (const id of delivered) {
            const carrier = others.find((e) => e.manifestId === id || memberIdsOfManifest(e.manifest).includes(id));
            if (carrier) {
                held.push({
                    package: id, kind: 'install', install: carrier.manifestId, heldBy: `the install of '${carrier.manifestId}'`,
                    // [S4, ruling 7897899114 「列为已知限制」] This artifact's own install holds it too.
                    ...(own && ownUnit.has(id) ? { alsoHeldBy: manifestId } : {}),
                });
                continue;
            }
            if (ownUnit.has(id)) continue;
            const file = this.ledger.fileNameOf(id);
            if (unreadable.has(file)) {
                held.push({ package: id, kind: 'unreadable', file, heldBy: `an install whose record file '${file}' cannot be read` });
                continue;
            }
            const known = this.findConflict(ctx, id);
            if (known === 'user-code') {
                held.push({ package: id, kind: 'local-code', heldBy: "this runtime's local code" });
            } else if (known === 'marketplace') {
                // [S5] Registered with no ledger entry: this artifact's own
                // leftover (it registered the id in this process) is its unit,
                // and its re-delivery is an upgrade (M4); anything else is an
                // install whose record is gone.
                if (this.registeredBy.get(id) === manifestId) ownLeftovers.push(id);
                else held.push({ package: id, kind: 'unrecorded', heldBy: 'an earlier install whose record this runtime no longer holds' });
            }
        }
        return { held, ownLeftovers };
    };

    /** [S5] Records every package id a successful register of `manifestId`'s artifact delivered. */
    private noteRegisteredBy = (manifestId: string, converted: unknown): void => {
        this.registeredBy.set(manifestId, manifestId);
        let members: Array<Record<string, unknown>>;
        try { members = stackPackageBodies(converted); } catch { return; }
        for (const m of members) if (typeof m.id === 'string' && m.id !== '') this.registeredBy.set(m.id, manifestId);
    };

    /**
     * Detect whether `manifestId` is already known to the kernel and classify
     * the source so we can refuse vs upgrade gracefully.
     *
     *   'none'         — fresh install
     *   'marketplace'  — previously installed by this plugin (allow upgrade)
     *   'user-code'    — defined by AppPlugin from objectstack.config.ts
     *                    (refuse to avoid silently overwriting authored code)
     */
    private findConflict = (ctx: PluginContext, manifestId: string): 'none' | 'marketplace' | 'user-code' => {
        // 1. A live ledger entry is the authoritative "we installed this" record.
        if (this.ledger.has(manifestId)) {
            return 'marketplace';
        }
        // 2. Present in the engine registry AND captured at boot before we
        //    rehydrated — genuine user/config code. Refuse to overwrite.
        if (this.bootUserCodeIds.has(manifestId)) {
            return 'user-code';
        }
        // 3. Registered, but neither in the ledger nor in the boot snapshot.
        //    This is an ORPHANED marketplace install — its ledger entry was
        //    lost/renamed/corrupted (e.g. a half-finished upgrade left a
        //    `.bak`). It is NOT user code, so treat it as a marketplace package
        //    and let the upgrade overwrite it, rather than refusing with a
        //    misleading "defined by this runtime's local code" error.
        try {
            const ql: any = ctx.getService('objectql');
            const packages: any[] = ql?.registry?.getAllPackages?.() ?? [];
            if (packages.some((p: any) => manifestIdOf(p) === manifestId)) {
                return 'marketplace';
            }
        } catch { /* objectql not registered yet — treat as fresh */ }
        return 'none';
    };

    /**
     * [epic cloud#3652 Q3, #30884] The package body the engine registry serves
     * under `manifestId` — the row {@link findConflict} step 3 finds for an
     * orphaned install — or `undefined` when there is none, or it carries no
     * body. Step 2c′ compares against it when the ledger holds no record.
     *
     * One row, the one {@link findConflict} matches: for an artifact that
     * bundles several packages, the other packages' rows are not folded in,
     * so their objects read as added (never refused) rather than compared.
     */
    private registeredPackageBody = (ctx: PluginContext, manifestId: string): unknown => {
        try {
            const ql = ctx.getService<OverrideGateEngine>('objectql');
            const packages = ql?.registry?.getAllPackages?.();
            const row = Array.isArray(packages) ? packages.find((p: unknown) => manifestIdOf(p) === manifestId) : undefined;
            return row?.manifest && typeof row.manifest === 'object' ? row.manifest : undefined;
        } catch { return undefined; }
    };

    /**
     * Record the manifest ids the engine registry already holds, called once at
     * `kernel:ready` before rehydrate. Best-effort: a missing/empty registry
     * just yields an empty snapshot (every later install is treated as fresh).
     */
    private captureBootUserCodeIds = (ctx: PluginContext): void => {
        try {
            const ql: any = ctx.getService('objectql');
            const packages: any[] = ql?.registry?.getAllPackages?.() ?? [];
            for (const p of packages) {
                const id = manifestIdOf(p);
                if (id) this.bootUserCodeIds.add(id);
            }
        } catch { /* objectql not ready — leave snapshot empty */ }
    };

    /**
     * Pull a userId out of the request's better-auth session, if any.
     * Returns null when there is no signed-in user. v1 does not check
     * admin role — UI gating + the auth requirement is sufficient for
     * dev / single-tenant runtimes. Stricter checks can be layered on
     * via a middleware in cloud-hosted multi-tenant deployments.
     */
    /**
     * POST /api/v1/marketplace/install-local/:manifestId/reseed-sample-data
     *
     * Re-runs SeedLoaderService against the cached manifest's `data` arrays,
     * each dataset in the mode the installed body carries ([#30081] the spec
     * default `ignore`, create-only, when it declares none). Idempotent.
     * Useful when:
     *   • The user installed an app and skipped sample data
     *   • A purge was undone, or demo rows were deleted
     * It puts back the rows that are missing and leaves an edited row as it
     * is; to get the shipped values back over edits, purge first, then
     * reseed. A ledger entry installed from an artifact built before #30081
     * carries a written `mode: "upsert"` and still writes the shipped values
     * back on every reseed until the rebuilt artifact is re-installed.
     *
     * A success answers the loader's four counts — `inserted`, `updated`,
     * `skipped`, `errors` — so the caller sees why nothing changed. A run over
     * an intact baseline (every declared record already present, so all of
     * them `skipped`) is a success with `inserted: 0`: being idempotent, the
     * reseed has reached the state it exists to reach. `422 RESEED_NO_ROWS` is
     * kept for a run that wrote nothing because records failed (`errors`), or
     * because the loader had no record to process for this runtime.
     *
     * Multi-tenant: requires an active organization on the session (same
     * rule as install seed path). A walled session with none is refused with
     * ADR-0123 D2 / D4's answer ({@link noActiveOrganizationRefusal}); the
     * reseed's other declines (no seed datasets, no data engine or metadata
     * service, a seed run that threw) stay `400 RESEED_SKIPPED`.
     *
     * [#21834] An entry whose declared protocol range excludes this runtime is
     * refused first, with the install route's `422 OS_PROTOCOL_INCOMPATIBLE`
     * ({@link refuseProtocolIncompatibleEntry}): ahead of the side effects,
     * because both of those answers are decided after them.
     *
     * [#24040] An entry the handshake admits is then converted forward once
     * (ADR-0087 D2, {@link convertPackageBodyForward}), as the install and the
     * rehydrate convert it, so the side effects reload the same translations
     * and seed the same datasets the other two loads of that body do. A body
     * with no declared range comes back unchanged.
     *
     * [#31425] An UNMANAGED COPY (no ledger entry) is reseeded from its seed
     * receipt through the purge's own read of it ({@link
     * unmanagedCopySeedDatasets}): a base this door copied and no other (404
     * otherwise), `400 RESEED_SKIPPED` for a copy made without the sample data,
     * the purge's `503` for a receipt that was not read. The answer is the
     * same four counts; a copy has no ledger flags to write.
     */
    private handleReseed = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Reseeding sample data');
        if (!admission.ok) return admission.response;
        const manifestId = String(c.req.param?.('manifestId') ?? c.req.params?.manifestId ?? '').trim();
        if (!manifestId) {
            return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: 'manifestId path param required.' } }, 400);
        }
        // [#31425] An unmanaged copy writes no install-ledger entry: its base
        // holds the seed receipt, and the reseed loads from it — the purge's own
        // read of it ({@link unmanagedCopySeedDatasets}), for a base this door
        // copied and no other. It is also how a copy whose first load failed
        // (`seed-receipt-unread`, `seed-error`) is loaded again.
        if (!this.ledger.has(manifestId)) {
            const copy = await this.unmanagedCopySeedDatasets(ctx, manifestId);
            if (copy === null) {
                return c.json({ success: false, error: noSampleDataInstallError(ctx, manifestId, 'reseed') }, 404);
            }
            if ('notSeeded' in copy) {
                return c.json({
                    success: false,
                    error: {
                        code: 'RESEED_SKIPPED',
                        message: `Reseed did not run: No sample data was copied into '${manifestId}': it was installed `
                            + 'unmanaged without `seedSampleData`, so it holds no seed receipt to load from.',
                    },
                }, 400);
            }
            if ('failure' in copy) return this.unreadableCopyReceipt(c, ctx, manifestId, copy, 'reseed');
            if (copy.datasets.length === 0) {
                return c.json({
                    success: false,
                    error: {
                        code: 'RESEED_SKIPPED',
                        message: `Reseed did not run: the sample data receipt of '${manifestId}' holds no seed item any more.`,
                    },
                }, 400);
            }
            const seeded = await this.seedUnmanagedCopy(c, ctx, {
                app: unmanagedCopyBaseManifest(ctx, manifestId),
                appId: manifestId,
                targetPackageId: manifestId,
                datasets: copy.datasets,
                userId: admission.userId,
                door: 'reseed',
            });
            return this.reseedAnswer(c, hasSampleData(copy.datasets), manifestId, seeded, null);
        }
        // #5426 — `has()` above already answered "is it installed", so reaching
        // this with no entry means the file is THERE and unreadable. The reason
        // travels to the operator instead of dying in a `catch`.
        const { entry, failure } = this.ledger.read(manifestId);
        if (!entry) {
            return this.unreadableLedgerEntry(c, ctx, manifestId, failure, 'reseed sample data');
        }
        // [#21834] ADR-0087 D1: the entry is judged before `applySideEffects`
        // loads its translations and merges its seed datasets.
        const incompatible = this.refuseProtocolIncompatibleEntry(c, entry);
        if (incompatible) return incompatible;

        // [#24040] ADR-0087 D2 — a reseed is a load of the ledger body too: the
        // body is converted forward ONCE here ({@link convertPackageBodyForward}),
        // after the handshake above judged the entry as stored, exactly as the
        // install and the rehydrate convert it, and that converted body is what
        // the side effects reload (its translations) and seed (its datasets).
        // The ledger keeps the body as installed: `entry` is written back below
        // with its `manifest` untouched.
        const converted = this.convertPackageBodyForward(ctx, entry.manifest);
        const summary = await this.applySideEffects(ctx, converted, { seedNow: true, c, door: 'reseed', userId: admission.userId });
        return this.reseedAnswer(c, hasSampleData(seedDatasetsOf(converted)), manifestId, summary.seeded, entry);
    };

    /**
     * The reseed's answer to one seed run ({@link handleReseed}), for a ledger
     * `entry` and for an unmanaged copy (`entry` null, #31425) alike; for an
     * entry, the ledger's sample-data flags once the rows are there.
     */
    private reseedAnswer = async (
        c: any,
        withSampleData: boolean,
        manifestId: string,
        seeded: { mode: string; inserted?: number; updated?: number; skipped?: number; errors?: number; reason?: string; errorSample?: string; objects?: SeedObjectTally[] },
        entry: InstalledEntry | null,
    ): Promise<Response> => {
        const summary = { seeded };
        // [ADR-0123 D2 / D4] A walled session with no active organization: the
        // reseed is a tenant-scoped write with no organization to write under.
        if (summary.seeded.mode === 'refused') {
            return c.json({
                success: false,
                error: { code: NO_ACTIVE_ORGANIZATION_CODE, message: summary.seeded.reason },
            }, NO_ACTIVE_ORGANIZATION_STATUS);
        }
        if (summary.seeded.mode === 'skipped') {
            return c.json({
                success: false,
                error: {
                    code: 'RESEED_SKIPPED',
                    message: `Reseed did not run: ${summary.seeded.reason ?? 'unknown reason'}`,
                },
            }, 400);
        }

        const inserted = summary.seeded.inserted ?? 0;
        const updated = summary.seeded.updated ?? 0;
        const skipped = summary.seeded.skipped ?? 0;
        const errors = summary.seeded.errors ?? 0;
        const wrote = inserted + updated > 0;
        // The loader reconciles `inserted + updated + skipped + errored`
        // against the records it processes for this runtime (`SeedLoadResult`
        // in `@objectstack/spec/data`), so a clean run with nothing written and
        // `skipped > 0` found every one of them already present: the intact
        // baseline, which is a success. With `skipped` at 0 as well, it
        // processed no record at all.
        const intactBaseline = !wrote && errors === 0 && skipped > 0;

        // HONEST RESULT: the loader runs row-by-row and counts write failures
        // (locked DB, missing table, validation reject) into `errors` rather
        // than throwing. Previously this handler returned success — and flipped
        // `withSampleData` to true — even when every row failed, so the UI said
        // "done" while the database stayed empty. Treat a run that landed no
        // rows as a failure and report why — unless every row it would have
        // written is already there.
        if (!wrote && !intactBaseline) {
            return c.json({
                success: false,
                error: {
                    code: 'RESEED_NO_ROWS',
                    message: errors > 0
                        ? `Reseed wrote no rows (${errors} error${errors === 1 ? '' : 's'}).${summary.seeded.errorSample ? ` First error: ${summary.seeded.errorSample}` : ''}`
                        : 'Reseed wrote no rows. The package declares no seedable records for this runtime.',
                    details: { inserted, updated, errors },
                },
            }, 422);
        }

        // Only mark the install as carrying sample data once its rows are
        // there: landed by this run, or found already present by it. An
        // unmanaged copy has no ledger entry to flag.
        if (entry) {
            try {
                entry.withSampleData = withSampleData;
                entry.sampleDataPurged = false;
                delete entry.sampleDataNotLoaded; // [#39798] the load it offered has run
                await this.saveEntry(entry);
            } catch { /* non-fatal */ }
        }

        // [#48059] The answer counts sample rows; the run wrote the needed ones too.
        const needed = neededRowsOf(summary.seeded.objects);
        return c.json({
            success: true,
            data: {
                manifestId,
                inserted: inserted - needed.inserted,
                updated: updated - needed.updated,
                skipped: skipped - needed.skipped,
                errors,
                withSampleData,
            },
        }, 200);
    };

    /**
     * POST /api/v1/marketplace/install-local/:manifestId/purge-sample-data
     *
     * Deletes the rows the cached manifest's seed datasets put in the
     * database, THROUGH THE OBJECTQL ENGINE, so the deletes run every
     * lifecycle hook (audit, sharing, storage, the package's own) — the same
     * posture the seed was written with (`SEED_WRITE_EXECUTION_CONTEXT`).
     * {@link purgeSeedRows} carries the rules; this handler supplies the scope.
     *
     *   • A seed row is matched by the seed's own key — each dataset's
     *     `externalId`, the key the install and the reseed match on.
     *     A row whose key no seed record declares (user-authored data) is never
     *     touched; a key carried by more than one row in scope is not guessed.
     *   • [#43160] A seed row whose delete would take a record the seed did
     *     not create along (the engine cascades to a line item somebody added
     *     to a sample opportunity) stays, with the seed rows that record needs.
     *     The answer's `kept` counts them by reason and is absent when none
     *     stayed; `withSampleData` is then `true`, as the listing reads it.
     *   • Scope is the install's: under an organization wall, the caller's
     *     active organization (the same `organizationWallActive` +
     *     `resolveActiveOrgId` the install and reseed seed under), and a session
     *     with none is refused the way reseed refuses it: ADR-0123 D2 / D4's
     *     `403 PERMISSION_DENIED` naming the missing active organization
     *     ({@link noActiveOrganizationRefusal}). Without a wall the
     *     deployment is one logical tenant and the match is table-wide, as the
     *     loader's upsert match is.
     *   • Children are deleted before parents — the reverse of the loader's own
     *     dependency order.
     *
     * `skipped` counts seed records no row in scope carries (already deleted);
     * `errors` counts records that could not be purged — refused by the engine,
     * not identifiable, or not judged because a read failed — each reason logged.
     *
     * [#21834] An entry whose declared protocol range excludes this runtime is
     * refused first, with the install route's `422 OS_PROTOCOL_INCOMPATIBLE`
     * ({@link refuseProtocolIncompatibleEntry}): no row is deleted and the
     * ledger's `withSampleData` / `sampleDataPurged` are not rewritten.
     */
    private handlePurge = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Purging sample data');
        if (!admission.ok) return admission.response;
        const manifestId = String(c.req.param?.('manifestId') ?? c.req.params?.manifestId ?? '').trim();
        if (!manifestId) {
            return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: 'manifestId path param required.' } }, 400);
        }
        // [#30808] An unmanaged copy writes no install-ledger entry: its base
        // holds the seed receipt instead, and the purge deletes by it — for a
        // base this door copied ({@link UnmanagedCopyRecord}) and no other.
        if (!this.ledger.has(manifestId)) {
            const copy = await this.unmanagedCopySeedDatasets(ctx, manifestId);
            if (copy === null) {
                return c.json({ success: false, error: noSampleDataInstallError(ctx, manifestId, 'purge') }, 404);
            }
            if ('notSeeded' in copy) {
                return c.json({
                    success: false,
                    error: {
                        code: 'NOTHING_TO_PURGE',
                        message: `No sample data was copied into '${manifestId}': it was installed unmanaged without `
                            + '`seedSampleData`. Nothing was deleted.',
                    },
                }, 400);
            }
            if ('failure' in copy) return this.unreadableCopyReceipt(c, ctx, manifestId, copy, 'purge');
            return this.purgeSeedDatasets(c, ctx, manifestId, copy.datasets, null,
                `The sample data receipt of '${manifestId}' holds no seed item any more, so no row can be matched. Nothing was deleted.`);
        }
        // #5426 — same shape as reseed: `has()` said the file is there, so a
        // missing entry here is an unreadable one, and the operator gets the
        // reason rather than a sentence that points at itself.
        const { entry, failure } = this.ledger.read(manifestId);
        if (!entry) {
            return this.unreadableLedgerEntry(c, ctx, manifestId, failure, 'purge sample data');
        }
        // [#21834] ADR-0087 D1: the entry is judged before any row is matched,
        // deleted, or the ledger is written.
        const incompatible = this.refuseProtocolIncompatibleEntry(c, entry);
        if (incompatible) return incompatible;

        const read = this.ledgerSeedDatasets(c, ctx, manifestId, entry, 'purge sample data');
        if ('response' in read) return read.response;
        return this.purgeSeedDatasets(c, ctx, manifestId, read.datasets, entry);
    };

    /**
     * [#34336] The seed datasets of a ledger entry the purge or the count acts
     * on ({@link seedDatasetsOf}), or — when the resolver refuses the entry's
     * body (a malformed `packages`, ADR-0112) — the answer the two doors give
     * an unreadable entry ({@link unreadableLedgerEntry}), naming the ledger
     * file and quoting the refusal, instead of a throw that reaches the route's
     * error path with no entry named.
     */
    private ledgerSeedDatasets = (
        c: any,
        ctx: PluginContext,
        manifestId: string,
        entry: InstalledEntry,
        attempted: string,
    ): { datasets: PurgeSeedDataset[] } | { response: Response } => {
        try {
            // [#41203] Converted as the reseed converts it: the ledger keeps
            // the body as installed (ADR-0087 D2).
            return { datasets: seedDatasetsOf(this.convertPackageBodyForward(ctx, entry.manifest)) };
        } catch (cause) {
            return {
                response: this.unreadableLedgerEntry(c, ctx, manifestId, { file: this.ledger.fileNameOf(manifestId), cause }, attempted),
            };
        }
    };

    /**
     * [#30808] Remove the door's record of a copy when its base is uninstalled
     * (the protocol's uninstall cleanups, which `deletePackage` runs), so a
     * later base under the same id is never taken for the copy. A protocol
     * without the cleanup registry leaves the records as they are; the purge
     * still answers 404 for a record whose base is gone.
     */
    private registerUnmanagedCopyCleanup = (ctx: PluginContext): void => {
        let protocol: { registerUninstallCleanup?: (name: string, cleanup: UninstallCleanup) => void } | undefined;
        try { protocol = ctx.getService<typeof protocol>('protocol'); } catch { return; /* no protocol service */ }
        if (!protocol || typeof protocol.registerUninstallCleanup !== 'function') return;
        protocol.registerUninstallCleanup(UNMANAGED_COPY_RECORD_UNINSTALL_CLEANUP, async ({ packageId }) => {
            try {
                return { success: true, removed: (await this.unmanagedCopies.remove(packageId)) ? 1 : 0 };
            } catch (err: any) {
                return { success: false, removed: 0, error: String(err?.message ?? err) };
            }
        });
    };

    /**
     * [#30808, #31425] The datasets the sample-data doors act on for an
     * UNMANAGED COPY — the purge deletes by them, the reseed loads them, the
     * count matches them: its base's seed receipt
     * ({@link readUnmanagedCopySeedReceipt}), the ONE read of it these doors
     * share. `null` — the doors' 404, as for no install at all — when `packageId` is no
     * installed writable base (asked first, so a removed base never reaches
     * its record), is no copy this door made ({@link UnmanagedCopyRecord}),
     * or is a later base under the copy's id (the package store's row is gone
     * or carries another `created_at`); `notSeeded` for a copy made without
     * the sample data; `failure` when the record (`recordFile` set), the
     * package store, or the receipt could not be read. The package store's
     * `get` answers `null` for an ordinary driver error (it logs it and throws
     * only its seam-unreadable refusal), so a passing store error is a 404
     * here, not a 503: the purge fails closed and deletes nothing.
     */
    private unmanagedCopySeedDatasets = async (
        ctx: PluginContext,
        packageId: string,
    ): Promise<{ datasets: PurgeSeedDataset[] } | { notSeeded: true } | { failure: string; recordFile?: string } | null> => {
        let ql: NamespaceHoldingEngine | undefined;
        try { ql = ctx.getService<NamespaceHoldingEngine>('objectql'); } catch { return null; /* no data engine — no base */ }
        if (!ql?.registry?.getPackage?.(packageId) || !isWritablePackage(ql, packageId)) return null;
        const record = await this.unmanagedCopies.read(packageId);
        if (record.failure !== undefined) {
            return { failure: record.failure, ...(record.file !== undefined ? { recordFile: record.file } : {}) };
        }
        if (record.entry === null) return null;
        const recorded = record.entry.instance;
        if (recorded !== undefined) {
            let store: Partial<UnmanagedCopyPackageStore> | undefined;
            try { store = ctx.getService<Partial<UnmanagedCopyPackageStore>>('package'); } catch { return null; /* no package store — the instance cannot be shown */ }
            if (typeof store?.get !== 'function') return null;
            let held: UnmanagedCopyInstance | null | undefined;
            try {
                held = await readUnmanagedCopyInstance(store as UnmanagedCopyPackageStore, packageId, recorded.version);
            } catch (err: any) {
                return { failure: `the package store could not be read for '${packageId}' (${err?.message ?? err})` };
            }
            if (!held || held.createdAt !== recorded.createdAt) return null;
        }
        if (!record.entry.seeded) return { notSeeded: true };
        const listed = await this.unmanagedCopySeedNames(ctx, packageId);
        if (listed.failure !== undefined) return { failure: listed.failure };
        const receipt = await this.readUnmanagedCopySeedReceipt(ctx, packageId, listed.names);
        return receipt.failure !== undefined ? { failure: receipt.failure } : { datasets: receipt.datasets };
    };

    /**
     * [#30808, #31425] The sample-data doors' answer for a copy whose record,
     * base row or receipt could not be read ({@link unmanagedCopySeedDatasets}):
     * `503 SERVICE_UNAVAILABLE`, never "no sample data". The door's own record
     * names the local file to repair; a receipt or a base row the stores did
     * not answer names no file, and a retry is the remedy. The store's text
     * goes to the log only.
     */
    private unreadableCopyReceipt = (
        c: any,
        ctx: PluginContext,
        manifestId: string,
        copy: { failure: string; recordFile?: string },
        door: 'purge' | 'reseed' | 'count',
    ): Response => {
        const act = door === 'purge' ? 'purged' : door === 'reseed' ? 'reseeded' : 'counted';
        const nothing = door === 'purge' ? 'Nothing was deleted.' : door === 'reseed' ? 'Nothing was written.' : 'Nothing was counted.';
        ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${door} of the unmanaged copy ${manifestId} refused: ${copy.failure}`);
        const message = copy.recordFile !== undefined
            ? `The sample data of '${manifestId}' cannot be ${act} now: this door's record of the copy could not be `
                + `read (${copy.failure}). Repair ${copy.recordFile}; removing it leaves this copy out of the sample-data `
                + `doors' reach. ${nothing}`
            : `The sample data of '${manifestId}' cannot be ${act} now: this door's record of the copy, its seed items or `
                + `its base's row could not be read, and a receipt that was not read is never taken for "no sample data". `
                + `${nothing} Retry once the database, the metadata and package stores answer.`;
        return c.json({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message } }, 503);
    };

    /**
     * [#30964, cloud#3624 ruling A「两边审计」] Hand the `audit` slot's
     * package lifecycle writer one `package_unmanaged_import` event — the
     * copy's result, which only the environment knows. The row's shape is
     * `@objectstack/plugin-audit`'s (`package-lifecycle-audit.ts`); this door
     * hands an event, never a row. A host with no audit plugin has no ledger,
     * so the call is skipped; a slot that throws anyway is logged, never
     * answered: the copy's answer is the copy's, whatever the ledger does.
     * [#31481] On a grant-path call (`c`, {@link installForGrant}) the call is
     * marked audited, so its refusal is not handed a second event.
     */
    private recordUnmanagedImport = async (c: any, ctx: PluginContext, event: UnmanagedImportAuditEvent): Promise<void> => {
        const call = this.grantCalls.get(c);
        if (call) call.audited = true;
        let audit: UnmanagedImportAuditSurface | undefined;
        try { audit = ctx.getService<UnmanagedImportAuditSurface>('audit'); } catch { return; /* no audit plugin */ }
        await recordUnmanagedImportEvent(audit, ctx.logger, 'MarketplaceInstallLocal', event);
    };

    /**
     * [#30808, #31530] The base instance a new copy's record is tied to: the
     * base's `sys_packages` row (`version`, `created_at`) as the import's own
     * write answered it (`baseInstance`), never a read of the store after
     * the import. A read could meet a passing store fault, which the store's
     * `get` answers as `null`, and leave the copy unrecorded for good (#31425).
     * No `instance` on a runtime with no `package` service (the record's
     * reach is then by id alone: the residual its module docblock states). A
     * `failure`, and so no record, when there is a `package` service but the
     * import named no stored row (a package service that states no stamp):
     * the copy then stays unrecorded and `copyRecord` says so, failing closed
     * as before. The purge, reseed and count doors read the row again and
     * compare it with this instance ({@link readUnmanagedCopyInstance}).
     */
    private unmanagedCopyInstance = (
        ctx: PluginContext,
        baseId: string,
        stored: { version?: unknown; createdAt?: unknown } | undefined,
    ): { instance?: UnmanagedCopyInstance } | { failure: string } => {
        if (typeof stored?.version === 'string' && stored.version !== ''
            && typeof stored.createdAt === 'string' && stored.createdAt !== '') {
            return { instance: { version: stored.version, createdAt: stored.createdAt } };
        }
        let store: Partial<UnmanagedCopyPackageStore> | undefined;
        try { store = ctx.getService<Partial<UnmanagedCopyPackageStore>>('package'); } catch { return {}; /* no package store */ }
        if (typeof store?.get !== 'function') return {};
        return { failure: `the import named no stored row of '${baseId}' (its package store stated no version and created_at)` };
    };

    /**
     * The purge of `datasets` in the install's scope ({@link handlePurge}):
     * the matcher and the deletes of {@link purgeSeedRows}, then, for a
     * ledger `entry`, the ledger's sample-data flags. An unmanaged copy
     * (`entry` null) has no ledger entry to flag.
     */
    private purgeSeedDatasets = async (
        c: any,
        ctx: PluginContext,
        manifestId: string,
        datasets: PurgeSeedDataset[],
        entry: InstalledEntry | null,
        nothingToPurge = 'This package declares no seed datasets.',
    ): Promise<Response> => {

        if (datasets.length === 0) {
            return c.json({
                success: false,
                error: { code: 'NOTHING_TO_PURGE', message: nothingToPurge },
            }, 400);
        }
        // [#48059] Every dataset declares `sample: false`.
        if (!hasSampleData(datasets)) {
            return c.json({
                success: false,
                error: { code: 'NOTHING_TO_PURGE', message: 'This package has no sample data: the app needs the records it loads. Nothing was deleted.' },
            }, 400);
        }

        // The data engine the seed was written through, and the metadata its
        // dependency order is read from — the pair the seed run itself needs.
        let ql: IObjectQLEngine | undefined;
        let metadata: IMetadataService | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }
        try { metadata = ctx.getService<IMetadataService>('metadata'); } catch { /* no metadata service */ }
        if (!ql || !metadata) {
            return c.json({
                success: false,
                error: {
                    code: 'DRIVER_UNAVAILABLE',
                    message: 'The data engine (objectql) or the metadata service is not available on this runtime — cannot purge sample data.',
                },
            }, 500);
        }

        // Scope: the one the install and the reseed seed under (applySideEffects).
        let organizationId: string | undefined;
        if (organizationWallActive(ctx)) {
            const resolved = await this.resolveActiveOrgId(c, ctx);
            if (!resolved) {
                return c.json({
                    success: false,
                    error: { code: NO_ACTIVE_ORGANIZATION_CODE, message: noActiveOrganizationRefusal('purge') },
                }, NO_ACTIVE_ORGANIZATION_STATUS);
            }
            organizationId = resolved;
        }

        const { SeedLoaderService } = await import('@objectstack/runtime');
        const loader = new (SeedLoaderService as any)(ql, metadata, ctx.logger);
        const graph = await loader.buildDependencyGraph([...new Set(datasets.map((d: any) => String(d.object)))]);
        // [#47863] Recorded before the first row goes: a purge that deleted the
        // samples and could not be recorded would bring them back with the next
        // version, after this answer said they were gone.
        let purgeRecorded = false;
        let purgedBefore = false;
        try {
            purgedBefore = await this.samplesPurged(ctx, manifestId, organizationId);
            purgeRecorded = await recordSamplePurge(loader, manifestId, organizationId);
        } catch (err: any) {
            ctx.logger?.error?.(`[MarketplaceInstallLocal] ${manifestId}: the purge of its sample data could not be recorded, so nothing was deleted: ${err?.message ?? err}`);
            return c.json({
                success: false,
                error: {
                    code: 'MARKETPLACE_STORAGE_FAILED',
                    message: `The purge of this package's sample data could not be recorded, and a later version would load it again. Nothing was deleted. Try again. The server log has the cause.`,
                },
            }, 500);
        }
        const { deleted, skipped, errors, kept, needed = [], neededGone = [] } = await purgeSeedRows({
            engine: ql,
            datasets,
            graph,
            organizationId,
            warn: (message) => ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${manifestId}: ${message}`),
        });

        // A needed row that was gone before this purge was deleted by a person,
        // and stays away. Not where an earlier purge stands: that one may have
        // deleted it, before the app declared the key.
        const notPurged = purgedBefore ? needed : [...needed, ...neededGone];
        if (purgeRecorded && notPurged.length > 0) {
            try {
                await confirmNeededRows(loader, notPurged, organizationId);
            } catch (err: any) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] ${manifestId}: its sample data was purged, and the seed rows the app needs stayed, but the record `
                    + `of those could not be updated: one that a person deletes comes back once with the next install. ${err?.message ?? err}`,
                );
            }
        }

        // Flip flag so UI reflects the empty baseline, or [#43160] the sample
        // rows that stayed. `sampleDataPurged` additionally tells the
        // rehydrate-time healer this emptiness is deliberate — demo rows must
        // not come back on the next restart.
        const withSampleData = kept !== undefined;
        if (entry) {
            try {
                entry.withSampleData = withSampleData;
                entry.sampleDataPurged = true;
                if (purgeRecorded) entry.samplePurgeRecorded = true;
                else delete entry.samplePurgeRecorded;
                delete entry.sampleDataNotLoaded; // [#39798] emptied on purpose, nothing held
                await this.saveEntry(entry);
            } catch { /* non-fatal */ }
        }

        ctx.logger?.info?.(`[MarketplaceInstallLocal] purged ${manifestId}${organizationId ? ` (org=${organizationId})` : ''}: deleted=${deleted} skipped=${skipped} errors=${errors}${kept ? ` kept=${kept.count}` : ''}`);
        return c.json({
            success: true,
            data: { manifestId, deleted, skipped, errors, ...(kept ? { kept } : {}), withSampleData },
        }, 200);
    };

    /**
     * [#40908] `GET …/install-local/progress/:progressId` — the phase the
     * running install that sent this `progressId` has reached, as
     * `{ phase, step, total }`, so the Console names it while the install's
     * own request is still open. Behind the install's gate, for the user who
     * started that install only: an id nobody sent, one whose install has
     * answered or expired, and one another user's install holds all answer the
     * same `404`. Writes nothing.
     */
    private handleInstallProgress = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Reading an install\'s progress');
        if (!admission.ok) return admission.response;
        const query = typeof c.req?.query === 'function' ? c.req.query() : undefined;
        const queryRefusal = unknownQueryParamRefusalMessage(query, INSTALL_PROGRESS_QUERY_PARAMS);
        if (queryRefusal) {
            return c.json({ success: false, error: { code: 'VALIDATION_ERROR', message: queryRefusal } }, 400);
        }
        const progressId = String(c.req.param?.('progressId') ?? c.req.params?.progressId ?? '').trim();
        const reading = progressId ? this.installProgress.read(progressId, admission.userId) : null;
        if (!reading) {
            return c.json({
                success: false,
                error: {
                    code: 'RESOURCE_NOT_FOUND',
                    message: `No install of yours is running under progress id '${progressId}' on this runtime: it has `
                        + 'answered, it was never sent with a well-formed `progressId`, or it is another user\'s.',
                },
            }, 404);
        }
        return c.json({ success: true, data: { progressId, ...reading } }, 200);
    };

    /**
     * [#39681] `GET …/install-local/seed-locale?appDefaultLocale=` — the
     * language an install run now would load locale-scoped sample data in,
     * and which rung chose it, so the install confirm names it before the
     * install. The same resolver and the same inputs as the install's own
     * seed (`runInlineSeed`): the caller's active organization, the caller,
     * and the package's declared default, which the confirm reads off the
     * body it is about to install. Behind the install's gate; it writes
     * nothing. A settings or user read that throws is a `500`, never a guess.
     */
    private handleSeedLocale = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Reading the sample-data language');
        if (!admission.ok) return admission.response;
        const query = typeof c.req?.query === 'function' ? c.req.query() : undefined;
        const queryRefusal = unknownQueryParamRefusalMessage(query, SEED_LOCALE_QUERY_PARAMS);
        if (queryRefusal) {
            return c.json({ success: false, error: { code: 'VALIDATION_ERROR', message: queryRefusal } }, 400);
        }
        const appDefault = typeof query?.appDefaultLocale === 'string' ? query.appDefaultLocale : undefined;
        // The organization the install's rows would land in: the active one
        // under a wall, none otherwise (the settings service's own reach).
        let organizationId: string | undefined;
        if (organizationWallActive(ctx)) organizationId = (await this.resolveActiveOrgId(c, ctx)) ?? undefined;
        try {
            const data = await resolveSeedLocaleForPreview(ctx, {
                organizationId,
                userId: admission.userId,
                appDefaultLocale: appDefault,
            });
            return c.json({ success: true, data }, 200);
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] the sample-data language could not be read: ${err?.message ?? err}`);
            return c.json({
                success: false,
                error: {
                    code: 'INTERNAL_ERROR',
                    message: `The sample-data language could not be read: ${err?.message ?? err}. The organization's language `
                        + 'setting or your own language may exist and was not read, so no language is named.',
                },
            }, 500);
        }
    };

    /**
     * GET /api/v1/marketplace/install-local/:manifestId/sample-data
     *
     * How many of the package's sample rows the caller's scope still holds:
     * `{ manifestId, count, unidentified, kept? }`. `count` is the number of
     * rows a purge run now would delete — {@link countSeedRows}, the purge's
     * own {@link matchSeedRows} pass and keep-rule with nothing deleted — so
     * the console can say "N records will go" after a reload, when the install
     * answer's `data.seeded` is long gone. `unidentified` is the seed records
     * the purge would report in `errors` and leave in place. [#43160] `kept`,
     * the purge answer's member, is the rows it would leave in place because a
     * record the seed did not create depends on them; absent when none would.
     *
     * A read of its own, not a switch on the purge: a GET can delete nothing,
     * whatever the request carries, and it takes no query parameter at all
     * ({@link SAMPLE_DATA_COUNT_QUERY_PARAMS}). Not a field on the listing
     * either: the listing answers `withSampleData` for every installed package
     * on every visit, from the FIRST seed row it finds; a count reads every
     * seeded object's rows, so it is asked for one package, when it is needed.
     *
     * Every answer is the purge's for the same request, read-only:
     *   • the purge's gate, `manage_metadata` ({@link requireInstallCapability}),
     *     since the count exists to word the purge's confirm;
     *   • `404` for no install, the unreadable-entry answer, and the protocol
     *     handshake's `422 OS_PROTOCOL_INCOMPATIBLE` (#21834), in that order;
     *   • the purge's scope: under an organization wall the caller's active
     *     organization, table-wide without one. A walled session with NO active
     *     organization reads nothing and answers `count: 0` — ADR-0123 D2's
     *     answer for a tenant-scoped READ, the listing's `withSampleData: false`
     *     for the same session; the purge it would word refuses that session;
     *   • a package that declares no seed datasets answers `count: 0` (the
     *     purge's `400 NOTHING_TO_PURGE` is about acting, and nothing is acted on);
     *   • no data engine or metadata service: the purge's `500
     *     DRIVER_UNAVAILABLE`, never a `0` that reads as "nothing left";
     *   • [#31425] an UNMANAGED COPY (no ledger entry) is counted by its seed
     *     receipt, through the purge's own read of it ({@link
     *     unmanagedCopySeedDatasets}): 404 for a base this door did not copy,
     *     `count: 0` for a copy made without the sample data, the purge's
     *     `503` for a receipt that was not read.
     */
    private handleSampleDataCount = async (c: any, ctx: PluginContext): Promise<Response> => {
        const admission = await this.requireInstallCapability(c, ctx, 'Counting sample data');
        if (!admission.ok) return admission.response;
        const query = typeof c.req?.query === 'function' ? c.req.query() : undefined;
        const queryRefusal = unknownQueryParamRefusalMessage(query, SAMPLE_DATA_COUNT_QUERY_PARAMS);
        if (queryRefusal) {
            return c.json({ success: false, error: { code: 'VALIDATION_ERROR', message: queryRefusal } }, 400);
        }
        const manifestId = String(c.req.param?.('manifestId') ?? c.req.params?.manifestId ?? '').trim();
        if (!manifestId) {
            return c.json({ success: false, error: { code: 'INVALID_REQUEST', message: 'manifestId path param required.' } }, 400);
        }
        const answer = (count: number, unidentified: number, kept?: KeptSampleRows): Response => c.json({
            success: true,
            data: { manifestId, count, unidentified, ...(kept ? { kept } : {}) },
        }, 200);

        let datasets: PurgeSeedDataset[];
        if (!this.ledger.has(manifestId)) {
            // [#31425] An unmanaged copy: the purge's own read of its seed
            // receipt ({@link unmanagedCopySeedDatasets}), so the count is the
            // rows a purge of the copy would delete now. A copy made without
            // the sample data has none (`count: 0`); a receipt that was not
            // read is the purge's 503, never a 0.
            const copy = await this.unmanagedCopySeedDatasets(ctx, manifestId);
            if (copy === null) {
                return c.json({ success: false, error: noSampleDataInstallError(ctx, manifestId, 'count') }, 404);
            }
            if ('notSeeded' in copy) return answer(0, 0);
            if ('failure' in copy) return this.unreadableCopyReceipt(c, ctx, manifestId, copy, 'count');
            datasets = copy.datasets;
        } else {
            const { entry, failure } = this.ledger.read(manifestId);
            if (!entry) {
                return this.unreadableLedgerEntry(c, ctx, manifestId, failure, 'count sample data');
            }
            const incompatible = this.refuseProtocolIncompatibleEntry(c, entry);
            if (incompatible) return incompatible;
            const read = this.ledgerSeedDatasets(c, ctx, manifestId, entry, 'count sample data');
            if ('response' in read) return read.response;
            datasets = read.datasets;
        }
        if (!hasSampleData(datasets)) return answer(0, 0);

        let ql: IObjectQLEngine | undefined;
        let metadata: IMetadataService | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }
        try { metadata = ctx.getService<IMetadataService>('metadata'); } catch { /* no metadata service */ }
        if (!ql || !metadata) {
            return c.json({
                success: false,
                error: {
                    code: 'DRIVER_UNAVAILABLE',
                    message: 'The data engine (objectql) or the metadata service is not available on this runtime — cannot count sample data.',
                },
            }, 500);
        }

        let organizationId: string | undefined;
        if (organizationWallActive(ctx)) {
            const resolved = await this.resolveActiveOrgId(c, ctx);
            // [ADR-0123 D2] No organization, so no organization's rows to count.
            if (!resolved) return answer(0, 0);
            organizationId = resolved;
        }

        const { SeedLoaderService } = await import('@objectstack/runtime');
        const loader = new (SeedLoaderService as any)(ql, metadata, ctx.logger);
        const graph = await loader.buildDependencyGraph([...new Set(datasets.map((d: any) => String(d.object)))]);
        const { count, unidentified, kept } = await countSeedRows({
            engine: ql,
            datasets,
            graph,
            organizationId,
            report: (problem) => ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: the sample-data count could not identify `
                + `${problem.records} seed record(s) of ${problem.object} (${problem.kind}: ${problem.detail}); `
                + 'a purge would leave them in place',
            ),
            warn: (message) => ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${manifestId}: the sample-data count: ${message}`),
        });
        return answer(count, unidentified, kept);
    };

    /**
     * [#21834] ADR-0087 D1's handshake on the two sample-data doors: the answer
     * reseed and purge give a ledger entry whose declared protocol range
     * excludes this runtime, or `undefined` for an entry they may act on.
     *
     * The rehydrate does not load such an entry: nothing is registered, synced,
     * bound or seeded for it. The two doors used to act on it anyway. The reseed
     * loaded its translations into the i18n service and merged its seed datasets
     * into the shared `seed-datasets` list before its seed run failed on objects
     * nobody registered; the purge rewrote the ledger's `withSampleData` with no
     * row deleted.
     *
     * The answer is the install route's for the same manifest: `422
     * OS_PROTOCOL_INCOMPATIBLE`, the error's own message, and the diagnostic's
     * five fields in `error.details`, from the producer's one shaping helper
     * (`protocolIncompatibleAnswer`). Each door asks this right after it has
     * read the entry, before any side effect.
     *
     * Judged with `checkProtocolCompat` on the entry itself, read through
     * {@link flattenPackageBody} as the rehydrate judges it (#28604), and NOT
     * read from {@link refusedAtRehydrate}: an entry another
     * runtime wrote to a shared ledger after this boot was never rehydrated
     * here, and the doors refuse it all the same. Only a positive
     * incompatibility is refused. An absent or unrecognised range is admitted,
     * with no warning, so a loadable entry is answered exactly as before.
     * DELETE and a compatible re-install do not ask this: they are how an
     * operator gets out of the refused state.
     */
    private refuseProtocolIncompatibleEntry = (c: any, entry: InstalledEntry): Response | undefined => {
        const compat = checkProtocolCompat(flattenPackageBody(entry.manifest));
        if (compat.status !== 'incompatible') return undefined;
        const refusal = protocolIncompatibleAnswer(new ProtocolIncompatibleError(compat.diagnostic));
        return c.json({
            success: false,
            error: { code: refusal.code, message: refusal.message, details: refusal.details },
        }, refusal.status);
    };

    /**
     * ADR-0087 D2 for this plugin's three loads of a ledger body — the install,
     * the rehydrate and the reseed ({@link handleReseed}, #24040). The body is
     * data at rest (a published artifact), so it replays the versioned forward
     * conversion inside the window its own `engines.protocol` opens, through the
     * engine's ONE registration-door entry point
     * (`ObjectQL.convertPackageBodyForward`), reused here, never re-derived: a
     * body with no declared range comes back by reference, and the named warning
     * is the engine's own.
     *
     * Converted once per load and handed to EVERY reader of that load — on the
     * install and the rehydrate `manifest.register`, {@link bindArtifactHandlers},
     * {@link applySideEffects} and the rehydrate's sample-data heal; on the
     * reseed {@link applySideEffects} alone, since it neither registers nor
     * binds — so none of them reads the raw bytes while the registry holds the
     * converted copy. On the two loads that register, `register` meets the same
     * entry point again, which hands an already-converted body back by reference
     * with no second warning.
     *
     * An engine without that door (not ObjectQL) is handed the body as before.
     */
    /**
     * [epic cloud#3652 Q3, #30884] The dry run (`dryRun: true`, step 2a′): the
     * package upgrade plan of the installed version against this one, with
     * what only this environment knows, and nothing installed or written.
     *
     * Both versions are compared as the registry reads them — each converted
     * forward ({@link convertPackageBodyForward}), the installed one from its
     * ledger entry — by the `manifest` service's `planUpgrade`
     * (`@objectstack/objectql`): the comparison is
     * `comparePackageVersions` (`@objectstack/metadata-core`), the one
     * `os diff` reads, and the readings are rows in each column the upgrade
     * touches and rows a customer edited that the seed replay overwrites.
     *
     * A runtime whose `manifest` service answers no `planUpgrade` answers 503:
     * a preview that could not run is never answered as an empty one. A
     * ledger entry that will not parse is said so, and the plan is then
     * against no installed version. So is an `upgrade` with no ledger entry
     * (an earlier install of this process whose record is gone), in one of
     * two sentences: with a body of this id in the registry (a package that is
     * its own artifact), the install compares with that body and asks only
     * what the comparison finds; with none (the registry holds the members
     * alone), it asks the `installed_record_missing` confirmation (step 2c′).
     * [#34846] A side the artifact resolver
     * refuses — the incoming body, or the installed copy stored by an earlier
     * install — is answered with that refusal, as the real install answers it
     * at step 2c″ ({@link upgradeSideRefusal}), never thrown.
     */
    private answerUpgradeDryRun = async (
        c: any,
        ctx: PluginContext,
        args: { manifest: any; manifestId: string; version: string; upgrade: boolean },
    ): Promise<Response> => {
        const { manifest, manifestId, version, upgrade } = args;
        let service: { planUpgrade?: (installed: unknown, incoming: unknown) => Promise<unknown> } | undefined;
        try { service = ctx.getService('manifest') as typeof service; } catch { /* no manifest service */ }
        if (typeof service?.planUpgrade !== 'function') {
            return c.json({
                success: false,
                error: {
                    code: 'SERVICE_UNAVAILABLE',
                    message: `A dry run of '${manifestId}' cannot be answered: this runtime's \`manifest\` service does not `
                        + 'answer `planUpgrade`, which the plan is read from. Nothing was installed or written.',
                },
            }, 503);
        }
        const ledgerRead = this.ledger.read(manifestId);
        const installedEntry = ledgerRead.entry;
        const installed = installedEntry?.manifest ? this.convertPackageBodyForward(ctx, installedEntry.manifest) : undefined;
        const incoming = this.convertPackageBodyForward(ctx, manifest);
        // [#34846] `planUpgrade` folds both sides through the artifact
        // resolver, so a side it refuses is answered here first, as step 2c″
        // answers it on the real install ({@link upgradeSideRefusal}): the
        // refusal's own 422 naming whose body was refused. Before, the refusal
        // was thrown out of the door, which the transport answers 500.
        const refused = upgradeSideRefusal(manifestId, incoming, installed);
        if (refused) return c.json(refused.body, refused.status);
        // An upgrade whose install record is gone: step 2c′ compares with the
        // body the registry still serves, or, with none, answers
        // `installed_record_missing`.
        const recordGone = upgrade && !installedEntry && !ledgerRead.failure;
        const bodyInForce = recordGone && this.installedPackageSide(ctx, manifestId, ledgerRead) !== undefined;
        const reading = await service.planUpgrade(installed, incoming) as {
            plan: unknown;
            environment: unknown;
        };
        const advisories = [
            ...await this.missingCapabilityWarnings(ctx, manifestId, incoming, { log: false }),
            ...this.heldReadWarnings(ctx, manifestId, incoming, { log: false }),
        ];
        return c.json({
            success: true,
            data: {
                dryRun: true,
                manifestId,
                version,
                installedVersion: installedEntry?.version ?? null,
                // [#48202] What the install would warn of: the services the
                // package requires that this server does not run, and [#48213]
                // the records its code cannot hold here. Omitted when
                // there is none, so that answer's key set is unchanged.
                ...(advisories.length > 0 ? { advisories } : {}),
                ...(ledgerRead.failure ? { installedRecordUnreadable: true } : {}),
                plan: reading.plan,
                environment: reading.environment,
                message: installedEntry
                    ? `Dry run: the plan of upgrading '${manifestId}' from ${installedEntry.version} to ${version}. Nothing was installed or written.`
                    : ledgerRead.failure
                        ? `Dry run: the record of the installed '${manifestId}' could not be read, so the plan lists everything `
                            + `${version} adds, against no installed version. Nothing was installed or written.`
                        : bodyInForce
                            ? `Dry run: this runtime still runs '${manifestId}', but no longer holds its install record, so the plan `
                                + `lists everything ${version} adds, against no installed version. The install will compare `
                                + `'${manifestId}' with the version still in force, and will ask you to confirm if it finds something `
                                + 'to confirm. Nothing was installed or written.'
                        : recordGone
                            ? `Dry run: this runtime still runs a package an earlier install of '${manifestId}' registered, but no `
                                + `longer holds its install record, so the plan lists everything ${version} adds, against no installed `
                                + 'version. The install will ask you to confirm that the upgrade could not be checked against the '
                                + 'installed version (`installed_record_missing`). Nothing was installed or written.'
                        : `Dry run: '${manifestId}' is not installed here, so the plan lists everything ${version} adds. Nothing was installed or written.`,
            },
        }, 200);
    };

    /** [#31895] The shared conversion ({@link convertPackageBodyForward}), the one the planner converts with. */
    private convertPackageBodyForward = (ctx: PluginContext, manifest: unknown): any => convertPackageBodyForward(ctx, manifest);

    /**
     * [#28039] Register, record and connect the datasources `manifest`
     * declares, through `connectPackageDatasources` — the ONE path, which
     * `AppPlugin.start` takes for the artifact the host boots: each registered
     * in the metadata registry as `origin: 'code'` stamped with this package,
     * its name recorded in the host's code-datasource set, and connected
     * through the `datasource-connection` service (the D2 gate and the host's
     * connect policy apply as on a boot). A reinstall replaces the previous
     * version's datasources; the uninstall withdraws them through the
     * `runtime.package-datasources` uninstall cleanup.
     *
     * Before this, the door registered a package's objects and nothing of its
     * datasources: an object bound to one had no driver, and the admin door
     * did not serve the datasource as code-defined.
     *
     * ⛔ Where a declared credential comes from is not decided here (#27687):
     * a credential the connection service cannot resolve is its
     * `failed-credentials` verdict, which the datasource answers and a read of
     * a bound object names (`ERR_DATASOURCE_UNAVAILABLE`).
     *
     * [#34431, ADR-0130 D4] The datasources and the objects are read through
     * the one reader of a package-owned collection ({@link declaredDatasources},
     * `resolveStackCollection`), so a composed bundle hands the path every
     * package body's, in package order, as a flat bundle hands its own. Every
     * one is stamped with `manifestId`, the id the ledger entry, the uninstall
     * cleanup and the held-name judge key on.
     *
     * Answers each declared datasource's verdict, or `undefined` when the
     * package declares none (or the runtime predates the path). Never throws:
     * the package is installed either way.
     */
    private connectDeclaredDatasources = async (
        ctx: PluginContext,
        manifest: unknown,
        manifestId: string,
        version: string | undefined,
    ): Promise<Array<{ name: string; status: string }> | undefined> => {
        let declared: any[];
        let objects: any[];
        try {
            declared = declaredDatasources(manifest);
            objects = resolveStackCollection(manifest, 'objects');
        } catch (err: any) {
            // The register before this step resolved the same bytes, so this
            // is not expected; nothing is connected, and the log says so.
            ctx.logger?.error?.(
                `[MarketplaceInstallLocal] the datasources of ${manifestId} could not be read, so none is registered or connected: `
                + `${err?.message ?? err}. The objects bound to them have no driver until a fixed version is installed.`,
            );
            return undefined;
        }
        let connect: typeof import('@objectstack/runtime')['connectPackageDatasources'] | undefined;
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.connectPackageDatasources === 'function') connect = mod.connectPackageDatasources;
        } catch { /* reported below */ }
        if (!connect) {
            if (declared.length > 0) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] this runtime has no connectPackageDatasources — the datasources of ${manifestId} are NOT connected: `
                    + 'the objects bound to them have no driver. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
                );
            }
            return undefined;
        }
        try {
            // Called with an empty list too: a reinstall whose new version
            // declares none withdraws what the previous version registered.
            const verdicts = await connect(ctx, {
                appId: manifestId,
                source: 'MarketplaceInstallLocal',
                datasources: declared,
                owned: declared.map((datasource) => ({
                    datasource,
                    owner: { packageId: manifestId, ...(typeof version === 'string' ? { packageVersion: version } : {}) },
                })),
                objects,
                installed: true,
            });
            return declared.length > 0 ? verdicts : undefined;
        } catch (err: any) {
            ctx.logger?.error?.(
                `[MarketplaceInstallLocal] the datasources of ${manifestId} could not be registered or connected: ${err?.message ?? err}`,
            );
            return declared.length > 0 ? [] : undefined;
        }
    };

    /**
     * [#28039] The first datasource `manifest` declares whose name another
     * holder already owns, with that holder — or [#28143] whose holder could
     * not be read, with what could not be. `undefined` when every name is free.
     *
     * The judge is the runtime's `datasourceNameHolder`, the one the
     * rehydrate's `connectPackageDatasources` leaves a held name alone on: the
     * host's `default`, a datasource item in the metadata registry not stamped
     * with this package (one created in Setup, another package's), a name in
     * the host's code-datasource set this package did not record, and a driver
     * registered on the data engine with no metadata item. This package's own
     * earlier registration is its own, so a reinstall passes.
     *
     * ⛔ Never `undefined` on a read fault: a holder that cannot be read is the
     * `reading` answer, which the door refuses `503`. A runtime without the
     * judge is that answer too.
     */
    private findHeldDatasourceName = async (
        ctx: PluginContext,
        manifest: unknown,
        manifestId: string,
    ): Promise<{ name: string; holder: string } | { name: string; reading: string; error: string } | undefined> => {
        const names = declaredDatasources(manifest)
            .map((ds) => ds?.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0);
        if (names.length === 0) return undefined;
        let judge: typeof import('@objectstack/runtime')['datasourceNameHolder'] | undefined;
        let loadError: unknown;
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.datasourceNameHolder === 'function') judge = mod.datasourceNameHolder;
        } catch (err) {
            loadError = err;
        }
        if (!judge) {
            return {
                name: names[0],
                reading: "the runtime's datasource-name judge",
                error: loadError !== undefined
                    ? String((loadError as Error)?.message ?? loadError)
                    : '@objectstack/runtime has no datasourceNameHolder — upgrade it alongside @objectstack/cloud-connection',
            };
        }
        for (const name of names) {
            const holding = await judge(ctx, manifestId, name);
            if (holding.status === 'held') return { name, holder: holding.holder };
            if (holding.status === 'unreadable') {
                return { name, reading: holding.reading, error: String((holding.cause as Error)?.message ?? holding.cause) };
            }
        }
        return undefined;
    };

    /**
     * [#21321] Bind an installed package's executable handlers — its
     * `type: 'script'` action bodies and its body hooks — through
     * `bindAppArtifactHandlers`, the runtime's ONE binder and the call
     * `AppPlugin.start` makes for a boot artifact, under the same owner
     * (`app:<manifestId>`). Called on the install route and on the
     * `kernel:ready` rehydrate.
     *
     * [#21489] …and schedule its jobs through `scheduleAppArtifactJobs`, the
     * binder's job half and the call `AppPlugin` makes on `kernel:ready`: a job
     * `body` runs sandboxed on its schedule, hot and after a restart. A
     * handler-only job never reaches here on an install — the install route
     * refuses it ({@link unrunnableCode}) — and on a rehydrate of an entry an
     * older build installed it is reported at `warn` and not run. [ADR-0153 D8]
     * So is a pull job that declares no organization under a walled posture, at
     * `error`: this door leaves the binder's `pullWithoutOrganization` at
     * `'report'`, because a boot refused over an entry nobody can edit without
     * booting would lock the deployment out.
     *
     * [#21585] This door carries no runtime module, and says so to the binder
     * (`withholdHooksWithoutBody`): a hook with no `body` is warned and NOT
     * bound, because its function-name `handler` can never name the package's
     * own code here. The install route refuses such a hook, so this fires only
     * on the rehydrate of an entry an older build installed — which before this
     * bound the hook by name to whatever function the engine held under it.
     *
     * Before this, `manifest.register` was the whole install: the package's
     * actions and hooks were DECLARED and never bound, so every door refused
     * its script actions ("No handler registered" over MCP, 404 over REST)
     * before and after a restart, and its body hooks never fired — while an
     * `os start --artifact` boot of the same file dispatched them.
     *
     * The binder replaces the owner's previous set, so a reinstall leaves each
     * action with exactly one handler and stops whatever the new version
     * dropped. ⛔ No second registration path lives here: a runtime without the
     * binder (an older build, or a suite that mocks `@objectstack/runtime`
     * without it) binds NOTHING and says so — the package's script actions then
     * stay unrunnable, and `list_actions` does not advertise them. The same
     * holds for the job half: no job is scheduled here by any other route.
     *
     * Resolved lazily through `@objectstack/runtime`, like every other runtime
     * helper this plugin calls. Never throws.
     */
    private bindArtifactHandlers = async (ctx: PluginContext, manifest: unknown, manifestId: string): Promise<void> => {
        let ql: IObjectQLEngine | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }
        if (!ql) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] no objectql engine — the script actions, body hooks and jobs of ${manifestId} are NOT bound`);
            return;
        }
        let bind: typeof import('@objectstack/runtime')['bindAppArtifactHandlers'] | undefined;
        let schedule: typeof import('@objectstack/runtime')['scheduleAppArtifactJobs'] | undefined;
        let i18nReader: typeof import('@objectstack/runtime')['hookRefusalI18nReader'] | undefined;
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.bindAppArtifactHandlers === 'function') bind = mod.bindAppArtifactHandlers;
            if (typeof mod?.scheduleAppArtifactJobs === 'function') schedule = mod.scheduleAppArtifactJobs;
            if (typeof mod?.hookRefusalI18nReader === 'function') i18nReader = mod.hookRefusalI18nReader;
        } catch { /* reported below */ }
        if (!bind) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no bindAppArtifactHandlers — the script actions and body hooks of ${manifestId} are NOT bound: `
                + 'every door refuses those actions and the hooks never fire. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
        } else {
            if (!i18nReader) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] this runtime has no hookRefusalI18nReader — the declared hook and action refusals of ${manifestId} `
                    + 'answer in their declared language for every caller. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
                );
            }
            const bound = bind(ql, manifest, {
                appId: manifestId,
                logger: ctx.logger,
                source: 'MarketplaceInstallLocal',
                withholdHooksWithoutBody: true,
                // The kernel services `AppPlugin.start` hands the same binder for a
                // boot artifact, so an installed package's handlers are answered
                // as that boot's are: a declared hook or action refusal in the
                // caller's language (read from the `i18n` service at refusal time,
                // where the package's translations were loaded), `ctx.text` in the
                // organization's, and the platform doors a body reaches. Without
                // them every installed package's refusal took its declared sentence.
                ...(i18nReader ? { i18n: i18nReader(ctx) } : {}),
                getService: (name: string) => ctx.getService(name),
            });
            // A runtime that predates the option binds a hook with no `body` by
            // name, as before — say so rather than answer as if it withheld it.
            if (!Array.isArray((bound as { withheldHooks?: unknown } | undefined)?.withheldHooks)) {
                ctx.logger?.warn?.(
                    `[MarketplaceInstallLocal] this runtime's binder predates withholdHooksWithoutBody — a hook of ${manifestId} with no \`body\` `
                    + 'is bound by its handler name, not withheld. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
                );
            }
        }
        if (!schedule) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no scheduleAppArtifactJobs — the jobs of ${manifestId} are NOT scheduled. `
                + 'Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
            return;
        }
        await schedule(ctx, manifest, {
            appId: manifestId,
            ql,
            source: 'MarketplaceInstallLocal',
            ...(this.scheduledWorkPolicy ? { scheduledWorkPolicy: this.scheduledWorkPolicy } : {}),
        });
    };

    /**
     * Withdraw from the running engine the script-action handlers, body hooks
     * and functions {@link bindArtifactHandlers} bound for `manifestId`,
     * through `unbindAppArtifactHandlers` — the runtime binder's inverse, so
     * the door unbinds exactly the owners the binder bound and nothing of
     * another package, host code or the environment. The uninstall door runs
     * it once the registry has withdrawn the package.
     *
     * Before this, a withdrawn package's handlers stayed under its owner
     * `app:<manifestId>` until a restart: beside another package's action of
     * the same object and name, a call that names no package
     * (`POST /api/v1/actions/OBJECT/NAME/ID`) went on answering `409
     * RESOURCE_CONFLICT`, naming the uninstalled package as one of two owners.
     *
     * Resolved lazily through `@objectstack/runtime`, like the binder. Never
     * throws: a runtime with no inverse is warned with the remedy, the bind
     * door's posture for a runtime with no binder.
     */
    private unbindArtifactHandlers = async (ctx: PluginContext, manifestId: string): Promise<void> => {
        let ql: IObjectQLEngine | undefined;
        try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine — nothing bound */ }
        if (!ql) return;
        let unbind: typeof import('@objectstack/runtime')['unbindAppArtifactHandlers'] | undefined;
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.unbindAppArtifactHandlers === 'function') unbind = mod.unbindAppArtifactHandlers;
        } catch { /* reported below */ }
        if (!unbind) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] uninstalled ${manifestId}, but this runtime has no unbindAppArtifactHandlers — `
                + 'its script actions, body hooks and functions stay bound until the runtime restarts. '
                + 'Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
            return;
        }
        unbind(ql, manifestId, { logger: ctx.logger, source: 'MarketplaceInstallLocal' });
    };

    /**
     * [#21489, #21585] The code in `manifest` this door cannot run, which the
     * install route refuses:
     *
     *   - the enabled jobs with no `body`, with a `body` the declaration
     *     refuses, or with a `pull` that does not bind
     *     (`collectJobsWithoutBody`, which reads the jobs the binder schedules,
     *     judges a body by the parse the binder binds by and a pull by the
     *     binder's own `judgeJobPull`);
     *   - [#32572] the job names two or more enabled jobs share
     *     (`collectJobNameCollisions`, the binder's own refusal at bind, judged
     *     for `manifestId` — the id {@link bindArtifactHandlers} schedules the
     *     package's jobs under), each with that refusal's sentence;
     *   - [ADR-0153 D8] the enabled pull jobs that declare no `organization`
     *     under a walled tenancy posture (`collectPullJobsWithoutOrganization`),
     *     judged whatever the scheduled-work switch says;
     *   - the hooks with no `body`, or with a `body` that does not bind
     *     (`collectHooksWithoutBody`, which judges presence as the binder
     *     withholds by on this door's rehydrate, and a body by the judgement the
     *     body runner binds by).
     *
     * Every judgement is the runtime binder's own, so the door and the binder
     * cannot disagree about what this door can run. A runtime that predates a
     * judgement judges nothing for it and says so: the install proceeds as it
     * did before that gate existed.
     */
    private unrunnableCode = async (
        ctx: PluginContext,
        manifest: unknown,
        manifestId: string,
    ): Promise<UnrunnableCode> => {
        let collectJobs: typeof import('@objectstack/runtime')['collectJobsWithoutBody'] | undefined;
        let collectShared: typeof import('@objectstack/runtime')['collectJobNameCollisions'] | undefined;
        let collectPulls: typeof import('@objectstack/runtime')['collectPullJobsWithoutOrganization'] | undefined;
        let collectHooks: typeof import('@objectstack/runtime')['collectHooksWithoutBody'] | undefined;
        try {
            const mod: any = await import('@objectstack/runtime');
            if (typeof mod?.collectJobsWithoutBody === 'function') collectJobs = mod.collectJobsWithoutBody;
            if (typeof mod?.collectJobNameCollisions === 'function') collectShared = mod.collectJobNameCollisions;
            if (typeof mod?.collectPullJobsWithoutOrganization === 'function') collectPulls = mod.collectPullJobsWithoutOrganization;
            if (typeof mod?.collectHooksWithoutBody === 'function') collectHooks = mod.collectHooksWithoutBody;
        } catch { /* reported below */ }
        if (!collectJobs) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no collectJobsWithoutBody — the jobs of ${manifestId} are not judged, `
                + 'so a job with no runnable `body` or `pull` installs and is never run. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
        }
        if (!collectShared) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no collectJobNameCollisions — the job names of ${manifestId} are not judged, `
                + 'so a package with two enabled jobs of one name installs, and the binder schedules none of them. '
                + 'Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
        }
        if (!collectPulls) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no collectPullJobsWithoutOrganization — the pull jobs of ${manifestId} are not judged, `
                + 'so one that declares no `organization` installs under a walled tenancy posture. '
                + 'Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
        }
        if (!collectHooks) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this runtime has no collectHooksWithoutBody — the hooks of ${manifestId} are not judged, `
                + 'so a hook with no runnable `body` installs. Upgrade @objectstack/runtime alongside @objectstack/cloud-connection.',
            );
        }
        return {
            jobs: collectJobs ? collectJobs(manifest) : [],
            sharedJobNames: collectShared
                ? collectShared(manifest, manifestId).map(({ name, message }) => ({ name, message }))
                : [],
            pullsWithoutOrganization: collectPulls?.(manifest)?.message,
            hooks: collectHooks ? collectHooks(manifest) : [],
        };
    };

    /**
     * [#27237] The connector credentials an installed package's declarative
     * connectors name (`connectors[].auth.credentialRef`, ruling A on #27230),
     * each with its status and source as the automation service's credential
     * listing answers them — never a value. `undefined` when no connector of
     * the package names one.
     *
     * A reference that is not set does not refuse the install: the instance
     * naming it installs degraded and materializes when an administrator sets
     * it (`PUT /api/v1/automation/connectors/credential-refs/:ref`). With no
     * automation service, or one that cannot list, the status is `unknown`.
     * `writable` is the references the credential door can store, as the
     * listing says; `undefined` when there is no listing to say it.
     *
     * [#34431, ADR-0130 D4] `connectors` through `resolveStackCollection`: the
     * top-level list when the body carries one, otherwise every package
     * body's, in package order. A composed bundle carries no top-level
     * `connectors`, and the top-level read named none of its credentials.
     */
    private describeInstalledCredentialRefs = async (
        ctx: PluginContext,
        converted: unknown,
    ): Promise<{ entries: InstalledCredentialRef[]; writable?: ReadonlySet<string> } | undefined> => {
        const declared = new Map<string, string[]>();
        for (const raw of resolveStackCollection(converted, 'connectors')) {
            const entry = raw as { name?: unknown; provider?: unknown; auth?: { credentialRef?: unknown } } | null;
            if (typeof entry?.name !== 'string' || typeof entry.provider !== 'string') continue;
            const ref = entry.auth?.credentialRef;
            if (typeof ref !== 'string' || ref.length === 0) continue;
            declared.set(ref, [...(declared.get(ref) ?? []), entry.name]);
        }
        if (declared.size === 0) return undefined;
        let listing: Map<string, ConnectorCredentialRef> | undefined;
        try {
            const automation = ctx.getService<Pick<IAutomationService, 'listConnectorCredentialRefs'>>('automation');
            if (typeof automation?.listConnectorCredentialRefs === 'function') {
                listing = new Map((await automation.listConnectorCredentialRefs()).map((e) => [e.ref, e]));
            }
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] the connector credential listing could not be read, so the install answer reports `
                + `each credential the package names as status 'unknown'. Cause: ${err?.message ?? err}`,
            );
        }
        const entries = [...declared.keys()].sort().map((ref): InstalledCredentialRef => {
            const known = listing?.get(ref);
            return {
                ref,
                connectors: declared.get(ref)!,
                status: listing === undefined ? 'unknown' : (known?.status ?? 'missing'),
                source: known?.source ?? null,
            };
        });
        const writable = listing === undefined
            ? undefined
            : new Set([...declared.keys()].filter((ref) => listing!.get(ref)?.writable !== false));
        return { entries, ...(writable ? { writable } : {}) };
    };

    /**
     * [ADR-0090 D5] The `everyone` suggestions of this package still waiting
     * for an acceptance, as answer elements ({@link pendingSuggestionsOf}).
     *
     * The source is the suggestion record itself, read through the security
     * service's own listing (`ISecurityService.listAudienceBindingSuggestions`),
     * which runs the convergent suggestion reconcile BEFORE it reads — the
     * pass a boot, a package publish and every Setup list run. So the answer
     * names a row only once it exists, as `pending`: never one the deployment
     * already accepted or dismissed, nor a set the `everyone` definition
     * already names, and it does not depend on when the security plugin's
     * fire-and-forget metadata-mutation listener runs. The reconcile only
     * records suggestions; ⛔ nothing here accepts one, and no call here can
     * (D5: "It is never auto-bound").
     *
     * The rows are this install's unit's ({@link installedUnitPackageIds}, the
 * ids the uninstall withdraws): a composed artifact registers each member
 * under its own id, and each member's sets are suggested under it.
 *
 * Asked as the system: the record is the deployment's, and the installer
     * is told what waits on someone holding `manage_metadata` whether or not
     * the installer holds it. Asked only when the body declares an
     * `isDefault: true` set (`resolveStackCollection`, ADR-0130 D4): a package
     * that declares none can hold no pending row once the reconcile ran.
     *
     * Empty when the composition has no security service with the listing.
     * A listing that throws — a walled deployment whose host declares the
     * accepted defaults as configuration, or one with no organization to own
     * the record — names nothing on the answer and says why, once, at `warn`:
     * the install stands, and the cause names its own remedy.
     */
    private describePendingSuggestions = async (
        ctx: PluginContext,
        manifestId: string,
        entryManifest: unknown,
        converted: unknown,
    ): Promise<InstallPendingSuggestion[]> => {
        const declaresDefault = resolveStackCollection(converted, 'permissions')
            .some((set) => (set as { isDefault?: unknown } | null)?.isDefault === true);
        if (!declaresDefault) return [];
        let security: Partial<Pick<ISecurityService, 'listAudienceBindingSuggestions'>> | undefined;
        try { security = ctx.getService<Partial<ISecurityService>>('security'); } catch { /* no security service */ }
        if (typeof security?.listAudienceBindingSuggestions !== 'function') return [];
        try {
            const unit = installedUnitPackageIds(manifestId, entryManifest);
            const listed = await security.listAudienceBindingSuggestions(
                { isSystem: true },
                unit.length === 1 ? { status: 'pending', packageId: unit[0] } : { status: 'pending' },
            );
            return pendingSuggestionsOf(Array.isArray(listed?.suggestions) ? listed.suggestions : [], new Set(unit));
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId} declares an isDefault permission set, and the audience-binding `
                + 'suggestion listing could not be read, so the install answer names no pending suggestion. Members '
                + `without a grant of that set are refused until it is accepted or granted. Cause: ${err?.message ?? err}`,
            );
            return [];
        }
    };

    /**
     * [ADR-0078 · ADR-0164 D4] Say once, for an install that succeeded, which of
     * the agents it delivered will not run because this deployment has no AI
     * service, at `warn` and as the advisory a managed install answers with.
     * Nothing where something runs agents, or where no delivered agent would
     * run anywhere (`active: false`). Which agents is the registration's answer
     * ({@link deliveredAgents}); whether anything runs them, and the sentence,
     * are the runtime's, the same ones its boot line uses. Never fails the
     * install.
     */
    private warnAgentsWithoutAiService = async (
        ctx: PluginContext,
        manifestId: string,
        body: Record<string, any>,
    ): Promise<InstallAgentAdvisory[]> => {
        const { agents } = deliveredAgents(body);
        if (agents.length === 0) return [];
        try {
            const { deploymentRunsAgents, describeAgentsWithoutAiService, runnableAgents } = await import('@objectstack/runtime');
            if (await deploymentRunsAgents(ctx)) return [];
            const message = describeAgentsWithoutAiService(runnableAgents(
                agents.map((d) => ({ ...(d.agent as Record<string, unknown>), name: d.name, _packageId: d.packageId })),
            ));
            if (message === null) return [];
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] installed ${manifestId}: ${message}`);
            return [{
                rule: AGENT_WITHOUT_AI_SERVICE,
                severity: 'warning',
                where: `package "${manifestId}"`,
                path: 'agents',
                message,
                hint: 'Nothing to fix in the package: its agents run on a deployment that has an AI service.',
            }];
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] installed ${manifestId}: whether this deployment runs its agents could not be read: ${err?.message ?? err}`,
            );
            return [];
        }
    };

    /**
     * [#48202] The services this package requires and this server does not
     * run ({@link missingCapabilityAdvisories}): the warnings an install, an
     * upgrade and a dry run answer with. The log gets one line for an install
     * and one at each start, with the way to turn them on, for whoever runs the
     * server. Never fails the install or the start.
     */
    private missingCapabilityWarnings = async (
        ctx: PluginContext,
        manifestId: string,
        body: unknown,
        { log = true, occasion }: { log?: boolean; occasion?: MissingCapabilityOccasion } = {},
    ): Promise<MissingCapabilityAdvisory[]> => {
        try {
            const said = await missingCapabilityAdvisories(ctx, manifestId, flattenPackageBody(body as Record<string, any>), occasion);
            if (log && said.length > 0) ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${said.map((a) => `${a.message} ${a.hint}`).join(' ')}`);
            return said;
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: whether this server runs the services it requires could not be read: ${err?.message ?? err}`,
            );
            return [];
        }
    };

    /**
     * [#48213] The bodies of this package that hold records the database here
     * cannot hold ({@link heldReadAdvisories}): the warnings an install, an
     * upgrade and a dry run answer with, and one line in the log for an install
     * and at each start. Never fails the install or the start.
     */
    private heldReadWarnings = (
        ctx: PluginContext,
        manifestId: string,
        body: unknown,
        { log = true }: { log?: boolean } = {},
    ): HeldReadAdvisory[] => {
        try {
            const said = heldReadAdvisories(ctx, manifestId, flattenPackageBody(body as Record<string, any>));
            if (log && said.length > 0) ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${said.map((a) => `${a.message} ${a.hint}`).join(' ')}`);
            return said;
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId}: whether its database holds the records its code asks to hold could not be read: ${err?.message ?? err}`,
            );
            return [];
        }
    };

    /**
     * [#21322] Announce a HOT install to the running kernel as
     * `metadata:reloaded` — the platform's one post-boot re-sync signal, which
     * a Studio package publish, a per-item publish and an artifact reload
     * already announce — so the consumers that read a package only at
     * `kernel:ready` re-run that same read for this one:
     *
     *   - `service-automation` re-syncs its flows from the protocol
     *     (`resyncFlowsFromProtocol`, the `kernel:ready` bind's own
     *     `registerFlow`), so the package's record-change flows fire;
     *   - `plugin-security` re-ran its declared-permission seeding here until
     *     ADR-0131 C3 stage 6b-2 retired it. A package's permission sets are
     *     now served by the security catalog from the registry as soon as the
     *     install registers them, so nothing re-runs for them.
     *
     * Before this, a hot install left both until the next restart: the
     * restart's rehydrate registers the package ahead of those sweeps, a hot
     * install registers it after them, and nothing re-ran them. ⛔ Nothing here
     * binds a flow or writes a permission-set row itself — that would be the
     * install-only second path the boot never takes. The rehydrate does NOT
     * call this: it runs inside `kernel:ready`, ahead of the very sweeps this
     * re-runs, which is why a restart already reads correctly.
     *
     * `changed` names the app the install registered (`app/<manifestId>`, the
     * type and key `registerApp` files it under). Never throws: the package is
     * registered and persisted either way, so a failed re-sync is a FUNCTIONAL
     * degradation — said once at `warn`, with the restart that repairs it, the
     * level the publish door's announce failure uses.
     */
    private announceHotInstall = async (ctx: PluginContext, manifestId: string): Promise<void> => {
        if (typeof ctx.trigger !== 'function') {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] this kernel context cannot announce metadata:reloaded — the record-change flows `
                + `of ${manifestId} take effect only after a restart.`,
            );
            return;
        }
        try {
            await ctx.trigger('metadata:reloaded', { changed: [`app/${manifestId}`] });
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${manifestId} is installed, but the metadata:reloaded re-sync FAILED — its `
                + 'record-change flows may not fire '
                + `until the runtime restarts (the restart re-reads every installed package). Cause: ${err?.message ?? err}`,
            );
        }
    };

    /**
     * Replicate the start-time side-effects that AppPlugin runs for
     * statically-declared apps but the `manifest` service does NOT:
     *
     *   1. Load the package's `translations` (arrays of `Record<locale, data>`:
     *      the top-level list, or every package body's in package order for a
     *      composed bundle, #34407) into the i18n service — auto-creating an
     *      in-memory fallback if none is registered, matching AppPlugin's
     *      behaviour.
     *
     *   2. Merge the package's seed datasets ({@link seedDatasetsOf}: the
     *      top-level `data`, or every package body's in package order for a
     *      composed bundle, #34336) into the kernel's `seed-datasets` service
     *      so SecurityPlugin's per-org replay middleware picks them up on
     *      every future sys_organization insert.
     *
     *   3. When `seedNow=true`, also run the seed immediately so the user
     *      sees demo data without having to create a new org:
     *        • single-tenant: run SeedLoaderService inline (mirrors
     *          AppPlugin single-tenant branch)
     *        • multi-tenant: invoke `seed-replayer` for the caller's
     *          active org (resolved from the request session); a session
     *          with none reports `mode: 'refused'`, ADR-0123 D2 / D4's
     *          sentence for `opts.door` in `reason`, and seeds nothing
     *
     * Errors are logged but never thrown — install succeeds even if
     * post-register side-effects partially fail (the manifest itself is
     * already registered + cached). Returns a small summary for the
     * response envelope.
     */
    private applySideEffects = async (
        ctx: PluginContext,
        manifest: any,
        opts: { seedNow: boolean; c?: any; door?: Exclude<SampleDataDoor, 'purge'>; userId?: string; holdOnEarlierRows?: boolean; purgedBefore?: boolean },
    ): Promise<{ translationsLoaded: number; seeded: { mode: 'inline' | 'replayer' | 'skipped' | 'refused'; inserted?: number; updated?: number; skipped?: number; errors?: number; reason?: string; errorSample?: string; errorList?: any[]; droppedRefs?: number; objects?: SeedObjectTally[]; earlierSampleData?: EarlierSampleData } }> => {
        const appId = String(manifest?.id ?? 'unknown');
        let translationsLoaded = 0;
        let seedSummary: any = { mode: 'skipped', reason: 'no-datasets' };

        // ── 1. i18n bundles ─────────────────────────────────────────────
        // [#34407, ADR-0130 D4] `translations` through the one reader of a
        // package-owned collection, as the seed datasets below: the top-level
        // list when the body carries one (a flat bundle, or a composed artifact
        // that still carries its flattened union — read once), otherwise every
        // package body's, in package order. A composed bundle carries no
        // top-level `translations`, and the top-level read loaded none of its
        // labels. A resolver refusal lands in this step's catch, as any other
        // failure of it does.
        //
        // [#41089] The bundles REPLACE what this package loaded before, through
        // the slot's `replacePackageTranslations` seam: a key an upgrade or a
        // reinstall dropped stops resolving at once, instead of staying under
        // the deep-merge until a restart. Not behind "the package ships
        // bundles": a version that ships none withdraws the previous one's.
        // A slot without the seam (a third-party engine) is loaded as before
        // and warned about once.
        try {
            const bundles: Array<Record<string, unknown>> = [];
            bundles.push(...(resolveStackCollection(manifest, 'translations') as Array<Record<string, unknown>>));

            let i18nService: II18nService | undefined;
            try { i18nService = ctx.getService('i18n'); } catch { /* not registered */ }
            if (!i18nService && bundles.length > 0) {
                try {
                    const mod = await import('@objectstack/core');
                    const createMemoryI18n = (mod as any).createMemoryI18n;
                    if (typeof createMemoryI18n === 'function') {
                        i18nService = createMemoryI18n();
                        (ctx as any).registerService?.('i18n', i18nService);
                        ctx.logger?.info?.(`[MarketplaceInstallLocal] auto-registered in-memory i18n fallback for "${appId}"`);
                    }
                } catch { /* fallback unavailable */ }
            }
            // [#43800] The language this version declares its text to be written
            // in, or none: its labels are looked up by that answer.
            if (i18nService) recordPackageSourceLocales(i18nService, manifest, appId);
            if (typeof i18nService?.replacePackageTranslations === 'function') {
                for (const bundle of bundles) {
                    for (const data of Object.values(bundle ?? {})) if (data && typeof data === 'object') translationsLoaded++;
                }
                i18nService.replacePackageTranslations(appId, bundles);
                ctx.logger?.info?.(`[MarketplaceInstallLocal] loaded ${translationsLoaded} locale bundle(s) for ${appId}, replacing its earlier ones`);
            } else if (bundles.length > 0 && i18nService?.loadTranslations) {
                warnNoPackageTranslationSeam(ctx, i18nService, appId);
                for (const bundle of bundles) {
                    for (const [locale, data] of Object.entries(bundle)) {
                        if (data && typeof data === 'object') {
                            try {
                                i18nService.loadTranslations(locale, data as Record<string, unknown>);
                                translationsLoaded++;
                            } catch (err: any) {
                                ctx.logger?.warn?.(`[MarketplaceInstallLocal] failed to load ${appId} translations for ${locale}: ${err?.message ?? err}`);
                            }
                        }
                    }
                }
                ctx.logger?.info?.(`[MarketplaceInstallLocal] loaded ${translationsLoaded} locale bundle(s) for ${appId}`);
            }
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] i18n side-effect failed for ${appId}: ${err?.message ?? err}`);
        }

        // ── 2. Seed datasets — merge into kernel service ─────────────────
        // [#34336] Through the one reader, so a composed bundle's package
        // bodies are seeded too. Every caller hands a body the `manifest`
        // service already registered, so a refusal here is not expected; it
        // is reported in the summary rather than thrown, per this method's
        // contract.
        let datasets: PurgeSeedDataset[] = [];
        let datasetsRead = false;
        try {
            datasets = seedDatasetsOf(manifest);
            datasetsRead = true;
        } catch (err: any) {
            seedSummary = { mode: 'skipped', reason: `seed-datasets-unread: ${err?.message ?? err}` };
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: its seed datasets could not be read, so none were merged or seeded: ${err?.message ?? err}`);
        }

        if (datasets.length > 0) {
            try {
                const total = await this.mergeSeedDatasetsIntoKernel(ctx, datasets, appId);
                ctx.logger?.info?.(`[MarketplaceInstallLocal] merged ${datasets.length} seed dataset(s) into kernel (total: ${total})`);
            } catch (err: any) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] failed to merge seed-datasets: ${err?.message ?? err}`);
            }
            // [#9070] …and register the CONSUMER of that merge, right here, so the
            // two cannot land apart again. Merging seeds onto a kernel with no
            // `seed-replayer` is a no-op with a success log: every organization
            // founded after this install boots empty. Register-once means a host
            // that already has a replayer is untouched (that is what the helper is
            // for), and the incumbent replays this package's datasets anyway
            // because it re-reads the same shared list. Runs on the rehydrate path
            // too (`seedNow: false`), which is where a restarted runtime gets its
            // replayer back.
            try {
                const registered = await this.registerSeedReplayerIntoKernel(ctx);
                ctx.logger?.info?.(
                    registered
                        ? `[MarketplaceInstallLocal] registered per-org seed-replayer for ${appId}`
                        : `[MarketplaceInstallLocal] per-org seed-replayer already registered — reused for ${appId}`,
                );
            } catch (err: any) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] failed to register seed-replayer: ${err?.message ?? err}`);
            }
        } else if (datasetsRead) {
            // [#35109] A version that ships no seed data takes its predecessor's
            // datasets off the shared list (a no-op for a package that never had any).
            try {
                await this.mergeSeedDatasetsIntoKernel(ctx, [], appId);
            } catch (err: any) {
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] failed to clear ${appId}'s previous seed-datasets: ${err?.message ?? err}`);
            }
        }

        // ── 3. Optional immediate seed ───────────────────────────────────
        // Always seed inline via SeedLoaderService — don't route the
        // install's OWN seed through the `seed-replayer` service, since
        // (a) whoever registered it may be a foreign source (AppPlugin,
        // or step 2's registration on an earlier install) and (b) its
        // closure may use stale datasets. Note the replayer is now
        // guaranteed to EXIST by step 2 (#9070) — that guarantee is
        // about future organizations, and does not make it the right
        // instrument for seeding the caller's own org right now. In
        // multi-tenant mode we pass `organizationId` so the loader
        // writes tenant-scoped rows the same way AppPlugin's
        // single-tenant branch + SecurityPlugin's per-org replay do.
        if (opts.seedNow && datasets.length > 0) {
            // See `organizationWallActive` — the wall in FORCE, not the demoted
            // boolean. This one is the write path: judged wrong, the install's
            // rows are inserted with no `organization_id` on a walled
            // deployment, i.e. behind the wall and unreadable by every caller
            // the wall applies to (#5262).
            const multiTenant = organizationWallActive(ctx);
            try {
                const ql: any = ctx.getService('objectql');
                let metadata: any;
                try { metadata = ctx.getService('metadata'); } catch { /* none */ }
                if (!ql || !metadata) {
                    seedSummary = { mode: 'skipped', reason: 'objectql-or-metadata-missing' };
                } else {
                    let organizationId: string | undefined;
                    if (multiTenant) {
                        const resolved = await this.resolveActiveOrgId(opts.c, ctx);
                        if (resolved) organizationId = resolved;
                        else {
                            // [ADR-0123 D2 / D4] Refused, not skipped: the rows are
                            // tenant-scoped writes and this session names no tenant.
                            const reason = noActiveOrganizationRefusal(opts.door ?? 'install');
                            seedSummary = { mode: 'refused', reason };
                            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: ${reason}`);
                        }
                    }
                    // [#39798 D1] An install that asked first holds its load
                    // when rows an earlier install left behind are in scope.
                    const earlier = (!multiTenant || organizationId) && opts.holdOnEarlierRows
                        ? await this.earlierSampleRows(ctx, ql, metadata, datasets, organizationId, appId)
                        : undefined;
                    if (earlier) {
                        seedSummary = { mode: 'skipped', reason: 'earlier-sample-data', earlierSampleData: earlier };
                        ctx.logger?.info?.(
                            `[MarketplaceInstallLocal] ${appId}: ${earlierRowsHere(earlier)} sample row(s) an earlier install left behind are `
                            + `still here${earlier.locales.length > 0 ? ` (${earlier.locales.join(', ')})` : ''}; this install's `
                            + 'sample data is held for the installer\'s choice',
                        );
                        // [#48059] The choice is about sample data. What the app needs loads now.
                        const needed = neededSeeds(datasets);
                        // Its failure is said beside the choice, never instead of it.
                        if (needed.length > 0) {
                            try {
                                const s = await this.runInlineSeed(ctx, needed, 'honour', organizationId, { userId: opts.userId, app: manifest }, {
                                    userId: opts.userId ?? null, door: opts.door ?? 'install', none: 'the request names no person',
                                }, appId);
                                ctx.logger?.info?.(`[MarketplaceInstallLocal] ${appId}: the seed rows it needs: inserted=${s.inserted} updated=${s.updated} skipped=${s.skipped} errors=${s.errors}`);
                                if (s.errors > 0) {
                                    seedSummary = { ...seedSummary, errors: s.errors, errorList: s.errorList, ...(s.errorSample !== undefined ? { errorSample: s.errorSample } : {}) };
                                }
                            } catch (err: any) {
                                const errorSample = `The seed rows the app needs were not loaded: ${err?.message ?? err}`;
                                ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: ${errorSample}`);
                                seedSummary = { ...seedSummary, errors: 1, errorSample };
                            }
                        }
                    } else if (!multiTenant || organizationId) {
                        // [#30281] The installing (or reseeding) user and this
                        // package's own declared default locale.
                        // [#34405] The reseed re-seeds; the install and the
                        // upgrade honour the landed-key record.
                        // [#47863] `purgedBefore`: the replaced entry says this
                        // install's samples were purged, which one value per
                        // install can say only where there is one organization.
                        // Not recorded, nothing loads: this block's catch says why.
                        if (opts.purgedBefore && !multiTenant) await recordSamplePurge(await this.seedLoader(ctx, ql, metadata), appId);
                        const s = await this.runInlineSeed(ctx, datasets, opts.door === 'reseed' ? 'reseed' : 'honour', organizationId, {
                            userId: opts.userId,
                            app: manifest,
                        }, {
                            // [#30324] The person who ran this install (or reseed).
                            userId: opts.userId ?? null,
                            door: opts.door ?? 'install',
                            none: 'the request names no person',
                        }, appId);
                        // The whole run, failures included: the console's install
                        // result lists `errorList` (each record or link that did
                        // not load) beside the `errors` and `droppedRefs` counts.
                        // [#39681] `objects` says which rows are the package's
                        // records and which were written to other objects (a
                        // platform object's timeline pointers), and why each
                        // skipped row was not written, so the install result
                        // can agree with the sample-data count and name them.
                        // The rows already landed, so an unreadable object list
                        // leaves the tally as the loader gave it, never the run.
                        let own: Set<string> | undefined;
                        try { own = packageObjectNames(resolveStackCollection(manifest, 'objects')); } catch { /* tally as loaded */ }
                        // A run with no per-object report (a stand-in seed) reports none.
                        const tallied = Array.isArray(s.objects) ? s.objects : [];
                        const objects = own ? tallied.map((t) => ({ ...t, inPackage: own.has(t.object) })) : tallied;
                        seedSummary = { mode: 'inline', ...s, objects };
                        const tally = describeSeedTally(objects);
                        ctx.logger?.info?.(`[MarketplaceInstallLocal] inline seed for ${appId}${organizationId ? ` (org=${organizationId})` : ''}: inserted=${s.inserted} updated=${s.updated} skipped=${s.skipped} errors=${s.errors}${tally ? ` — ${tally}` : ''}`);
                    }
                }
            } catch (err: any) {
                seedSummary = { mode: 'skipped', reason: `seed-error: ${err?.message ?? err}` };
                ctx.logger?.warn?.(`[MarketplaceInstallLocal] seed run failed for ${appId}: ${err?.message ?? err}`);
            }
        }

        return { translationsLoaded, seeded: seedSummary };
    };

    /**
     * [#39798, ruling 7591829901 D1] The sample rows an earlier install of this
     * package left in scope, counted before this install loads its own by the
     * purge's own reading of the package's datasets ({@link countSeedRows}):
     * [#43160] the rows a purge would delete, the number the installer's
     * delete is offered with, and beside it the ones it would keep — every
     * language the package ships, since the earlier install may have loaded
     * another — with the languages they were found in. `undefined` when there
     * are none, and when they cannot be counted: a count that did not run never
     * holds the load (the load then runs as `keep` would, which deletes and
     * overwrites nothing), and is said.
     */
    private earlierSampleRows = async (
        ctx: PluginContext,
        ql: any,
        metadata: any,
        datasets: PurgeSeedDataset[],
        organizationId: string | undefined,
        appId: string,
    ): Promise<EarlierSampleData | undefined> => {
        try {
            const { SeedLoaderService } = await import('@objectstack/runtime');
            const loader = new (SeedLoaderService as any)(ql, metadata, ctx.logger);
            const graphOf = (sets: PurgeSeedDataset[]) => loader.buildDependencyGraph([...new Set(sets.map((d) => String(d.object)))]);
            const quiet = () => { /* an unidentifiable record is not an earlier row */ };
            const { count, kept } = await countSeedRows({
                engine: ql,
                datasets,
                graph: await graphOf(datasets),
                organizationId,
                report: quiet,
                warn: (message) => ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${appId}: counting an earlier install's sample rows: ${message}`),
            });
            if (count === 0 && !kept) return undefined;
            // Which languages: each locale's own datasets, asked for ANY row.
            const byLocale = new Map<string, PurgeSeedDataset[]>();
            for (const dataset of datasets) {
                const locales = (dataset as { locale?: unknown }).locale;
                if (!Array.isArray(locales)) continue;
                for (const locale of locales) {
                    if (typeof locale !== 'string') continue;
                    byLocale.set(locale, [...(byLocale.get(locale) ?? []), dataset]);
                }
            }
            const locales: string[] = [];
            for (const [locale, sets] of byLocale) {
                const match = await matchSeedRows({ engine: ql, datasets: sets, graph: await graphOf(sets), organizationId, report: quiet, firstOnly: true });
                if (match.rows.length + match.unclear.length > 0) locales.push(locale);
            }
            return { count, locales, ...(kept ? { kept } : {}) };
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${appId}: whether an earlier install left sample rows behind could not be counted `
                + `(${err?.message ?? err}); this install loads its sample data beside whatever is there, deleting nothing`,
            );
            return undefined;
        }
    };

    /**
     * [#30324 · ruling 6670861426] Stamp the person a seeding door names as
     * `owner_id` / `created_by` on the rows its load created
     * ({@link stampSeedOwner}), and say what happened: one info line for the
     * stamp, one for a door with no person (the rows keep no owner, as before
     * the ruling), one warning per object a write was refused on. Never throws:
     * the load already landed, and a refused stamp leaves its rows as the seed
     * wrote them.
     */
    private stampLoadOwner = async (
        ctx: PluginContext,
        ql: any,
        results: unknown,
        owner: SeedOwnerOfLoad,
        organizationId: string | undefined,
    ): Promise<void> => {
        const loaded = (Array.isArray(results) ? results : []) as SeedOwnerStampInput[];
        const created = loaded.reduce((n, r) => n + (Array.isArray(r?.insertedIds) ? r.insertedIds.length : 0), 0);
        if (created === 0) return;
        const where = organizationId ? ` (org=${organizationId})` : '';
        if (!isStampableOwner(owner.userId)) {
            ctx.logger?.info?.(
                `[MarketplaceInstallLocal] ${owner.door}${where}: the ${created} sample row(s) this load created keep no owner `
                + `— ${owner.none ?? 'no person named'}`,
            );
            return;
        }
        let stamp: SeedOwnerStampResult;
        try {
            stamp = await stampSeedOwner(ql, loaded, owner.userId, { organizationId });
        } catch (err: any) {
            ctx.logger?.warn?.(`[MarketplaceInstallLocal] ${owner.door}${where}: the owner stamp of ${created} sample row(s) failed — they keep no owner: ${err?.message ?? err}`);
            return;
        }
        const owned = stamp.objects.filter((o) => o.owner > 0 || o.createdBy > 0);
        if (owned.length > 0) {
            ctx.logger?.info?.(
                `[MarketplaceInstallLocal] ${owner.door}${where}: sample rows owned by ${owner.userId}: `
                + owned.map((o) => `${o.object}=${Math.max(o.owner, o.createdBy)}`).join(', '),
            );
        }
        for (const o of stamp.objects) {
            if (o.refused === 0) continue;
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${owner.door}${where}: ${o.refused} sample row(s) of '${o.object}' keep the owner the seed `
                + `wrote — the owner stamp was refused: ${o.error ?? 'no reason given'}`,
                { object: o.object, ownerUserId: owner.userId, refused: o.refused },
            );
        }
    };

    /**
     * One SeedLoaderService run over `datasets` (multi-pass, each dataset in
     * its own `mode`, the spec default `ignore` when it declares none) — the
     * shared engine behind install-time seeding, the reseed endpoint, the
     * rehydrate-time healer and this file's per-org replayer. Throws when
     * objectql/metadata are unavailable, or when the seed locale cannot be
     * read; per-row write failures are counted into `errors`, not thrown.
     *
     * [#30281] `localeFrom` names who the load is for, and the runtime's
     * `resolveSeedLocaleForLoad` turns it into the `Seed.locale` filter: the
     * organization's Localization setting, then `userId`'s language, then
     * `app`'s declared `i18n.defaultLocale` (`app` is the package body; ruling
     * A, maintainer, 2026-11-05: the install paths
     * pick datasets by locale). Nothing answers ⇒ no locale, and every dataset
     * loads as before. A dataset without `locale` loads whatever it answers.
     *
     * [#34405, #31021] `landedKeys` is the loader's own option, passed by every
     * caller, never defaulted: each load keeps the record of which seed rows
     * landed in the organization it seeds (`sys_seed_landed_key`). `'honour'`
     * — the install, the upgrade, the restart heal, the per-organization
     * replay and an unmanaged copy's first load — does not insert again a
     * recorded row that is now gone, because a person removed it; a key never
     * recorded still lands, so a row an upgrade adds is inserted, unless the
     * organization purged the package's sample data. `'reseed'` —
     * the sample-data reseed, the replayer's `{ reseed: true }` and an unmanaged
     * copy's first load over a purge, where its sample data was asked for — is the
     * deliberate re-seed: it inserts every missing row and records it again.
     * A row the record keeps out is counted in `skipped`.
     */
    private runInlineSeed = async (
        ctx: PluginContext,
        datasets: any[],
        landedKeys: 'honour' | 'reseed',
        organizationId?: string,
        localeFrom: { userId?: string; app?: unknown } = {},
        owner: SeedOwnerOfLoad = { userId: null, door: 'seed', none: 'no person named' },
        sourceId?: string,
    ): Promise<{ inserted: number; updated: number; skipped: number; errors: number; errorList: any[]; droppedRefs: number; errorSample?: string; objects: SeedObjectTally[] }> => {
        const ql: any = ctx.getService('objectql');
        let metadata: any;
        try { metadata = ctx.getService('metadata'); } catch { /* none */ }
        if (!ql || !metadata) throw new Error('objectql-or-metadata-missing');

        const { SeedLoaderService, appDefaultSeedLocale, describeSeedLocale, resolveSeedLocaleForLoad } = await import('@objectstack/runtime');
        const seedLocale = await resolveSeedLocaleForLoad(ctx, {
            seeds: datasets,
            organizationId,
            userId: localeFrom.userId,
            appDefaultLocale: appDefaultSeedLocale(localeFrom.app),
        });
        ctx.logger?.info?.(`[MarketplaceInstallLocal] seed locale${organizationId ? ` for org ${organizationId}` : ''}: ${describeSeedLocale(seedLocale)}`);
        // A seed file (`seedFile(path)` in a file field) is stored through the
        // kernel's `field-files` service, resolved when a dataset loads, as the
        // runtime's boot seed resolves it (`AppPlugin`). Built without it, the
        // loader refuses every row naming a seed file, and every reference to
        // that row stays empty, on a server that composes the storage service.
        // A kernel without one answers none, and the loader refuses the row by name.
        const getFieldFiles = (): IFieldFileService | undefined => {
            try {
                return ctx.getService<IFieldFileService>(FIELD_FILE_SERVICE);
            } catch {
                return undefined;
            }
        };
        const seedLoader = new (SeedLoaderService as any)(ql, metadata, ctx.logger, {
            landedKeys, getFieldFiles,
            // [#30324 · ruling 6670861426, #44126] The rows this load CREATES get
            // the person this door names as `owner_id` and `created_by`, written
            // with the insert, then follow the ordinary permission rules like
            // any record they own.
            ...(isStampableOwner(owner.userId) ? { ownerUserId: owner.userId } : {}),
        });
        // [#34613] `loadStored`: a stored dataset declaring a retired `mode`
        // is refused alone, as an error of the result; the rest load.
        // [#42086] The packages this environment loads ahead of this one: the
        // shared list's entries before this package's slot (found by its
        // entries, then by `sourceId`, the id its merge is filed under, then
        // by its `_packageId`). A record whose key one of them writes with a
        // value that does not settle is refused, naming both packages, and the
        // earlier value stays (ruling 7865226946). The per-organization replay
        // loads the whole list, so nothing is ahead of it: its own order judges.
        const datasetsAhead = (SeedLoaderService as any).datasetsAhead as
            | ((list: unknown[] | undefined, own: unknown[], owner?: string) => unknown[])
            | undefined;
        const ahead = typeof datasetsAhead === 'function'
            ? datasetsAhead(this.readSharedSeedDatasets(ctx), datasets, sourceId)
            : [];
        const result = await seedLoader.loadStored({
            // ADR-0036 / seed rename: the field is `seeds` (was `datasets`).
            seeds: datasets,
            ahead,
            // [#47863] Whose samples these are, for a purge of them. The
            // per-organization replay names no one package: the loader reads
            // each dataset's off the shared list.
            ...(sourceId !== undefined ? { packageId: sourceId } : {}),
            config: {
                // [#30081] No mode of its own: an install, an upgrade or a
                // reseed inserts the rows a dataset is missing and leaves the
                // customer's existing rows alone, unless the dataset declares
                // `mode: 'upsert'` (the spec default, ruling 6631016988).
                multiPass: true,
                ...(organizationId ? { organizationId } : {}),
                // Spread, never `locale: undefined`: absence is what the
                // loader's unresolved-scope warning is keyed on.
                ...(seedLocale ? { locale: seedLocale.locale } : {}),
            },
        });
        // [#44126] The created rows still without one of the two, none on an
        // ordinary load: a row whose insert was refused with the owner on it
        // (`stampSeedOwner`). A loader that does not say leaves every created
        // row to this write.
        const withoutOwner = typeof seedLoader.insertsWithoutOwner === 'function' && isStampableOwner(owner.userId)
            ? seedLoader.insertsWithoutOwner()
            : result?.results;
        if (isStampableOwner(owner.userId) && result.summary.totalInserted > 0) {
            ctx.logger?.info?.(
                `[MarketplaceInstallLocal] ${owner.door}${organizationId ? ` (org=${organizationId})` : ''}: ${result.summary.totalInserted} `
                + `sample row(s) created for ${owner.userId}, their owner and creator where the seed names none`,
            );
        }
        await this.stampLoadOwner(ctx, ql, withoutOwner, owner, organizationId);
        return {
            inserted: result.summary.totalInserted,
            updated: result.summary.totalUpdated,
            skipped: result.summary.totalSkipped ?? 0,
            errors: result.errors.length,
            // [#9070] The raw array beside the count. The per-org replayer's
            // consumer reports `errors.length` and samples `errors.slice(0, 5)`;
            // a count handed to it reads as "0 error(s)" through its optional
            // chaining. Every other caller here wants the count, so both ship.
            errorList: Array.isArray(result.errors) ? result.errors : [],
            // Reference fields dropped from rows that WERE written (#3932) —
            // invisible in every row count, so carried explicitly.
            droppedRefs: result.summary.totalReferencesDropped ?? 0,
            // Surface the first write/resolution failure so the caller can
            // report WHY nothing landed (e.g. a locked DB, a missing table,
            // a failed validation) instead of a bare "0 rows".
            errorSample: result.errors[0]?.message,
            // [#39681] The run by object, and why each skipped row was not
            // written. Which objects are the package's is the caller's to say.
            objects: tallySeedObjects(result?.results, undefined,
                (r) => typeof seedLoader.isNeededResult === 'function' && seedLoader.isNeededResult(r),
                (r) => typeof seedLoader.isHeldBackResult === 'function' && seedLoader.isHeldBackResult(r)),
        };
    };

    /** [#47863] A loader for what it answers about a package's samples; it loads nothing. */
    private seedLoader = async (ctx: PluginContext, ql: unknown, metadata: unknown): Promise<unknown> => {
        const { SeedLoaderService } = await import('@objectstack/runtime');
        return new (SeedLoaderService as any)(ql, metadata, ctx.logger);
    };

    /** [#47863] Did this organization (or the install's sole one) purge `packageId`'s samples, and not load them again since? */
    private samplesPurged = async (ctx: PluginContext, packageId: string, organizationId?: string): Promise<boolean> => {
        let ql: unknown;
        let metadata: unknown;
        try { ql = ctx.getService('objectql'); metadata = ctx.getService('metadata'); } catch { return false; /* the load says what is missing */ }
        const loader = await this.seedLoader(ctx, ql, metadata) as { isSamplePurged?: (id: string, organization?: string) => Promise<boolean> };
        return typeof loader.isSamplePurged === 'function' && loader.isSamplePurged(packageId, organizationId);
    };

    /**
     * Best-effort active-org resolution. Reads the better-auth session directly
     * and returns `session.activeOrganizationId`, or `null` when it has none.
     *
     * [ADR-0123 D1] `null` is an answer, not a gap to fill: "authenticated, with
     * no active organization" is a declared state, and every caller of this read
     * refuses the tenant-scoped write it would scope ({@link noActiveOrganizationRefusal}).
     * ⛔ No membership fallback. Guessing from the user's memberships would be a
     * fourth semantics for that state, and for a user in several organizations it
     * would write into one the caller never chose. The fallback this once carried
     * read an object no package defines, so it threw, was swallowed, and never
     * answered once.
     *
     * ⚠️ [#8976] This is a SCOPING read, not an authorization one — which org's
     * rows a seed lands in, asked only after {@link requireInstallCapability}
     * has already admitted the caller. It deliberately does NOT go through
     * `resolveAuthzContext`: the tenant a request is acting in is a different
     * question from the grants it holds, and the resolver's `tenantId` is the
     * session's active org with no membership fallback. Never promote this into
     * an admission check — it answers `null` for perfectly authorized callers.
     */
    private resolveActiveOrgId = async (c: any, ctx: PluginContext): Promise<string | null> => {
        if (!c?.req?.raw?.headers) return null;
        try {
            const authService: any = ctx.getService('auth');
            let api: any = authService?.api;
            if (!api && typeof authService?.getApi === 'function') api = await authService.getApi();
            if (!api?.getSession) return null;
            // [#22258] A request carrying a session cookie reads without
            // renewal: this route's response never carries a renewed cookie.
            // [#24222] Typed as `AuthSessionApi` declares the answer, and read
            // where it declares the active organization. No top-level
            // `activeOrganizationId` operand: no in-process producer answers one.
            const session: SessionRead | null = await api.getSession(inProcessSessionReadInput(c.req.raw.headers));
            const direct = session?.session?.activeOrganizationId ?? null;
            if (direct) return String(direct);
        } catch { /* ignore */ }
        return null;
    };

    /**
     * [#8976] The ONE authorization decision every mutating install-local route
     * makes — identity AND capability, resolved together, in one place.
     *
     * ## What this replaced, and what was measured through it
     *
     * The predecessor (`requireAuthenticatedUser`) asked one question — "is
     * there a session?" — and answered `yes` to two principals it should not
     * have. Driven through the composed plugin to the point the state actually
     * changes, all three shapes below returned `200` and were INDISTINGUISHABLE:
     * `manifest.register()` ran, `objectql.syncSchemas()` ran against the shared
     * database, the ledger file landed on disk, and the seed loader wrote rows.
     *
     *   principal                              install  reseed  purge  uninstall
     *   bare `x-user-id` header, NO session      200      200    200      200
     *   authenticated, no capability             200      200    200      200
     *   authenticated, `manage_metadata`         200      200    200      200
     *
     * Nothing downstream refused any of it. That is the whole finding: these are
     * not routes whose gate is weak, they are routes with no authorization at
     * all beyond "you are somebody".
     *
     * ## Why `resolveAuthzContext`, not a second session read
     *
     * It is the platform's SINGLE source of truth for turning an inbound request
     * into an authorization envelope (`@objectstack/core`, guarded by
     * `check:single-authz-resolver`), and it resolves API key / session / OAuth
     * and the whole `sys_member` → `sys_user_position` → permission-set
     * aggregation that a hand-rolled `getSession` read cannot. Two sibling
     * raw-route surfaces already made exactly this move for exactly this bug —
     * `SettingsServicePlugin` and `SharingServicePlugin` both replaced spoofable
     * header identity with this call — so this is the third instance of a
     * settled pattern, not a new one. The `getSession` bridge below is the same
     * shape `SettingsServicePlugin` passes.
     *
     * ## The `x-user-id` fallback is GONE, deliberately
     *
     * The old tail was `const xUserId = c?.req?.header?.('x-user-id'); if
     * (xUserId) return String(xUserId);` — commented "for cases where auth is
     * disabled (e.g. test stubs)". Measured (first row of the table above): with
     * no session store consulted first, a caller who could reach the port sent
     * one header and completed a full schema-mutating install, with `installedBy`
     * recorded as whatever string they chose. A test-stub convenience that is
     * also a production admission path is not a dev-mode feature, and there is
     * no mode flag on it to gate. It was the LAST `x-user-id` trust left in
     * `packages/**` source; the two surfaces that carried the same line had it
     * removed rather than mode-gated (`plugin-sharing`, `service-settings`), and
     * the one first-party caller of these routes — `os package install` — signs
     * in for a real better-auth cookie and never sends the header.
     *
     * Fails CLOSED on every unresolvable input: no raw headers, no `objectql`,
     * a throwing resolver — all yield `null`, i.e. 401. An `objectql`-less
     * embedding could not have held a permission set to be judged on anyway, and
     * could not have run `syncSchemas()` either.
     */
    /**
     * [#15353] The ADMISSION seam's EFFECTIVE tenancy posture — derived here,
     * and ⛔ never borrowed from this file's install-time posture.
     *
     * ## What was open
     *
     * `resolveAuthzContext` gates BOTH posture-conditional API-key refusals on a
     * posture its CALLER supplies — `organization_required` inside
     * `resolveApiKeyAdmission`, and `organization_membership_ended` after the
     * grants are aggregated. This door supplied none, so neither guard ran, and
     * an API key's `tenantId` is `sys_api_key.active_organization_id` copied
     * verbatim: the caller's own stored claim, never vetted against current
     * membership. Under a wall-enforcing posture a key stamped with an
     * organization its owner has LEFT was admitted carrying that organization as
     * its tenant — through all five install-local doors, since they share
     * {@link resolveInstallPrincipal}.
     *
     * ## ⛔ Why the two postures already in this file are the WRONG value
     *
     * They are install-time seeding decisions, and both differ from what an
     * admission decision needs — measured, not assumed:
     *
     * - {@link organizationWallActive} answers a BOOLEAN ("will the per-org
     *   replay own this seeding?"), which cannot express the distinction the
     *   resolver keys on: `undefined` means "run no posture-conditional refusal
     *   at all", while `'single'` is a posture that is present and simply
     *   enforces no wall. It also ends in `postureEnforcesWall(resolveTenancyPosture())`
     *   — the REQUESTED posture, read from `OS_TENANCY_POSTURE`. Under ADR-0093
     *   D4/D5 a deployment that requests `isolated` without the enterprise
     *   organizations runtime is `single` in force, so the requested value would
     *   refuse legitimate automation over a wall that is not there.
     * - `evaluateGlobalUniqueGate` reads `resolveTenancyPosture()` outright, the
     *   same requested value.
     *
     * And its `catch` swallows EVERY failure into that requested fallback — the
     * permissive-on-failure shape #13906 exists to refuse, where a `tenancy`
     * service that was wired and BROKE reads as "this check does not apply".
     * ⛔ Do not wire either of them into this seam, and ⛔ do not add a
     * `catch { undefined }` here.
     *
     * ## The classification, decision 1 option A (#13906) — no longer here
     *
     * [#16013] `classifyAdmissionTenancyPosture` (`@objectstack/core`) owns the
     * branded/unbranded decision for every admission seam: never registered ⇒
     * quiet `undefined`; every other rejection ⇒ `AuthzStoreUnavailableError`
     * (ADR-0112 `SERVICE_UNAVAILABLE` / 503), because admission was never
     * DECIDED and must not be answered.
     *
     * ⚠️ What that means AT THIS DOOR is still this door's own: a lean
     * embedding with no `plugin-auth` is a SUPPORTED composition and behaviour
     * there is exactly what it was, and on the loud arm
     * {@link resolveInstallPrincipal}'s `catch` already re-raises this brand
     * rather than collapsing it to `null` (401).
     *
     * ⚠️ The brand exists only on the ASYNC resolution path: `PluginContext.getService`
     * throws two UNBRANDED plain `Error`s (`… not found` and `… is async - use
     * await`), so a synchronous read cannot tell the two facts apart and would
     * have to guess. Hence `getServiceAsync`, reached through `getKernel()`.
     *
     * ⚠️ The ASYNC ACCESSOR's presence is part of the wiring fact, exactly as
     * on the REST seam: a `KernelBase`-shaped host (`LiteKernel`) exposes
     * `getKernel()` but has no `getServiceAsync` at all, so dereferencing it
     * would raise an unbranded — therefore LOUD — `TypeError`, turning "this
     * host shape has no async registry" into an outage. Such a host has no
     * service factories either, so absence is the only fault it could report.
     * It keeps the quiet answer.
     */
    private resolveAdmissionTenancyPosture = async (
        ctx: PluginContext,
    ): Promise<TenancyPosture | undefined> => {
        const kernel = ctx.getKernel?.() as
            | { getServiceAsync?: <T>(name: string, scopeId?: string) => Promise<T> }
            | undefined;
        if (!kernel || typeof kernel.getServiceAsync !== 'function') return undefined;
        return classifyAdmissionTenancyPosture(() =>
            kernel.getServiceAsync!<TenancyPostureSource>('tenancy'),
        );
    };

    private resolveInstallPrincipal = async (
        c: any,
        ctx: PluginContext,
    ): Promise<InstallPrincipal | null> => {
        const headers = c?.req?.raw?.headers;
        if (!headers) return null;
        try {
            // The `objectql` slot's declared contract, not `any` (#4127/#4251):
            // this lookup is NEW code, so it carries the contract rather than
            // riding the file's grandfathered entry in
            // `scripts/slot-lookup-baseline.json`. Same spelling the two sibling
            // surfaces named above use for this slot (`plugin-sharing`,
            // `service-settings`) — the full engine seen whole, of which the
            // resolver reads only `find`.
            let ql: IObjectQLEngine | undefined;
            try { ql = ctx.getService<IObjectQLEngine>('objectql'); } catch { /* no data engine */ }

            // The better-auth session bridge — resolved lazily and defensively,
            // exactly as the previous implementation did, then handed to the
            // shared resolver instead of being trusted on its own.
            // [#24222] Answers as `AuthSessionApi` declares the read, not `any`.
            const getSession = async (h: any): Promise<SessionRead | null> => {
                try {
                    const authService: any = ctx.getService('auth');
                    let api: any = authService?.api;
                    if (!api && typeof authService?.getApi === 'function') {
                        api = await authService.getApi();
                    }
                    // [#22258] The in-process session-read rule, as in
                    // `resolveActiveOrgId` above.
                    return await api?.getSession?.(inProcessSessionReadInput(h));
                } catch {
                    return undefined;
                }
            };

            // [#15353] The posture is an authorization INPUT, resolved for
            // THIS door before the resolver runs. Omitting it is what left
            // both posture-conditional API-key refusals unreachable here.
            const tenancyPosture = await this.resolveAdmissionTenancyPosture(ctx);
            // [#23455 · ruling C′ item 3] The auth service's per-user posture
            // computation, for the shared key-admission seam: a key whose OWNER
            // holds an `account`-scope posture resolves as a held principal
            // carrying it (`authz.authGate`), exactly as it does on REST. Read
            // per request like the two above; a lookup that faults is a kernel
            // with no posture to ask.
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
                client: credentialUseClientFor(authService, { headers, remoteAddress: transportPeerAddressOf(c) }),
            });
            if (!authz.userId) return null;
            // ADR-0069: the ONE consult of the authentication-policy gate for
            // all five doors. [#23455] It asks the shared resolver's posture
            // (`authz.authGate`), decided for whichever credential admitted the
            // caller: a held session's own, or the account-scope posture of an
            // API key's owner. It used to ask the session user alone, so a key
            // never carried a posture here and a held owner's key was served.
            // A key whose owner holds only a `credential`-scope posture
            // (password expiry, a forced reset) carries none, and is served. No
            // request path is passed, so the allow-list can grant no exemption
            // (an empty path earns none, #7898); no install-local route is a
            // remediation or bootstrap route.
            const authGate = evaluateAuthGate(authz, '');
            return {
                userId: String(authz.userId),
                systemPermissions: Array.isArray(authz.systemPermissions) ? authz.systemPermissions : [],
                posture: authz.posture,
                tenancyPosture,
                ...(authGate ? { authGate } : {}),
                context: assembleExecutionContext({
                    authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined,
                }),
            };
        } catch (err) {
            // [commit 6a180e42d] `null` here means "nobody is authenticated", which is
            // not what a permission-store outage established. Re-raised.
            if (isAuthzStoreUnavailableError(err)) throw err;
            // [#23367, ruling A] A key its own lifecycle refused (revoked,
            // expired, inactive) is re-raised too: the five doors mount on the
            // host's raw app, whose thrown-envelope render answers its declared
            // `403` and registered code with the located message.
            if (isApiKeyLifecycleRefusalError(err)) throw err;
            return null;
        }
    };

    /**
     * [commit 01074e551] The ONE `401` this plugin issues — every door, one literal.
     *
     * The five routes now share an authenticated floor but NOT a capability
     * requirement (the four writes demand `manage_metadata`; the read narrows
     * two fields instead), so the "nobody is authenticated" refusal is the one
     * answer they must give identically. Extracted rather than copied: a client
     * branching on `UNAUTHENTICATED` must not have to learn which door it
     * knocked on, and an envelope duplicated per handler is exactly how this
     * file's five routes drifted apart on authorization in the first place.
     */
    private refuseUnauthenticated = (c: any): Response => c.json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' },
    }, 401);

    /**
     * [#8976] The shared refusal for the four mutating routes: 401 when nobody
     * is authenticated, 403 when somebody is but holds no authoring capability,
     * otherwise the acting `userId`.
     *
     * One helper rather than four inline copies, on purpose. The four doors are
     * one class — install, uninstall, reseed, purge all mutate installed
     * metadata or its data — and the failure this fixes is precisely a route
     * family whose members drifted apart on authorization. A single seam means a
     * fifth route added here cannot get a WEAKER answer by copying the wrong
     * neighbour, and `install-local-capability-enumeration.test.ts` fails the
     * build if one arrives that does not call this at all.
     *
     * `action` names the verb in the 403 so the operator learns which grant they
     * need, not merely that they were refused. The refusal is issued BEFORE any
     * work — before the manifest is parsed, before the ledger is read — so a
     * refused caller cannot use timing or a downstream error to probe what is
     * installed.
     */
    private requireInstallCapability = async (
        c: any,
        ctx: PluginContext,
        action: string,
    ): Promise<InstallAdmission | { ok: false; response: Response }> => {
        const principal = await this.resolveInstallPrincipal(c, ctx);
        if (!principal) return { ok: false, response: this.refuseUnauthenticated(c) };
        const held = refuseHeldSession(c, principal);
        if (held) return { ok: false, response: held };
        if (!principal.systemPermissions.includes(INSTALL_LOCAL_CAPABILITY)) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] refused ${action} for ${principal.userId} — `
                + `missing the \`${INSTALL_LOCAL_CAPABILITY}\` capability`,
            );
            return {
                ok: false,
                response: c.json({
                    success: false,
                    error: {
                        code: 'FORBIDDEN',
                        message: `${action} requires the \`${INSTALL_LOCAL_CAPABILITY}\` capability.`,
                    },
                }, 403),
            };
        }
        return {
            ok: true,
            userId: principal.userId,
            callerPosture: principal.posture,
            tenancyPosture: principal.tenancyPosture,
            context: principal.context,
        };
    };

    /**
     * [ADR-0131 D3 · D12 items 7–8 · #23231] The walled refusal at the package
     * door: under a wall every organization shares the environment's metadata,
     * and installing, upgrading or uninstalling a package registers or removes
     * that metadata for every organization, so it is the platform operator's.
     *
     * Measured before this refusal (ruling A on #23231, record 6145019463),
     * under `isolated` and `group`: an organization's `manage_metadata` holder
     * (rung `TENANT_ADMIN`) installed a package carrying an object, upgraded
     * an operator-installed one and uninstalled it, each `200`, and another
     * organization's member read the installed object
     * (`wall-environment-metadata-refusal.dogfood.test.ts`). W2 had refused
     * only a package that declares a position, a permission set or a
     * capability (ADR-0131 D3); that reading of the manifests is gone with the
     * special case.
     *
     * The decision is {@link walledCatalogWriteVerdict}'s, never restated:
     * admitted under `single`, with no `tenancy` service and for the
     * `PLATFORM_ADMIN` rung, so the door then behaves exactly as before;
     * refused for everyone else under a wall, before any later step reads or
     * writes anything. The answer is the sibling refusals' envelope,
     * `403 FORBIDDEN`.
     */
    private refuseWalledCatalogPackage = (
        c: any,
        ctx: PluginContext,
        action: string,
        manifestId: string,
        admission: InstallAdmission,
    ): Response | null => {
        const verdict = walledCatalogWriteVerdict({
            type: 'package',
            tenancyPosture: admission.tenancyPosture,
            callerPosture: admission.callerPosture,
        });
        if (verdict.allowed) return null;
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] refused ${action} ${manifestId} for ${admission.userId}: `
            + `the environment's metadata is the platform operator's under the '${admission.tenancyPosture}' posture `
            + '(ADR-0131 D12 items 7–8)',
        );
        return c.json({
            success: false,
            error: {
                code: 'FORBIDDEN',
                message: `${action} "${manifestId}" is refused. ${verdict.message}`,
                details: { manifestId },
            },
        }, 403);
    };

    /**
     * Read the whole ledger — the entries it parsed AND the files it could not
     * (#5413).
     *
     * Returns the listing rather than unwrapping `.entries` here on purpose: an
     * unwrap at this seam would put the silence back one layer up, where it is
     * even harder to find. Both call sites below report `skipped` before they
     * do anything with `entries`.
     */
    private readAll = (): InstalledManifestListing => this.ledger.list();

    /**
     * Keep an install record: in this replica's ledger file, and where there is
     * a shared database ([#48201]) in its table. Throws when either did not take
     * it, and then neither keeps it: the file goes first because it can be put
     * back, while the table decides what every replica loads next.
     */
    private saveEntry = async (entry: InstalledEntry): Promise<void> => {
        const before = this.ledger.readText(entry.manifestId);
        this.ledger.write(entry);
        if (this.packageRecords.shared) {
            await this.orPutBack(entry.manifestId, before, () => this.packageRecords.storeInstall(entry.manifestId, installRecordText(entry)));
        }
    };

    /** Forget an install record, in the same order as {@link saveEntry}. */
    private dropEntry = async (manifestId: string): Promise<void> => {
        const before = this.ledger.readText(manifestId);
        this.ledger.remove(manifestId);
        if (this.packageRecords.shared) {
            await this.orPutBack(manifestId, before, () => this.packageRecords.markRemoved(manifestId));
        }
    };

    /** Run `store`; when it fails, give the ledger file its text of `before` again and pass the failure on. */
    private orPutBack = async (manifestId: string, before: string | undefined, store: () => Promise<void>): Promise<void> => {
        try {
            await store();
        } catch (cause) {
            try {
                if (before === undefined) this.ledger.remove(manifestId);
                else this.ledger.writeText(manifestId, before);
            } catch { /* the next start settles it: the table's record, or this file where it is a later install */ }
            throw cause;
        }
    };

    /**
     * One line per ledger file that could not be read (#5413).
     *
     * `warn`, deliberately, and the same tier as this plugin's existing
     * "no `manifest` service — rehydrate skipped": this is a FUNCTIONAL
     * degradation, not a durability one. Nothing that claimed to persist failed
     * to land — the ledger file is still on disk, exactly as written — the
     * runtime is simply, visibly smaller than the ledger says it should be, and
     * the next person to look for the missing app finds out. (See AGENTS.md,
     * "Degradation log levels".)
     *
     * The file name and the thrower's own words are both in the line, because
     * they are the two things that turn "an app is missing" into a fix:
     * `.objectstack/installed-packages/<file>` is the thing to repair or delete.
     */
    /**
     * [#21762] The one line a rehydrate prints for a ledger entry it refuses to
     * load under ADR-0087 D1's handshake.
     *
     * `error`, not `warn`: the ledger says the package is installed while the
     * running kernel holds none of it, so persisted and runtime state disagree.
     * The GET listing still serves the entry, marked not loaded (#21822), to
     * whoever reads it; this line is what the boot itself says. The line owes
     * the consequence and the fix, and carries the handshake's own message,
     * which names the remedy: the replay command (`objectstack migrate meta`),
     * or for a package ahead of this runtime, the runtime upgrade (#26480).
     */
    private reportProtocolIncompatibleEntry = (
        ctx: PluginContext,
        entry: InstalledEntry,
        diagnostic: ProtocolIncompatibleDiagnostic,
    ): void => {
        ctx.logger?.error?.(
            `[MarketplaceInstallLocal] ${diagnostic.code}: ${entry.manifestId}@${entry.version} is NOT loaded into `
            + `this runtime, though its ledger entry lists it as installed — none of its objects, data or handlers `
            + `are available: ${diagnostic.message}. Install a version of the package built for protocol `
            + `${diagnostic.protocolVersion} (POST ${ROUTE_BASE}), or remove it (DELETE ${ROUTE_BASE}/${entry.manifestId}).`,
        );
    };

    /**
     * [#30217] Copy the working-directory ledger into this one, once
     * ({@link LocalManifestSource.adoptLegacyEntries}), and say so.
     *
     * A copy that happened is a `warn`: the runtime now reads the new place,
     * and the old directory, left in place, is stale state the operator should
     * remove. A copy that failed is an `error` (AGENTS.md, "Degradation log
     * levels"): the old ledger lists packages as installed, this runtime loads
     * none of them, and the boot otherwise looks normal. Nothing was lost — the
     * old files are untouched and the next boot copies again.
     */
    private adoptLegacyLedger = (ctx: PluginContext): void => {
        let adoption: LegacyLedgerAdoption | null;
        try {
            adoption = this.ledger.adoptLegacyEntries();
        } catch (cause) {
            ctx.logger?.error?.(
                `[MarketplaceInstallLocal] the packages ledgered in ${this.ledger.legacyDir} are NOT loaded into this `
                + `runtime: copying them into ${this.storageDir}, where the ledger now lives (it follows OS_HOME), `
                + `failed: ${describeLedgerCause(cause)}. Make ${this.storageDir} writable and restart, or copy the `
                + `files there yourself; the old files are untouched.`,
            );
            return;
        }
        if (!adoption) return;
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] copied ${adoption.files.length} installed package(s) from ${adoption.from} `
            + `into ${adoption.to}: the ledger now follows OS_HOME. ${adoption.from} is no longer read; remove it.`,
        );
    };

    private warnSkippedLedgerEntries = (ctx: PluginContext, skipped: SkippedManifestEntry[], what: string): void => {
        for (const { file, cause } of skipped) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] unreadable ledger entry ${file} — ${what} `
                + `(repair or remove ${join(this.storageDir, file)}): ${describeLedgerCause(cause)}`,
            );
        }
    };

    /**
     * The 500 for "`has()` said the entry is there, `read()` could not turn it
     * into one" — with the reason attached (#5426).
     *
     * Shared by reseed and purge because they hit the identical wall, and both
     * used to answer `Failed to read manifest cache.`: a sentence whose only
     * content is that the thing it just did failed. The operator was left with
     * nothing to act on — not the file, not whether it was truncated, locked or
     * a directory — while the object that said all three had been dropped in an
     * un-bound `catch` one layer down.
     *
     * Deliberate choices here:
     * - **`code` is unchanged** (`MARKETPLACE_STORAGE_FAILED`). This is the same
     *   failure it always was; only its explanation is new. A client branching
     *   on the code keeps working — the fix must not cost a wire break.
     * - **The cause is quoted, not paraphrased** (#5390 house style). `EACCES`,
     *   `EISDIR` and `Unexpected end of JSON input` are three different repairs,
     *   and the thrower words each better than any sentence here could.
     * - **In the response body, not only the log.** These are operator-facing
     *   admin endpoints — the person who can fix the file is the person holding
     *   the failed response — and the server line is the durable copy for
     *   whoever reads the log later instead.
     */
    private unreadableLedgerEntry = (
        c: any,
        ctx: PluginContext,
        manifestId: string,
        failure: SkippedManifestEntry | undefined,
        attempted: string,
    ): Response => {
        // `failure === undefined` here means the file vanished (or was emptied)
        // between `has()` and `read()` — a real race, rare, and worth wording
        // honestly rather than blaming a cause we were never handed. Note it
        // names the DIRECTORY: with no failure there is no file name to quote,
        // and inventing one would be the same self-referential mistake at a
        // different address.
        const detail = failure
            ? `repair or remove ${join(this.storageDir, failure.file)}: ${describeLedgerCause(failure.cause)}`
            : `its ledger file under ${this.storageDir} no longer yields an entry `
              + `(removed or emptied between the existence check and the read)`;

        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] cannot ${attempted} for ${manifestId} — its ledger entry is unreadable (${detail})`,
        );

        return c.json({
            success: false,
            error: {
                code: 'MARKETPLACE_STORAGE_FAILED',
                message: `Failed to read the manifest cache entry for ${manifestId} (${detail})`,
            },
        }, 500);
    };
}
