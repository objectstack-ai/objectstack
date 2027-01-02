// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/spec/browser-safe` — the zod-free helpers and constants a
 * browser consumer's FIRST LOAD needs (#40029).
 *
 * ## Why this entry exists
 *
 * A bundler places a module in a chunk by STATIC REACHABILITY, not by which of
 * its exports are used. A browser app that imports one plain helper from a
 * protocol subpath (`@objectstack/spec/ui`, `/data`, `/system`, …) reaches that
 * subpath's barrel, and through it nearly the whole schema graph; every
 * declaration a LAZY page later uses from that graph is then rendered into the
 * first-load chunk. Measured on the console (#39937, reading 7463744795): about
 * 390 KB gzipped of its first-load `vendor-objectstack` chunk is spec code only
 * lazy pages use. Removing schema imports at the use sites moved 3 KB; the seam
 * that can move the rest is a producer-side entry whose graph carries only the
 * vocabulary — this one.
 *
 * ## The contract
 *
 * - **Zod-free, by gate.** This entry is declared in
 *   `browser-reachable-entries.json` with `externals: []`, so
 *   `check:browser-reachable-entries` fails the day a `zod` import (or any
 *   bare external) lands anywhere in its built module graph — the standing
 *   principle 「浏览器可达的 spec 导出面必须 schema-free」 (ruling on #10096),
 *   with `./meta-spelling` as its precedent.
 * - **Re-exports only, never a second declaration.** Every name here is the
 *   SAME object its home subpath serves (`browser-safe-entry.test.ts` pins the
 *   identity for each one). A helper declared inside a `*.zod.ts` file joins
 *   this list by MOVING its declaration to a zod-free module that the
 *   `*.zod.ts` file then re-exports — never by copying it. An enum's values
 *   join the same way: as the plain `as const` array its `*.zod.ts` file
 *   builds the enum from (`z.enum(FIELD_TYPES)`), never as the enum itself.
 * - **Additive.** Nothing leaves its home subpath; existing imports keep
 *   working.
 * - **Nameable.** A type the declaration emitter has to write out for one of
 *   these names (a function's return type, mostly) is re-exported beside it,
 *   which is what `check:entry-nameability` holds, so a consumer can name what
 *   it gets back. A parameter type is not necessarily here (`resolveI18nLabel`'s
 *   `I18nLabel` is not): name one with a type-only import from its home
 *   subpath, which costs no bytes.
 *
 * ⛔ Do not add a zod schema, a `z.enum`, or a helper whose module imports one:
 * the gate refuses it, and it would put the schema graph back on every page
 * load that imports from here.
 */

// ── api ─────────────────────────────────────────────────────────────────────
export { BULK_DATA_EVENT_TYPES, DATA_EVENT_TYPES } from '../api/data-event-types';
export { isLooseMetadataItem, isPackageLessMetadataItem } from '../api/loose-metadata-item';
export { DATASET_QUERY_BATCH_MAX_QUERIES } from '../api/dataset-query-batch-limit';

// The most rows one exported file holds, as a value: a list says so when its file holds fewer rows than match (#45725).
export { EXPORT_MAX_ROWS } from '../api/export-limit';
export {
  PACKAGE_ADDRESSED_HISTORY_META_TYPES,
  PACKAGE_SLOTTED_METADATA_TYPES,
  isPackageAddressedHistoryMetaType,
  isPackageSlottedMetaType,
} from '../api/package-slotted-meta-types';
export { RECORD_LOCKS_MAX_RECORD_IDS } from '../api/record-lock-limit';
export { RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES, RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE } from '../api/record-timeline-folded-activity-types';
export { RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES } from '../api/record-timeline-undrawn-activity-types';
export {
  FIELD_SORTABLE_UNPROVISIONED_ANCHOR,
  FIELD_UNSORTABLE_AUTHOR_DECLARED,
  FIELD_UNSORTABLE_VIRTUAL_TYPE,
} from '../api/sortability-reasons';
export { STANDARD_ERROR_CODES } from '../api/standard-error-codes';
export { WELL_KNOWN_CAPABILITY_KEYS } from '../api/well-known-capability-keys';
// Type only, erased from the JS: `WELL_KNOWN_CAPABILITY_KEYS` is a list of its keys
// (`check:entry-nameability`).
export type { WellKnownCapabilities } from '../api/discovery.zod';

// ── ai ──────────────────────────────────────────────────────────────────────
export { headingsOf, stripBodyTags, type BodyHeading } from '../ai/record-body-anchor';

// ── automation ──────────────────────────────────────────────────────────────
export { APPROVER_VALUE_SOURCES } from '../automation/approver-value-sources';
export { flowDecisionEdgeBranch, isFlowTechnicalNodeType, type FlowDecisionEdgeBranch } from '../automation/flow-altitude';
export { flowScreenFieldOptionKey } from '../automation/flow-screen-option-key';
export { recordChangeTriggerHookEvents } from '../automation/record-change-trigger-events';
export { SCREEN_FIELD_TYPES, SCREEN_FIELD_TYPE_SYNONYMS } from '../automation/screen-field-types';
export { SCREEN_FIELD_RECORD_LINK_TYPE } from '../automation/screen-field-record-link-type';

// ── data ────────────────────────────────────────────────────────────────────
export { isAggregateCompatibleWithFieldType } from '../data/aggregate-field-type-compatibility';
export { emptyGroupValueFor } from '../data/aggregation-policy';
export { canServeApiOperation } from '../data/api-derivation';
export { FIELD_KEY_GUIDANCE, isPlainRecord } from '../data/authoring-key-lint';
export { nextUtcCalendarDay, utcInstantMs, type UnboundedAbove } from '../data/calendar-day';
export {
  CONTROLLED_BY_PARENT_MASTER_INVALID,
  controlledByParentMasterOf,
  type ControlledByParentMaster,
} from '../data/controlled-by-parent-master';
export {
  commentLine,
  commentPlainText,
  readCommentBlocks,
  readCommentInline,
  type CommentBlock,
  type CommentInlineNode,
} from '../data/comment-text';
export {
  CONTEXT_TOKENS,
  CONTEXT_TOKEN_SUGGESTIONS,
  isContextToken,
  isRecordContextToken,
} from '../data/context-tokens';
export {
  MANAGED_BY_WRITE_LOCKED_BUCKETS,
  resolveCrudAffordances,
  type CrudAffordances,
  type RowCrudPredicates,
} from '../data/crud-affordances';
export { CURRENCY_FRACTION_DIGITS } from '../data/currency-fraction-digits';
export { bucketKeyToCalendarRange, type BucketGranularity } from '../data/date-bucket';
export { DATE_MACRO_ALIAS_TOKENS, DATE_MACRO_WRAPPED_RE, isDateMacroToken } from '../data/date-macros';
export {
  DATE_RANGE_PRESETS,
  DATE_RANGE_PRESET_MACRO_WINDOWS,
  isDateRangePresetName,
} from '../data/date-range-presets';
export { isCurrentUserDefaultToken, isRuntimeDefaultToken } from '../data/default-value-tokens';
export { provisionPrimary, type ProvisionPrimaryOptions } from '../data/display-name';
export { DROPPED_FIELDS_REASONS } from '../data/dropped-fields-reasons';
export { FEED_FILTER_MODES, FEED_ITEM_TYPES } from '../data/feed-vocabulary';
export { BASE_FIELD_DISPLAY_WHITELIST, EXTENSION_FIELD_SUFFIX, isExtensionFieldName } from '../data/field-customization';
export { FIELD_DECLARED_KEYS } from '../data/field-declared-keys';
export {
  FIELD_GROUP_SYSTEM_FIELDS,
  deriveFieldGroupLayout,
  readFieldGroupMembership,
  type FieldGroupMembership,
  type FieldGroupSection,
} from '../data/field-group-layout';
export { resolveFieldHistory } from '../data/field-history-default';
export {
  PLAIN_TEXT_READING_OF_TYPE,
  fieldValuePlainText,
  htmlToPlainText,
  markdownToPlainText,
} from '../data/field-plain-text';
export { resolveFieldScale } from '../data/field-scale';
export { FIELD_TYPES } from '../data/field-types';
export { CLOCK_TIME_VALUE_PATTERN, FILE_REFERENCE_ID_PATTERN, isFileRefusedValueShape } from '../data/field-value-shapes';
export {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  CLOCK_TIME_TYPES,
  COMPUTED_VALUE_TYPES,
  FILE_REFERENCE_TYPES,
  INSTANT_TYPES,
  MULTI_OPTION_TYPES,
  NUMERIC_VALUE_TYPES,
  REFERENCE_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
  STRING_VALUE_TYPES,
  STRUCTURED_JSON_TYPES,
  isFileIdToken,
  isMultiValueField,
  referenceTargetOf,
} from '../data/field-value-types';
// Type only, erased from the JS: `compileListViewGroupQuery` returns a query whose
// `filter` is one (`check:entry-nameability`).
export type { FilterCondition } from '../data/filter.zod';
// Type only, erased from the JS: `compileListViewGroupRowsQuery` returns a query whose
// declaration names one (`check:entry-nameability`).
export type { QueryInput } from '../data/query.zod';
export { canonicalAstOperator, isFilterAST, parseFilterAST } from '../data/filter-ast';
export { ACCEPTED_FILTER_COMPARAND_TYPES_SENTENCE, isAcceptedFilterComparand } from '../data/filter-comparand-type';
export { crossFieldComparisonVerdict, type CrossFieldComparisonVerdict } from '../data/filter-cross-field-comparison-class';
export { expandEmptyOperator, isEmptyFilterValue, type EmptyOperatorExpansion } from '../data/filter-empty-operator';
export {
  FILTER_OPERATORS,
  RETIRED_FILTER_OPERATORS,
  type RetiredFilterOperatorGuidance,
} from '../data/filter-operator-vocabulary';
export { isRefusedTextComparand, textComparandRefusalReason } from '../data/filter-text-comparand';
export { asciiCaseInsensitiveContains, matchesLikePattern } from '../data/filter-text-match';
export { IMPORT_REQUIRED_HEADER_MARK } from '../data/import-coercion';
export {
  DEFAULT_MAX_INLINE_GRID_COLUMNS,
  deriveInlineGridColumns,
  deriveInlineGridSortField,
  deriveInlineRowFormFields,
  isInlineRowFormOffered,
  type DerivedInlineGridColumn,
} from '../data/inline-grid-columns';
export { platformProvisionsStorage } from '../data/injected-system-column-provenance';
export {
  resolveInjectedSystemColumns,
  type InjectedSystemColumnName,
  type InjectedSystemColumnPlan,
} from '../data/injected-system-columns';
export { OBJECT_ACTION_LAYOUT_BUILTINS, OBJECT_ACTION_LAYOUT_PINNED_LIMIT } from '../data/object-action-layout-vocabulary';
export { OBJECT_COLORS } from '../data/object-colors';
export { percentScaleOf, type PercentScale } from '../data/percent-scale';
export { PHONE_FIELD_VALUE_RE } from '../data/phone-value';
export {
  RECORD_SURFACE_PAGE_THRESHOLD,
  countAuthorableFields,
  deriveRecordFlowSurface,
  deriveRecordSurface,
  type RecordFlowSurface,
  type RecordSurface,
} from '../data/record-surface';
export {
  fieldGroupsPlaceRelationship,
  isBodyTableRelationship,
  isGroupPlaceableRelationship,
} from '../data/related-list-body-table';
export {
  isPointerRelatedListChild,
  isRecordPageBuiltinTab,
  readRelatedListsArrangement,
  relatedListEntryName,
  relatedListsRemainderIndex,
  type RelatedListsArrangement,
} from '../data/related-list-entry';
export { SEARCH_VIRTUAL_TYPES, isVirtualSearchField, resolveSearchFieldResolution, type SearchFieldMeta } from '../data/search-fields';
export { STANDARD_UNITS, standardUnitName, standardUnitOf, type StandardUnit } from '../data/standard-units';
export { resolveUserActionTransfer, type UserActionTransferResolution } from '../data/user-action-transfer';
export { URL_FIELD_ACCEPTED_VALUE_RE, normalizeUrlFieldValue } from '../data/url-value';
export { wallClockToUtcMs, zonedWallClockToUtcMs } from '../data/wall-clock';
export {
  WORK_CALENDAR_INVALID_CODE,
  WORK_CALENDAR_MAINTENANCE_LEAD_DAYS,
  WORK_CALENDAR_NOT_MAINTAINED_CODE,
  WORK_CALENDAR_UNRESOLVED_CODE,
  WORK_CALENDAR_WEEKDAY_FIELDS,
} from '../data/work-calendar';

// ── identity ────────────────────────────────────────────────────────────────
export { createEvalUser } from '../identity/create-eval-user';
export {
  BUILTIN_MEMBERSHIP_ROLE_OPTIONS,
  BUILTIN_MEMBERSHIP_ROLES,
  MEMBERSHIP_ROLE_ADMIN,
  MEMBERSHIP_ROLE_DELEGATED_ADMIN,
  MEMBERSHIP_ROLE_EXTERNAL,
  MEMBERSHIP_ROLE_MEMBER,
  MEMBERSHIP_ROLE_OWNER,
} from '../identity/membership-role';

// ── kernel ──────────────────────────────────────────────────────────────────
export {
  ENVIRONMENT_ADDRESS_SEGMENT,
  NAMESPACE_PATTERN,
  NAMESPACE_POSITION_LITERALS,
  isManifestPackageId,
  type AddressDoor,
  type NamespacePosition,
} from '../kernel/address-grammar';
export {
  customizationBasePackageId,
  customizationNamespace,
  customizationPackageId,
  isCustomizationPackage,
  isOverridableMetadataType,
  type CustomizationDerivation,
  type CustomizationNamespaceRefusal,
  type CustomizationPackageIdRefusal,
} from '../kernel/customization-package';
export {
  ORGANIZATION_CUSTOMIZATION_METADATA_TYPES,
  ORGANIZATION_CUSTOMIZATION_NAMESPACE,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
  isCustomerLayerPackage,
  isOrganizationCustomizationMetadataType,
  isOrganizationCustomizationNamedFirst,
  isOrganizationCustomizationPackage,
} from '../kernel/organization-customization-package';
export {
  FIELD_SUMMARY_WITHOUT_OPERATIONS,
  checkFieldCompleteness,
  type CompletenessFinding,
} from '../kernel/functional-completeness';
export { INSTALL_MODES } from '../kernel/install-modes';
export { getMetadataCreateSeed, listMetadataCreateSeedTypes } from '../kernel/metadata-create-seeds';
export { stripReadDecorations } from '../kernel/metadata-read-decorations';
export { deriveNamespaceFromPackageId, validateObjectNamespacePrefix } from '../kernel/namespace-prefix';
export { METADATA_PROTECTION_FIELD_KEYS, OVERRIDE_DECLARATION_FIELD_KEYS } from '../kernel/protection-field-keys';

// ── meta-spelling ───────────────────────────────────────────────────────────
export { canonicalMetaUrlType } from '../meta-spelling/metadata-url-spelling';

// ── security ────────────────────────────────────────────────────────────────
export { COMPANY_COVERAGE_MAX_IDS } from '../security/company-coverage-limit';
export { EXPLAIN_BATCH_MAX_RECORD_IDS } from '../security/explain-batch-limit';
export { objectPermissionGrants } from '../security/object-permission-grants';
export {
  OBJECT_PERMISSION_VERB_NAMES,
  resolveObjectPermissionVerb,
  type ObjectPermissionVerbTarget,
} from '../security/object-permission-verbs';
export { isPublicFormServedField } from '../security/public-form';

// ── shared ──────────────────────────────────────────────────────────────────
export { EXTERNAL_ERROR_CODES } from '../shared/external-errors';
export { previousWindow, windowBoundMs, windowDays, type PreviousWindow, type WindowDays } from '../shared/previous-window';
export { currencyForLocale } from '../shared/region-currency';
export { isSnakeCaseIdentifier } from '../shared/snake-case-identifier';
export { ISO_3166_ALPHA2_ENGLISH_NAMES, isValueDomainMember } from '../shared/value-domain-membership';

// ── system ──────────────────────────────────────────────────────────────────
export { hasPlatformObjectPrefix, isPlatformProvidedObjectName } from '../system/constants/platform-object-names';
export { EXTENSIBLE_IDENTITY_OBJECTS, SystemFieldName, isExtensibleIdentityObject } from '../system/constants/system-names';
export {
  PLATFORM_LOCALES,
  PLATFORM_LOCALE_READ_ALIASES,
  PLATFORM_LOCALE_TAGS,
  platformLocaleTagOf,
} from '../system/platform-locales';
export {
  FLOW_SCREEN_FIELD_COPY_KEYS,
  TRANSLATABLE_METADATA_TYPES,
  resolveBundleLocale,
  resolveFlowApprovalGroupLabel,
  resolveFlowApprovalStepLabel,
  resolveFlowScreenFieldOptions,
  resolveLocaleAmong,
  resolveMetadataFormLabels,
  translateFlow,
  type FlowScreenFieldLike,
  type FlowScreenFieldOptionLike,
} from '../system/i18n-resolver';

// ── ui ──────────────────────────────────────────────────────────────────────
export { ACTION_LOCATIONS, PAGE_COMPONENT_ACTION_LOCATIONS, RECORD_QUICK_ACTIONS_LOCATIONS } from '../ui/action-locations';
export { isBrowserTimeZoneName } from '../ui/action-target-context';
export { AI_CHAT_COMPONENT_REF } from '../ui/ai-chat-component-ref';
export { anonymousFormIntakeSlug, formExplicitlyWithdraws, publicFormSlug } from '../ui/anonymous-form-intake';
export { BULK_CONFIRM_COUNT_ROOT, BULK_CONFIRM_SUM_ROOT, bulkConfirmTemplateRoots } from '../ui/bulk-confirm-roots';
export { chartAggregateCategoryKey, chartAggregateValueKey } from '../ui/chart-aggregate';
export { DASHBOARD_DATE_RANGE_DEFAULT_RANGE } from '../ui/dashboard-date-range-default';
export { defaultRecordPageObject } from '../ui/default-record-page';
export { EXPRESSION_BINDABLE_TEXT_KEYS, expressionBindableTextKeysFor } from '../ui/expression-bindable-text-key-vocabulary';
export { resolveI18nLabel } from '../ui/i18n-label-resolver';
export { matchesInlineLocaleMap } from '../ui/inline-locale-map';
export { LIST_VIEW_DECLARED_KEYS } from '../ui/list-view-declared-keys';
export { LIST_VIEW_DEFAULT_PAGE_SIZE } from '../ui/list-view-default-page-size';
export { navigationTargetRefusal } from '../ui/navigation-target';
export { checkPageRecordPlacesComponent } from '../ui/page-record-places-component';
export { PAGE_TEMPLATE_OPEN_GRID, PAGE_TEMPLATE_SLOTS } from '../ui/page-template-slots';
export { RECORD_HIGHLIGHTS_MAX } from '../ui/record-highlights-max';
export {
  VIEW_FILTER_OPERATORS,
  VIEW_FILTER_LIST_VALUE_OPERATORS,
  VIEW_FILTER_PAIR_VALUE_OPERATORS,
  VIEW_FILTER_FIELD_COMPARISON_OPERATORS,
  VIEW_FILTER_OPERATOR_ALIASES,
  isViewFilterFieldReference,
  normalizeFilterOperator,
  type ViewFilterOperator,
} from '../ui/view-filter-operators';
export { isViewFilterOrGroup } from '../ui/view-filter-or-group';
export { SECTION_GROUPS_REMAINDER, isSectionGroupsRemainder } from '../ui/section-groups-remainder';
export { SECTION_HEADING_COUNT_HOLE } from '../ui/section-heading-count-hole';
export { thankYouRecordFieldNames } from '../ui/view-submit-record-tokens';
export { VIEW_CONSOLE_ROUND_TRIP_KEYS } from '../ui/view-console-round-trip-keys';
export {
  expandServedViewContainer,
  expandViewContainer,
  isAggregatedViewContainer,
  type ExpandedViewItem,
  type ServedViewItem,
} from '../ui/view-container-expansion';
export {
  COLUMN_SUMMARY_AGGREGATION,
  LIST_VIEW_GROUP_COUNT_ALIAS,
  columnSummaryAlias,
  columnSummaryNodeFunctions,
  compileListViewGroupQuery,
  compileListViewGroupRowsQuery,
  deriveColumnSummary,
  isColumnSummaryCompatibleWithFieldType,
  listViewGroupOrderColumn,
} from '../ui/view-grouping-query';
