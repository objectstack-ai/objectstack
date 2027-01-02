// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0110] Action governance — addressing vocabulary + the D5 inventory.
// The engine owns the action-handler map, so the audit of that map and the
// key derivation dispatch uses both live here; @objectstack/runtime
// re-exports them so both packages read ONE implementation.
export {
  GLOBAL_ACTION_OBJECT_KEY,
  isObjectLessActionKey,
  actionHandlerObjectKeys,
  resolveActionHandlerKeys,
  standaloneActionOwnerKey,
  reconcileActionRegistrations,
  collectEngineActionDeclarations,
  runActionGovernanceInventory,
} from './action-governance.js';
export type { GovernanceLogger } from './action-governance.js';

// [ADR-0126 §8] Packaged-action activation ledger — the row contract, the two
// stores and the engine-held projection. The dispatch doors in
// @objectstack/runtime consult the projection through the engine; the plugin
// below attaches the durable store.
export {
  ACTION_ACTIVATION_TABLE,
  InMemoryActionActivationStore,
  ObjectStoreActionActivationStore,
  ActionActivationProjection,
} from './action-activation.js';
export type {
  ActionActivationRow,
  ActionActivationStore,
  ActionActivationStoreEngine,
  ActionActivationWriteOptions,
} from './action-activation.js';

// Export Registry
export { 
  SchemaRegistry,
  applySystemFields,
  computeFQN,
  parseFQN,
  RESERVED_NAMESPACES,
  DEFAULT_OWNER_PRIORITY,
  DEFAULT_EXTENDER_PRIORITY,
} from './registry.js';
export type { ObjectContributor, SchemaRegistryOptions } from './registry.js';
// [#11997] The canonical "does a code package ship this body?" test (ADR-0029
// D9.6). Exported because the ADR-0005 overlay precedence is not the registry's
// alone to apply: any consumer that collapses two same-named contenders into one
// slot — the automation engine's flow map is the first — has to answer the SAME
// question, and its whole reason for existing is that callers must not drift
// into a second answer. Consumers ask this; they do not re-derive it from
// `_packageId`, which cannot tell a tenant overlay from a code artifact on its
// own (see the function's own doc, and `isTenantAuthored` above it).
export { isCodeArtifactBody } from './registry.js';
// [#7865] Injected-column provenance — the machine-readable marker for anchors
// the registry registers without provisioning storage (external objects,
// ADR-0015). Canonical home: `@objectstack/metadata-core`, beside the
// definition tables it derives from; re-exported here because this registry is
// the producer consumers stand at when they need it. See the doc block over
// the re-export in `registry.ts`, and `resolveInjectedColumnProvenance`'s own
// doc for why the marker is an API and not a `provisioned: false` data key.
export {
  platformProvisionsStorage,
  resolveInjectedColumnProvenance,
  unprovisionedInjectedColumns,
} from './registry.js';
export type { InjectedColumnProvenance } from './registry.js';

// [#16159] The three ADR-0112 `code` strings the registry's install-time and
// registration refusals carry, as constants a consumer can import instead of
// re-spelling. Exported for the reason #14936 established and measured: this
// package declares BOTH realms in its own `exports`, so a consumer holding
// the other realm's copy of a class gets `instanceof` === false, silently —
// a `code` compare is the only check that survives the split, and these are
// how a consumer performs it without authoring the string itself (and so
// without acquiring a `check:error-code-provenance` stamp site of its own).
// ⛔ The classes themselves stay unexported deliberately: exporting them
// would publish the `instanceof` route this convention exists to replace.
// See the shared docblock over the constants in `registry.ts` for the full
// reasoning and for why the `*_CODE` spelling is load-bearing.
export {
  NAMESPACE_CONFLICT_CODE,
  DUPLICATE_ARTIFACT_OBJECT_NAME_CODE,
  OBJECT_OWNERSHIP_CONFLICT_CODE,
  DEFAULT_RECORD_PAGE_CONFLICT_CODE,
} from './registry.js';

// [#22371] The package half of the cold-boot check's holder reading (ADR-0048
// N.3): every package-held position, permission-set and capability name, with its holders.
// Exported for `os migrate security-catalog-overlays`, which boots the
// deployment's composition without hydrating `sys_metadata` and meets this
// list with the stored rows — the population the cold boot refuses — so the
// CLI holds no second reading of "who holds a name" (maintainer ruling letter B
// on #22371, record 6074838935). The refusal itself and the reading of the
// hydrated environment half stay private to the engine.
export { findPackageHeldSecurityCatalogNames } from './registry.js';
// [#42026] …and the cold boot's per-row judgment of that list's names, asked of
// a stored row read directly rather than hydrated, so the step lists (and
// deletes) only a row the boot refuses: never a package's own permission set
// of a held name that the boot holds against no holder.
export { findStoredSecurityCatalogRowHolders } from './security-catalog-stored-rows.js';

// [#31575, ADR-0150 D3/D4] The ONE package-scoped resolver for behavioural
// metadata: the caller package's own item, else the unique holder in its
// declared dependency closure (plus `sys`), else a refusal naming every
// candidate. Exported for the readers epic #31527's later children switch to
// it (runtime indexes, doors, stored references); no reader calls it yet.
// [#31716, child R2] The rule is `@objectstack/core`'s and the closure walk
// `@objectstack/metadata-core`'s, both inside the lean `./core` entry's
// admitted set (ADR-0076 D2); this module is objectql's two adapters over
// them (the registry's holders, the engine's function holders) and re-exports
// the rest under the names R published.
export {
  resolvePackageScopedName,
  resolvePackageScopedFunction,
  resolvePackageScopedHolders,
  packageScopedHolderSource,
  packageResolutionClosure,
  packageScopedRefusalMessage,
  describePackageScopedHolder,
  isPackageScopedType,
  isPackageScopedResolvableType,
  isPlatformRequestedBareName,
  ENGINE_FUNCTION_TYPE,
  PACKAGE_SCOPED_TYPES,
  PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE,
  KERNEL_NAMESPACE,
} from './package-scoped-resolver.js';
export type {
  PackageScopedType,
  PackageScopedHolder,
  PackageScopedQuery,
  PackageScopedHoldersQuery,
  PackageScopedHolderSource,
  PackageScopedResolvableType,
  PackageClosureRegistry,
  PackageResolutionClosureOf,
  PackageScopedFunctionQuery,
  PackageScopedFunctionEngine,
  PackageScopedRegistry,
  PackageScopedResolution,
  PackageScopedResolutionStep,
  PackageScopedRefusal,
  PackageScopedRefusalReason,
} from './package-scoped-resolver.js';

// [#31680, ADR-0150 D3] Child E8: the by-name readers of the presentation and
// AI types consult `(package, name)` through the resolver above — the types
// wired, the read every reader shares, and the coded refusal it throws.
export {
  PACKAGE_SCOPED_READ_TYPES,
  isPackageScopedReadType,
  readPackageScopedItem,
  PackageScopedNameRefusedError,
} from './package-scoped-read.js';
export type { PackageScopedReadType } from './package-scoped-read.js';

// [#31673, ADR-0150 D4] The action engine's `(package, objectName, name)` key:
// the declaration half — which package's action a bare name on an object means
// to a caller, resolved by the resolver above over the items that own that
// object — and the handler half, the coordinate a registered handler belongs
// to. On this barrel only, for the same reason as the resolver.
export {
  resolveActionByPackage,
  actionOwnerScopedRegistry,
  actionHolderCoordinate,
} from './action-package-addressing.js';
export type { ActionPackageQuery } from './action-package-addressing.js';
export { actionHandlerCoordinate, ENVIRONMENT_ACTION_COORDINATE, HOST_ACTION_COORDINATE } from './action-handler-coordinate.js';
export type { ExecuteActionOptions } from './engine-actions.js';

// [#15204 W2] Every `(type, name)` a manifest declares, read from the sources
// the engine's registration seams read. Exported for the install-local door
// (`@objectstack/cloud-connection`), which refuses a catalog-carrying package
// under a wall (ADR-0131 D3) and must judge the declarations the engine
// registers, not a second reading of the manifest.
export {
  declaredSecurityCatalogNames,
  type DeclaredSecurityCatalogName,
} from './security-catalog-namespace.js';


// [#14553] The navigation-contribution group diagnostic (ADR-0029 D7,
// ADR-0112 D6c). Exported because `os build` is the SECOND door that has to
// answer "does this group id resolve?" — over a composed artifact, at compile
// time, where an AI author sees the mis-aim first — and the whole point of the
// ruling is that the two doors report the same finding in the same words. A
// consumer asks these; it does not re-derive the walk.
export {
  NAV_CONTRIBUTION_GROUP_MISSING,
  NAV_CONTRIBUTION_GROUP_RENAMED,
  findNavGroup,
  resolveNavGroup,
  navContributionGroupDiagnostic,
  navContributionGroupRenamedDiagnostic,
  formatNavContributionGroupDiagnostic,
  checkNavContributionGroups,
  checkNavContributionGroupRenames,
} from './nav-contribution-diagnostics.js';
export type {
  NavContributionGroupDiagnostic,
  NavContributionGroupFinding,
  NavContributionGroupRenamedDiagnostic,
  NavGroupResolution,
  NavGroupHostApp,
  NavGroupContribution,
} from './nav-contribution-diagnostics.js';

// [#20331] The divergent view-container `name` refusal the boot registrar
// throws. Exported because `os validate` is the SECOND door that has to answer
// "will boot refuse this `views:` container?" — at author time, before the
// server refuses it — and it must answer with the same judgment in the same
// words. A consumer calls this; it does not re-derive the check.
export { viewContainerNameRefusal } from './view-container-name-refusal.js';
export type { ViewContainerNameRefusal } from './view-container-name-refusal.js';
// What the boot loop logs for a `views:` container that binds to no object, in
// the words `os validate`, `os build` and `os lint` say it to the author.
export { unboundViewContainer } from './view-container-unbound.js';
export type { UnboundViewContainer } from './view-container-unbound.js';
// [ADR-0150 D2, child N] Inside one namespace, a `(type, name)` of the twelve
// uncovered bucket 2/3 types has one package holder. Exported because
// `os validate` is the second door that asks it — of an artifact's packages, in
// the order the boot installs them — and it must answer with the package door's
// predicate and sentence. A consumer calls these; it does not re-derive the rule.
export {
  NAMESPACE_UNIQUE_TYPES,
  namespacePackageOf,
  namespaceNameConflicts,
  namespaceNameConflictMessage,
  residualNamespacePackageOf,
} from './namespace-co-owner-names.js';
export type {
  NamespaceNameConflict,
  NamespacePackage,
  NamespaceUniqueType,
  ResidualItems,
} from './namespace-co-owner-names.js';

// [ADR-0130 D4] The residual-picklist refusal the `manifest` service throws: a
// composed stack's top-level picklist that no package body declares and no
// object field the engine registers names. Re-exported for the same reason as
// the refusal above: `os validate` / `os build` foretell that boot, and read
// the lists and the words from the one judgement in
// `@objectstack/metadata/picklist-references`, never a copy.
export { unreferencedResidualPicklists } from '@objectstack/metadata/picklist-references';
export type {
  ResidualPicklistInput,
  ResidualPicklistWording,
  UnreferencedResidualPicklist,
  UnreferencedResidualPicklists,
} from '@objectstack/metadata/picklist-references';

// Search-normalization companion column (#2486 — pinyin recall). Shared by
// the registry's compile-time provisioning seam, the engine's `$search`
// expansion, and plugin-pinyin-search's populate hooks.
export {
  SEARCH_COMPANION_FIELD,
  SEARCH_COMPANION_NORMALIZERS,
  provisionSearchCompanion,
  resolveSearchCompanionSources,
  isCompanionSourceEligible,
  isPrimaryKeyField,
  isCompanionMatchableTerm,
  isSearchCompanionRequested,
  stripSearchCompanion,
  containsCJK,
} from './search-companion.js';
export type { CompanionFieldMeta, CompanionObjectMeta } from './search-companion.js';

// Export Protocol Implementation

// ADR-0008 PR-10b: MetadataRepository wrapper over the existing sys_metadata table.

// Export Engine
export { ObjectQL, ObjectRepository, ScopedContext } from './engine.js';
export type { HookHandler, HookEntry, OperationContext, EngineMiddleware, HeldFileResolver, FieldOwnedFileReadAuthorizer, WriteWallVerdict, WriteWallRowVerdict } from './engine.js';
// [#34700] The middleware options, and the search-field withholder a guard middleware declares in them.
export type { EngineMiddlewareOptions, SearchFieldWithholder, SearchFieldWithholdingRequest } from './engine-top-level.js';
export type { AdmittedValueShapeViolationTally } from './engine.js';
// [#42430] The outcome `ObjectQL#runWhenOpenUnitSettles` reports, so its callback can be typed by name.
export type { UnitSettlement } from './unit-detach.js';
// The declarative datasource definition the engine indexes, and the element
// type of `ObjectQL.listDatasourceDefs()`. Exported so a consumer sweeping for
// `sys_secret` references can name the shape it reads instead of re-declaring it.
export type { DatasourceDef } from './engine.js';
// [#20802] The cap on the related ids one nested-relation condition may feed
// (`{ owner: { region: 'NA' } }`, served at `where`): past it the engine
// refuses the filter rather than truncate it, and its words name this number.
// Exported so a caller running the two-step route itself can page by it.
export { RELATION_FILTER_ID_CAP } from './relation-filter-lowering.js';
// What `ObjectQL#planReadScope` takes besides the two object names, and the `$in`
// comparand it answers, so an in-process caller can name both (the comment threads
// read in plugin-audit plans and places one per request).
export type { PlanReadScopeOptions, ReadScopeComparand } from './engine-query-lowering.js';
// [ADR-0155 D4, plan step 5] The seam's recognition of D4's two classes and
// its reader of a driver's `fixedReadLeaves` declaration, so an evaluator that
// declines before it compiles (the analytics native compiler) asks the seam
// and restates neither.
export { driverEvaluatesFixedReadLeaf, fixedReadLeafClassOfEngine } from './fixed-read-leaf-seam.js';
export type { FixedReadLeafClass } from './fixed-read-leaf-seam.js';
// Groups ordered by an aggregated column, cut and counted in the driver's own
// statement: the engine-internal read option a door carries to `aggregate`,
// and the request it carries. Carriers that do not import this package spell
// the key `Symbol.for`, as it does.
export { AGGREGATE_ORDER_CUT } from './aggregate-order-cut.js';
export type { AggregateOrderCutRequest, AggregateOrderKey, AggregateOrderCutOutcome } from './aggregate-order-cut.js';
// "Each X with its latest Y": the engine-internal read option a door carries
// to `find` for one row per group, and the request it carries. The carriers
// that do not import this package spell the key `Symbol.for`, as it does.
export { LATEST_PER, LATEST_PER_MAX_KEYS } from './latest-per.js';
export type { LatestPerRequest, LatestPerOrder, LatestPerOutcome } from './latest-per.js';
// [#16159] `SUMMARY_RECOMPUTE_CODE` joins the class it names. The refusal's own
// docblock tells a caller to identify it by `code` rather than `instanceof`
// (the two-realm split #14936 measured: this package declares BOTH realms in
// its own `exports`, so a consumer holding the other realm's copy of the class
// gets `instanceof` === false, silently) — and until now offered nothing to
// import. Two first-party packages already re-spell this code to implement the
// documented "the records WERE written, treat it as a warning" recovery
// (`packages/rest/src/import-runner.ts`,
// `packages/metadata-protocol/src/seed-loader.ts`); they can now import it
// instead. The class stays exported exactly as it was — this adds an
// affordance, it removes nothing.
export { SummaryRecomputeError, SUMMARY_RECOMPUTE_CODE } from './summary-errors.js';
// [#29527] The QuickJS runner asks it of a host call's rejection, so a sandboxed
// body that lets a converted refusal leave hands back the engine's own error.
export { isUnlandedWriteRefusal } from './summary-errors.js';
export type { SummaryRecomputeFailure } from './summary-errors.js';
// [#5126] Thrown by `update` when `options.strictReadonlyWrites` is set and the
// payload would have had read-only fields stripped. Exported so an in-process
// caller (a cron / server-side plugin) can narrow on the class; the `code` is
// the boundary-crossing identity.
// [#16159] `READONLY_FIELD_REJECTED_CODE` joins it, so that identity is
// something a consumer can IMPORT rather than re-spell.
// `content/docs/kernel/contracts/data-engine.mdx` already tells readers, of
// this very refusal, to "Catch it by `code`, not `instanceof`" — and until
// now offered nothing to import, so following the published instruction meant
// authoring the string in the consumer's own package (a
// `check:error-code-provenance` stamp site there, free to drift from what this
// engine throws with no compile error to say so). The class stays exported as
// it already was — this adds the affordance the docs assume, it removes
// nothing — but `code` is what survives the two-realm split #14936 measured:
// this package declares BOTH realms in its own `exports`, so a consumer
// holding the other realm's copy of the class gets `instanceof` === false,
// silently.
export { ReadonlyFieldRejectedError, READONLY_FIELD_REJECTED_CODE } from './readonly-strict-errors.js';
// [ADR-0153 D4] The sync-in pull's write mark and the refusal of a `_sync_`
// provenance column in any other write. The mark is the pull's alone
// (`@objectstack/service-automation`); see `sync-provenance-write.ts`.
export {
  SYNC_PULL_WRITE,
  markSyncPullWrite,
  SyncProvenanceWriteRefusedError,
  SYNC_PROVENANCE_WRITE_REFUSED_CODE,
} from './sync-provenance-write.js';
// [ADR-0153 D4] What a delete of a long set of rows would be refused for, asked
// before its first statement (the synced-row purge, `@objectstack/service-automation`).
export { findRestrictingReferences, type RestrictingReference } from './restricting-references.js';
// [#32768] What `ObjectQL#judgeFieldWriteLock` answers for a field its
// `readonlyWhen` locks now: the drop reason and the strict refusal's phrase.
export type { FieldWriteLock } from './engine-field-write-lock.js';
// [#14095] Thrown by `engine.insert` when a driver refuses a row as a unique
// violation. Exported so an application implementing the platform's own
// "declare a unique index, attempt the insert, swallow the violation" idiom can
// name the condition WITHOUT reaching for a dialect's code or
// `@objectstack/types` (which an app cannot resolve); `code ===
// 'DUPLICATE_RECORD'` is the boundary-crossing identity, the class is the
// in-process convenience.
export { DuplicateRecordError, DUPLICATE_RECORD_CODE } from './duplicate-record-error.js';
// [#14099] Thrown by `engine.update` when a `multi: true` batch's per-row
// `beforeUpdate` dispatches assigned DIFFERENT sets of payload keys — the
// enforcement half of ADR-0058 Addendum II D3. Exported for the same reason as
// its neighbour above: an application whose hook has to switch to a per-row
// `ctx.api` write (or to by-id updates) needs to NAME the condition, and
// `code === 'MULTI_UPDATE_HOOK_KEY_DIVERGENCE'` is the boundary-crossing
// identity. `divergingHookPayloadKeys` rides along because it is the whole
// criterion, pure and total, and a consumer reasoning about the refusal should
// be able to read it rather than re-derive it.
export {
  MultiUpdateHookKeyDivergenceError,
  MULTI_UPDATE_HOOK_KEY_DIVERGENCE_CODE,
  MULTI_UPDATE_HOOK_KEY_DIVERGENCE_STATUS,
  divergingHookPayloadKeys,
} from './multi-update-hook-key-divergence.js';
// [#15823] Thrown by `engine.find` when its `afterFind` dispatch returned with
// `ctx.result` no longer an array — the refusal that makes `find()`'s declared
// `Promise<any[]>` enforceable at the one seam that could break it. Exported
// for the same reason as its neighbour above: the remedy belongs to the HOOK'S
// AUTHOR, who needs to NAME the condition, and `code ===
// 'FIND_HOOK_RESULT_NOT_ARRAY'` is the boundary-crossing identity.
// `describeFindHookResult` rides along because it is the whole vocabulary of
// the `observed` field a consumer would otherwise re-derive.
export {
  FindHookResultNotArrayError,
  FIND_HOOK_RESULT_NOT_ARRAY_CODE,
  FIND_HOOK_RESULT_NOT_ARRAY_STATUS,
  describeFindHookResult,
} from './find-hook-result-shape.js';
// [#16231] The other three seams, closed on the same terms once their verbs
// had declarations worth guarding (maintainer ruling, option A, 2026-09-07).
// Exported for the same reason: the remedy belongs to the HOOK'S AUTHOR, who
// branches on the code. The three shape predicates ride along because a host
// that installs `after*` handlers can use them to check its own answer before
// the engine does — which is cheaper than reading the refusal.
export {
  FindOneHookResultNotRecordError,
  FIND_ONE_HOOK_RESULT_NOT_RECORD_CODE,
  FIND_ONE_HOOK_RESULT_NOT_RECORD_STATUS,
  isFindOneResultShape,
  UpdateHookResultNotWriteShapeError,
  UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE_CODE,
  UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE_STATUS,
  isUpdateResultShape,
  DeleteHookResultNotWriteShapeError,
  DELETE_HOOK_RESULT_NOT_WRITE_SHAPE_CODE,
  DELETE_HOOK_RESULT_NOT_WRITE_SHAPE_STATUS,
  isDeleteResultShape,
  describeHookResult,
} from './verb-hook-result-shape.js';
// [#14010] `Hook.runAs` — the declared execution identity of a hook's `ctx.api`
// data operations. The refusal a `runAs: 'user'` hook raises when its trigger
// resolved no user (ADR-0112 code + status), the api that raises it, and the
// reader the wrapper applies per hook.
export {
  HookUnscopedDataAccessError,
  HOOK_UNSCOPED_DATA_ACCESS_CODE,
  HOOK_UNSCOPED_DATA_ACCESS_STATUS,
  HOOK_RUN_AS_VALUES,
  UnscopedHookApi,
  hookRunAs,
  deriveHookApi,
  // The second step of a `runAs: 'user'` derivation, and its fail-safe: the
  // runtime's body doors read a record in the hook's calling user's scope
  // through the same two steps the hook wrapper takes.
  seedHookUserGrants,
  seedHookUnreadMembership,
} from './hook-run-as.js';
// The platform's own system api over a hook's api: the context elevated, with
// no app-automation provenance. Read by plugin-audit's ledger writer.
export { platformSystemApi } from './platform-system-api.js';
// An action body's api with the body's owner on its context. Called by the
// runtime's body runner.
export { apiOfBodyOwner } from './body-owner-api.js';
// The stored row and its pre-image of an `after*` dispatch, whatever a hook did
// to `ctx.result` or `ctx.previous`. Read by the platform's own recorders
// (plugin-audit); it changes nothing.
export { storedHookRow } from './hook-stored-row.js';
export type { StoredHookRow } from './hook-stored-row.js';
// Whether a write runs inside a transaction a write beside it joins, or one it
// cannot reach: read by the runtime's script-body doors.
export { openTransactionKind } from './open-transaction.js';
// An error about a stored write says that it is stored. Called by the runtime's body runner.
export { sayStoredWrite } from './stored-write-said.js';
export type { StoredWriteWords } from './stored-write-said.js';
// The unit of work a write rides, for rows that must commit with it and may be
// written together just before the commit: read by plugin-audit's writer.
export { openUnitOfWrite } from './unit-detach.js';
export type { OpenUnit } from './unit-detach.js';
// A write the database may refuse, inside a transaction that goes on, and
// whether that is possible now: read by plugin-sharing's grant writer and by a
// flow's `create_record` over a list.
export { canRunInSavepoint, inSeparateTransaction, openCommitGroup, runInSavepoint } from './open-transaction.js';
// The roll-up totals one write causes, and work for when they are all stored: read by
// plugin-sharing's rule hooks.
export { openRollUps } from './callers-write.js';
export type { OpenRollUps } from './callers-write.js';
export type { OpenTransactionKind } from './open-transaction.js';
export type { HookRunAs, HookRunAsRef, RunAsDerivableApi } from './hook-run-as.js';
// Boot guard: thrown by `ObjectQL.init()` when a registered driver's connect()
// fails (framework#3741). Hosts that boot the engine themselves can catch it to
// render their own "database unreachable" message.
// [#16159] `DRIVER_CONNECT_CODE` and `DATASOURCE_UNAVAILABLE_CODE` join the two
// classes they name, for the same reason: both refusals' docblocks say they are
// "Identified by `code` rather than `instanceof` so it survives crossing package
// boundaries", and neither offered anything to import.
// `packages/rest/src/error-response.ts` already matches the datasource refusal
// by `code` and re-authors the same spelling into the envelope it builds.
// ⚠️ Both CLASSES are also published from the lean `./core` entry while these
// constants, like every other `*_CODE` in this package, are batteries-only —
// #16260 owns that asymmetry for the whole family and ⛔ this sweep does not
// decide it.
export {
  DriverConnectError,
  DatasourceUnavailableError,
  DRIVER_CONNECT_CODE,
  DATASOURCE_UNAVAILABLE_CODE,
} from './driver-connect-errors.js';
export type {
  DriverConnectFailure,
  DriverHealth,
  DatasourceUnavailableInfo,
  DatasourceUnavailableKind,
  DatasourceUnavailableReason,
  PrimaryDatasourceVerdict,
  PrimaryDatasourceUnresolvedReason,
} from './driver-connect-errors.js';
// [#27277] The engine's floor over a plugin driver on an external datasource
// (epic #27261 Tier A): the in-memory reading of a driver query it applies, and
// the two 422 refusals it raises (registered in ERROR_CODE_LEDGER), plus
// [#27471] the 400 read refusal (the standard INVALID_QUERY).
export { applyDriverQueryInMemory } from './driver-query-in-memory.js';
export type { DriverQueryInMemory, DriverQueryInMemoryOptions } from './driver-query-in-memory.js';
export {
  ExternalWriteRefusedError,
  ExternalReadRefusedError,
  ExternalRowCapExceededError,
  EXTERNAL_WRITE_REFUSED_CODE,
  EXTERNAL_ROW_CAP_EXCEEDED_CODE,
  EXTERNAL_ROW_CAP,
  EXTERNAL_WRITE_REFUSED_STATUSES,
  EXTERNAL_READ_REFUSED_STATUSES,
  // [ADR-0153 D2] The cap a floored read applies — the sync-in pull names it as
  // a window's `limit`, so the data door's page size never cuts a window.
  resolveExternalRowCap,
} from './external-driver-errors.js';
export type { ExternalWriteOperation } from './external-driver-errors.js';
export { needsExternalDriverFloor, unwrapExternalDriverFloor } from './external-driver-floor.js';
// [#27744] The conformance kit a plugin driver outside this repository runs in
// its own CI: the floor's contract against the spec's driver conformance tables.
export {
  createPluginDriverConformance,
  runPluginDriverConformance,
  definePluginDriverConformanceSuite,
  pluginDriverConformanceFixtures,
  PLUGIN_DRIVER_CONFORMANCE_FIXTURE_NAMES,
  PluginDriverConformanceFailure,
} from './plugin-driver-conformance.js';
export type {
  PluginDriverConformance,
  PluginDriverConformanceCase,
  PluginDriverConformanceField,
  PluginDriverConformanceFixture,
  PluginDriverConformanceFixtureName,
  PluginDriverConformanceGroup,
  PluginDriverConformanceOptions,
  PluginDriverConformanceOutcome,
  PluginDriverConformanceReport,
  PluginDriverConformanceTarget,
  PluginDriverConformanceTestApi,
  PluginDriverConformanceTier,
  PluginDriverConformanceWriteProbe,
  PluginDriverPushdown,
} from './plugin-driver-conformance.js';
export type { InsertManyRowOutcome } from './engine.js';
// [#5696] Thrown by `transaction(cb, base, { require: true })` when the
// datasource cannot give a real transaction. Exported so a caller that fails
// closed can narrow on the class; `code` is the boundary-crossing identity.
// [#16159] `TRANSACTION_UNSUPPORTED_CODE` joins the class it names: the line
// above already tells a caller that `code` is the boundary-crossing identity,
// and offered nothing to import — so following it meant re-spelling the wire
// string in the consumer's own package. The class stays exported exactly as it
// was; this adds an affordance and removes nothing.
export { TransactionUnsupportedError, TRANSACTION_UNSUPPORTED_CODE } from './transaction-errors.js';
// [#5351/#5696] Thrown when a BUSINESS write inside an open transaction()
// resolves to a driver that transaction does not cover. Append-only system
// ledgers (lifecycle.class audit/telemetry/event) are carved out and never
// raise it. Narrow on the class in-process; `code` crosses package boundaries.
// [#16159] `CROSS_DATASOURCE_TRANSACTION_WRITE_CODE` joins its class for the same
// reason (#14936: this package declares BOTH realms in its own `exports`, so a
// consumer holding the other realm's copy of the class gets `instanceof` ===
// false, silently). ⭐ Neither class in `transaction-errors.js` is published from
// the lean `./core` entry, so batteries-only constants introduce no asymmetry
// here — class and constant are reachable from exactly one entry point, the same
// one. #16260 owns that question for the classes that ARE on `./core`.
export {
  CrossDatasourceTransactionWriteError,
  CROSS_DATASOURCE_TRANSACTION_WRITE_CODE,
} from './transaction-errors.js';

// [#4550] The delete-dispatch contract, exported so a TEST DOUBLE that stands
// in for the engine can import the producer's own decision rather than
// re-deriving it. A fake looser than the contract it replaces is how #4434
// shipped a REST route that 500'd for every caller with its suite green.
// `scripts/check-engine-double-contract.mjs` is the gate that keeps new
// engine doubles on this.
export {
  resolveEngineDeleteDispatch,
  assertEngineDeleteDispatch,
  scalarDeleteId,
  ENGINE_DELETE_REJECT_MESSAGE,
  ENGINE_DELETE_DISPATCH_CASES,
} from './engine-delete-dispatch.js';
export type {
  EngineDeleteDispatch,
  EngineDeleteDispatchInput,
  EngineDeleteDispatchCase,
} from './engine-delete-dispatch.js';

// [#5480] The update-dispatch contract, on exactly the same terms — `update`
// has the same three-way dispatch, and a predicate write is no less
// destructive than a predicate delete (it rewrites every matching row's
// fields). Until this existed, a double could be bound to the producer for one
// write verb and structurally could not be for the other (#5393).
export {
  resolveEngineUpdateDispatch,
  assertEngineUpdateDispatch,
  scalarUpdateId,
  ENGINE_UPDATE_REJECT_MESSAGE,
  ENGINE_UPDATE_DISPATCH_CASES,
  // [#11009] Shared by both write dispatches — see the shim's note.
  engineByIdUnhonouredPredicateMessage,
  unhonouredByIdPredicateKeys,
} from './engine-update-dispatch.js';
export type {
  EngineUpdateDispatch,
  EngineUpdateDispatchInput,
  EngineUpdateDispatchData,
  EngineUpdateDispatchCase,
} from './engine-update-dispatch.js';

// [#11957] The READ-side sibling of the two dispatches above, on exactly the
// same terms. `ObjectQL.findOne` applies `limit: 1`, so a query with no `where`
// and no `orderBy` would return an ARBITRARY row — `requireFindOnePredicate`
// REFUSES it (#4419) and every in-memory double answered it happily, which is
// how #11767 shipped a first-run bypass that was permanently inert on real
// deployments while a 641-line unit matrix stayed green.
export {
  resolveEngineFindOnePredicate,
  assertEngineFindOnePredicate,
  engineFindOnePredicateRefusalMessage,
  ENGINE_FINDONE_PREDICATE_CASES,
} from './engine-findone-predicate.js';
export type {
  EngineFindOnePredicate,
  EngineFindOneQueryInput,
  EngineFindOnePredicateCase,
} from './engine-findone-predicate.js';

// Export in-memory aggregation fallback (used by engine.aggregate when the
// driver lacks native groupBy/aggregations support; also useful for tests).
export { applyInMemoryAggregation, bucketDateValue } from './in-memory-aggregation.js';

// Export Hook Binder & Wrappers (declarative-metadata → engine glue)
export { bindHooksToEngine } from './hook-binder.js';
export type { BindHooksOptions, BindHooksResult } from './hook-binder.js';
export { wrapDeclarativeHook, HookConditionError } from './hook-wrappers.js';
// `HookConditionLimitation` was exported here until #5574 and is RETIRED —
// see the note above `HookConditionError` in `hook-wrappers.ts`. Its two members
// described a batch-scoped `before*` dispatch that no longer exists.
export type { WrapDeclarativeOptions } from './hook-wrappers.js';
export { hookRecordState } from './hook-wrappers.js';
// [#46004] Hooks with `batch: true`: what the body runner reads of their context.
export { batchHookRows, bindBatchRecordTitles } from './batch-hooks.js';
export { markHookTimeLimit } from './hook-time-limit.js';
export type { BatchRecordTitleReader } from './batch-hooks.js';

// Export record-title resolution (#11293) — "what is this record called?",
// answered from the object's own `nameField` declaration with a formula title
// evaluated server-side. The runtime's `ctx.title()` hook-body seam is built on
// exactly these; they are exported so it does not have to re-derive any of it.
export {
  resolveRecordTitle,
  resolveServedRecordTitle,
  servedRecordTitle,
  resolveRelatedTitleTarget,
  titleFieldOf,
  RecordTitleFieldError,
} from './record-title.js';
export type { RelatedTitleTarget, FormulaServingChannel } from './record-title.js';
export { evaluateFormulaField } from './engine.js';

// Export Validation
// [#16159] `VALIDATION_FAILED_CODE` joins the class it belongs to: this package
// declares BOTH realms in its own `exports` (`import` -> dist/index.mjs,
// `require` -> dist/index.js), so a consumer holding the other realm's copy of
// `ValidationError` gets `instanceof` === false, silently (#14936). The sound
// route is a `code` compare, and until now that meant re-spelling the wire
// string in the consumer's own package -- which acquires a
// `check:error-code-provenance` stamp site there and is then free to drift from
// what this engine throws with no compile error to say so. The class stays
// exported exactly as it was; this adds an affordance and removes nothing.
// [#16260] The constant is batteries-only while `ValidationError` is ALSO on the
// lean `./core` entry, matching every existing `*_CODE` in this package; that
// asymmetry is #16260's question, deliberately not decided here.
export { ValidationError, validateRecord, validateInsertValues, VALIDATION_FAILED_CODE } from './validation/record-validator.js';
export type { FieldValidationError } from './validation/record-validator.js';
// #34030 — the labels a refusal names are read through `messages.labelTranslation`
// (a translation bundle and its resolve options), no longer through `translate`;
// a direct caller of the validators writes against this type.
export type { ValidationLabelTranslation } from './validation/record-validator.js';
// [ADR-0104 / #4769] The counterexample a boot produces by ADMITTING an
// off-shape value. Exported because the fresh-datastore attestation
// (`@objectstack/platform-objects`) reads it before certifying anything: a
// boot may not prove a contract it has itself just broken.
export type {
    AdmittedValueShapeViolation,
    AdmittedValueShapeViolationSink,
} from './validation/record-validator.js';
// [ADR-0104 D1 / #3438] The value-shape scan behind `os migrate value-shapes`.
// Read-only by design: it produces the evidence and the CALLER records the
// flag. The engine deliberately does not depend on `@objectstack/platform-objects`
// (readers of a flag use the spec contract; only writers take that dependency),
// so the composition lives with the command, not here.
export {
    scanValueShapes,
    valueShapeScanPassed,
    formatValueShapeScanReport,
} from './validation/scan-value-shapes.js';
export type {
    ValueShapeFinding,
    ValueShapeScanReport,
    ValueShapeScanEngine,
    ValueShapeScanOptions,
    ValueShapeScanLogger,
} from './validation/scan-value-shapes.js';
// [#6063 / #5749] The one-off backfill behind `os migrate summary-nulls`, and
// the roll-up core it shares with the engine. Same package as the roll-up it
// repairs (the owning-package half of the migration-family shape: the CLI holds
// only the command shell).
export {
    backfillSummaryNulls,
    formatSummaryBackfillReport,
    summaryBackfillComplete,
} from './summary-backfill.js';
export type {
    SummaryBackfillReport,
    SummaryBackfillFieldOutcome,
    SummaryBackfillFailure,
    SummaryBackfillEngine,
    SummaryBackfillLogger,
    SummaryBackfillOptions,
} from './summary-backfill.js';
// [#34096] What `ObjectQL.materialiseAddedSummaries` (run by every install
// door's `syncSchemas`) did with the roll-ups an install or upgrade added.
export type { SummaryMaterialiseOutcome } from './summary-install-materialise.js';
// [#29961] The backfill behind `os migrate stored-expressions`: stored computed
// fields over rows no write has computed since the field was declared, and the
// boot advisory naming it. Same split as the roll-up backfill above.
export {
    backfillStoredExpressions,
    formatStoredExpressionBackfillReport,
    storedExpressionBackfillComplete,
    announceStoredExpressionHoles,
    sampleStoredExpressionHoles,
} from './stored-expression-backfill.js';
export type {
    StoredExpressionBackfillReport,
    StoredExpressionBackfillFieldOutcome,
    StoredExpressionBackfillFailure,
    StoredExpressionFault,
    StoredExpressionBackfillEngine,
    StoredExpressionBackfillLogger,
    StoredExpressionBackfillOptions,
    StoredExpressionHoleSample,
    // [#32527] What `ObjectQL#captureStoredExpressions` hands a metadata door.
    StoredExpressionCapture,
} from './stored-expression-backfill.js';
// [ADR-0144, ruling 6492000994] The explicit code backfill behind
// `os migrate record-currency-codes`: rows stored before an amount switched to
// `currencyMode: 'record'`. Same split as the roll-up backfill above.
export {
    backfillRecordCurrencyCodes,
    formatRecordCurrencyBackfillReport,
    recordCurrencyBackfillComplete,
} from './record-currency-backfill.js';
export type {
    RecordCurrencyBackfillReport,
    RecordCurrencyBackfillFailure,
    RecordCurrencyBackfillEngine,
    RecordCurrencyBackfillLogger,
    RecordCurrencyBackfillOptions,
    RecordCurrencyBackfillOrganization,
    RecordCurrencyBackfillOrganizationsRefusal,
} from './record-currency-backfill.js';
// [ADR-0117] The company of the records made before the platform wrote one,
// behind `os migrate owning-companies`. Same split as the roll-up backfill above.
export {
    backfillOwningCompanies,
    formatOwningCompanyBackfillReport,
    owningCompanyFillOrder,
    OWNING_COMPANY_BACKFILL_NOTE,
    OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE,
} from './owning-company-backfill.js';
export type {
    OwningCompanyBackfillDuplicate,
    OwningCompanyBackfillEngine,
    OwningCompanyBackfillFailure,
    OwningCompanyBackfillLogger,
    OwningCompanyBackfillObject,
    OwningCompanyBackfillOptions,
    OwningCompanyBackfillOrganization,
    OwningCompanyBackfillReport,
    OwningCompanyBackfillShare,
} from './owning-company-backfill.js';
// [ADR-0158 U7 R1, Open item 12] The unit code backfill behind `os migrate
// unit-codes`: stored free text rewritten into unit codes from the operator's mapping.
export {
    backfillUnitCodes,
    formatUnitCodeBackfillReport,
    unitCodeBackfillComplete,
    unitCodeMappingOf,
} from './unit-code-backfill.js';
export type {
    UnitCodeBackfillReport,
    UnitCodeBackfillEngine,
    UnitCodeBackfillOptions,
    UnitCodeBackfillValue,
    UnitCodeBackfillOrganization,
    UnitCodeMapping,
} from './unit-code-backfill.js';
// [ADR-0144 D5, D7 parameter 1, Open item 8] The explicit recompute of stored
// home amounts behind `os migrate recompute-home-amounts`: the write's own
// projection over stored rows. Same split as the two backfills above.
export {
    recomputeHomeAmounts,
    assertHomeAmountRecomputeSince,
    formatHomeAmountRecomputeReport,
    homeAmountRecomputeComplete,
    HOME_AMOUNT_SKIP_REASONS,
} from './home-amount-recompute.js';
export type {
    HomeAmountRecomputeReport,
    HomeAmountRecomputeChange,
    HomeAmountRecomputeSkip,
    HomeAmountRecomputeFollower,
    HomeAmountSkipReason,
    HomeAmountRecomputeOrganization,
    HomeAmountRecomputeFailure,
    HomeAmountRecomputeAudit,
    HomeAmountRecomputeEngine,
    HomeAmountRecomputeLogger,
    HomeAmountRecomputeOptions,
} from './home-amount-recompute.js';
export type {
  HomeAmountReads,
  HomeAmountServing,
  ExchangeRateRow,
  HomeCurrencyUnsetRefused,
  HomeCurrencyUnsetWording,
  HomeCurrencyUnsetWordingInput,
} from './home-amount-projection.js';
// [ADR-0158 L1, U7 R2] The explicit recompute of stored base quantities behind
// `os migrate recompute-base-quantities`: the write's own projection over stored rows.
export {
    recomputeBaseQuantities,
    formatBaseQuantityRecomputeReport,
    baseQuantityRecomputeComplete,
    BASE_QUANTITY_SKIP_REASONS,
} from './base-quantity-recompute.js';
export type {
    BaseQuantityRecomputeReport,
    BaseQuantityRecomputeCounts,
    BaseQuantityRecomputeChange,
    BaseQuantityRecomputeSkip,
    BaseQuantitySkipReason,
    BaseQuantityRecomputeOrganization,
    BaseQuantityRecomputeFailure,
    BaseQuantityRecomputeAudit,
    BaseQuantityRecomputeEngine,
    BaseQuantityRecomputeLogger,
    BaseQuantityRecomputeOptions,
} from './base-quantity-recompute.js';
export { summaryEmptySetValue, summaryNullIsBackfillable, aggregateSummaryValue } from './summary-aggregate.js';
export type { SummaryDescriptor, SummaryAggregateEngine } from './summary-aggregate.js';
export { evaluateValidationRules, needsPriorRecord, legalNextStates } from './validation/rule-validator.js';
// #18682 — the engine asks which reference fields an object's predicate rules
// read through, then hands the rows back as `EvaluateRulesOptions.related`.
export { collectPredicateRelationships } from './validation/rule-validator.js';
export type { RelatedRecordBinding } from './validation/rule-validator.js';
export type { EvaluateRulesOptions } from './validation/rule-validator.js';
export {
    InMemoryHookMetricsRecorder,
    noopHookMetricsRecorder,
} from './hook-metrics.js';
export type {
    HookMetricsRecorder,
    HookMetricLabel,
    HookMetricOutcome,
    HookSkipReason,
} from './hook-metrics.js';

// [ADR-0157] The working-calendar service and the calendar objects' write
// hooks. Its contract is `IWorkCalendarService` (`@objectstack/spec/contracts`);
// its refusals and arithmetic are `@objectstack/formula`'s.
export {
  WorkCalendarService,
  installWorkCalendarHooks,
  WORK_CALENDAR_OBJECT,
  WORK_CALENDAR_EXCEPTION_OBJECT,
  WORK_CALENDAR_CACHE_TTL_MS,
  WORK_CALENDAR_HOOK_PACKAGE,
} from './work-calendar-service.js';
export type {
  WorkCalendarServiceOptions,
  WorkCalendarHookOptions,
  WorkCalendarReadEngine,
  WorkCalendarHookEngine,
} from './work-calendar-service.js';

// Export LifecycleService (ADR-0057 — declarative retention/rotation/archival)
export {
  LifecycleService,
  DEFAULT_LIFECYCLE_SWEEP_MS,
  DEFAULT_LIFECYCLE_INITIAL_DELAY_MS,
} from './lifecycle/lifecycle-service.js';
export type {
  LifecycleServiceOptions,
  LifecycleSweepReport,
  LifecycleSweepEntry,
  LifecycleEngineLike,
  LifecycleObjectLike,
  LifecycleSettingsLike,
  LifecycleGovernanceAlert,
  LifecycleReapGuard,
  // [ADR-0154 D8] The sealed-object expiry seam beside the reap guard.
  LifecycleExpiryPrefix,
  LifecycleExpiryPrefixRequest,
  LifecycleExpiryPrefixRun,
  // [#5195] Consumer-declared floors on settings-driven window overrides.
  LifecycleRetentionFloor,
  LifecycleFloorViolation,
} from './lifecycle/lifecycle-service.js';
export { parseLifecycleDuration } from './lifecycle/duration.js';
// [ADR-0154 D8] Which sealed objects take the signed expiry: the lifecycle service, the audit floors and the sealer ask one predicate.
export { takesSignedExpiry } from './lifecycle/signed-expiry-scope.js';
export type { SignedExpiryRegistryLike } from './lifecycle/signed-expiry-scope.js';
// [#48181] Whether the recycle bin keeps a delete of an object, for a door that must say so before it deletes.
export { recycleBinKeepsDeletesOf } from './recycle-bin/capture.js';
// [#30237, ADR-0148 D3] What a host hands `ObjectQLPlugin`'s `recycleBinRetention`.
export type { RecycleBinRetentionSettings } from './recycle-bin/retention.js';
// `RecycleBinRemovalAct`: what a middleware reads off a `purge` dispatch as `options.recycleBin`.
export type { RecycleBinOrganizationRemoval, RecycleBinRemovalAct, RecycleBinRemovalOptions } from './recycle-bin/purge.js';
export type { RecycleBinRestoreOptions, RecycleBinRestoreResult } from './recycle-bin/restore.js';
export type {
  RecycleBinDeleteObservability,
  RecycleBinListOptions,
  RecycleBinListResult,
  RecycleBinListedEntry,
  RecycleBinObjectCount,
  RecycleBinOverviewOptions,
  RecycleBinOverviewResult,
} from './recycle-bin/list.js';
export { RECYCLE_BIN_LIST_DEFAULT_LIMIT, RECYCLE_BIN_LIST_MAX_LIMIT } from './recycle-bin/list.js';
// [ADR-0148 D3, ruling A recorded in 6691358077] The one refusal of an
// app-authored permanent delete: the engine applies it to an app-authored
// hook's api, and the runtime's sandbox to every body's.
export { refuseAppAuthoredPermanentDelete } from './recycle-bin/app-authored-delete.js';
export { lifecycleSettingsManifest } from './lifecycle/lifecycle-settings.js';
// [#30208] The key columns of the three lifecycle map settings, served from the
// running system; `ObjectQLPlugin` registers them with the settings service.
export {
  lifecycleObjectKeySource,
  lifecycleClassKeySource,
  type LifecycleKeySource,
  type LifecycleKeyAnswer,
  type LifecycleKeyOption,
  type LifecycleKeyRegistryLike,
} from './lifecycle/lifecycle-key-options.js';

// [#4551] Read-only referential-integrity audit — the reporting half of the
// `isSystem` exemption #4441 deliberately left in the write-path guard.
export {
  auditDanglingReferences,
  SECURITY_SURFACE_OBJECTS,
  DEFAULT_ROWS_PER_OBJECT,
  DEFAULT_MAX_ROWS,
} from './integrity/dangling-reference-audit.js';
export type {
  DanglingReference,
  DanglingReferenceReport,
  DanglingReferenceAuditOptions,
  DanglingReferenceAuditPort,
  AuditableObject,
  // [#4747] The teardown bit the audit reads — exported alongside the options
  // type that names it, so a caller can spell the parameter it passes.
  AuditAbortSignal,
} from './integrity/dangling-reference-audit.js';

// [#8844] System-context write organization resolution — the runtime half of
// #8686's ruling. The refusal class is exported because a caller that catches
// it identifies it by `code`, and the decision function because it is the
// ruling's five binding points as one pure, directly-testable verdict.
//
// [#14936] `SYSTEM_WRITE_ORGANIZATION_REQUIRED_CODE` and
// `isSystemWriteOrganizationRequiredError` are the AFFORDANCE that makes "by
// `code`" followable without re-spelling the literal. Exporting the class was
// never enough on its own: this package declares both realms in its `exports`,
// so a consumer holding the other realm's copy gets `instanceof` === false,
// silently. The code compare is the check that survives; these two are how a
// consumer performs it without authoring the string itself, and so without
// acquiring a `check:error-code-provenance` stamp site of its own.
export {
  resolveSystemWriteOrganization,
  resolveTenantFieldName,
  isPlatformNamespaceObject,
  carriesOrganization,
  isSystemWriteOrganizationRequiredError,
  SystemWriteOrganizationRequiredError,
  SYSTEM_WRITE_ORGANIZATION_REQUIRED_CODE,
  ORGANIZATION_OBJECT,
  DEFAULT_TENANT_FIELD,
} from './tenancy/system-write-organization.js';

export type {
  SystemWriteOrganizationDecision,
  SystemWriteRefusalReason,
} from './tenancy/system-write-organization.js';

// Export MetadataFacade
export { MetadataFacade } from './metadata-facade.js';

// Export Plugin Shim
// [#23649] The pre-sync announcement the app plugin installs `datasourceMapping` on.
export { ObjectQLPlugin, OBJECTQL_DRIVERS_READY_HOOK, OBJECTQL_SCHEMA_SYNCED_HOOK } from './plugin.js';

// Export Kernel Factory
export { createObjectQLKernel } from './kernel-factory.js';
export type { ObjectQLKernelOptions } from './kernel-factory.js';

// Export secret-field channel helpers (for hosts / privileged consumers)
export {
  SECRET_REF_PREFIX,
  SECRET_MASK,
  makeSecretRef,
  isSecretRef,
  parseSecretRef,
  collectSecretFields,
  collectMaskedReadFields,
  collectMaskedPasswordFields,
  collectCredentialFields,
  // [#21197] The flag-keyed collector (`internal: true`), for consumers that
  // copy record values to a second exit — the audit ledger's CRUD mirror.
  collectInternalReadFields,
  // [#21197] The one dereference of an `internal` column for rows a consumer
  // holds — stripped-versus-unset by declaration, fail-closed.
  readInternalColumn,
  // [#8559] The empty-string refusal at the credential write door — exported
  // so consumers branch on `code`/`status` rather than message text.
  EmptyCredentialWriteError,
  EMPTY_CREDENTIAL_REFUSAL_CODE,
  EMPTY_CREDENTIAL_REFUSAL_STATUS,
} from './secret-fields.js';
export type { InternalColumnSource } from './secret-fields.js';

// Export Utilities
export {
  toTitleCase,
  convertIntrospectedSchemaToObjects,
} from './util.js';
export type {
  IntrospectedColumn,
  IntrospectedForeignKey,
  IntrospectedTable,
  IntrospectedSchema,
} from './util.js';

// Seed loader — materializes `seed` metadata into rows (used by publishMetaItem
// and the runtime dispatcher/app plugins).

// ADR-0038 L3 — post-publish runtime probes (one real read per published
// artifact); findings are BuildIssue-shaped with layer 'runtime'.

// [#11968] The authorization caching SUBSTRATE — the engine-seam write epoch
// and the `authz.invalidated` bridge (#11633 §2.1/§3, Fork 2 → B, ruled
// 2026-08-25). Nothing here caches anything; leg B (#11967) is the first
// consumer. ⭐ Read `write-epoch.ts` and `@objectstack/core`'s
// `authz-invalidation-channel.ts` before consuming either: the epoch sees only
// THIS process's writes, delivery on the channel is at-most-once, and the TTL
// on the consuming cache — never this substrate — is the correctness contract.
export {
  WriteEpoch,
  isWriteEpochLike,
  isWriteEpochOperation,
  WRITE_EPOCH_OPERATIONS,
} from './write-epoch.js';
export type {
  WriteEpochLike,
  WriteEpochListener,
  WriteEpochUnsubscribe,
} from './write-epoch.js';
export { bridgeAuthzInvalidation } from './authz-invalidation-bridge.js';
export type { AuthzInvalidationBridgeOptions } from './authz-invalidation-bridge.js';

// [ADR-0130 D4/D5] Reading a release artifact's package list, and ordering it.
// The load path in `plugin.ts` consumes this; it is exported so every other
// door that grows an artifact-loading seam (the CLI, the marketplace install
// path, the metadata dev-artifact loader) adopts the SAME read of both shapes
// and the SAME single sorter, instead of each re-deriving one.
// ADR-0130 D4/D5. The implementation moved to `@objectstack/core` when the
// metadata artifact door became its second reader (#14599) — `@objectstack/
// objectql` cannot host a module `@objectstack/metadata` has to import, since
// this package depends on that one. Re-exported, not re-declared: this
// package's published surface is exactly what it was.
export { resolveArtifactPackageOrder } from '@objectstack/core';
export type { ArtifactPackageError } from '@objectstack/core';

// [ADR-0142 D5, ruling A on organization-authored routing] What the save guard
// of an organization's own `sys_assignment_rule` row (`@objectstack/plugin-sharing`)
// asks of the assignment seam, so the row is judged by the paths the engine
// evaluates it by: the table name, the CEL compile of `criteria` / `load`, and
// the one "active member of the organization" predicate for a user target.
export {
  ASSIGNMENT_RULE_OBJECT,
  assignmentExpressionRefusals,
  organizationMemberStanding,
} from './assignment-rules.js';
export type { OrganizationMemberStanding } from './assignment-rules.js';

// [#31715] The schema-migration lock: `ObjectQLPlugin.start()` takes it around
// the boot's schema sync, and `@objectstack/cli` takes the same one on
// `os migrate apply` — one name and one key, so the two exclude each other.
export {
  acquireSchemaMigrationLock,
  SCHEMA_MIGRATION_LOCK_NAME,
  SCHEMA_MIGRATION_LOCK_WAIT_MS,
  SCHEMA_MIGRATION_PG_LOCK_KEY,
} from './schema-migration-lock.js';
export type { SchemaMigrationLock } from './schema-migration-lock.js';
// [ADR-0154 D3 amended] The database session lock both named locks ride on:
// `@objectstack/plugin-audit`'s audit seal lock takes it under its own name,
// so a sealer pass and an `os migrate audit-* --apply` run exclude each other.
export {
  acquireDatabaseSessionLock,
  databaseSessionLockMysqlName,
  databaseSessionLockPgKey,
  tryDatabaseSessionLock,
} from './database-session-lock.js';
export type { DatabaseSessionLock, DatabaseSessionLockRunOptions, DatabaseSessionLockWait } from './database-session-lock.js';
