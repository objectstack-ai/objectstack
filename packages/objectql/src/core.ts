// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// Lean engine entry (ADR-0076). Exposes the data engine surface — engine,
// registry, hooks, validation, in-memory aggregation, utilities — WITHOUT the
// kernel plugin (`ObjectQLPlugin`), the kernel factory, or any metadata
// management (`@objectstack/metadata-protocol`). Embedders that want only the
// engine (e.g. a thin gateway) import from `@objectstack/objectql/core` so
// `@objectstack/metadata-protocol` is never pulled into their dependency graph.
//
// A boundary ratchet (ADR-0076 D2) keeps this entry free of protocol/plugin
// imports; do not add `./plugin`, `./kernel-factory`, or `@objectstack/metadata-protocol`
// re-exports here. That ratchet — not a byte figure — is what backs the sentence
// above; see core-boundary.ratchet.test.ts for why no size is quoted (#9803).

// Registry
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

// [#31852, ADR-0150 D5] The refusal `SchemaRegistry#getApp` (and every other
// package-scoped by-name read) throws: `@objectstack/core`'s one class, so a
// lean consumer can match it by class rather than by `code` and `status`.
// Core is already this entry's dependency, so it costs the boundary nothing.
export { PackageScopedNameRefusedError } from './package-scoped-read.js';

// [#14553] The navigation-contribution group diagnostic. Belongs on the LEAN
// entry as well as the barrel: it is a pure derivation over authored metadata
// with no imports of its own, so it costs this entry nothing and stays clear of
// the ADR-0076 D2 boundary ratchet. `os build` reaches it from here rather
// than through the batteries-included barrel, which would pull
// `@objectstack/metadata-protocol` into the compile path for a check that
// reads two arrays.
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

// Search-normalization companion column (#2486 — pinyin recall)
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

// Engine
export { ObjectQL, ObjectRepository, ScopedContext } from './engine.js';
export type { HookHandler, HookEntry, OperationContext, EngineMiddleware } from './engine.js';
// The platform's own system api over a hook's api: the context elevated, with
// no app-automation provenance. Read by plugin-audit's ledger writer.
export { platformSystemApi } from './platform-system-api.js';
// An action body's api with the body's owner on its context. Called by the
// runtime's body runner.
export { apiOfBodyOwner } from './body-owner-api.js';
// The unit of work a write rides, for rows written together just before it commits.
export { openUnitOfWrite } from './unit-detach.js';
// Whether the caller runs inside an open transaction: read by plugin-audit's writer.
export { openTransactionKind } from './open-transaction.js';
export type { OpenUnit } from './unit-detach.js';
// The stored row and its pre-image of an `after*` dispatch, whatever a hook did
// to `ctx.result` or `ctx.previous`. Read by the platform's own recorders
// (plugin-audit); it changes nothing.
export { storedHookRow } from './hook-stored-row.js';
export type { StoredHookRow } from './hook-stored-row.js';

// Boot guard: thrown by `ObjectQL.init()` when a registered driver's connect()
// fails (framework#3741). Embedders that boot the engine themselves can catch
// it to render their own "database unreachable" message.
export { DriverConnectError, DatasourceUnavailableError } from './driver-connect-errors.js';
export type {
  DriverConnectFailure,
  DriverHealth,
  DatasourceUnavailableInfo,
  DatasourceUnavailableKind,
  DatasourceUnavailableReason,
} from './driver-connect-errors.js';

// In-memory aggregation fallback
export { applyInMemoryAggregation, bucketDateValue } from './in-memory-aggregation.js';

// Hook binder & wrappers (declarative-metadata → engine glue)
export { bindHooksToEngine } from './hook-binder.js';
export type { BindHooksOptions, BindHooksResult } from './hook-binder.js';
export { wrapDeclarativeHook, HookConditionError } from './hook-wrappers.js';
// `HookConditionLimitation` was exported here until #5574 and is RETIRED —
// see the note above `HookConditionError` in `hook-wrappers.ts`. Its two members
// described a batch-scoped `before*` dispatch that no longer exists.
export type { WrapDeclarativeOptions } from './hook-wrappers.js';

// Validation
export { ValidationError, validateRecord } from './validation/record-validator.js';
export type { FieldValidationError } from './validation/record-validator.js';
// #34030 — the labels a refusal names are read through `messages.labelTranslation`
// (a translation bundle and its resolve options), no longer through `translate`;
// a direct caller of the validators writes against this type.
export type { ValidationLabelTranslation } from './validation/record-validator.js';
export { evaluateValidationRules, needsPriorRecord, legalNextStates } from './validation/rule-validator.js';
// #18682 — the engine asks which reference fields an object's predicate rules
// read through, then hands the rows back as `EvaluateRulesOptions.related`.
export { collectPredicateRelationships } from './validation/rule-validator.js';
export type { RelatedRecordBinding } from './validation/rule-validator.js';
export type { EvaluateRulesOptions } from './validation/rule-validator.js';
// #4953 — published so a package that duplicates this algorithm for its own
// zero-build-dependency reasons (`@objectstack/trigger-record-change`'s
// structural mirror, `record-change-trigger.ts`) has a TEST-TIME way to
// verify its copy still agrees, instead of the two silently drifting behind
// one doc comment's word.
export { materializeDeclaredFields } from './declared-fields.js';
// The column set a read may serve (declared fields plus the platform-provisioned
// columns), published so a consumer that judges a list of field names — the
// share-link mint's `redactFields` — asks the same ONE list the read and write
// doors read instead of keeping a copy of it.
export { declaredColumnSet } from './declared-read-columns.js';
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

// MetadataFacade
export { MetadataFacade } from './metadata-facade.js';

// Secret-field channel helpers
export {
  SECRET_REF_PREFIX,
  SECRET_MASK,
  makeSecretRef,
  isSecretRef,
  parseSecretRef,
  collectSecretFields,
  collectMaskedReadFields,
  collectCredentialFields,
  // [#21197] The flag-keyed collector, beside the type-keyed ones: the audit
  // ledger's CRUD mirror omits what it collects, exactly as the read path does.
  collectInternalReadFields,
  // [#21197] The one dereference of an `internal` column for rows a consumer
  // holds — stripped-versus-unset by declaration, fail-closed.
  readInternalColumn,
} from './secret-fields.js';
export type { InternalColumnSource } from './secret-fields.js';

// Utilities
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
