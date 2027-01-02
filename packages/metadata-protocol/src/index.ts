// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export { ObjectStackProtocolImplementation, ConcurrentUpdateError, normalizeViewMetadata, graftNormalizedOperators, graftFoldedFormSections, stripReadDecorations } from './protocol.js';
// [#5138] The 404 envelope every single-record path answers, exported so the
// ObjectQL FALLBACK in `@objectstack/runtime`'s `callData` builds the SAME one
// instead of minting a second not-found shape. See `recordNotFoundError`.
export { recordNotFoundError } from './protocol.js';
// The `404 OBJECT_PACKAGE_DISABLED` refusal the data plane raises for an object
// whose owning package is disabled, exported for the same reason: `callData`'s
// engine arms (the `aggregate` arm and the no-protocol `query` fallback) refuse
// a relation condition on such an object with the SAME error the protocol's
// relation-condition check throws, instead of minting a second one.
// Exporting is enabling-only: no behaviour in this package changes.
export { objectPackageDisabledError } from './protocol.js';
// [#8443] The ADR-0112 disclosure rule (#8086 / #8136 / #8333), exported for
// the SECOND seed-apply producer: `@objectstack/runtime`'s package-publish door
// keeps a fallback apply for protocols that do not self-apply, and it reports
// failure as data on the same `seedApplied` field. Both halves travel together
// because both are needed to apply the rule without losing authoring feedback:
// `clientFacingFailureText` withholds what was never declared, and
// `seedRequestValidationError` is what DECLARES the one population that must
// still be quoted (a malformed seed body). Exporting is enabling-only — no
// behaviour in this package changes.
export { clientFacingFailureText, seedRequestValidationError } from './protocol.js';
// [#30348] The `seedApplied.landed` projection (rows created vs matched, per
// object, capped), exported for the same second producer: the runtime's
// fallback seed apply reports on the same receipt, so it folds the loader's
// ids through this one function instead of a copy.
export { seedAppliedLanded, type SeedLandingResult } from './seed-applied-landed.js';
// [#7823] The write-response half of the `internal: true` guarantee — THE
// single helper every generic write ingress routes its response records
// through (A-prime ruling, 2026-08-13). Tripwire-enforced; see the module
// header for why it lives at the ingress and not in the engine.
export {
  omitInternalFieldsFromWriteResponse,
  collectInternalWriteResponseFields,
} from './write-response-internal-fields.js';
export { createMetadataProtocolPlugin, assembleMetadataProtocol, shouldRunPlatformMigrations } from './plugin.js';
// [ADR-0144 D2 and D6, amended] Which metadata doors ask the registry the
// question that reads its other objects, in one place: exported so the
// runtime's repo-tier census can pin every producer against it.
export {
    AGAINST_REGISTRY_SAVE_FACES,
    PROMOTION_REGISTRY_QUESTION,
    REGISTRY_QUESTION_PRODUCERS,
    saveRegistryQuestion,
    type RegistryQuestion,
    type RegistryQuestionProducer,
} from './registry-question.js';
export type { MetadataProtocolPluginOptions, AssembleMetadataProtocolOptions } from './plugin.js';
// [#20312] The service key a host registers its SDUI component manifest under, read by the save door per publish.
export { SDUI_MANIFEST_SERVICE } from './runtime-authoring-gate.js';
// [ADR-0057 D1, ADR-0168 R12] The hierarchy-scope rule's service key, rule id and sentence, exported for
// the permission-set adjustment door (`@objectstack/runtime`), which refuses a changed hierarchy depth on a
// runtime that cannot enforce it with the same words the publish gate uses.
export { HIERARCHY_SCOPE_CAPABILITY_REQUIRED, HIERARCHY_SCOPE_RESOLVER_SERVICE, hierarchyScopeUnenforcedSentence } from './runtime-authoring-gate.js';
// [ADR-0015 §10] The external-object scope rule and the posture it is judged by, exported for the package
// install door (`@objectstack/cloud-connection`), which refuses what the publish gate refuses, in its words.
export { bootTenancyPostureOf, findExternalObjectScopeGaps } from './external-object-scope-gaps.js';
// [#6710] The declared authoring channel — the explicit expression of ADR-0005's
// "package author's own bootstrap channel", replacing the `environmentId ===
// undefined` proxy the #4463 gate used to key its activation off.
export type { MetadataAuthoringChannel } from './protocol.js';
// [ADR-0146 D2, #28410] The override write gate's one rule, exported for the
// two gate points outside this package — `os validate` and the marketplace
// managed install — so all three doors ask one judgement and cannot drift.
export { judgeOverrideWrite, overrideWriteIdentityOf, overrideWriteItemsOf, type OverrideWriteItem, type OverrideWriteSubject, type OverrideWriteClosure, type OverrideWriteRule, type OverrideWriteVerdict } from './protocol-packaged-base-refusal.js';
// [ADR-0146 D10, #28564] The `__c` extension-field reservation's one judge,
// exported for the doors outside this package — `os validate` and the
// marketplace install — so every door that lets a field in asks one judgement.
export { judgeExtensionFieldSuffix, extensionFieldSuffixRefusalError, objectBodyExtensionFieldSuffixRefusal, type ExtensionFieldSuffixRefusal, type ExtensionFieldSuffixRule, type ExtensionFieldSuffixSubject } from './protocol-extension-field-suffix.js';
// [ADR-0146 D10] The whole arrangement of an extended object is the paired
// `.custom` package's: one judge of an extension's `fieldGroups` /
// `relatedLists`, asked by the save doors here and by `os validate` /
// `os build` and the marketplace install outside.
export { judgeExtensionArrangement, extensionArrangementRefusalError, type ExtensionArrangementRefusal, type ExtensionArrangementSubject } from './protocol-extension-arrangement.js';
// [ruling 7411414171] A validation rule a `.custom` package's extension adds
// ends in `__c` and carries no package rule's name: one judge, asked by the
// `object_extension` save doors here and by `os validate` / `os build`.
export { judgePairValidationRuleNames, packageRuleHolders, pairValidationRuleNameRefusalError, type PairValidationRuleNameRefusal, type PairValidationRuleNameRule, type PairValidationRuleNameSubject } from './protocol-object-extension-item.js';
// The name a list read slots an item under (an `object_extension` body's is its target), for the
// list doors outside this package that name each listed item the way `get_metadata_item` reads it.
export { OBJECT_EXTENSION_TYPE, listSlotNameOf } from './protocol-object-extension-item.js';
// [ADR-0168 D3.2] The `position_extension` item: its type, its manifest collection, the doors' judge
// and the registration every sync makes (the CLI, the pair install and the tests read them).
export {
    POSITION_EXTENSION_TYPE,
    POSITION_EXTENSIONS_KEY,
    POSITION_EXTENSION_ITEM_SCHEMA,
    positionExtensionItemRefusal,
    registerStoredPositionExtension,
    resyncStoredPositionExtensions,
    type PositionExtensionRegistry,
    type PositionExtensionItemSubject,
    type StoredPositionExtensionReads,
} from './protocol-position-extension-item.js';
// [ADR-0168 D3.3] The `permission_extension` item: its type, its manifest collection, the doors' judge
// and the registration every sync makes (the CLI, the pair install and the tests read them).
export {
    PERMISSION_EXTENSION_TYPE,
    PERMISSION_EXTENSIONS_KEY,
    PERMISSION_EXTENSION_ITEM_SCHEMA,
    permissionExtensionItemRefusal,
    registerStoredPermissionExtension,
    resyncStoredPermissionExtensions,
    type PermissionExtensionRegistry,
    type PermissionExtensionItemSubject,
    type StoredPermissionExtensionReads,
} from './protocol-permission-extension-item.js';
export { PAIR_VALIDATION_RULE_RENAME_ID, renameStoredPairValidationRules, withStoredPairRuleRenames, type StoredPairRuleRenameRegistry, type StoredPairRuleRenameResult, type StoredPairRuleRenameSubject } from './protocol-stored-pair-validation-rule-rename.js';
// [#39738] Each served validation rule's package, and the `.custom` copies the fold holds: the
// registry fold writes it on the object it serves, the served object read reads it.
export { SERVED_VALIDATION_RULE_PROVENANCE, servedValidationRuleProvenanceOf, type ValidationRuleProvenance } from './protocol-meta-item-face.js';
// [ADR-0146 D10, second rule] An extension's `fields` entry re-declaring an
// owner's field beyond the display-property whitelist: one judge, asked by the
// save doors here and by `os validate` and the marketplace install outside.
export { judgeRedeclaredOwnerFields, redeclaredFieldChanges, redeclaredOwnerFieldRefusalError, redeclaredOwnerFieldInstallMessage, type RedeclaredOwnerFieldRefusal, type RedeclaredOwnerFieldSubject, type ObjectOwnerDeclaration } from './protocol-extension-redeclared-owner-field.js';
// The unique rules an installed declaration carries that the database does not keep, because stored rows repeat
// the key: what each install door of `@objectstack/cloud-connection` names in its answer.
export { uniqueRulesNotInForce, type UniqueRuleNotInForce } from './protocol-write-face.js';
// The same reading for a package copy: the duplicate door adds the rules to the `notes` of its answer.
export { withUniqueRuleNotes } from './package-duplicate-notes.js';
// [#42788] An object extension that would stop people from signing up: one
// judge, asked by `os validate`, `os build` and the marketplace install.
export { extensionSignUpInstallMessage, judgeExtensionSignUp, SIGN_UP_ROWS, type ExtensionSignUpFinding, type ExtensionSignUpRule, type ExtensionSignUpVerdict, type SignUpRefusalSubject } from './protocol-extension-sign-up-refusal.js';
// [#44447] What a condition, a default and a rule read: the one reading that judge and the boot share.
export { extensionDefaultVaries, readsOfExpression, readsOfValidationRule, type ExpressionReads } from './protocol-extension-sign-up-reads.js';
// [ADR-0150 D5, #44414] The advisory of a write that ends a flow's bare address: the install doors of
// `@objectstack/cloud-connection` say it in the words the save and publish doors do.
export { captureFlowBareAddresses } from './protocol-flow-address-advisory.js';

// The probe-first replacement's shared vocabulary: the raw-SQL seam type the
// exported migrations below take, and the dialect classifier their reports
// rest on. Both used to ride out on the `sys_view_definition` migration's
// exports (#5839); that migration retired with its table (ADR-0131 D13), and
// these two are not specific to it, so they are exported from their own module.
export { classifyIndexFailure } from './migrations/partial-index-probe.js';
export type { IndexExec } from './migrations/partial-index-probe.js';

// [#42938] For `os migrate plan` and `os migrate apply`, which list the three
// runtime-owned indexes `runtime-indexes-at-schema-sync.ts` builds after a
// schema-sync pass, and nothing where one already stands: the seam behind an
// index's table, resolved as the build resolves it, and the build's own read.
export { resolveIndexSeamForTable } from './migrations/partial-index-probe.js';
export { isRuntimeIndexHeldBack, readRuntimeIndexForm, readRuntimeIndexObstacle, readRuntimeIndexStanding } from './migrations/runtime-indexes-at-schema-sync.js';
export type { RuntimeIndexStanding } from './migrations/runtime-indexes-at-schema-sync.js';

// [ADR-0150 D4] `sys_metadata_activation`'s one row per (metadata_type, name)
// among the rows that name no package — a runtime index ADDED beside the
// declared `(metadata_type, package_id, name)` key, which is NULL-distinct.
export {
    ensureActivationLedgerPackagelessIndex,
    buildActivationLedgerPackagelessIndexSql,
    buildActivationLedgerPackagelessDuplicateProbeSql,
    ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME,
} from './migrations/activation-ledger-packageless-index.js';
export type {
    EnsureActivationLedgerPackagelessIndexResult,
    EnsureActivationLedgerPackagelessIndexStatus,
} from './migrations/activation-ledger-packageless-index.js';

// [ADR-0150 D4, #32164] `sys_user_permission_set`'s one grant per (user_id,
// permission_set, organization_id) among the grants that name no package — a
// runtime index ADDED beside the grant's declared key, which ADR-0150 D4 widens
// with the NULL-distinct `permission_set_package`.
export {
    ensureUserPermissionSetPackagelessIndex,
    createUserPermissionSetGuardAtSchemaSync,
    buildUserPermissionSetPackagelessIndexSql,
    // [#32460] The build's own catalog read ("does the guard stand?"), for
    // `os migrate plan`: it lists the guard `os migrate apply` would build,
    // and nothing where this statement finds the guard standing.
    buildUserPermissionSetPackagelessIndexPresenceSql,
    buildUserPermissionSetPackagelessDuplicateProbeSql,
    resolveUserPermissionSetIndexSeam,
    buildUserPermissionSetOldKeySql,
    USER_PERMISSION_SET_PACKAGELESS_INDEX_NAME,
    USER_PERMISSION_SET_PACKAGELESS_INDEX_COLUMNS,
    USER_PERMISSION_SET_OLD_KEY_INDEX_NAME,
} from './migrations/user-permission-set-packageless-index.js';
export type {
    EnsureUserPermissionSetPackagelessIndexResult,
    EnsureUserPermissionSetPackagelessIndexStatus,
    UserPermissionSetGuardPassOutcome,
} from './migrations/user-permission-set-packageless-index.js';

// [ADR-0150 D4 and D8 row R11, #31699] `sys_connector_connection`'s one
// connection per (organization_id, connector_name) among the connections that
// name no package — the grant guard's case on the connection table, whose key
// ADR-0150 D4 widens with the NULL-distinct `connector_package`.
export {
    ensureConnectorConnectionPackagelessIndex,
    createConnectorConnectionGuardAtSchemaSync,
    buildConnectorConnectionPackagelessIndexSql,
    buildConnectorConnectionPackagelessIndexPresenceSql,
    buildConnectorConnectionPackagelessDuplicateProbeSql,
    resolveConnectorConnectionIndexSeam,
    buildConnectorConnectionOldKeySql,
    CONNECTOR_CONNECTION_PACKAGELESS_INDEX_NAME,
    CONNECTOR_CONNECTION_PACKAGELESS_INDEX_COLUMNS,
    CONNECTOR_CONNECTION_OLD_KEY_INDEX_NAME,
} from './migrations/connector-connection-packageless-index.js';
export type {
    EnsureConnectorConnectionPackagelessIndexResult,
    EnsureConnectorConnectionPackagelessIndexStatus,
    ConnectorConnectionGuardPassOutcome,
} from './migrations/connector-connection-packageless-index.js';

// [#44073] `sys_user_position`'s one assignment per (user_id, position,
// organization_id) among the assignments without a business unit: the grant
// guard's case on the assignment table, whose key gained the NULL-distinct
// `business_unit_id`. Built by `createRuntimeIndexesAtSchemaSync`.
export {
    ensureUserPositionUnitlessIndex,
    buildUserPositionUnitlessIndexSql,
    buildUserPositionUnitlessDuplicateProbeSql,
    USER_POSITION_UNITLESS_INDEX_NAME,
    USER_POSITION_UNITLESS_INDEX_COLUMNS,
    USER_POSITION_OLD_KEY_INDEX_NAME,
} from './migrations/user-position-unitless-index.js';
export type { EnsureUserPositionUnitlessIndexResult } from './migrations/user-position-unitless-index.js';

// [#8629] `sys_setting`'s declared ROW IDENTITY, delivered as a runtime
// NULL-safe UNIQUE migration — the `ensureOverlayIndex` paradigm again, for the
// object whose `user_id` key part is NULL on every tenant- and global-scope row
// and was therefore constraining nothing there (maintainer ruling 2026-08-14: route 1
// now, refuse-to-migrate on duplicates, never keep-newest).
export {
    ensureSysSettingIdentityIndex,
    resolveSysSettingIndexExec,
    buildSysSettingIdentityIndexSql,
    buildSysSettingDuplicateProbeSql,
    buildSysSettingPresenceSql,
    sysSettingIdentityKeyParts,
    SYS_SETTING_TABLE,
    SYS_SETTING_IDENTITY_INDEX_NAME,
    SYS_SETTING_IDENTITY_PROBE_INDEX_NAME,
    SYS_SETTING_IDENTITY_INDEX_COLUMNS,
    SYS_SETTING_NULL_SENTINELS,
} from './migrations/sys-setting-identity-index.js';
export type {
    EnsureSysSettingIndexLogger,
    EnsureSysSettingIndexStatus,
    EnsureSysSettingIndexResult,
} from './migrations/sys-setting-identity-index.js';
// #8686 — the seed/API tenancy split. Unlike its index sibling above this
// migration moves stored ROWS rather than tightening an index, so it is
// single-tenant-guarded and reports (never renumbers) identifiers already minted
// twice (maintainer ruling 2026-08-15: contract option 1, stored data shape 2).
export {
    backfillSeedTenancy,
    resolveSeedTenancySeam,
    resolveSeedTenancyExec,
    normalizeRows,
    buildSequencesPresenceSql,
    buildSplitProbeSql,
    buildOrganizationProbeSql,
    buildCollisionProbeSql,
    buildStampSql,
    buildCounterMergeSql,
    buildGlobalCounterDeleteSql,
    SEQUENCES_TABLE,
    GLOBAL_TENANT,
    ORGANIZATION_FIELD,
    ORGANIZATION_TABLE,
    // [#9451] The durable receipt (the repair records each applied run in the
    // existing `sys_migration` ledger) deliberately exports NOTHING from here.
    // It has no consumer outside its own module: `backfillSeedTenancy` calls it,
    // and `resolveSeedTenancySeam` — already exported above — carries the ledger
    // handle on the seam. A published export with no importer is a permanent
    // maintenance obligation bought for nothing, and an export added so a
    // cross-package TEST can import a value is exactly the shape to catch before
    // it ships. The well-known migration id is pinned as a literal where it is
    // asserted, which is also what an operator copies out of the docs page.
} from './migrations/seed-tenancy-backfill.js';
export type { SeedTenancySeam } from './migrations/seed-tenancy-backfill.js';
// [#8725] The read-only duplicate PRE-FLIGHT for the `kernel:ready` index
// tightenings. Exported because it has a real consumer outside this
// package — `os migrate duplicates`, the reporting path the maintainer ruled
// (2026-08-22) for a class the drift differ cannot see by construction, and
// which the migrations' conflict reports now name. Nothing about when a
// migration runs or what it does changes here; only its evidence becomes
// readable one command before the restart.
export {
    collectRuntimeIndexPreflight,
    runtimeIndexProbes,
} from './migrations/runtime-index-preflight.js';
export type {
    RuntimeIndexProbe,
    RuntimeIndexPreflight,
    RuntimeIndexDuplicateGroup,
} from './migrations/runtime-index-preflight.js';
export type {
    SeedTenancyExec,
    SeedTenancyLogger,
    SeedTenancyBackfillStatus,
    SeedTenancyBackfillResult,
    SeedTenancySplit,
    SeedTenancyCollision,
} from './migrations/seed-tenancy-backfill.js';
export type { PackageUninstallRecord, UninstallCleanup, UninstallCleanupOutcome, UninstallDeclared, UninstallGuard, UninstallGuardRefusal } from './protocol.js';
export { captureUninstallDeclared } from './protocol.js';
// [#9960] The ONE declared shape of the `deletePackage` seam, exported so the
// two consumers that speak it (`@objectstack/rest`'s direct-mount package
// registrar and the `@objectstack/runtime` dispatcher twin) type the seam
// against the producer's contract instead of restating it locally.
export type { DeletePackageRequest, DeletePackageResponse } from './protocol.js';
export type { MetadataMutationEvent, MetadataMutationProjector, MutationProjectionOutcome } from './protocol.js';
export type { MutationProjectionReport } from './protocol-mutation-events.js';
// [#13331] The cross-node half of the mutation notification: the cluster
// channel the protocol publishes post-persistence mutations on, and its
// address-only payload. Exported for the bridge's tests and for any peer-side
// consumer that must speak the channel by name — the payload is a SIGNAL,
// never trusted content (receipt re-reads `sys_metadata` locally).
export { METADATA_MUTATION_CLUSTER_CHANNEL } from './protocol.js';
export type { ClusterMetadataMutationPayload } from './protocol.js';
// [#31722] What the lane's resync seam (`resyncMetadataMutationPubSub()`)
// reports after a cluster outage.
export type { MetadataMutationResyncReport } from './protocol.js';
// [#10219] The per-item publish notification the host bridges to the
// kernel-wide `metadata:reloaded` announce. Exported for the same reason its
// mutation sibling is: the subscriber lives in another package.
export type { MetaItemPublishedEvent } from './protocol.js';
export type { MetadataAuthoringGate, MetadataAuthoringGateContext, MetadataCredentialChannel } from './protocol.js';

export { SysMetadataRepository, resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';
export type {
  SysMetadataEngine,
  SysMetadataRepositoryOptions,
  OverlayState,
  ExtendedOperation,
  DraftDrainFailure,
} from './sys-metadata-repository.js';

export { formatStoredMigrationReport, storedMigrationClean } from './stored-migration.js';
export type {
  StoredDecisionModeReview,
  StoredFlowCanonicalization,
  StoredMigrationNotice,
  StoredMigrationOutcome,
  StoredMigrationReport,
  StoredMigrationRow,
  StoredMigrationTodo,
  StoredViewAllFieldsReview,
} from './stored-migration.js';
export type { StoredOwnFieldRow } from './stored-own-field-rows.js';
export { retiredFieldReferenceIsOpen } from './stored-retired-fields.js';
export type { StoredRetiredFieldReference } from './stored-retired-fields.js';

export {
  computeMetadataDiagnostics,
  computeViewReferenceDiagnostics,
  decorateMetadataItem,
  decorateMetadataItems,
} from './metadata-diagnostics.js';
export type { MetadataDiagnostics } from './metadata-diagnostics.js';

// [#8154] The metadata read path's per-type credential redaction (consuming
// #8300's `@objectstack/spec/kernel` registry) and its write-path inverse.
// `decorateMetadataItem` above already composes the read half — these are
// exported for the exits decoration does not reach, and so the invariant is
// testable from the package surface rather than only through a live protocol.
export {
  carryForwardRedactedValues,
  hasMetadataRedactor,
  redactMetadataItem,
  redactMetadataItems,
} from './metadata-redaction.js';

// [#21454] The generic data door's serve of a stored-metadata ROW: the body
// projected (`storedMetadataBodyProjection` plus this package's
// `redactStoredMetadataRows`, the `dropType` wrinkle included) and the stored
// content hash keyed (`serveStoredMetadataHashColumnRows`, under the crypto
// provider's digest or, while none is registered, `ephemeralStoredHashDigest`,
// this module's ONE process-scoped key). Exported so the in-process reader
// contexts in `@objectstack/runtime` serve the family exactly as the door does
// by consuming these functions, never a copy: a second ephemeral key would
// serve a second keyed form of the same row.
export {
  ephemeralStoredHashDigest,
  redactStoredMetadataRows,
  serveStoredMetadataHashColumnRows,
  storedMetadataBodyProjection,
} from './metadata-redaction.js';
export type { StoredHashDigest } from './metadata-redaction.js';

// [#21454] The generic data door's EVALUATE refusals on the same family
// (#21086 grouping, #21120 body filter / sort, #21207 content-hash evaluate and
// search). Exported so the in-process reader contexts in `@objectstack/runtime`
// refuse the evaluate shapes the way the door does — each through the door's
// OWN predicate, never a copy: a second definition of which shapes leak a
// stored body or hash is exactly the drift the family's one rule exists to
// prevent.
export {
  storedMetadataBodyGroupingRefusal,
  storedMetadataBodyPredicateRefusal,
  storedMetadataHashEvaluateRefusal,
  storedMetadataSearchRefusal,
} from './metadata-redaction.js';
// [#21544] …and what those refusals are FED: the door's one default-search
// narrowing and its one filter-field collector, module functions the door
// itself calls. Exported so the reader-context seam calls the same two
// functions rather than re-stating either — a second control flow over the
// same columns is where the two doors would drift.
export { collectStoredMetadataFilterFields, narrowStoredMetadataSearch, storedMetadataRelationEvaluateRefusal } from './protocol.js';
export type { StoredMetadataSearchSchema } from './protocol.js';

export type { MetadataHostEngine } from './host-engine.js';

// [#7560] ADR-0070's read-only-package rule. The authoring path (`saveMetaItem`
// → `WRITABLE_PACKAGE_REQUIRED`) and the `/packages` lifecycle gate in
// `@objectstack/runtime` (`PATCH /:id/disable`, `DELETE /:id`) both ask it, so
// "which packages are read-only" has ONE definition rather than two that drift.
export { isWritablePackage, READ_ONLY_PACKAGE_SCOPES } from './package-writability.js';
export { refuseNamespaceObjectNameClashes } from './protocol-save-door-refusals.js';
export { judgeMetaItemSave, type EarlierMetaItem, type JudgedMetaItemSave, type MetaItemSaveVerdict } from './protocol-save-judge.js';
export { plannedDatasetsOf } from './planned-datasets.js';
export { undoableMetaItemSaves, type LeftBehind, type MetaItemSavesUndo, type NotUndoneItem, type NotUndoneReason, type UndoableMetaItemSaves, type UndoneItem } from './protocol-undo-saves.js';
// [ADR-0150 D5, epic #31527 child G1] The qualified by-name path's reading:
// the sub-resource literals that keep their route (`/meta/:type/:name/history`),
// and the address shape `resolveMetaItemAddress` answers. Both transports read them.
// [ADR-0150 D3, #32310] …and where a caller-arm read (`?callerPackage=`) is read.
export {
    META_ITEM_SUBRESOURCE_SEGMENTS, judgesPackageLessRows, packageLessRowOwners, pairMemberOwners, type CallerPackageAddress, type MetaItemAddress,
} from './protocol-exact-qualifier.js';
export type { PackageWritabilityEngine } from './package-writability.js';

// [#28409, ADR-0146 D8 item 2] "Is this stored row the served override of base
// X's name": the one predicate the effective read asks, exported so the flow
// override, the per-package customization read and the package-less overlay
// migration (ADR-0146 Rollout N-11, N-15, N-16) ask the same one. ⛔ No second
// spelling.
export { isServedOverrideRowOf } from './served-override.js';
export type { ServedOverrideRow } from './served-override.js';
export type { ServedOverrideEntry } from './protocol-served-overrides.js';
export type { PackagelessOverlayCensus, PackagelessOverlayMigration } from './protocol-packageless-overlay-migration.js';
// [ADR-0159 D7, card ⑤a] The stored-form ceremony's census and precheck: `os migrate stored-forms` prints them.
export { listStoredFormsOf } from './protocol-stored-form-migration.js';
// [ADR-0159 D7] The census's own identification reading, for tests of the census alone (⛔ not a served read).
export { censusFormsServedBeforeTheSwitchOf } from './protocol-stored-form-migration.js';
export type {
    StoredFormAddress,
    StoredFormAddressPlan,
    StoredFormCarriedWithdrawal,
    StoredFormCensus,
    StoredFormDestination,
    StoredFormDraft,
    StoredFormElsewhere,
    StoredFormHold,
    StoredFormHoldCause,
    StoredFormLeftReason,
    StoredFormPrecheck,
    StoredFormRowRef,
} from './protocol-stored-form-migration.js';
// [ADR-0159 D7, card ⑤a] The ceremony's write half (`--apply`): the major's upgrade command calls it, ⛔ nothing else.
export { applyStoredFormsOf } from './protocol-stored-form-apply.js';
export type { StoredFormApplyResult, StoredFormRemoved, StoredFormRowKey, StoredFormWritten } from './protocol-stored-form-apply.js';

// [#28412, ADR-0146 D9 item 1] The `package_id` column of the stored row a
// registry body was hydrated from, recorded by the protocol's hydration and
// read by the automation boot pull, which judges a flow override on the
// column (`isServedOverrideRowOf`), ⛔ never on the body's `_packageId`.
export { bindStoredRow, storedRowBindingOf } from './stored-row-binding.js';
// Which rows an insert stored although it threw: asked by a flow's
// `create_record` over a list, which must not write a stored record again.
export { StoredRows } from './stored-rows.js';
// [#34402 ruling A 7666203447] "Is this stored row its package's OWN item,
// beside an unrelated package's shipped item of the name": the one verdict the
// reads, the lists and the registry hydration ask, exported so the automation
// boot pull and re-sync arm such a flow in its own package's slot by the same
// verdict. ⛔ No second spelling.
export { isOwnPackageItem } from './protocol-own-package-item.js';

// [#31575, ADR-0150 D3] A package's declared dependency closure: the ONE
// function the save door's write scope (`resolveWritePackageScope`) and
// objectql's package-scoped name resolver both ask, so the two never disagree.
export { packageDependencyClosure } from './protocol-write-package-scope.js';
export { shadowedStoredRowsOf } from './stored-flow-slot.js';

// [#39445] The write door's strip of the derived provenance stamps, exported so the automation
// engine hashes a served flow body as the body this door stores. ⛔ No second key list.
export { stripDerivedProvenance } from './protocol-package-bindings.js';

// [ADR-0131 D6] The `unmanaged` install mode's walled-posture refusal — the
// function `importUnmanagedPackage` raises, exported so the install door
// (`@objectstack/cloud-connection` install-local) answers it with the same
// code, status and sentence before it judges anything else about a package,
// instead of keeping a second copy of the requested-posture rule.
export { unmanagedInstallPostureRefusal } from './package-unmanaged-install.js';

// [#43949] A package body's `translations` bundles as the `translation` items a
// package holds, named by language — the conversion the unmanaged install
// runs, exported so the install of a paired customization package
// (`@objectstack/cloud-connection` install-local) names them alike instead of
// keeping a second copy of the rule.
export { packageTranslationItems } from './package-unmanaged-install.js';

// [#40601] The refusal of a package that declares a platform-reserved marker
// (namespace "base"/"system"/"sys", `scope: 'system'`, an id under
// `com.objectstack.`). It lives in `@objectstack/metadata-core`, below every
// door; re-exported here as the protocol's own name for it. The doors are
// `POST /api/v1/packages` and the install primitive, install-local,
// `POST /api/v1/packages/publish`, `os package publish` and `os plugin
// publish`; `os doctor` and the `sys_packages` boot hydration report at rest.
export { platformReservedMarkerRefusal } from '@objectstack/metadata-core';

// [ADR-0146 D3] The pair-shaped-id predicate: an install of `<base>.custom`
// must carry the explicit pair namespace and the dependency on the base. The
// install primitive and the duplicate ask it; exported so `POST /packages`
// (`@objectstack/runtime`) asks the same one ahead of both its install limbs,
// its no-protocol fallback included, instead of keeping a second copy.
export { customizationPairManifestRefusal, kernelPackageScope } from './protocol-customization-package.js';

// [#40333, ADR-0146 D3] The install primitive's door-only member: a door that
// admits the organization customization package says so with
// `admitOrganizationCustomization: true` (the ensure door and `POST
// /api/v1/packages`); it is never a key of the wire's request.
export type { InstallPackageDoorMembers } from './protocol-package-install.js';

// [ADR-0029 D7] The refusal of `navigationContributions` on a package created
// at runtime, whose install never registers them. The install primitive asks
// it; exported so `POST /packages` (`@objectstack/runtime`) asks the same one
// ahead of both its install limbs, its no-protocol fallback included.
export { runtimeNavigationContributionsRefusal } from './protocol-package-install.js';

// #4556 — the `sys_metadata_history.recorded_by` sentinel → NULL conversion,
// as an ADR-0119 D2 migration plan. Run by `os migrate recorded-by`.
export {
  createRecordedBySentinelPlan,
  findSentinelHistoryRows,
  METADATA_HISTORY_OBJECT,
  RECORDED_BY_SENTINEL,
  RECORDED_BY_SENTINEL_PLAN_ID,
} from './migrations/recorded-by-sentinel.js';
export type { SentinelHistoryRow } from './migrations/recorded-by-sentinel.js';

export {
  SeedLoaderService,
  type SeedLoaderServiceOptions,
  // [#30429] The runtime's fallback seed apply reads a thrown load's finished
  // datasets through it, so its receipt reports `landed` as this package's does.
  seedLoadPartialWrites,
  type SeedLoadPartialWrites,
  // [#47862] How the sample-data purge tells the rows a seed created.
  SEED_LANDED_KEY_OBJECT,
  seedLandedKey,
  isSeedRecordAsCreated,
} from './seed-loader.js';
// [#48059] The seed datasets an install or a start without sample data loads.
export { isNeededSeed, neededSeeds, withoutSamples } from './seed-needed-sets.js';
export type { SeedRowsWithoutOwner } from './seed-load-owner.js';
export { publishedItemReader, runBuildProbes } from './build-probes.js';
export type {
  RuntimeBuildIssue,
  BuildProbeReport,
  RunBuildProbesOptions,
  ProbeEngine,
  ProbeAnalytics,
  ProbeItemProtocol,
  ProbeAutomation,
  SeedLandedRows,
} from './build-probes.js';
