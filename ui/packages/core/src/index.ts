/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

export type { SchemaNode, ComponentRendererProps } from './types/index.js';
export * from './registry/Registry.js';
export * from './registry/public-blocks.js';
export * from './registry/html-tier-intrinsics.js';
export * from './registry/PluginSystem.js';
export * from './registry/PluginScopeImpl.js';
export * from './registry/WidgetRegistry.js';
export * from './validation/index.js';
// `builder/schema-builder` (the `form()` / `button()` / `FormBuilder` fluent
// builders) retired in objectui#13453: nothing outside its own test imported it.
// The DOM pass-through whitelist of the SDUI widget prop contract
// (objectui#4425 phase 2): a registered widget's host element receives only
// what `toDomProps` passes — everything else is consumed or dropped.
// `@object-ui/fields` executes the SAME mechanism against its own declared key
// list (`pickDomProps`), so there is one judge, not two.
// Named, not `export *`: `isOpenDomAttributeFamily` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  pickDomProps,
  toDomProps,
  SDUI_DOM_PASS_THROUGH_KEYS,
  type SduiDomPassThroughKey,
  type DomProps,
} from './utils/dom-props.js';
export * from './utils/filter-converter.js';
export * from './utils/managedBy.js';
// The affordance-to-grant map (objectui#12082): every console affordance that
// offers a write reads the grant it exercises from this one table.
// Named, not `export *`: `AffordanceGrantRow` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  resolveAffordance,
  resolveAffordanceGrant,
  resolveFieldAffordance,
  formFieldsAffordance,
  type AffordanceGrant,
  type FieldAffordanceGrant,
  AFFORDANCE_GRANTS,
  type ConsoleAffordance,
  type FieldAffordance,
  type AffordanceGrantPrincipal,
  type FieldAffordancePrincipal,
  type AffordanceSource,
  type AffordanceVerdict,
  OWN_ROW_DELETE_DOORS,
  resolveOwnRowDelete,
  ownsOwnRowDoorRow,
  ownRowDeleteOf,
  deletesOwnRowsOnly,
  ownRowDeleteField,
  type OwnRowDelete,
  type OwnRowDeleteAffordance,
} from './utils/affordanceGrants.js';
// The parent's say in creating a child under it: the child's `create` predicates.
export { evalCreatePredicate, relatedCreateVisible, type CreatePredicateParent } from './utils/relatedCreate.js';
export * from './utils/extract-records.js';
// The non-grid row ceiling (objectui#7210), homed beside the `extractRecords`
// it wraps by objectui#7508's ruling A′. `@object-ui/react` re-exports three of
// these names and keeps only the React footnote, `NonGridRowCeilingNote`.
export * from './utils/non-grid-row-ceiling.js';
// The emptiness FLOOR (objectui#8496, director seat, decision batch #86): the
// weakest common claim about "is this value empty" — `null`, `undefined`, the
// empty string, the empty array — below `plugin-detail`, `plugin-list`,
// `plugin-kanban` and `@object-ui/fields`, each of which used to spell those
// four members privately. Surfaces EXTEND it or DECLINE a member out loud; ⛔
// the floor itself never grows past the four.
export * from './utils/emptiness.js';
export * from './utils/expand-fields.js';
// A list column that shows a field of the related record (`<lookup>.<field>`):
// the one reader of the form, and of what a request asks for because of it.
export * from './utils/related-column.js';
export * from './utils/related-read-fields.js';
// The `enable`-block API denial predicate, read by `@object-ui/react` and
// re-exported by `@object-ui/data-objectstack` (objectstack#25917).
export * from './utils/api-access-denied.js';
export * from './utils/external-write-refusal.js';
// Named, not `export *`: the phrases and the pack key stay in the module for
// its in-package readers.
export { serverFaultMessage } from './utils/server-fault.js';
// The refusal text the producer marked for the end user (`userMessage`),
// re-exported by `@object-ui/react`.
export * from './utils/declared-user-message.js';
// Whether a served audit / activity row arrived without the details its action
// records: the "Details not shown for now" notice the audit surfaces draw.
export * from './utils/audit-details-withheld.js';
// The RETIREMENT gate (objectui#4914, maintainer ruling B). Homed here rather
// than in `@object-ui/fields` because `@object-ui/components` is one of its six
// consumers and `fields` depends on `components` — see the module's docblock
// for why a second copy was not an option. `@object-ui/fields` re-exports every
// name, so its published surface is unchanged.
export * from './utils/retired-field-types.js';
// The computed-by-expression predicate (objectstack#31759): a field carrying an
// `expression` is computed, whatever its type, so no write surface offers it a
// value. Read by the form, grid, detail and import gates.
export * from './utils/expression-computed-field.js';
// A save refused only because a roll-up total moved (objectstack#48347).
export { onlyTotalsMoved, versionPastMovedTotals, writePastMovedTotals, type PastMovedTotals } from './utils/computed-only-change.js';
export * from './utils/unmaterialized-fields.js';
// [#5729] The consumer half of objectstack#10235's ruling: the SERVED
// per-column sortability projection, and the one spelling of its contract
// (`entry exists && sortable: true`). Homed beside the storage-fact set above
// because a consumer that reaches for one must be able to see the other and
// know which one the platform actually served.
// Named, not `export *`: `normalizeObjectSortability` and `OBJECT_SORTABILITY_KEY`
// stay in the module for its in-package readers and off the public entry
// (objectstack#25921: zero consumers).
export {
  FIELD_UNSORTABLE_VIRTUAL_TYPE,
  FIELD_SORTABLE_UNPROVISIONED_ANCHOR,
  type FieldSortability,
  type ObjectSortability,
  attachObjectSortability,
  readObjectSortability,
  isPlatformSortableField,
  filterPlatformSortableSort,
  withHeaderSortPick,
} from './utils/column-sortability.js';
// [objectstack#27504] The served packaged-action activation: which declared
// actions the installation switched off, stamped by the data layer and asked
// by every action gate beside the capability check.
// Named, not `export *`: `ACTION_SWITCHED_OFF_KEY` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  markSwitchedOffActions,
  markSwitchedOffActionsByObject,
  isActionSwitchedOff,
} from './utils/action-activation.js';
// [objectstack#28472] The served delete cascade: the objects a delete of this
// object also deletes, carried by the data layer to the delete confirmation.
// Named, not `export *`: `CASCADE_DELETE_OBJECTS_KEY` stays in the module for
// its in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  attachCascadeDeleteObjects,
  readCascadeDeleteObjects,
} from './utils/cascade-delete-objects.js';
// [objectstack#47369] Its other half: the references a delete clears on records
// that stay, and what a delete confirmation says of them.
export {
  attachClearedReferences,
  readClearedReferences,
  describeDeleteClears,
  type DeleteClears,
} from './utils/cleared-references.js';
// [objectstack#28211] A list view's `kanban.lanes` as the `object-kanban`
// node's `columns`: the one mapping both producers of that node share.
export * from './utils/kanban-declared-lanes.js';
// Named, not `export *`: the module's `reset*` helper is test-only and stays off
// the public barrel (objectui#13453); in-repo tests import it from the module.
// `CANONICAL_COLUMN_IDENTITY_KEY`, `LEGACY_COLUMN_IDENTITY_KEYS`,
// `normalizeColumnIdentities` and `CANONICAL_COLUMN_LABEL_KEY` stay in the
// module for its in-package readers and off the public entry
// (objectstack#25921: zero consumers).
export {
  TABLE_ADAPTER_COLUMN_KEY,
  columnIdentity,
  hasConflictingColumnIdentity,
  normalizeColumnIdentity,
  TABLE_ADAPTER_HEADER_KEY,
  columnHeader,
} from './utils/column-identity.js';
// Named, not `export *`: `compareCellValues` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  getSortValue,
  compareSortValues,
  type SortValue,
  type SortValueOptions,
  type OptionRanks,
  compareByOptionOrder,
  optionRanksOf,
  singleChoiceOptions,
} from './utils/sort-values.js';
// Named, not `export *`: the module's `reset*` helper is test-only and stays off
// the public barrel (objectui#13453); in-repo tests import it from the module.
export {
  type QuerySortEntry,
  type NormalizedSortEntry,
  normalizeSortEntries,
  convertSortToQueryParams,
} from './utils/sort-query.js';
export * from './utils/line-order.js';
export * from './utils/resolve-view-id.js';
// The list view `gantt` block's flat spelling, one copy below both lowerings
// (`plugin-list`'s `ListView`, `plugin-view`'s `ObjectView`), objectui#13458.
export * from './utils/gantt-config-spelling.js';
export * from './evaluator/index.js';
export * from './actions/index.js';
export * from './query/index.js';
export * from './adapters/index.js';
export * from './theme/index.js';
export * from './data-scope/index.js';
// Named, not `export *`: `isErrorCode`, `formatErrorMessage` stay in the module
// for its in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  isObjectUIError,
  createError,
  type ErrorCodeEntry,
  ERROR_CODES,
  ObjectUIError,
  SchemaError,
  RegistryError,
  ExpressionError,
  PluginError,
  FieldValidationError,
} from './errors/index.js';
// Named, not `export *`: `isDebugEnabled` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  parseDebugFlags,
  debugLog,
  debugTime,
  debugTimeEnd,
  type DebugCategory,
  type DebugFlags,
} from './utils/debug.js';
export * from './utils/debug-collector.js';
// Named, not `export *`: `deepFreeze` stays in the module for
// `defineSystemView` and off the public entry (objectstack#25921: zero
// consumers).
export {
  SYSTEM_VIEW_MARKER,
  defineSystemView,
  isSystemView,
  cloneAsOverride,
  type DeepReadonly,
  type DeepMutable,
  type SystemView,
} from './utils/freeze-schema.js';
// The shared key/value-bag check (objectui#13458); locals switch to it when touched.
export * from './utils/is-plain-object.js';
// `protocols/` retired whole in objectui#13453. Its three remaining bridges —
// `DndProtocol`, `KeyboardProtocol`, `SharingProtocol` — re-homed vocabulary
// the spec had already deleted, and had zero importers in this repo, the same
// disposition `NotificationProtocol` and `ResponsiveProtocol` got before them.
export * from './styling/scoped-styles.js';
export * from './runtime/capabilities.js';

/**
 * @deprecated Import `composeStacks` from `@objectstack/spec` instead.
 *
 * This re-export is kept only for backward compatibility and will be removed
 * in the next major version of `@object-ui/core`.
 */
export { composeStacks } from '@objectstack/spec';
export * from './utils/drill-down.js';
export * from './utils/date-macros.js';
// Session-scoped filter placeholders ({current_user_id} / {current_org_id}),
// the record-scoped `{record_id}` (objectui#7297),
// plus `resolveFilterPlaceholders`, the single entry point every surface
// should call so no vocabulary is silently skipped (objectstack-ai/objectstack#3574).
// Named, not `export *`: `ContextTokenName` stays in the module for its
// in-package readers and off the public entry (objectstack#25921: zero
// consumers).
export {
  CONTEXT_TOKENS,
  resolveContextTokens,
  resolveFilterPlaceholders,
  type FilterTokenScope,
} from './utils/filter-tokens.js';
// Named, not `export *`: the module's `reset*` helper is test-only and stays off
// the public barrel (objectui#13453); in-repo tests import it from the module.
export {
  DATE_RANGE_FILTER_NAME,
  type DashboardFilterDef,
  type DateRangeValue,
  DATE_RANGE_PRESETS,
  resolveDashboardFilterDefs,
  dashboardFilterVariableDefs,
  buildFilterCondition,
  buildWidgetScopedFilter,
  boundMemberFilterNames,
  dashboardFiltersNotApplied,
  type DashboardFilterJsonColumnOperators,
} from './utils/dashboard-filters.js';
export * from './utils/merge-filters.js';
export * from './utils/compare-to.js';
// Named, not `export *`: `isBuiltinAggregate`, `resolveMeasureLabel`,
// `resolveRelationshipTarget`, `resolveDimensionFieldOptions`,
// `INTEGER_AGGREGATES` stay in the module for its in-package readers and off
// the public entry (objectstack#25921: zero consumers).
export {
  isIntegerAggregate,
  chartBucketId,
  chartRowBucketId,
  buildChartSeries,
  relabelDimensions,
  findChartSeriesRow,
  buildOptionColorMap,
  buildCategoryOrder,
  buildCategoryRank,
  localizeFieldOptions,
  buildDimensionLabelMap,
  resolveDimensionFieldMeta,
  dimensionOptionTranslator,
  deriveDimensionLabelMaps,
  loadDimensionFieldMeta,
  type ChartResultField,
  type BuiltinAggregateCarrier,
  type ChartMeasureField,
  type ChartSeriesBinding,
  type ChartSeriesResult,
  BUILTIN_AGGREGATES,
  type BuiltinAggregate,
  type BuiltinAggregateLabels,
  NULL_CATEGORY_LABEL,
  CHART_BUCKET_ID_KEY,
  type ChartSeriesOptions,
  type ChartDrillLookupOptions,
  type ChartSegmentClickEvent,
  type OptionLabelTranslator,
  type DimensionFieldMeta,
  type FieldOptionLabelResolver,
  type DimensionRelabelTarget,
} from './utils/chart-series.js';
// "Which result column carries the measure?" — one answer for the row
// projection and the series binding alike, delegated to the spec's own
// derivation so the two cannot drift (objectui#8266).
export * from './utils/chart-measure-key.js';
// "Which result column carries the CATEGORY?" — the same move on the other
// axis, delegated to the contract's own published derivation so a relay cannot
// floor the x-axis binding on a literal the aggregate contradicts
// (objectui#8269).
export * from './utils/chart-category-key.js';
// "Which CALL does an object-bound aggregate make when its `groupBy` is the
// structured date-bucketing node?" — the same move on the REQUEST rather than
// on a result column, so the chart and the metric cannot post two different
// wires for one authored shape (objectui#8613).
export * from './utils/object-aggregate-query.js';
// The AUTHORED half of a dataset-bound chart (objectui#4229's data/presentation
// split), shared by the dashboard widget and the report's embedded chart so the
// same spec keys are lowered identically on both (objectui#4877).
export * from './utils/chart-presentation.js';
// The ONE number-display formatter (objectui#4033) — grouping policy, display
// locale and the percent convention. It lived in `@object-ui/i18n` until
// objectui#4576; it is pure, and living above `core` was what kept
// `dataset-format` below from reaching it (so the two drifted). `@object-ui/i18n`
// re-exports these names unchanged, so both import paths name the same symbol.
export * from './utils/number-display.js';
// The ONE date-display path (objectui#7178) — the same story one type over.
// It lived in `@object-ui/fields`' React barrel, which `dataset-format`
// below could not import, so a date-valued measure rendered its raw ISO
// string. `@object-ui/fields` re-exports these names unchanged.
export * from './utils/date-display.js';
// The display face of a `YYYY-MM` month bucket key (`Oct 2025`) — read by the
// chart axis, which keeps the key itself as the bucket's identity.
export * from './utils/date-bucket-label.js';
// The native date/time control adapters (objectui#3127), moved down from
// `@object-ui/fields` so `@object-ui/components`' data table can share them
// instead of keeping private copies (objectui#10625). `@object-ui/fields`
// re-exports these names unchanged.
export * from './utils/native-date-value.js';
export * from './utils/dataset-format.js';
// Optional decimals of a numeral pattern (`0,0.[00]`), shared with the chart axis.
export * from './utils/pattern-decimals.js';
// Pivot lookup-key encoders, shared by every cross-tab renderer so the
// dashboard widget and the report renderer key their buckets identically
// (objectstack#5473 / objectstack#5665).
export * from './utils/dataset-pivot.js';
// A relationship path in a dataset drill's filter, written as the nested-relation
// form the record list serves: one rewrite for the dashboard and report drills.
export * from './utils/nest-filter-paths.js';
// The records below a chosen record of a tree, for a filter that covers a group
// together with the groups below it.
export * from './utils/treeDescendants.js';
// The package a served item belongs to (ADR-0150 D5), for the readers that
// send it as `?package=` on a by-name read.
export * from './utils/served-package.js';
export * from './utils/record-title.js';
// The served-object-label rule (objectstack#30311, objectstack#30390): a label
// the server served is drawn as given, and the client bundle is asked only
// when none is served. Homed here by objectstack#30486 so `plugin-detail`'s
// related list and reference rail read the same rule as app-shell's surfaces.
export {
  metadataText,
  servedObjectLabel,
  servedObjectPluralLabel,
  type ObjectLabelLookup,
  type ObjectPluralLabelLookup,
} from './utils/served-object-label.js';
// The one `colorField` ladder every record view shares (objectui#7243) — the
// gantt, calendar and timeline all resolve an authored option colour here
// instead of each guessing at the raw stored value.
// Named, not `export *`: `isColorLiteral`, `buildFieldColorMap`,
// `FieldColorOption` stay in the module for its in-package readers and off the
// public entry (objectstack#25921: zero consumers).
export {
  createFieldColorResolver,
  type FieldColorDefinition,
} from './utils/record-color.js';
export * from './utils/export-filename.js';
export * from './utils/export-count.js';
// The one shape of a CSV file the Console builds in the browser: a leading
// UTF-8 byte-order mark, so Excel opens non-ASCII text readably.
export * from './utils/csv-blob.js';
// Named, not `export *`: the module's `reset*` helper is test-only and stays off
// the public barrel (objectui#13453); in-repo tests import it from the module.
export {
  normalizeFieldReferenceKeys,
  normalizeSchemaReferenceKeys,
} from './utils/reference-keys.js';
// objectstack#44083 — whether the company of a record is shown, decided once.
export {
  applyOwningCompanyOffer,
  filterValueScopeOf,
  offersOwningCompany,
  owningCompanyLabelOf,
  owningCompanyNameOf,
  setSeveralCompanies,
  subscribeSeveralCompanies,
  withoutOfferedCompany,
} from './utils/owning-company-offer.js';
// Binds a fetched record into an expression scope the way the SERVER binds it
// (a relation is its foreign key, never the expanded record) — see
// `toPredicateRecord` for why an unnormalized one gives the same predicate
// different verdicts on different surfaces.
export * from './utils/predicate-record.js';
// The field-read rule for ONE record (objectui#10594, ruling A): the row as the
// viewer may read it, which every surface that builds a display value from a
// whole row calls. It replaced module-private copies in `@object-ui/fields`,
// `@object-ui/react`, `@object-ui/app-shell` and `@object-ui/plugin-detail`.
export * from './utils/without-denied-fields.js';
// The parent-relationship condition a detail-page related list is scoped by.
// One implementation, imported by BOTH the row query and the tab-badge count
// probe — objectui#8882 is what two of them cost.
export * from './utils/parent-scope.js';
// What the other `record:details` blocks of a page draw, for `{ group: '*' }` (objectstack#45872).
export { withRestOfPage } from './utils/rest-of-page.js';
export type { RestOfPage } from './utils/rest-of-page.js';
// The other half of a view's field appetite: the fields its PREDICATES read,
// which the column-derived `$select` never asked the server for.
export * from './utils/predicate-fields.js';
export * from './utils/served-fields.js';
// Which unit a quantity is in and what it displays as (ADR-0158): the ONE
// resolution every quantity face shares.
export * from './utils/unit-display.js';
export * from './utils/withheld-fields.js';
// The THIRD source of a view's field appetite: the fields it GROUPS BY. The
// spec's `grouping` block is a sibling of `columns`, not a subset, so a grid
// may group by a field it never shows (objectui#7179).
export * from './utils/grouping-fields.js';
export * from './utils/grouping-level-text.js';
export * from './utils/normalize-list-view.js';
// The ONE record-source ladder, both halves. `resolveRecordSourceConfig`
// (`ce2aaefe1`) is the PRODUCER — the ruled `data` / `staticData` /
// `objectName` ladder, hand-copied into five view plugins with no gate holding
// them together. `resolveRecordSourceObjectName` (`b041b9c0c`) is the READER
// over its output: six view plugins each spelled "the object this block is
// bound to — the resolved data config's object when it names one, else
// `objectName`" locally, and had drifted. Both are deliberately SEPARATE from
// the `normalizeListViewSchema` gap-fill above: that one answers how
// `objectName` gets POPULATED when absent (#7477 ruling B), these answer which
// object a block RESOLVES (the three-rung ladder `77cb489b4` declared). Merging them
// would override one standing ruling or the other.
// A THIRD reading ships beside them since objectui#9571:
// `recordSourceDataArmForType` answers which `data` arm a registered block TYPE
// declares, for the one consumer that cannot be handed the arm as a parameter —
// `SchemaRenderer`, which is generic over every type and holds only
// `schema.type`. Read its docblock before adding a row; it transports the call
// sites' own literals rather than re-deriving them.
export * from './utils/record-source.js';
// The single home for the VALUE fallback prettifier (a stored value becomes a
// display string when nothing resolves it). `@object-ui/fields` and
// `@object-ui/plugin-charts` each carried a byte-identical private copy;
// both now re-export this one (objectui#5444). Its docstring also records why
// it stays distinct from `humanizeFieldKey`, the KEY fallback.
export * from './utils/humanize-label.js';
