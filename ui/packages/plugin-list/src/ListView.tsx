/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn, Button, Input, Popover, PopoverContent, PopoverTrigger, NavigationOverlay, RefreshIndicator, DataErrorState, resolveIcon, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, toast, GridFieldAuthoringProvider, useGridFieldAuthoring, useIsViewportBelow } from '@object-ui/components';
import type { SortItem } from '@object-ui/components';
import { ListLoadingState, useListFirstLoad } from './ListLoadingState';
import { ListRefreshFailedNotice } from './ListRefreshFailedNotice';
import { failureKeepsRows, hasShownRows, heldListAsk, heldListReadsOf, holdRows, sameRows, takeHeldRows } from './heldListRows';
import { settleQuietRead } from './quietReread';
import { Search, X, EyeOff, Group, Paintbrush, Download, Rows4, Rows3, Rows2, Lock, Printer, Plus, Trash2, CheckSquare, AlertTriangle, ShieldAlert, RotateCw, Loader2, Info, Inbox } from 'lucide-react';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { VALUELESS_FILTER_BUILDER_OPERATORS, isFilterValueComplete, isCurrencyCompanion } from '@object-ui/components';
import { ViewSwitcherDropdown } from './ViewSwitcher';
import { ListEmptyState, hasDeclaredFilter, filterNamesCurrentUser } from './ListEmptyState';
import { ListViewCompactHeader, ListViewCompactRows, ListViewCappedRows, CAPPED_LIST_DEFAULT_LIMIT } from './ListViewCompact';
import {
  ViewSettingsPopover,
  ViewSettingsContent,
  groupFieldOptions,
  isGroupableField,
  type ViewSettingsField,
  type ViewSettingsFieldCreation,
  type ViewSettingsKanban,
  type ViewSettingsKanbanSummaryFields,
  PHONE_TOUCH_TARGET,
  useBelowSm,
} from './components/ViewSettingsPopover';
import { FieldEditPopover, type ListFieldEditing } from './components/FieldEditPopover';
import { ExportGrantNotice, isExportGrantMissing, type ExportGrantLink } from './exportGrant';
import type { RelatedFieldGroup } from './conditions/FieldList';
import {
  ListPhonePanelsContext,
  PhoneFilterSheet,
  PhoneListToolbar,
  PhonePanelSheet,
  PhoneSortSheet,
  PHONE_CHIP,
  PHONE_CHIP_ACTIVE,
  type ListPhonePanels,
} from './phone/PhoneListPanels';
import { lowerMultiValueMembership, multiValueFieldNames } from './multiValueMembership';
import { ClosedUserFilters, UserFilters, countedFilterFields, defaultUserFilterConditions, type ListUserFiltersHandle } from './UserFilters';
import { useUserFilterCounts } from './userFilterCounts';
import {
  ConditionChipRow,
  SortPanel,
  advancedFilterFields,
  filterPanelOffers,
  useRelatedConditions,
  withRelatedConditionFields,
  type RelatedConditionScope,
  type RelatedConditionSource,
} from './conditions/ListConditionControls';
import { AdvancedFilterBuilder, UnreadCondition, withClosedConditionFields } from './conditions/closedConditions';
import { AllGroupLevels, AllSortLevels, clearedGrouping, clearsGrouping, closedLevelFields, closedLevelOf } from './conditions/closedLevels';
import { isMissingFromServedDefinition, type ServedDefinition } from './servedDefinition';
import { fieldNamesOf } from './conditions/conditionModel';
import { useFocusAfterRemoval } from './conditions/useFocusAfterRemoval';
import {
  TOOLBAR_ROW,
  TOOLBAR_ROW_LEADING_PHONE,
  TOOLBAR_LEFT_GROUP,
  TOOLBAR_LEFT_GROUP_LEADING,
  TOOLBAR_LEADING,
  TOOLBAR_USER_FILTERS,
  TOOLBAR_USER_FILTERS_LEADING_PHONE,
  TOOLBAR_CLUSTER,
  TOOLBAR_CLUSTER_LEADING_PHONE,
} from './listToolbarRow';
import {
  calendarWindowCovers,
  calendarWindowFilter,
  calendarWindowFor,
  fetchCalendarWindow,
  initialCalendarWindow,
  type CalendarVisibleRange,
  type CalendarWindow,
} from './calendarWindow';
import { useListEffectiveFilterReport, type ListEffectiveFilter } from './listEffectiveFilter';
import { SchemaRenderer, useNavigationOverlay, classifyLoadError, answeredLoadFailure, isPermissionError, usePredicateScope, useDataInvalidation, useRereadAsked, createOpenRowEdits, OpenRowEditsContext, notifyDataChanged, useFilterScope, useResolvedFilter, NonGridRowCeilingNote, OwnWritesContext, createOwnWrites, useSettledSchema } from '@object-ui/react';
import type { LoadErrorKind, AnsweredLoadFailure } from '@object-ui/react';
import { useDensityMode, resolveInlineAriaProps } from '@object-ui/react';
import type { DataTableSchema, DependsOnInput, HeldListAsk, ListViewExportOptions, ListViewSchema, ObjectMapConfig, QueryParams } from '@object-ui/types';
import { AUDIT_FIELD_NAMES, detectStatusField, isSystemManagedField } from '@object-ui/types';
import { usePullToRefresh } from '@object-ui/mobile';
import { bulkConfirmSumFields, type ListViewVisualization, resolveConditionalFormatting, buildExpandFields, carriesRelatedFields, definitionsInHand, relatedReadFields, buildExportFileName, resolveAffordance, ownRowDeleteOf, ownRowDeleteField, type AffordanceVerdict, isObjectExportOffered, type SchemaLike, partitionRowsByPredicate, normalizeListViewSchema, isListViewVisualization, rowHeightToDensityMode, mergeFilterNodes, toFilterNode, toFilterNodeSafely, FilterOperatorError, columnIdentity, columnRequestField, columnRequestFields, columnExportFields, columnsLeftOutText, relatedColumnRefused, EXPORT_NOTICE_MS, exportedFewerText, exportRowLimit, exportTooLarge, collectPredicateFieldRefs, collectGroupingFieldRefs, listViewPredicates, PLATFORM_RECORD_COLUMNS, EXPANDABLE_FIELD_TYPES, UNMATERIALIZED_FIELD_TYPES, readObjectSortability, isPlatformSortableField, isApiAccessDeniedError, isOptionWithdrawn, leadWithNameField, filterPlatformSortableSort, applyNonGridRowCeiling, type NonGridCeilingResult, resolveNameField, declaredNameField, resolveDependsOnFields, GANTT_CONFIG_SPELLING, kanbanDeclaredLanes, csvBlob, readWithheldFieldNames, refersToWithheldField, omitFilterFieldsNamed, lowerRelatedConditions, omitRelatedConditions, parseRelatedColumn, relatedConditionPaths, viewBindingFieldRefs, withHeaderSortPick, shownQuantityUnitReads, fieldLockPredicates, type FieldHandLockDef } from '@object-ui/core';
import { useObjectLabel, useSafeFieldLabel, createSafeTranslation, useDisplayLocale, pickLocalized, recordCurrencyField, recordCurrencyReadField } from '@object-ui/i18n';
// Two resolvers, two vocabularies — the repo spells the distinction into the
// NAMES (objectui#4167). `resolveInlineI18nLabel` is the spec's own
// `resolveI18nLabel`: it resolves the INLINE per-locale map
// (`{ en: …, 'zh-CN': … }`) that `@objectstack/spec` 17.0.0-rc.6 folded into
// `I18nLabel`, which is what the nested `aria` bag carries. It does NOT accept
// objectui's keyed `{ key, defaultValue, params }` ref — that vocabulary lives
// on the FLAT `schema.ariaLabel` and is resolved by `SchemaRenderer` instead
// (objectui#5134).
import type { ColumnSummary, GroupingConfig } from '@objectstack/spec/ui';
import {
  BOOLEAN_VALUE_TYPES,
  canonicalAstOperator,
  isAggregateCompatibleWithFieldType,
  isVirtualSearchField,
  LIST_VIEW_DEFAULT_PAGE_SIZE,
  normalizeFilterOperator,
  platformProvisionsStorage,
  referenceTargetOf,
  resolveI18nLabel as resolveInlineI18nLabel,
  resolveInjectedSystemColumns,
  resolveSearchFieldResolution,
  SystemFieldName,
  type SearchFieldMeta,
} from '@objectstack/spec/browser-safe';
import { usePermissions } from '@object-ui/permissions';
import { keepWithheldEntries } from './withheldEntries';
import { ReferenceReads, countryChoices, isCountryCodeField } from '@object-ui/fields';
import { RecordDetailPanel } from '@object-ui/plugin-detail';
import { resolveBulkActions, selectionBarActions, useBulkActionItems, readListScrollState, useRelatedColumns, useRelatedFieldChoices, type ObjectGridComponentProps, type RelatedColumnFace } from '@object-ui/plugin-grid';
import { useGroupedGridLoad, type GroupedGridHostedFetch } from './groupedGridLoad';

/**
 * The `case 'map'` branch below builds an `object-map` schema by flattening
 * the view's `map` block's CONTENTS to the top level — one entry per key
 * `ObjectMapConfigSchema` declares, written under the name the FLAT form uses
 * for that key. Whitelisted rather than a whole-bag spread: `style` is ALSO
 * `BaseSchema.style` (inline CSS, legal on every node), and spreading the raw
 * `map` block collapsed the two namespaces onto one key (objectui#5177). That
 * reason is unchanged, and so is its consequence: a key the declaration does
 * NOT carry never reaches the product.
 *
 * `style` IS delivered (objectui#9950) — under its flat spelling `mapStyle`,
 * NOT by widening the whitelist to let `style` through unrenamed.
 * `getMapConfig` in `ObjectMap.tsx` reads `schema.mapStyle || schema.map?.style`
 * and deliberately does NOT read a top-level `style`, because that key is the
 * base face's inline CSS (objectui#5017). `mapStyle` is itself a declared
 * member of `ObjectMapSchema`, so the flat product stays inside the declaration
 * at both ends. Before this, a view authoring `map: { style: '<url>' }` parsed
 * green, was dropped here, and the map painted the PUBLIC DEMO TILES.
 *
 * HAND-LISTED, not derived at runtime — deliberately, and only here (`plugin-
 * map`'s own `FLAT_MAP_CONFIG_KEYS` in `ObjectMap.tsx` DOES derive from
 * `ObjectMapConfigSchema.shape`, and should stay that way): this file is
 * reachable from `examples/console-starter`'s own `src/`, so it is part of the
 * import graph `vite-alias-closure.test.ts` walks. That walker resolves a bare
 * `@object-ui/*` specifier with plain `index.<ext>` conventions and cannot find
 * `@object-ui/types/zod`'s actual barrel file (`zod/index.zod.ts` — a
 * non-standard name) — a REAL runtime import of it here reproducibly fails
 * that gate (measured on objectui#5177's first PR, PR #5231, CI run
 * 32160288416), even though Vite's own alias table already resolves the
 * specifier correctly (`examples/console-starter/vite.config.ts` has carried
 * an explicit `@object-ui/types/zod` entry since PR #5156). `ObjectMap.tsx`
 * gets away with the runtime import only because nothing in
 * console-starter's graph reaches `@object-ui/plugin-map` today.
 *
 * Anti-drift is TWO mechanisms, neither of them this comment:
 * - the type below is TOTAL — a `Record` over EVERY `keyof ObjectMapConfig`,
 *   not a list of some of them — so a key added to the declaration fails
 *   `tsc` here until it is given a flat spelling. A key can no longer be
 *   left out by simply not being written down, which is how `style` was.
 * - `ListView.mapFlatten.test.tsx` pins this object's key set against
 *   `ObjectMapConfigSchema.shape` — imported only from that TEST file, which
 *   the alias-closure walker explicitly excludes from traversal — and asserts
 *   the RELATION (every declared key is delivered under its flat spelling).
 *   The pre-#9950 pin could not see the omission because it compared the hand
 *   list against `shape` MINUS `style`: the set it measured against was
 *   narrowed by the same subtraction the defect was made of, so it stayed
 *   green while an authored style was being discarded.
 */
export const FLAT_MAP_CONFIG_SPELLING = {
  latitudeField: 'latitudeField',
  longitudeField: 'longitudeField',
  locationField: 'locationField',
  titleField: 'titleField',
  descriptionField: 'descriptionField',
  zoom: 'zoom',
  center: 'center',
  // The one key whose flat spelling differs from its declared name — see the
  // objectui#9950 paragraph above for why it is `mapStyle` and not `style`.
  style: 'mapStyle',
} as const satisfies Record<keyof ObjectMapConfig, string>;

/**
 * Copy the declared keys an author actually wrote onto the flat product,
 * each under its flat spelling — the map's keys by default, the gantt's when
 * that branch passes `GANTT_CONFIG_SPELLING` (`@object-ui/core`, one copy
 * shared with `plugin-view`'s `ObjectView`, objectui#13458).
 *
 * Values travel AS WRITTEN: this is transport, not a second validation of the
 * declared block — that reading belongs to `getMapConfig` in `ObjectMap.tsx`
 * and stays there (objectui#5018). Discarding an ill-typed value here would
 * reintroduce exactly the silent drop objectui#9950 closed.
 */
function pickFlatMapConfig(
  mapConfig: unknown,
  spelling: Readonly<Record<string, string>> = FLAT_MAP_CONFIG_SPELLING,
): Record<string, unknown> {
  if (!mapConfig || typeof mapConfig !== 'object') return {};
  const source = mapConfig as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(spelling)
      .filter(([declared]) => declared in source)
      .map(([declared, flat]) => [flat, source[declared]]),
  );
}

/**
 * The effective map configuration for a list view: the spec's VIEW-LEVEL `map`
 * block, through the flat whitelist.
 *
 * `map` is `ListMapConfigSchema` (objectstack#9340, consumable here since the
 * `@objectstack/spec` 17.1.0 pin) — a strict, seven-key block that flows into
 * this package's own `ListViewSchema` by reference (it is not in
 * `LIST_VIEW_LOCAL_OVERRIDES`, so `specFieldsExcept` imports it). It was
 * authorable and validated but never read: `case 'map'` forwarded only the
 * legacy `options.map` bag, so declaring it changed nothing at runtime
 * (objectui#5042).
 *
 * ONE SOURCE (#25923). This merged the block OVER the legacy `options.map` bag,
 * per key, until the spec retired the bag: the list overlay refuses `options`,
 * and a stored bag is folded onto the top-level block (per key, the block
 * winning — this function's old precedence) by the spec's ADR-0087 D2
 * conversion `list-view-options-bag-folded` before a row is served. So the
 * block is all there is to read, here and in every sibling visualization.
 *
 * The block goes through the whitelist, so it cannot reintroduce the `style`
 * namespace collision that objectui#5177 closed.
 *
 * NOT a second validation of the seven keys — that reading belongs to
 * `getMapConfig` in `ObjectMap.tsx` and stays there (objectui#5018). This is
 * the whitelist-flatten that already existed, applied to one more source.
 */
function resolveListMapConfig(schema: { map?: unknown }): Record<string, unknown> {
  return pickFlatMapConfig(schema.map);
}

/**
 * objectstack#34989 — the blocks whose field bindings the drawn kind reads,
 * each through the resolver its render branch uses: the timeline's dates fall
 * back to the calendar block (`resolveTimelineDateBinding`), the map reads its
 * flattened block. Empty for the grid, whose fields are its columns.
 */
function activeViewBindingBlocks(view: ListViewVisualization, schema: any): unknown[] {
  // No `switch` here: source-text pins locate the render switch's branches by
  // their first `case '<view>':` label in this file.
  if (view === 'timeline') return [schema.timeline, resolveTimelineDateBinding(schema)];
  if (view === 'map') return [resolveListMapConfig(schema)];
  if (view === 'kanban') return [schema.kanban];
  if (view === 'calendar') return [schema.calendar];
  if (view === 'gallery') return [schema.gallery];
  if (view === 'gantt') return [schema.gantt];
  return [];
}

/**
 * What a list view's `chart` block binds to — resolved ONCE, for both readers.
 *
 * `case 'chart'` below routes on `shape` and reads the fields; the capability
 * gate in `availableViews` reads `resolves`. One function, because the gate's
 * question ("is this chart offerable?") is the render branch's own question
 * ("can I bind this block?") and a second copy of it drifts (objectui#7544;
 * the same class of drift objectui#7495 tracks elsewhere).
 *
 * The gate had NO chart check at all before #7544: `chart` entered `resolvable`
 * only via the "always allow switching back to the schema viewType" leg, so a
 * `grid` view declaring a complete block and whitelisting `['grid', 'chart']`
 * had its own `appearance.allowedVisualizations` filtered to nothing and fell
 * back to `['grid']` (ADR-0047, whitelist ∩ resolvable). Same shape and same
 * fix as `map`'s (objectui#5042, `resolveListMapConfig` above).
 *
 * ONE SOURCE (#25923): the view-level `chart` block. It used to replace the
 * legacy `options.chart` bag WHOLESALE (`||`); the spec retired the bag, and its
 * D2 fold keeps that precedence for a stored row (a bag beside a block is
 * dropped, a bag alone becomes the block). The gate and the render branch read
 * the same block, so the two can never judge different configs.
 *
 * `resolves` is the "renders from names the AUTHOR wrote" question: an ADR-0021
 * (objectstack-ai/objectstack#1890) `dataset` with at least one measure in
 * `values`. The dimensions are what it plots BY, and a block may legitimately
 * declare none (a single aggregate), so they are not required here.
 *
 * ⛔ THERE IS NO SECOND SHAPE (objectui#6152 round 15). The pre-ADR-0021 inline
 * axes (`xAxisField` / `categoryField`, `yAxisFields` / `valueField`,
 * `aggregation`) were the legacy leg of this resolver, read in both nestings;
 * every door refuses them by name (the spec's `ListChartConfigSchema` is a
 * strict object of `chartType` / `dataset` / `dimensions` / `values`), so the leg and its `'name'` / `'value'`
 * floors retired with the render path they fed. A block that names no
 * `dataset` is `'unbound'`: the gate never offers a switch into it, and a view
 * whose `viewType` forces it reaches `case 'chart'`'s unbound node, which
 * `ObjectChart` refuses on screen (objectui#8168) instead of plotting a binding
 * nobody wrote.
 */
interface ListChartBinding {
  /** The view-level `chart` block. */
  config: Record<string, any>;
  /** `'dataset'` when the block names an ADR-0021 `dataset`, else `'unbound'`. */
  shape: 'dataset' | 'unbound';
  /** Whether the block declares everything its shape needs to plot authored names. */
  resolves: boolean;
  /** ADR-0021 semantic dataset, as authored. */
  dataset?: any;
  dimensions: string[];
  values: string[];
}

function resolveListChartBinding(schema: { chart?: unknown }): ListChartBinding {
  const config: Record<string, any> = (schema.chart || {}) as Record<string, any>;

  if (config.dataset) {
    const dimensions: string[] = Array.isArray(config.dimensions) ? config.dimensions : [];
    const values: string[] = Array.isArray(config.values) ? config.values : [];
    return { config, shape: 'dataset', resolves: values.length > 0, dataset: config.dataset, dimensions, values };
  }

  return { config, shape: 'unbound', resolves: false, dimensions: [], values: [] };
}

/**
 * The list view's props.
 *
 * ## Why there is no `[key: string]: any` here (objectui#4528)
 *
 * There used to be one, and it erased this entire interface. A string index
 * signature puts `string` into `keyof Props`, so `'ref' extends keyof Props` is
 * always true and React's `PropsWithoutRef` takes its `Omit` branch — and
 * `Omit` over a type carrying a string index signature keeps ONLY the index
 * signature. Every declared property below was dropped from the resolved type.
 * Measured on the pre-fix source:
 * `keyof React.ComponentProps< typeof ListView >` was `string | number`, and
 * `React.ComponentProps< typeof ListView >['onRowClick']` was `any`, while this
 * interface went on declaring `(record: Record< string, unknown >) => void`.
 *
 * The same trap, in `packages/components`, is objectui#4422 / PR #4438; this is
 * the sweep of the two packages that issue left unswept.
 *
 * ## The props that were only ever reachable through it
 *
 * `ListView` reads several props it never declared, because the index signature
 * was answering for them — `dataSource`, `onAddRecord`, `onBulkAction`,
 * `onPageSizeChange` are read directly, and `onEdit` / `onDelete` /
 * `onBulkDelete` ride the `{...props}` forward into the active view component
 * (`ObjectGrid` declares all three). They are declared by name below, at the
 * type each one actually lands on, rather than left to an index signature that
 * types them `any` and erases everything around them.
 */
/**
 * One group of the rows a grouped grid or a board shows, as `onRowsChange`
 * reports it (objectstack#28461): the group's key (a board's lane id), its
 * heading as the list reads it, and its rows in display order.
 */
export interface ListViewRowGroup {
  key: string;
  label: string;
  rows: ReadonlyArray<Record<string, unknown>>;
}

/**
 * A part of a list that can differ from its view (objectstack#28950): what a
 * host's 「personalized」 marker names. See `onPersonalizationChange`.
 */
export type ListPersonalizationPart =
  | 'sort'
  | 'filters'
  | 'search'
  | 'grouping'
  | 'columns'
  | 'hiddenFields'
  | 'density'
  | 'layout'
  | 'rowColor'
  | 'inlineEdit';

/** What a list needs to offer creating a field ({@link ListViewProps.fieldCreation}). */
export interface ListFieldCreation extends ViewSettingsFieldCreation {
  atTableEnd?: boolean;
  columnMarks?: Readonly<Record<string, React.ReactNode>>;
  /** The name of a column whose field is renamed and not saved yet, by field. */
  columnLabels?: Readonly<Record<string, string>>;
}

export interface ListViewProps {
  schema: ListViewSchema;
  className?: string;
  /**
   * Data-source adapter. Read directly (`dataSource.find`,
   * `dataSource.getObjectSchema`, `dataSource.onMutation`) and forwarded to the
   * active view component. Typed `any` deliberately: that is what it resolved
   * to before objectui#4528, so declaring it changes what is DECLARED without
   * changing what any call site is held to. Narrowing it to a real adapter type
   * is a separate change with its own consumer sweep.
   */
  dataSource?: any;
  onViewChange?: (view: ListViewVisualization) => void;
  /**
   * Fires with the advanced-filter group the toolbar's `FilterBuilder` emitted.
   *
   * `FilterBuilderRowGroup` because that is what the one call site actually passes: the
   * builder's own `onChange` value, handed straight through beside
   * `setCurrentFilters` — itself `React.useState<FilterBuilderRowGroup>`. Deliberately NOT
   * the filter AST `normalizeFilters` / `buildEffectiveFilter` speak: those run
   * later, on the query-building path, and nothing they produce reaches this
   * callback. A host receives the BUILDER's group verbatim, which is what lets
   * it round-trip back in through `initialFilters`.
   */
  onFilterChange?: (filters: FilterBuilderRowGroup) => void;
  /**
   * Fires with the view's sort after a builder edit, a header click or a
   * "reset to the view's default".
   *
   * `SortItem[]` because every emit crosses exactly one boundary —
   * `emitSortChange` — and both of its legs carry that element type: the array
   * passed in, and `filterPlatformSortableSort`'s return, which is generic in
   * the element (readonly T[] in, T[] out) and so preserves whatever it is
   * given. Normalized-vs-raw therefore does not move the TYPE here; it only
   * decides whether platform-unsortable entries are still present (#6455).
   * Under a served projection they never are: the emit drops them, as every
   * request this list sends already does (objectstack#30024).
   */
  onSortChange?: (sort: SortItem[]) => void;
  /**
   * Fires with the grouping after a user edit in either grouping editor: the
   * toolbar's Group panel (a level added, changed or removed, or Clear) and the
   * compact toolbar's settings popover. `undefined` when the grouping is
   * cleared.
   *
   * The value is the spec's `GroupingConfig`, the shape `schema.grouping`
   * takes, so a host hands it back through `schema.grouping` unchanged
   * (objectui#11860). Not fired when the list re-reads a changed
   * `schema.grouping` or `groupBy`: that value came from the host.
   */
  onGroupingChange?: (grouping: GroupingConfig | undefined) => void;
  onSearchChange?: (search: string) => void;
  /** Called when the user toggles fields via the Hide Fields popover. */
  onHiddenFieldsChange?: (hidden: string[]) => void;
  /**
   * objectstack#30077 — the names among `schema.columns` that the READER added
   * to their own list (`onAddedFieldsChange`), not the view. The host appends
   * them to the columns it hands in `schema`; this prop is its split of that
   * one value into its two sources, so unticking an added column takes it off
   * the list again instead of hiding it. A HOST prop, never a schema key.
   * Read by content, never by identity.
   */
  addedFields?: ReadonlyArray<string>;
  /**
   * objectstack#30077 — the door that lets a reader add a field to their list.
   * When it is wired, the Hide Fields popover (the toolbar's and the Display
   * panel's) lists, after the view's columns, every other field of the object
   * the caller may read (`canReadField`) and the definition does not mark
   * `hidden`, unticked; ticking one calls this with the whole new list of
   * added names, and unticking an added column calls it without that name.
   * The host stores the list as the reader's own and appends it to
   * `schema.columns`. A HOST prop, never a schema key. Absent ⇒ the popover
   * lists the view's columns alone, exactly as before.
   */
  onAddedFieldsChange?: (added: string[]) => void;
  /**
   * @deprecated Never called since objectstack#35684: a list has no inline-edit
   * mode and no toggle. Its grid is editable wherever the reader may edit and
   * the view does not declare `userActions.editInline: false`.
   */
  onInlineEditChange?: (next: boolean) => void;
  /** Called when the user resizes/reorders columns in the underlying grid. */
  onColumnStateChange?: (state: { order?: string[]; widths?: Record<string, number> }) => void;
  /**
   * objectstack#35702 — the grid's footer calculation picked by the reader
   * (`null` = None). Absent ⇒ the footer draws its figures and offers no
   * menu. The host keeps the pick as the column's `summary` (on the view, or
   * in an unsaved draft it hands back in `columns`, objectstack#36194) and
   * resolves whether it did; on `false` the grid takes the pick back. A HOST
   * prop, never a schema key.
   */
  onColumnSummaryPick?: (field: string, summary: ColumnSummary | null) => void | boolean | Promise<void | boolean>;
  /**
   * objectstack#35702 — the fields whose calculation the host can keep (the
   * columns a saved view would carry); the menu is offered on those only.
   * Absent ⇒ every field column. A HOST prop, never a schema key.
   */
  columnSummaryPickFields?: readonly string[];
  /**
   * Callback when a row/item is clicked (overrides NavigationConfig).
   *
   * TWO parameters since objectui#9357, and the second is not decoration: this
   * prop reaches `useNavigationOverlay` as its `onRowClick`, and `handleClick`
   * invokes it as `onRowClick(record, event)` — the modifier payload a host
   * needs to implement Cmd/Ctrl/middle-click for itself. Declaring one
   * parameter hid the second on the ONE line a host reads. Spelled `any` and
   * not `HandleClickModifiers` for the reason objectui#9341 measured on
   * `ObjectKanbanSchema.onCardClick`: that interface lives in
   * `@object-ui/react`, the published twins in `@object-ui/types` may not name
   * it, and a host that discovered the payload from the implementation
   * annotated it `React.MouseEvent` — which a narrower declaration refuses
   * contravariantly. `BaseSchema`'s own `onClick` / `onChange` / `onSubmit`
   * already use this spelling for exactly this situation.
   */
  onRowClick?: (record: Record<string, unknown>, event?: any) => void;
  /** Show view type switcher (Grid/Kanban/etc). Default: false (view type is fixed) */
  showViewSwitcher?: boolean;
  /** Initial user-filter selections to restore (field → values; `_tab` for the active preset). */
  userFilterSelections?: Record<string, Array<string | number | boolean>>;
  /** Fires with the raw user-filter selections whenever the user changes them. */
  onUserFilterSelectionsChange?: (selections: Record<string, Array<string | number | boolean>>) => void;
  /**
   * Initial advanced-filter (FilterBuilder) group to restore at mount, e.g.
   * from a per-user localStorage cache. Read once by the lazy initializer —
   * later prop changes don't override in-flight user edits, so hosts remount
   * (via `key`) when they need to swap the restored value (view switch).
   */
  initialFilters?: FilterBuilderRowGroup;
  /** Initial search term to restore at mount (same one-shot semantics as `initialFilters`). */
  initialSearchTerm?: string;
  /**
   * Called when the user asks for a new record (the Add record button and the
   * empty state's). Without it the list draws neither, whatever the view's
   * `addRecord` says (objectstack#43732): a button with nothing behind it.
   */
  onAddRecord?: () => void;
  /**
   * objectstack#36370 — the board's settings, changed in 视图设置 or in a
   * lane's 「⋯」 menu: the keys of the view's `kanban` block that change (its
   * lane field, lanes, card fields, card toggles and lane statistic), a key
   * set to `null` leaving the block. The host holds them in the list's draft
   * and hands the block back, changed, on `schema.kanban`. Absent ⇒ a board's
   * settings are shown and not changed.
   */
  onKanbanChange?: (patch: Record<string, unknown>) => void;
  /**
   * objectstack#36370 — the open view's identity for the board's lane
   * collapse, which each reader keeps in their own browser. The key is this
   * reader's id, the object and this view key, so it is each person's own
   * and each view's own. Absent ⇒ `schema.id`, else `-`; a host whose views
   * carry no id passes its own (the Console passes the view's id).
   */
  laneCollapseKey?: string;
  /** Called with a non-delete bulk action key and the currently selected rows. */
  onBulkAction?: (action: string, records: any[]) => void;
  /** Called when the user picks a different page size in the pager. */
  onPageSizeChange?: (pageSize: number) => void;
  /**
   * Row-level affordances forwarded to the active view component. `ObjectGrid`
   * declares all three with exactly these signatures; they are named here so the
   * hosts that pass them (`ObjectView`, `StudioDesignSurface`) are held to a
   * contract instead of to an index signature.
   */
  onEdit?: (record: any) => void;
  onDelete?: (record: any) => void;
  onBulkDelete?: (records: any[]) => void;
  /**
   * objectstack#35403 — the built-in bulk Change Owner, forwarded to
   * `ObjectGrid` (which declares it with this signature): the grid's selection
   * bar offers it while the host wires it.
   *
   * Grid-only (objectstack#36395): the grid is the one view that holds a
   * selection of several rows. A kanban, calendar, gallery or any other view
   * type takes none, so it ignores this prop and offers no bulk Change Owner;
   * there, a record's owner is changed one record at a time, from its record
   * page.
   */
  onBulkChangeOwner?: (records: any[]) => void;
  /**
   * objectstack#35403 — forwarded to `ObjectGrid`: `false` holds the bulk
   * Change Owner entry back while `onBulkChangeOwner` keeps the rows selectable.
   */
  bulkChangeOwnerOffered?: boolean;
  /**
   * objectstack#44086 — the built-in bulk Move to Another Company, forwarded to
   * `ObjectGrid`; grid-only, as {@link onBulkChangeOwner} is.
   */
  onBulkMoveCompany?: (records: any[]) => void;
  /** objectstack#44086 — forwarded to `ObjectGrid`: `false` holds the entry back while the rows stay selectable. */
  bulkMoveCompanyOffered?: boolean;
  /**
   * A host-drawn node rendered FIRST in the toolbar row's left group, before
   * the user filters, in a `min-w-0 flex-1` wrapper: it takes the width the
   * right-hand tool cluster leaves (objectui#12440). The console passes its
   * saved-view `ViewTabBar` here, so the view tabs and Filter · Sort ·
   * Display · Search share one row.
   *
   * A HOST prop on the React component, never a schema key: it is a React
   * node a host composes, nothing an author writes, and the list view's own
   * `tabs` key is retired from the protocol (objectui#11073). It is
   * destructured by name so it never rides the `{...props}` forward into the
   * active view component. Absent ⇒ the toolbar row is exactly what it was.
   *
   * A host that passes it carries the view's DESCRIPTION too (objectui#12528):
   * the console's `ViewTabBar` draws it as the active tab's tooltip and ▾ menu
   * header, so the list draws none. Without it the list draws the description
   * itself, as an info control at the start of the toolbar row — never as a
   * row of its own, so the toolbar sits at one height with or without one.
   *
   * It may be a function of the list's state (objectstack#35548): the
   * console's view switcher reads, inside its one trigger, how many records
   * the list holds and which layout it draws.
   */
  toolbarLeading?: React.ReactNode | ((state: ListToolbarLeadingState) => React.ReactNode);
  /**
   * objectstack#35878 — the right end of the view bar, drawn by the host. It
   * is called with the list's own tools for that end (its search) and returns
   * what the end shows: the console puts the page's create button and ⋮ More
   * after the search. Absent ⇒ the search alone, as before.
   *
   * objectstack#36113 — the second argument carries the list's export door
   * (`ListToolbarTrailingState`), for the host to draw at the bar's end. It
   * is then the bar's one export: 视图设置 draws none beside it
   * (objectstack#46212). The phone's row passes no export door, so its
   * 视图设置 keeps the export entries, as does a list whose host passes no
   * `toolbarTrailing`.
   *
   * A HOST prop, never a schema key.
   */
  toolbarTrailing?: (tools: React.ReactNode, state: ListToolbarTrailingState) => React.ReactNode;
  /**
   * objectstack#44901 — where the export right is given. A host passes it only
   * for a reader who may edit permission sets: a list that would offer Export
   * but for this reader's missing grant then draws the entry disabled, with
   * the reason and this link. Absent ⇒ no Export entry for that reader.
   *
   * A HOST prop, never a schema key: the list knows no host address.
   */
  exportGrantLink?: ExportGrantLink;
  /**
   * objectstack#45521 — creating a field of the listed object from the list,
   * for a reader who may: 「Add column」 ends with the row that opens the
   * host's form. `atTableEnd` also draws the table's own 「+」 after its last
   * column, which opens the same level; `columnMarks` is what a column's
   * header carries after its label (a column not saved yet), by field.
   * Desktop only: a phone's list has no columns.
   */
  fieldCreation?: ListFieldCreation;
  /**
   * objectstack#45521 — editing the field of a column from its header menu,
   * for a reader who may: the menu ends with the entry, and the host's form
   * opens under the header. Desktop only, as `fieldCreation` is.
   */
  fieldEditing?: ListFieldEditing;
  /**
   * objectstack#35878 — the right end of the condition row under the view
   * bar, drawn by the host: the console's 「Personalized · Reset」. Given, it
   * takes the place of the row's own 「Reset」 (which puts back the filter and
   * sort only). A HOST prop, never a schema key.
   */
  conditionRowEnd?: React.ReactNode;
  /**
   * objectstack#47492 — an action the host draws in the empty state, after the
   * add-record action: the console's Search Terms page offers its Preview Terms
   * there. Drawn only for a list that is empty without the reader's own search
   * or filter. The host's node keeps its own gates; one that draws nothing
   * leaves nothing. Absent ⇒ the empty state is exactly what it was.
   *
   * A HOST prop, never a schema key: a React node a host composes. What an
   * author may write there is the view's `emptyState.link`.
   */
  emptyStateAction?: React.ReactNode;
  /**
   * A host-drawn node beside each row's title in the grid (objectui#13330),
   * handed to `ObjectGrid`'s `rowAdornment`: the cell of the object's declared
   * name field when a column shows it, else the first shown column, and the
   * card's title in the card view. Called with the row record; `null` draws
   * nothing. The console's Users list on a managed environment marks a user
   * who holds nothing beyond the baseline with it.
   *
   * A HOST prop, never a schema key: a React node a host composes, nothing an
   * author writes. Only the grid is handed it; the other visualizations and
   * the compact posture draw no title cell to put it beside, and draw none.
   * Absent ⇒ every row is exactly what it was.
   */
  rowAdornment?: (record: Record<string, unknown>) => React.ReactNode;
  /**
   * A host-drawn node beside each row's record LINK in the grid
   * (objectstack#26681), handed to `ObjectGrid`'s `recordLinkAdornment`: after
   * the link cell the row's record opens from, never inside it. Called with
   * the row record; `null` draws nothing. The console's object list passes an
   * "open as full page" arrow for a row that opens the drawer.
   *
   * A HOST prop, never a schema key, for the reason `rowAdornment` is one.
   * Only the grid is handed it. Absent ⇒ every row is exactly what it was.
   */
  recordLinkAdornment?: (record: Record<string, unknown>) => React.ReactNode;
  /**
   * Opens a record a lookup cell's chip names, in place (objectstack#36015),
   * handed to `ObjectGrid`'s `openReferencedRecord`: in the grid a single
   * click on such a chip opens its record here, and lookup cells draw an edit
   * button. The console's object list opens it in its side drawer.
   *
   * A HOST prop, never a schema key, for the reason `rowAdornment` is one.
   * Only the grid is handed it. Absent ⇒ a chip only selects its cell.
   */
  openReferencedRecord?: (objectName: string, recordId: string) => void;
  /**
   * Whether a click on a row opens anything, as the host that owns the row
   * click (`onRowClick`) knows it (objectstack#33317), handed to the view's own
   * `rowOpensRecord`: the grid (its table and its phone cards), the gallery and
   * the board (objectstack#33548). `false` ⇒ the grid draws its record-link
   * cells as plain text and its row context menu offers no Open, and no card
   * face draws a pointer or a hover lift; the row or card click still reaches
   * `onRowClick`, and card actions stay. The console's object list passes
   * `false` for a view authored `navigation.mode: 'none'` and for a list-only
   * object.
   *
   * A HOST prop, never a schema key, for the reason `rowAdornment` is one.
   * Absent ⇒ every row and card is exactly what it was.
   */
  rowOpensRecord?: boolean;
  /**
   * The host draws this list as a preview and turned editing off itself, on a
   * view that allows it. A cell then says it is a preview; without this it
   * would say the view turned editing off, which its author never did.
   * `'designMode'` when it is the running app in Design mode, no preview
   * (objectstack#46419): the cell names that mode instead.
   *
   * A HOST prop, never a schema key. Only the grid is handed it.
   */
  editingHeld?: boolean | 'designMode';
  /**
   * The VIEW'S OWN hidden fields, row height and sort, for a host that lays
   * the user's own preference over them in `schema` (objectui#12949). The
   * Display control's trigger count and its "Reset to view default" compare
   * hidden fields and density against this value rather than against
   * `schema`, and the sort popover's "Reset to view default" compares and
   * restores the sort against it. Without `onRestoreViewDefaults` a reset
   * hands the value back through the same doors the controls write through
   * (`onHiddenFieldsChange`, `schema.onDensityChange`, `onSortChange`).
   *
   * When it is passed, its members are the whole baseline: an absent
   * `hiddenFields` means the view hides nothing, an absent `rowHeight` means
   * the view's default density, an absent `sort` means the view declares no
   * sort. Absent ⇒ `schema` is the view's own, exactly as before. A HOST prop,
   * never a schema key: it is the host's split of one composed value into its
   * two sources, nothing an author writes.
   *
   * `grouping` (objectstack#28950) is read only to tell a personalized list
   * (`onPersonalizationChange`), for a host that lays a grouping the URL
   * carries over the view's in `schema`. Unlike the three above, a
   * `viewDefaults` without the `grouping` key leaves the grouping `schema`
   * opened with as the view's own.
   *
   * `filters` (objectstack#30073) are the view's own conditions, for a host
   * that shows them as Filter panel rows (and passes them as
   * `initialFilters`) instead of applying them under the list: the panel's
   * finished conditions are then judged against these, so the view's own
   * rows are not a personalization and an edit, a removal or a "Clear all"
   * is. Absent ⇒ any finished panel condition is the reader's own, as before.
   * The key itself, present with or without a value, says that the view is the
   * reader's own (objectstack#46825): a sort or group level it stores on a
   * field the reader may not use is theirs to remove. Without the key the view
   * is a shared one, and such a level is locked.
   *
   * `viewType` and `rowColor` (objectstack#35955) are the view's own layout
   * and row colour, for a host that lays the reader's unsaved choice of
   * either into `schema` (`onViewChange`, `onRowColorChange`): the Display
   * control's count and the `layout` / `rowColor` parts are judged against
   * these. Like `grouping`, each is read only when its key is present;
   * without it `schema` holds the view's own.
   */
  viewDefaults?: Pick<ListViewSchema, 'hiddenFields' | 'rowHeight' | 'sort' | 'grouping'> & {
    filters?: FilterBuilderRowGroup;
    viewType?: ListViewSchema['viewType'];
    rowColor?: ListViewSchema['rowColor'];
  };
  /**
   * A reset to the view's own, told apart from a choice (objectstack#28948).
   * For a host that stores the user's preference and passes `viewDefaults`:
   * when it is wired, the Display control's "Reset to view default" and the
   * sort popover's "Reset to view default" do NOT write the view's values
   * through the controls' doors, which a host would store as the user's own
   * choice. They call this instead, naming the parts the reset returned to the
   * view's own, and the host CLEARS those parts of the stored preference, so
   * the user follows later changes to the view.
   *
   * `sort` and `hiddenFields` are put back in the list at once; the density
   * follows `schema.rowHeight` once the host's clear lays the view's own back
   * there. A deliberate choice is unchanged: removing every sort level or
   * showing every column still goes through `onSortChange` /
   * `onHiddenFieldsChange` as an empty list. Settings outside the three parts
   * (layout, grouping, row color, row numbers, inline edit, gallery card size)
   * reset exactly as without it. A HOST prop, never a schema key.
   */
  onRestoreViewDefaults?: (parts: ReadonlyArray<'sort' | 'hiddenFields' | 'rowHeight'>) => void;
  /**
   * What of the list on screen differs from the view (objectstack#28950), for
   * a host that marks a personalized list and owns the one way back to the
   * view. Called with the parts each time that set changes, and once at
   * mount; an empty list means the list on screen is the view's own.
   *
   * Every part is judged against the VIEW: `sort`, `hiddenFields`, the table
   * density and the grouping against `viewDefaults` when the host passes it
   * (else against `schema`); `filters` is the reader's query apart from the
   * search (the Filter panel's finished conditions, the user-filter chips where
   * they differ from the ones the view turns on by default, the "In a queue"
   * toggle; the view's declared `filter` is never one); `search`
   * is a term the list applies. The Display-only settings (`layout`,
   * `rowColor`) are those the Display control counts. The gallery card size
   * is not a part: it is kept per object, not per view. `columns` is never
   * reported here, since the column layout is the host's own stored state; it
   * is in the type so a host can add it. Nor is `inlineEdit` since
   * objectstack#35684, which retired the mode it named.
   *
   * When it is passed the host owns the reset, so the Display control draws
   * no "Reset to view default" of its own. The sort popover's reset and the
   * Filter panel's "Clear all" stay: each puts back one control. A HOST prop,
   * never a schema key. Absent ⇒ nothing is reported and the Display control
   * keeps its reset, exactly as before.
   */
  onPersonalizationChange?: (parts: ReadonlyArray<ListPersonalizationPart>) => void;
  /**
   * The conditions the toolbar's quick filters add that the view itself does
   * not (objectstack#43728): the user-filter chips once they differ from the
   * ones the view turns on by default, and the "In a queue" toggle. They are
   * the part of `filters` above that `onFilterChange` never reports, so a host
   * that saves the list as a view keeps them. Called on mount and each time
   * the answer changes by content.
   *
   * - `conditions`: ANDed, in the query's own form (`[field, operator, value]`,
   *   or an `and` / `or` node over them), values as the chip holds them;
   * - `chipsChanged`: the chips are no longer the view's defaults, so a view
   *   saved from this list must not turn those defaults on again.
   *
   * A HOST prop, never a schema key.
   */
  onToolbarFiltersChange?: (report: { conditions: ReadonlyArray<unknown>; chipsChanged: boolean }) => void;
  /**
   * The reader's row colour (objectstack#35955), from the toolbar's row colour
   * panel or the View settings menu: the colour rule now in force, or `null`
   * for "none" (Clear, or the None entry). Told for a reset in that menu too,
   * with the view's own colour, or `null` when the view has none. Never told
   * for a prop change, so a host can keep the reader's choice as an unsaved
   * change and lay it back into `schema.rowColor` when the list mounts again.
   * A HOST prop, never a schema key. Absent ⇒ the pick stays the list's own,
   * as before.
   */
  onRowColorChange?: (rowColor: NonNullable<ListViewSchema['rowColor']> | null) => void;
  /**
   * Rename the open view from the options menu's first row, its name
   * (`schema.label`, objectstack#35551). Wired only for a reader who may
   * rename the view: the owner of one of their own views, or someone who may
   * edit a shared one; without it the name row is read-only. Resolve `false`
   * on a refused rename and the field reverts. A HOST prop, never a schema
   * key. The name row is drawn for a host that wires this or
   * `onPersonalizationChange` (a host that shows views), and a label.
   */
  onRenameView?: (label: string) => boolean | Promise<boolean>;
  /**
   * 保存 in the options menu (objectstack#35551, the 「已个性化」 marker's
   * save, objectstack#30073): the list on screen becomes the open view's
   * stored body. A host wires it only for a view the reader owns and may
   * update, and only while the list differs from the view. Absent ⇒ none.
   */
  onSaveView?: () => void;
  /**
   * objectstack#42846 — why the open view takes no change now (a draft of it
   * is pending, …), as a sentence for the reader: the options menu says it
   * where 保存 would be. Read only while `onSaveView` is absent. A host gives
   * it only while the list differs from the view. A HOST prop, never a schema
   * key. Absent or `null` ⇒ the menu says nothing.
   */
  saveViewRefusal?: string | null;
  /**
   * The host's full reset (the 「已个性化」 marker's), drawn as the options
   * menu's 恢复默认 in place of the list's own reset. A host that reports
   * `onPersonalizationChange` and wires this only while the list differs
   * from the view gives the reset its home in the menu. Absent ⇒ the list's
   * own reset, or, under `onPersonalizationChange`, 恢复默认 dimmed.
   */
  onResetView?: () => void;
  /**
   * Draw the COMPACT posture (objectui#12703): a header with the list's title
   * and record count over two-line rows (the view's first visible column, its
   * second muted below), and none of the toolbar, view tabs, row-number column,
   * pager or record-count bar. The `list-view` page block passes it when the
   * page region it sits in is narrower than half the page
   * (`usePageRegionPosture` from `@object-ui/components`).
   *
   * A HOST prop, never a schema key: the posture is measured by the page
   * renderer, never authored, and `@objectstack/spec` declares no key for it.
   * It applies to a paged grid, the view that draws the rows this component
   * fetches a page of; any other kind (a board, a calendar, a grouped grid)
   * keeps its full rendering. Absent ⇒ the full list, exactly as before.
   */
  compact?: boolean;
  /**
   * Draw the CAPPED posture (objectstack#26613): the first rows of the list, at
   * most `pagination.pageSize` of them (the page block's `dataSource.limit`
   * lands there) and `CAPPED_LIST_DEFAULT_LIMIT` when none is stated, in a
   * short table of the view's first four columns, ending with a 「View all N →」
   * link to the rest. None of the toolbar, view tabs, row-number column, pager
   * or record-count bar. The `list-view` page block passes it when the page
   * region it sits in is half the page or wider.
   *
   * A HOST prop, never a schema key, for the reason `compact` is one. It
   * applies where `compact` applies, to a paged grid; `compact` wins when both
   * are passed. Absent ⇒ the full list, exactly as before.
   */
  capped?: boolean;
  /**
   * Called with the number of records the list's query matched, each time a
   * load settles with a different answer (objectstack#26613). The `list-view`
   * page block hands it the count channel of the `page:tabs` panel it sits in,
   * so the tab's badge says how many records its list holds. Only a paged grid
   * that draws the rows it fetched answers; other kinds never call it. A list
   * that declined the total calls `onTotalDeclined` instead.
   */
  onTotalChange?: (total: number) => void;
  /**
   * Called once per settled load when the list declined the total
   * (objectstack#39270): it loads as it scrolls and its view hides the count
   * (`showRecordCount: false`), so no match count is known. A host drops any
   * count an earlier view gave it through `onTotalChange`, rather than read the
   * rows loaded so far as one. Absent ⇒ nothing is said, as before.
   */
  onTotalDeclined?: () => void;
  /**
   * Called with the rows the list shows, in the order it shows them, each
   * time that set changes once a load settles — another page, sort, filter or
   * search (objectstack#26679). The console's object page hands it to its
   * record drawer, whose `↑` `↓` at the root step through these rows. Answered
   * where `onTotalChange` is: a paged grid that draws the rows it fetched.
   *
   * A grouped grid and a board answer too (objectstack#28461), with `groups`:
   * every open group — a board's every open lane — in display order, its
   * heading and the rows drawn under it; `rows` is those rows end to end. A
   * collapsed group draws no rows and is not among them. Any other kind (a
   * calendar, a gantt) has no single row order and answers with no rows and
   * no groups, so a host never steps through a stale set.
   *
   * A HOST prop, never a schema key: the rows are the list's runtime state.
   */
  onRowsChange?: (
    rows: ReadonlyArray<Record<string, unknown>>,
    groups?: ReadonlyArray<ListViewRowGroup>,
  ) => void;
  /**
   * Called with the params of the read behind the rows `onRowsChange`
   * reported — the filter, sort and search that matched them, and the window
   * they came in — each time that query settles with a different answer
   * (objectstack#36554). A host that reads past the rows on show re-issues
   * it: the dashboard drill reads the ids of its whole result with it, so the
   * record page it opens steps through every record the drill matched, not
   * only the page drawn. Answered where `onRowsChange` answers with a row
   * sequence, a paged grid that draws the rows it fetched; any other kind
   * answers `null`, so a host never replays a query that is not on screen.
   *
   * A HOST prop, never a schema key: the query is the list's runtime state.
   */
  onFindParamsChange?: (findParams: Readonly<Record<string, unknown>> | null) => void;
  /**
   * Called with the list's effective filter — the saved view's filter AND the
   * reader's filter panel AND filter bar, the node this list's fetch sends as
   * `$filter`, never the search box — each time it changes by content, on
   * every layout (objectstack#39085). A host that reads past the rows with
   * the list's own scope keys on it: the list page's comments column reads
   * the threads on exactly the records this filter selects. `unlowerable`
   * when the list cannot build one; see {@link ListEffectiveFilter}.
   *
   * A HOST prop, never a schema key: the filter is the list's runtime state.
   */
  onEffectiveFilterChange?: (report: ListEffectiveFilter) => void;
  /**
   * The page a paged grid shows, 1-based, for a host that keeps it
   * (objectstack#30850): the console keeps it in the address, so Back from a
   * record opened as a full page and a copied link land on it.
   * Passing it makes the page CONTROLLED: the list reads this value every
   * render and keeps no page of its own, so the host answers every
   * `onPageChange` by passing the new value back. A whole number from 1 up.
   *
   * The list still decides when the page moves: the pager; back to 1 when the
   * object, filters, sort, search, grouping, page size or view change; to the
   * last reachable page when a load comes back empty past the end. Each move
   * is an `onPageChange`. Only a paged grid reads it; other kinds fetch one
   * window and draw no pager.
   *
   * A HOST prop, never a schema key: the page is the reader's place in the
   * list, not anything an author writes. Absent ⇒ the list keeps the page
   * itself and starts at 1, exactly as before.
   */
  page?: number;
  /**
   * Called with the page the list moves to (objectstack#30850). Under a
   * controlled `page` the host passes the value back; without one it is a
   * notification. A HOST prop, never a schema key.
   */
  onPageChange?: (page: number) => void;
  /**
   * Fields whose conditions in `schema.filter` the HOST draws itself as its
   * own tags (objectstack#35727) — the data page's 「Filtered by」 row for the
   * conditions its address carries. The list still filters on them; its
   * condition row draws no locked chip for them, so each condition shows
   * once, and 「Reset」 (which never clears the view's filter) is not offered
   * for them.
   *
   * A HOST prop, never a schema key: which surface draws a condition is the
   * page's layout, not anything an author writes. Absent ⇒ every condition of
   * the view's filter is a locked chip, exactly as before.
   */
  hostDrawnConditionFields?: ReadonlyArray<string>;
}

// Helper to convert FilterBuilder group to ObjectStack AST.
// Accepts both the FilterBuilder vocabulary (camelCase) and the
// @objectstack/spec ViewFilterRule vocabulary (snake_case).

/**
 * The shared value-less set, re-keyed by the spelling
 * `normalizeFilterOperator` folds each member to — the lookup table
 * `convertFilterGroupToAST` reads (objectui#9359).
 *
 * DERIVED, never a second literal: a hand-kept canonical copy beside the
 * exported set is exactly how the two would come to disagree, and the
 * disagreement is invisible — a filter the panel shows and the query does not
 * carry.
 *
 * Why it exists here instead of the export being widened: the exported set
 * states a fact about what the BUILDER'S DROPDOWN draws, and its members are
 * that dropdown's own camelCase ids. Two other layers read it — this function
 * (what the live grid QUERIES) and `app-shell`'s `foldFilterGroupToSpecRules`
 * (what a saved view PERSISTS, already documented as this set PLUS the
 * canonical spellings only that layer sees). Folding the canonical spellings
 * INTO the export would make that layer's deliberate compensation redundant by
 * side effect, in a file nobody is editing. The defect was never a set missing
 * members; it was a reader that forgot to normalize its input, so the reader is
 * what is repaired. Same shape the sibling repair used at the builder's own
 * value-input gate (objectui#9302).
 *
 * `exists` / `notExists` fold to themselves — the spec's vocabulary has no
 * existence operator and `VIEW_FILTER_OPERATOR_ALIASES` deliberately has no row
 * for either — so this set is the same SIZE as the one it derives from.
 */
const VALUELESS_FILTER_BUILDER_OPERATORS_CANONICAL: ReadonlySet<string> = new Set(
  [...VALUELESS_FILTER_BUILDER_OPERATORS].map(op => String(normalizeFilterOperator(op))),
);

/**
 * Is this row COMPLETE without a value — asked of whichever spelling the row
 * actually carries (objectui#9359).
 *
 * The two halves of one predicate used to speak different vocabularies. The
 * value-less short-circuit did a raw `has()` on the exported set's camelCase
 * ids, while the completeness test it falls through to
 * (`isFilterValueComplete`) DOES fold, through this same
 * `normalizeFilterOperator`, to decide arity. So a row spelled `is_null` — the
 * spec's canonical form, which is what `foldFilterGroupToSpecRules` persists
 * and what any spec-side producer emits — missed the short-circuit, landed on
 * `scalar`, had its `value: ''` read as an unfinished row and was DROPPED. The
 * function returned `[]`, the grid queried with no filter at all, and every
 * record came back while the panel showed a filter applied. Silent.
 *
 * That is the same failure objectui#4744 repaired for the dropdown's own
 * spellings — recorded in the exported set's docblock — reached by the other
 * vocabulary. Folding here is one more site joining a fold this file already
 * performs (`mapOperator` already matches case- and underscore-insensitively,
 * and `isFilterValueComplete` folds through the spec's map) rather than a new
 * dialect.
 */
function isValuelessFilterOperator(operator: string): boolean {
  return VALUELESS_FILTER_BUILDER_OPERATORS_CANONICAL.has(String(normalizeFilterOperator(operator)));
}

/**
 * Filter-builder / view operator → filter-AST operator.
 *
 * Every value returned must be a member of the spec's `VALID_AST_OPERATORS`
 * (`@objectstack/spec/data`). That set gates `isFilterAST()`, and a filter it
 * rejects is passed through unconverted and then silently DROPPED by driver-sql
 * — an unfiltered result set with no error (objectstack#3948). Pinned by
 * `filter-operator-ast-parity.test.ts`.
 *
 * Exported for that test. @internal
 */
export function mapOperator(op: string) {
  // The spec's alias table carries the same operator in up to four spellings
  // (`not_equals`, `notEquals`, `notequals`, `ne`), and stored view metadata
  // holds all of them — `saveMeta` persists the authored body verbatim, so the
  // spec's own normalization never reaches the row. Matching them case- and
  // underscore-insensitively collapses that whole class instead of enumerating
  // it: a switch listing spellings by hand had already missed eight.
  switch (op.toLowerCase().replace(/[_\s]/g, '')) {
    case 'equals': case 'eq': return '=';
    case 'notequals': case 'ne': case 'neq': return '!=';
    case 'contains': return 'contains';
    // Canonical in `VIEW_FILTER_OPERATORS` as of @objectstack/spec 17.1.0
    // (objectui#5328), and an explicit arm rather than a `default` fall-through
    // even though the emitted spelling is identical: `icontains` is its own
    // member of `VALID_AST_OPERATORS`, so the raw passthrough happens to be
    // accepted today, and relying on that is the exact slack this file's own
    // header records as how it stopped discriminating in #3641.
    case 'icontains': return 'icontains';
    case 'notcontains': return 'notcontains';
    case 'startswith': return 'startswith';
    case 'endswith': return 'endswith';
    case 'greaterthan': case 'gt': return '>';
    case 'greaterorequal': case 'greaterthanorequal': case 'gte': return '>=';
    case 'lessthan': case 'lt': return '<';
    case 'lessorequal': case 'lessthanorequal': case 'lte': return '<=';
    case 'in': return 'in';
    // `nin`, not `'not in'`: the spaced spelling is in no spec vocabulary, so
    // `isFilterAST()` rejected it and driver-sql skipped the filter entirely.
    // The array case never reached the wire (normalizeFilterCondition expands
    // it below), but a non-array value escaped as an unfiltered query.
    case 'notin': case 'nin': return 'nin';
    // Canonical `VIEW_FILTER_OPERATORS` members with no AST counterpart; the
    // gap here is what returned unfiltered rows for a stored date filter.
    case 'before': return '<';
    case 'after': return '>';
    case 'between': return 'between';
    case 'isnull': return 'isnull';
    case 'isnotnull': return 'isnotnull';
    // objectui#10813 — the empty pair, which the spec lowers to its ONE
    // 「is empty」 operator, `$empty` (objectstack#20446), expanded by the
    // column's declared type on the server. It used to be answered by two arms
    // in `convertFilterGroupToAST` as an equality to `null` — a null-only test
    // that never counted `''` or `[]`, while the SAME rule saved into the view
    // (`foldFilterGroupToSpecRules` persists `is_empty`) ran as `$empty`: one
    // panel, two record sets, depending on whether the view had been saved.
    case 'isempty': return 'isempty';
    case 'isnotempty': return 'isnotempty';
    default: return op;
  }
}

/**
 * Opt-in `FilterBuilder` operators the list toolbar offers — deliberately NONE
 * (objectui#4736).
 *
 * `OPT_IN_OPERATORS` in `@object-ui/components` withholds the operator ids that
 * only the MongoDB-style criteria dialect can carry. This toolbar persists into
 * the other two, and into BOTH of them at once:
 *
 *   - the array/triplet filter AST, via `mapOperator` above, for the live grid;
 *   - `ViewFilterRule[]`, via app-shell's `foldFilterGroupToSpecRules`, when the
 *     user saves the panel's group as a view.
 *
 * Neither vocabulary has a case-insensitive contains or an existence operator,
 * so this surface opts into nothing. Named and passed explicitly rather than
 * omitted at the call site: this constant is the handle
 * `list-offered-operator-expressible-parity.test.ts` reads to compute what the
 * toolbar actually offers, and an inline `extraOperators` added later would
 * otherwise widen the dropdown without the parity test noticing.
 *
 * @internal exported for that test
 */
export const LIST_VIEW_EXTRA_OPERATORS: readonly string[] = [];

/** Every not-in spelling this normalizer expands. See the note at the call site. */
const NOT_IN_SPELLINGS = new Set(['nin', 'not_in', 'notIn', 'notin', 'not in']);

/**
 * Normalize a single filter condition: convert `in`/not-in operators
 * into backend-compatible `or`/`and` of equality conditions.
 * E.g., ['status', 'in', ['a','b']] → ['or', ['status','=','a'], ['status','=','b']]
 *
 * An empty list is a condition like any other and stays as written: the server
 * answers `in []` with no record and `not_in []` with every one
 * (objectstack#46981). ⛔ Never dropped here: that listed every record. A choice
 * a person emptied is left out where it is made (`UserFilters`, and
 * `isFilterValueComplete` for the Filter panel), before it is a condition.
 */
export function normalizeFilterCondition(condition: any[]): any[] {
  if (!Array.isArray(condition) || condition.length < 3) return condition;

  const [field, op, value] = condition;

  // Recurse into logical groups
  if (typeof field === 'string' && (field === 'and' || field === 'or')) {
    return [field, ...condition.slice(1).map((c: any) =>
      Array.isArray(c) ? normalizeFilterCondition(c) : c
    )];
  }

  if (op === 'in' && Array.isArray(value)) {
    if (value.length === 0) return condition;
    if (value.length === 1) return [field, '=', value[0]];
    return ['or', ...value.map((v: any) => [field, '=', v])];
  }

  // `nin` is what mapOperator now emits; the rest are spellings an external
  // caller may still pass, since this function is part of plugin-list's public
  // surface. Accepting all of them keeps the expansion working either way.
  if (NOT_IN_SPELLINGS.has(op) && Array.isArray(value)) {
    if (value.length === 0) return condition;
    if (value.length === 1) return [field, '!=', value[0]];
    return ['and', ...value.map((v: any) => [field, '!=', v])];
  }

  return condition;
}

/**
 * Normalize a view's `sort` declaration to SortItem[]. @objectstack/spec
 * ListViewSchema.sort is `string | Array<{ field, order }>` — the TOP-LEVEL
 * value may be a bare string ("name desc"); array entries may be strings
 * (legacy "field desc") or `{ field, order }` objects. Calling `.map` on the
 * bare-string form threw "schema.sort.map is not a function" and crashed the
 * list (spec/renderer shape-mismatch audit, objectui#2578 follow-up).
 */
export function parseSortConfig(sort: unknown): SortItem[] {
  const entries = typeof sort === 'string' ? [sort] : Array.isArray(sort) ? sort : [];
  const items: SortItem[] = [];
  for (const s of entries) {
    if (typeof s === 'string') {
      const parts = s.trim().split(/\s+/);
      if (!parts[0]) continue;
      items.push({
        id: crypto.randomUUID(),
        field: parts[0],
        order: (parts[1]?.toLowerCase() === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc',
      });
    } else if (s && typeof s === 'object' && typeof (s as any).field === 'string') {
      items.push({
        id: crypto.randomUUID(),
        field: (s as any).field,
        order: ((s as any).order as 'asc' | 'desc') || 'asc',
      });
    }
  }
  return items;
}

/**
 * Format an action identifier string into a human-readable label.
 * e.g., 'send_email' → 'Send Email'
 */
function formatActionLabel(action: string): string {
  return action.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * Resolve the spec `AddRecordConfigSchema.position` (`ui/view.zod.ts`:
 * `top | bottom | both`) to the two render slots. A binary ternary used to
 * collapse `both` to `top`, so the bottom button never rendered (#2941).
 *
 * An absent or unrecognized value keeps this renderer's historical `top`
 * placement. (The spec's own default is `bottom`; spec-parsed metadata
 * arrives with it materialized, but raw stored JSON predating the spec
 * default relied on `top` — moving it is a UX change out of scope here.)
 *
 * Exported for the spec-parity test, which fails the moment the spec's
 * position vocabulary and this mapping drift in either direction.
 */
export function resolveAddRecordPlacement(position: unknown): { top: boolean; bottom: boolean } {
  switch (position) {
    case 'bottom':
      return { top: false, bottom: true };
    case 'both':
      return { top: true, bottom: true };
    case 'top':
    default:
      return { top: true, bottom: false };
  }
}

/**
 * The date axis a timeline view renders on.
 *
 * ONE resolution, consumed by both read-sites that decide the timeline's fate:
 * the capability gate (may this view offer the Timeline visualization?) and the
 * timeline render branch (which field does it bucket by?). Those two used to
 * carry separate, unequal source lists, and the gate was the wider of the pair —
 * it accepted the calendar's `startDateField` as a timeline-resolvable axis
 * while the render branch never read calendar config at all. A view that binds
 * its dates under `calendar` therefore got the Timeline option offered and then
 * bucketed every record into "No date" (objectui#3129), which is exactly the
 * shape the report isolated: the same fields render fine in Calendar and Gantt.
 *
 * A calendar binding IS a legitimate timeline axis in this product, not a
 * lenient fallback bolted on here: the capability gate has always said so, and
 * `InterfaceListPage` derives a timeline's default binding from the very same
 * `defaultCalendarFromObject` helper it uses for calendars. What was missing is
 * that one of the two read-sites never honoured the promise the other made.
 *
 * The spec-authored blocks are read, `schema.timeline` before `schema.calendar`,
 * each by its spec key only. The legacy `schema.options.*` twin was read too
 * until #25923 retired the bag (a stored bag is folded onto the blocks by the
 * spec's D2 conversion `list-view-options-bag-folded`). The pre-#2231 `dateField`
 * alias for `startDateField` had a rung here until objectui#6152 round 14
 * retired it: every list-view door refuses it by name on all four blocks, and
 * the calendar branch already ignored it (objectui#8355), so one stored row
 * could draw a Timeline on a key its Calendar dropped.
 *
 * Exported for the regression suite, which pins each authoring shape.
 */
export function resolveTimelineDateBinding(schema: any): {
  startDateField?: string;
  endDateField?: string;
  titleField?: string;
} {
  const sources = [schema?.timeline, schema?.calendar];
  const pick = (read: (src: any) => unknown): string | undefined => {
    for (const src of sources) {
      if (!src) continue;
      const value = read(src);
      if (typeof value === 'string' && value) return value;
    }
    return undefined;
  };
  return {
    startDateField: pick((s) => s.startDateField),
    endDateField: pick((s) => s.endDateField),
    titleField: pick((s) => s.titleField),
  };
}

/**
 * Normalize an array of filter conditions, expanding `in`/`not in` operators
 * and ensuring consistent AST structure.
 */
export function normalizeFilters(filters: any[]): any[] {
  if (!Array.isArray(filters) || filters.length === 0) return [];
  return filters
    .map(f => Array.isArray(f) ? normalizeFilterCondition(f) : f)
    .filter(f => Array.isArray(f) && f.length > 0);
}

/**
 * Merge the three filter sources a list can have — the view's own `filter`, the
 * filter-panel group, and the per-field user filters — into one AST node.
 *
 * ONE definition on purpose. The data fetch and the export used to carry
 * verbatim copies of this, and those two decide, respectively, **what the user
 * sees** and **what they download**. Two copies that must agree, where a
 * divergence is a file that silently disagrees with the screen — the same shape
 * of bug that had already bitten the adapter, whose duplicated filter-shape
 * check drifted apart unnoticed (#3072).
 *
 * Returns `undefined` when nothing is active, so callers can skip `$filter`
 * entirely rather than sending an empty array.
 *
 * A MongoDB-style object `schema.filter` used to be dropped here (`.length` is
 * `undefined` on an object, so the guard read false) and the list returned every
 * record. An earlier version of this comment called that unreachable, on the
 * grounds that nothing in the repo hands a list view an object filter. That was
 * wrong: `ObjectView` passes `mergedFilters` straight into this schema's
 * `filter`, and its last fallback was `table.defaultFilters`, declared
 * `Record<string, any>` (retired since objectui#12030; `table.filter` takes
 * the same object). `toFilterNode` now converts it instead.
 *
 * `draftOnly` (objectstack#34807): the fields the object definition marks as
 * existing only in the draft preview. Every comparison on one is left out of
 * the merged node, whichever of the sources carried it, since the data door
 * refuses the name and with it the whole list. Empty outside the preview,
 * where the node is exactly what it was.
 *
 * `multiValued` (objectstack#43856): the fields that hold several values, on
 * which "is any of" is asked as membership (`multiValueMembership.ts`).
 *
 * `related` (objectstack#43834): a condition on a field of a related record,
 * `<lookup>.<field>`, is sent in the nested-relation form, whichever source
 * carried it; one no field answers for (`related.gone`) is left out.
 */
export function buildEffectiveFilter(
  baseFilter: unknown,
  currentFilters: FilterBuilderRowGroup,
  userFilterConditions: any[],
  queueSittingConditions: ReadonlyArray<QueueSittingCondition> = NO_QUEUE_SITTING_CONDITIONS,
  draftOnly: ReadonlySet<string> = NO_DRAFT_ONLY_FIELDS,
  multiValued: ReadonlySet<string> = NO_MULTI_VALUE_FIELDS,
  related?: RelatedConditionScope,
): any[] | Record<string, any> | undefined {
  const merged = mergeEffectiveFilterSources(baseFilter, currentFilters, userFilterConditions, queueSittingConditions, multiValued, related);
  if (draftOnly.size === 0) return merged;
  return omitFilterFieldsNamed(merged, draftOnly, new Set()) as any[] | Record<string, any> | undefined;
}

function mergeEffectiveFilterSources(
  baseFilter: unknown,
  currentFilters: FilterBuilderRowGroup,
  userFilterConditions: any[],
  queueSittingConditions: ReadonlyArray<QueueSittingCondition>,
  held: ReadonlySet<string> = NO_MULTI_VALUE_FIELDS,
  related?: RelatedConditionScope,
): any[] | Record<string, any> | undefined {
  const multiValued = related?.multiValued.size ? new Set([...held, ...related.multiValued]) : held;
  const userFilter = convertFilterGroupToAST(currentFilters, multiValued, related?.fields);
  const merged = mergeFilterNodes(
    lowerRelatedConditions(lowerMultiValueMembership(toFilterNode(baseFilter), multiValued), related?.fields),
    userFilter.length > 0 ? userFilter : undefined,
    // Normalize the per-field conditions (expands `in` into an `or` of `=`),
    // each of which is already its own node.
    ...normalizeFilters(lowerMultiValueMembership(userFilterConditions, multiValued)),
    // The "In a queue" toggle (objectstack ADR-0142 D3), AND-ed like the rest.
    ...queueSittingConditions.map((c) => [...c]),
  );
  return related ? omitRelatedConditions(merged, related.gone) : merged;
}

/** No chip draws a count, so none is asked. */
const NO_COUNTED_FIELDS: readonly string[] = [];
/** No quick filter chip was ended with the design of a shared view. */
const NO_ENDED_CHIPS: ReadonlySet<string> = new Set();

/** One condition of the "In a queue" filter, in the filter AST's triple form. */
export type QueueSittingCondition = readonly [field: string, operator: string, value: boolean];

/**
 * The "In a queue" filter (objectstack ADR-0142 D3): the records that SIT IN
 * an ownership queue — no owner, and a `queue` named. That is the platform's
 * own definition of a parked record, so the filter states exactly it and
 * nothing about who may see or claim the rows: what comes back is whatever the
 * server's read filter lets this user read (a queue's members read what sits
 * in their queues). "Empty" is the server's own reading on both columns — null
 * OR `''` (the explain engine and the assignment seam both read it so) — so the
 * conditions are `is_empty` / `is_not_empty` (lowered to `$empty`), not the
 * null-only operators, which would list a row whose `queue` is `''` and miss
 * one whose `owner_id` is `''`. Module constants, so the fetch effect sees one
 * identity per state (AGENTS.md #10).
 */
export const QUEUE_SITTING_CONDITIONS: ReadonlyArray<QueueSittingCondition> = [
  ['owner_id', 'is_empty', true],
  ['queue', 'is_not_empty', true],
];
const NO_QUEUE_SITTING_CONDITIONS: ReadonlyArray<QueueSittingCondition> = [];

/**
 * Does the server say this object has ownership queues? True when the served
 * object definition carries the platform-injected `queue` column (`system:
 * true`, ADR-0142 D3), which the server provisions on exactly the objects whose
 * records can sit in a queue (the `ownership: 'user'` tier) and refuses an
 * author's own `queue` field on. The filter is offered only there: anywhere
 * else it would name a column the object does not have.
 *
 * The column must also have storage behind it. On an ADR-0015 `external`
 * (federated) object the remote database owns the schema, so the injected
 * `queue` column exists in the registered definition and nowhere else, and no
 * row of that table can ever sit in a queue (assignment rules skip such
 * objects too). The spec's `platformProvisionsStorage` is the one spelling of
 * that verdict, read here rather than re-derived.
 */
export function objectHasOwnershipQueue(objectDef: unknown): boolean {
  if (!platformProvisionsStorage(objectDef)) return false;
  const raw = (objectDef as { fields?: unknown } | null | undefined)?.fields;
  const queue = Array.isArray(raw)
    ? raw.find((f) => (f as { name?: unknown } | null)?.name === 'queue')
    : raw && typeof raw === 'object'
      ? (raw as Record<string, unknown>).queue
      : undefined;
  return !!queue && typeof queue === 'object' && (queue as { system?: unknown }).system === true;
}

/**
 * Does the session's per-object queue answer name this object? `objectsUsingQueues`
 * is the server's list (objectstack#34602, objectstack#40241): the objects on
 * which an active assignment rule routes new records into a queue. It comes
 * from assignment rules only, so an object whose records are only moved into a
 * queue by hand is not named. Only membership in a present list counts; an
 * absent answer is not a yes.
 */
export function objectUsesQueues(objectsUsingQueues: readonly string[] | undefined, objectName: unknown): boolean {
  return Array.isArray(objectsUsingQueues) && typeof objectName === 'string' && objectsUsingQueues.includes(objectName);
}

/**
 * Does the view's own filter require `owner_id` to hold a value? Then no row it
 * returns can sit in a queue, whose rows have no owner, and the "In a queue"
 * toggle could only ever empty the list (objectstack#34580). An affordance is
 * offered only where it can do something.
 *
 * Read on the filter as it goes to the wire: lowered by the shared
 * `toFilterNode`, so a stored rule list, an AST and a MongoDB-style object all
 * answer alike, and the operator folded by the spec's `canonicalAstOperator`.
 * A condition counts only as a conjunct of the top-level AND (nested ANDs
 * included): one inside an OR group leaves the other members free to return
 * unowned rows. Three operators require a value: equality to a non-empty
 * scalar, membership in a list of such, and `is_not_empty`. A filter the
 * lowering refuses pins nothing here; the list answers it with its load error.
 */
export function viewFilterRequiresOwner(viewFilter: unknown): boolean {
  const lowered = toFilterNodeSafely(viewFilter);
  return lowered.ok && conjunctsOf(lowered.node).some(requiresOwnerValue);
}

const isAstGroup = (node: unknown[], logic: 'and' | 'or') =>
  typeof node[0] === 'string' && node[0].toLowerCase() === logic && node.slice(1).every(Array.isArray);

/** The top-level AND's conjuncts: an `and` node's children, or an implicit-AND list's elements, flattened. */
function conjunctsOf(node: unknown): unknown[][] {
  if (!Array.isArray(node) || node.length === 0) return [];
  if (isAstGroup(node, 'and')) return node.slice(1).flatMap(conjunctsOf);
  if (isAstGroup(node, 'or')) return [];
  if (Array.isArray(node[0])) return node.flatMap(conjunctsOf);
  return [node];
}

const isOwnerValue = (value: unknown) =>
  value !== null && value !== undefined && value !== '' && typeof value !== 'object';

function requiresOwnerValue([field, operator, value]: unknown[]): boolean {
  if (field !== SystemFieldName.OWNER_ID || typeof operator !== 'string') return false;
  switch (canonicalAstOperator(operator)) {
    case '=': return isOwnerValue(value);
    case 'in': return Array.isArray(value) && value.every(isOwnerValue);
    case 'is_not_empty': return true;
    default: return false;
  }
}

/**
 * What `ListView` applies in place of a held user filter it withholds
 * (`appliedFilters` / `appliedUserFilterConditions`, objectui#10512). Module
 * constants, so every render hands the fetch effect the same identity.
 */
const WITHHELD_FILTER_GROUP: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] };
const WITHHELD_USER_FILTER_CONDITIONS: unknown[] = [];
/** The chips' conditions before the bar has reported any: told apart by identity from a bar the reader emptied. */
const UNREPORTED_USER_FILTERS: any[] = [];

/**
 * What a set of chip conditions selects, for comparing two of them: values by
 * their text (a restored value is a string until its field's type is known)
 * and an `in` set in any order.
 */
function chipConditionsKey(conditions: ReadonlyArray<unknown>): string {
  const keys = conditions.map((c) => {
    if (!Array.isArray(c) || c.length !== 3) return JSON.stringify(c);
    const [field, operator, value] = c;
    return JSON.stringify([field, operator, Array.isArray(value) ? value.map(String).sort() : value === null ? null : String(value)]);
  });
  return JSON.stringify(keys.sort());
}

/**
 * Whether a filter-panel row is FINISHED: it applies to the query. The same
 * test `convertFilterGroupToAST` keeps a row by, so the badge, the stored list
 * state and the query never disagree about what is filtered.
 */
function isAppliedFilterRow(row: { operator: string; value?: unknown }): boolean {
  return isValuelessFilterOperator(row.operator) || isFilterValueComplete(row.operator, row.value as never);
}

/**
 * The filter-panel group with its unfinished rows left out (objectstack#27520
 * row 7): a row with no value yet is not a filter. It is not counted on the
 * Filter badge, it does not make the list a "no matching records" list, and it
 * is not what the host stores as the user's list state, so it does not come
 * back after a reload. The panel itself keeps the whole group, so the user can
 * still finish the row.
 *
 * A record-mode amount's currency companion goes with its amount row: kept
 * while the amount row is kept, never left behind as a filter of its own.
 *
 * Returns `group` itself when every row is finished, so an emit with nothing
 * to drop hands the host the identity it had before.
 */
/**
 * A filter-panel group by what it selects: its rows' field, operator and
 * value in order, and its logic once two rows make it matter. Never by row
 * `id`, which the builder mints per row.
 */
function filterRowsKey(group: FilterBuilderRowGroup): string {
  const rows = (group.conditions ?? []).map((c) => [c.field, c.operator, c.value ?? null]);
  return JSON.stringify([rows.length > 1 ? group.logic ?? 'and' : 'and', rows]);
}

export function appliedFilterGroup(group: FilterBuilderRowGroup): FilterBuilderRowGroup {
  const rows = group.conditions ?? [];
  const finished = rows.filter(isAppliedFilterRow);
  const kept = finished.filter((c) => !isCurrencyCompanion(c, group) || isCurrencyCompanion(c, { ...group, conditions: finished }));
  return kept.length === rows.length ? group : { ...group, conditions: kept };
}

export function convertFilterGroupToAST(
  group: FilterBuilderRowGroup,
  multiValued: ReadonlySet<string> = NO_MULTI_VALUE_FIELDS,
  /** The listed object's fields: a row on `<lookup>.<field>` is written in the form the server reads. */
  fields?: RelatedConditionScope['fields'],
): any[] {
  if (!group || !group.conditions || group.conditions.length === 0) return [];

  const conditions = group.conditions
    .filter(c => {
      // A value-less OPERATOR is complete without a value — the builder draws
      // no value input for it, so "no value" is the row's finished state
      // (objectui#4744). Read from `@object-ui/components`, which is the thing
      // that decides it; the two-operator literal that used to stand here
      // listed `isEmpty`/`isNotEmpty` only, so a fresh `Is null` row — seeded
      // `value: ''` by `addCondition`, and left that way because the operator
      // dropdown preserves `value` — was dropped as unfinished. The grid then
      // applied NO filter while the panel showed one.
      //
      // Read through `isValuelessFilterOperator`, which folds the row's
      // spelling before the lookup (objectui#9359): the set's members are the
      // dropdown's camelCase ids, so a stored `is_null` — the canonical form a
      // saved view carries — used to miss this short-circuit entirely and be
      // dropped by the completeness test below, which folds. Same silent
      // outcome as the #4744 defect, reached by the other vocabulary.
      if (isValuelessFilterOperator(c.operator)) return true;
      // Skip incomplete rows (no value entered yet). Emitting `[field, op, '']`
      // would be a silently-wrong filter (matches only empty) rather than
      // "no filter", excluding all rows. Matches groupToCondition in
      // datasetFilterCondition.ts (#1964).
      //
      // Read from `@object-ui/components` rather than spelled out here
      // (objectstack#8815): the local predicate this replaces was blind to the
      // operator's ARITY, so a `between` row with one bound typed
      // (`["2024-01-01", ""]` — an array of length 2) counted as complete and
      // this function emitted a range with an empty end. The server refuses
      // that outright (`400 INVALID_FILTER`) and the whole view fails to load,
      // so the row the user half-filled took down the rows they had already
      // filtered. The builder decides when one of its rows is finished; this
      // asks it.
      return isFilterValueComplete(c.operator, c.value);
    })
    .map(c => {
      // objectui#10813 — `is_empty` / `is_not_empty` no longer have arms of
      // their own here. They were answered as `[field, '=' | '!=', null]`, a
      // null test; they now take the value-less path below like `is_null`, and
      // `mapOperator` emits the spec's `isempty` / `isnotempty`, which the
      // spec lowers to `$empty` — the same operator a saved view's `is_empty`
      // rule already ran as. The fold objectui#9359 added for those two arms
      // lives on in `isValuelessFilterOperator` and in `mapOperator`'s
      // case- and underscore-insensitive match, so every spelling of the pair
      // still lands on one node.
      //
      // A value-less row's third slot is emitted as `null` rather than as
      // whatever `c.value` still holds: the operator dropdown PRESERVES the
      // previous operator's value, so an `Is null` row can carry a leftover
      // `'abc'` the user can no longer see or edit. The spec's own lowering
      // (`convertComparison`, `@objectstack/spec/data`) ignores the third slot
      // for `isnull`/`isnotnull` — it emits `{ [field]: { $null: true|false } }`
      // — so `null` is inert on the wire and keeps the emission a function of
      // the operator alone. The spec discards the slot for `isempty` /
      // `isnotempty` too (`parseFilterAST(['x', 'isempty', null])` is
      // `{ x: { $empty: true } }`).
      // The same fold as the short-circuit above (objectui#9359): a row kept
      // BECAUSE it is value-less must also be EMITTED as value-less, or the
      // canonical spelling would carry its stale `value` into the third slot
      // while the camelCase one carried `null` — one operator, two nodes.
      // `mapOperator` already collapses case and underscores, so `is_null`
      // lands on the same `isnull` its dropdown twin does.
      if (isValuelessFilterOperator(c.operator)) {
        return [c.field, mapOperator(c.operator), null];
      }
      return [c.field, mapOperator(c.operator), c.value];
    });

  // Normalize in/not-in conditions for backend compatibility. A related
  // field's goes out whole, as one condition on its record.
  const normalized = normalizeFilters(lowerRelatedConditions(lowerMultiValueMembership(conditions, multiValued), fields));
  if (normalized.length === 0) return [];
  if (normalized.length === 1) return normalized[0];
  
  return [group.logic, ...normalized];
}

/**
 * Evaluate conditional formatting rules against a record.
 * Returns a CSSProperties object for the first matching rule, or empty object.
 * Supports all three historical rule shapes (spec `{ condition, style }`,
 * ObjectUI `{ expression, … }`, native `{ field, operator, value, … }`).
 *
 * Thin wrapper over `@object-ui/core`'s `resolveConditionalFormatting`, which
 * evaluates every predicate on the canonical CEL engine (with a legacy-dialect
 * fallback) so a list view speaks the same expression dialect the server does
 * (issue #1584 / ADR-0058). Kept exported for back-compat with consumers that
 * evaluate formatting outside the ListView component.
 *
 * @param scope  Extra top-level scope (the host predicate scope) bound
 *               alongside the row, so `features.*` / `current_user.*`
 *               conditions resolve as they do on grid rows / kanban cards.
 * @param fields The object's field definitions, so a rule comparing a relation
 *               field sees the stored foreign key rather than the record
 *               `$expand` substituted for it (see `toPredicateRecord`).
 */
export function evaluateConditionalFormatting(
  record: Record<string, unknown>,
  rules?: ListViewSchema['conditionalFormatting'],
  scope?: Record<string, unknown>,
  fields?: unknown,
): React.CSSProperties {
  return resolveConditionalFormatting(record, rules as any, scope, fields as never) as React.CSSProperties;
}

// Default English translations for fallback when I18nProvider is not available.
//
// Every row whose key the `en` pack also defines must stay byte-identical to it,
// or the same control is labelled one way here and another in the console.
// Enforced since objectui#4401 by
// `app-shell/src/__tests__/defaults-maps-mirror-en-pack.test.tsx`.
//
// Exported for that gate — the same reason
// `DETAIL_DEFAULT_TRANSLATIONS` and `COLLAB_DEFAULT_TRANSLATIONS` are exported
// from their packages. The gate cannot live in `@object-ui/i18n` (that would
// invert the dependency, see `gantt-count-interpolation-4157.test.ts`), so it
// reads this map from downstream instead of parsing this file's text.
export const LIST_DEFAULT_TRANSLATIONS: Record<string, string> = {
  'list.recordCount': '{{count}} records',
  'list.recordCount_one': '{{count}} record',
  'list.recordCount_other': '{{count}} records',
  'list.calendarRecordCount': '{{count}} records loaded for these dates',
  'list.calendarRecordCount_one': '{{count}} record loaded for these dates',
  'list.calendarRecordCount_other': '{{count}} records loaded for these dates',
  'list.noItems': 'No items found',
  'list.noItemsMessage': 'There are no records to display. Try adjusting your filters or adding new data.',
  // First-run (truly empty, no filter/search) vs filtered-to-empty. Showing
  // "adjust your filters" to a brand-new user with nothing to adjust is wrong.
  'list.firstRunTitle': 'Nothing here yet',
  'list.firstRunMessage': 'Create your first record to get started.',
  'list.noMatches': 'No matching records',
  'list.noMatchesMessage': 'No records match your current filters or search. Try adjusting or clearing them.',
  'list.clearSearch': 'Clear search',
  // objectstack#28908 — the empty state's way out of a filter the reader applied.
  'list.clearFilters': 'Clear filters',
  // Emptied by the VIEW's own declared filter, with no user filter or search
  // applied (objectui#11687): the "your filters" wording above would name
  // filters the user never set.
  'list.viewFilterNoMatchesMessage': 'No records match this view’s filter.',
  // objectstack#25898 — emptied by a view filtered to the signed-in user (a
  // "my …" view): the caller has none yet, which is not "no match".
  'list.ownedNoneTitle': 'Nothing of yours yet',
  'list.ownedNoneMessage': 'This view lists only records that are yours, and you don’t have any yet.',
  // …and an unfiltered empty list for a caller who may not create: the
  // first-run invitation would offer what they cannot do, over an object that
  // may hold records they cannot see.
  'list.noneVisibleTitle': 'No records you can see',
  'list.noneVisibleMessage': 'There are no records here that you have access to. If you expected to see some, ask your administrator for access.',
  'list.loading': 'Loading records…',
  // Load FAILED (network / server error) — distinct from empty. Offer retry.
  'list.loadErrorTitle': 'Couldn\u2019t load records',
  'list.loadErrorMessage': 'Something went wrong while loading this data. Check your connection and try again.',
  // Load DENIED — the server answered, with a 403/401. Blaming the network
  // here sends users chasing connectivity ghosts.
  'list.loadErrorForbiddenTitle': 'You don’t have access',
  'list.loadErrorForbiddenMessage': 'You don’t have permission to view these records. Contact your administrator if you think you should have access.',
  'list.loadErrorUnauthorizedTitle': 'Sign in required',
  'list.loadErrorUnauthorizedMessage': 'Your session has expired or you are signed out. Sign in again to view these records.',
  // Load REJECTED — the server answered 400: the request itself is malformed
  // (usually a stored filter it cannot parse). Retrying resends the same bad
  // request, so the copy points at the filter instead of the network.
  'list.loadErrorRejectedTitle': 'This view’s query was rejected',
  'list.loadErrorRejectedMessage': 'The server could not process this view’s filter or query options. Clearing the filters usually fixes it; if the view is saved this way, an administrator needs to correct it.',
  // objectstack#31893 — a 400 `INVALID_FIELD` that names the refused field.
  'list.loadErrorUnknownColumnMessage': 'The column “{{column}}” shows the field “{{field}}”, which {{object}} does not have. An administrator needs to correct or remove the column in this view.',
  'list.loadErrorUnknownFieldMessage': 'This view’s query names the field “{{field}}”, which {{object}} does not have. Clearing the filters usually fixes it; if the view is saved this way, an administrator needs to correct it.',
  'list.loadErrorConditionRefusedMessage': 'The condition on “{{field}}” cannot be used in this list. Remove it to see the list. If the view itself sets it, an administrator has to change the view.',
  'list.loadErrorRelatedLimitTitle': 'Too many related records match',
  'list.loadErrorRelatedLimitMessage': 'More than {{limit}} records in “{{lookup}}” match this filter. Narrow the condition on “{{lookup}}” to see this list.',
  'list.loadErrorRelatedUnsupportedTitle': 'This list cannot be filtered by a related record’s field',
  'list.loadErrorRelatedUnsupportedMessage': 'Remove the condition on a field of “{{lookup}}” and filter by a field of this list instead.',
  'list.loadErrorRelatedClosedTitle': 'This list cannot be filtered by a field of “{{lookup}}”',
  'list.loadErrorRelatedClosedMessage': 'The records in “{{lookup}}” are not open to filtering. Remove the condition on “{{lookup}}” to see this list. If the view itself sets it, an administrator has to change the view.',
  // Load DENIED BY THE OBJECT — the server answered 404 `OBJECT_API_DISABLED`
  // or 405 `OBJECT_API_METHOD_NOT_ALLOWED`. This is not "no records", not a
  // permission grant anyone can give, and not something a retry can change:
  // the object's `enable` block withholds the API, for every user, permanently.
  // Say that, because the alternative reads as an empty list (objectui#4408).
  'list.loadErrorApiDisabledTitle': 'This object isn’t available through the API',
  'list.loadErrorApiDisabledMessage': 'This page can’t load its records because the object is not exposed through the API. That is a setting on the object itself, not a permission — an administrator has to enable API access for it before this page can work.',
  'list.retry': 'Retry',
  // objectui#10881 — the refusal of a grouped grid over a data source that
  // cannot answer the group header query. Borrowed from the `grid.*`
  // namespace: `ObjectGrid` refuses with the same sentence, and one refusal
  // should not get two translations that can drift apart.
  'grid.grouping.needsHeaderQuery':
    'This view is grouped, but its data source does not implement queryGroupHeaders, so the groups cannot be counted. Remove the grouping to show the records.',
  // The bare NOUN, for the search button's tooltip. It is deliberately NOT the
  // input placeholder: that is `table.search` below (objectui#4375).
  'list.search': 'Search',
  // Placeholder of the search popover's input. Borrowed from the `table.*`
  // namespace rather than minted as `list.searchPlaceholder`, on the same
  // reasoning as `detail.recordDetail` below: `table.search` is already THE
  // search-input placeholder key in this repo — `data-table`, `RecordPickerDialog`
  // and `PeoplePicker` all render it — and one control should not get two
  // translations that can drift apart in a locale.
  //
  // Until objectui#4375 this read `t('list.search') + '...'`, so the ellipsis was
  // a literal concatenated in code: it stayed ASCII in all ten locales (on a
  // screen where objectui#3878 had converged everything else on U+2026), and no
  // pack could opt out of it — sharpest in `ar`, which got a left-to-right run
  // appended to right-to-left text. As a pack value the ellipsis is the ar
  // pack's own (`بحث…`) and the bidi algorithm places it at the logical end.
  //
  // Byte-identical to `en`, like every entry here — a provider-less host renders
  // THIS copy, so a divergence would make the two paths disagree on one control.
  'table.search': 'Search…',
  'list.filter': 'Filter',
  'list.filterRecords': 'Filter Records',
  // The Filter trigger's accessible name while filters are active: its
  // `aria-label` replaces the count badge in the name, so the count rides
  // here (objectui#12500). A count family, like `list.recordCount`.
  'list.filterActive': 'Filter, {{count}} active',
  'list.filterActive_one': 'Filter, {{count}} active',
  'list.filterActive_other': 'Filter, {{count}} active',
  'list.sort': 'Sort',
  'list.sortRecords': 'Sort Records',
  'list.sortByIdSuffix': '(by ID)',
  // objectui#12528 — the one line under the sort rows while the current sort
  // names a linked column (shown with the `(by ID)` suffix above).
  'list.sortRelationalPicked': 'A linked column sorts by the stored ID, not the name shown.',
  // objectui#4294 — the remedy sentence must match `en`'s byte for byte. It is
  // this copy, not the pack, that renders on a provider-less host (and in this
  // package's own tests), so a pack-only reword would leave the old advice —
  // "add a formula field" — on the exact surface the card is about.
  //
  // That byte-identity is no longer hand-held: objectui#4401 generalized
  // #3440's collaboration gate to this table, so a pack-only reword now fails
  // in `app-shell/src/__tests__/defaults-maps-mirror-en-pack.test.tsx`. (What
  // #4294 recorded here — that `check:i18n-keys` judges inline
  // `t(key, { defaultValue })` options and never a `createSafeTranslation`
  // table — is still true of that script; it is simply no longer the only
  // thing looking.)
  'list.sortRelationalHint':
    'Columns that link to another record are not listed: they can only be sorted by the stored ID, not by the name shown in the cell. To sort by that name, denormalize it onto this object as a stored field, written when the source changes, and sort by that. Not a formula field: it is virtual, so no column is stored for it and the server refuses to sort by one.',
  // objectui#4396 — the sort popover's reset action. Read bare
  // (`t('list.resetSortToDefault')`, no inline `defaultValue`), so before this
  // row a provider-less host rendered the raw key as the menu item's label.
  'list.resetSortToDefault': 'Reset to view default',
  'list.group': 'Group',
  'list.groupBy': 'Group By',
  'list.export': 'Export',
  'list.exportAs': 'Export as {{format}}',
  // The disabled Export entry's reason and link (objectstack#44901, `./exportGrant`).
  'list.exportGrantNeeded': 'Exporting needs its own permission. You can turn it on in a permission set.',
  'list.openPermissionSets': 'Open permission sets',
  // The export doors' refusal sentence, shared with `ObjectGrid` and
  // `RelatedList`. Byte-identical to the `en` pack.
  'view.exportNotPermitted': 'You don’t have permission to export these records. Contact your administrator if you think you should be able to.',
  'view.exportColumnsLeftOut': 'The exported file leaves out {{columns}}. You don’t have permission to export the records these columns come from. Contact your administrator if you think you should be able to.',
  'view.exportColumnsNotPermitted': 'You don’t have permission to export the records these columns come from: {{columns}}. Contact your administrator if you think you should be able to.',
  'view.exportColumnsSwitchedOff': 'These columns can’t be exported: {{columns}}. The records they come from are not open to export.',
  'view.exportColumnsNotServed': 'The exported file leaves out {{columns}}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove these columns to stop seeing this message.',
  'view.exportColumnsNothingToWrite': 'These columns hold nothing that can be exported: {{columns}}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove them, show at least one other column, and export again.',
  'view.exportNoFile': 'No file was exported. {{reasons}}',
  'view.exportFewerRecords': 'The exported file holds {{held}} of {{total}} records. To export the others, filter the list and export again.',
  'view.exportTooLarge': 'Filter the list or show fewer columns, then export again. No file was made, because it would be too large.',
  // Between the column names of the sentences above.
  'validation.formInvalidJoiner': ', ',
  'list.color': 'Color',
  'list.rowColor': 'Row Color',
  'list.colorByField': 'Color by field',
  'list.clear': 'Clear',
  'list.none': 'None',
  'list.hideFields': 'Hide fields',
  'list.showAll': 'Show all',
  'list.pullToRefresh': 'Pull to refresh',
  'list.refresh': 'Refresh',
  'list.refreshing': 'Refreshing…',
  'list.dataLimitReached': 'Showing first {{limit}} records. More data may be available.',
  'list.addRecord': 'Add record',
  'list.tabs': 'Tabs',
  'list.allRecords': 'All Records',
  'list.sittingInQueue': 'In a queue',
  'list.sittingInQueueHint': 'Show only records waiting in a queue for someone to claim them',
  'list.share': 'Share',
  'list.sharingLockedBy': 'Locked by {{user}}',
  'list.print': 'Print',
  // objectui#4462 — the Print button's tooltip/aria sentence. Borrowed from
  // `common.*` (like the `table.*`/`grid.*`/`detail.*` rows here) because the
  // identical sentence labels the report viewer's Print button and the
  // dashboard's print action: one control semantic, one translation. Byte-
  // identical to `en.common.printDialogHint` — enforced by
  // `app-shell/src/__tests__/defaults-maps-mirror-en-pack.test.tsx`.
  'common.printDialogHint': 'Opens your browser’s print dialog (not a PDF export)',
  'list.hideFieldsTitle': 'Hide Fields',
  'table.rowsPerPage': 'Rows per page',
  // The card menu of a gallery whose cards lead to another record (objectstack#46178).
  'table.open': 'Open',
  'grid.openMenu': 'Open menu',
  'grid.toolbar.densityMode': 'Density',
  'grid.toolbar.densityCompact': 'Compact',
  'grid.toolbar.densityComfortable': 'Comfortable',
  'grid.toolbar.densitySpacious': 'Spacious',
  'grid.toolbar.densityCycleHint': '{{label}} (click to cycle)',
  'grid.toolbar.densityCycleShortHint': 'Click to cycle',
  // The toolbar's Display control (objectui#12423).
  'list.display': 'Display',
  'list.options': 'Options',
  'list.layout': 'Layout',
  'list.resetToViewDefault': 'Reset to view default',
  // The draft preview's note on a sort or filter it left out (objectstack#34807).
  'list.draftOnlyQueryDropped': 'Not filtered or sorted by {{fields}}: it exists only in the draft until you publish.',
  // The note on a condition whose related field is gone or hidden (objectstack#43834).
  'list.relatedConditionLeftOut': 'A field in this filter is not available. The list is shown without that condition.',
  // The note on view fields a disabled package withholds (objectstack#34901).
  'list.withheldFieldsLeftOut': 'Not shown, filtered, sorted or grouped by {{fields}}: the package that adds it is disabled. It comes back when the package is enabled.',
  // Heading of the record-detail overlay this view opens when a child view's
  // row is clicked (objectui#3426). Borrowed from the `detail.*` namespace
  // rather than minted as `list.recordDetail`: `NavigationOverlay` already
  // resolves `detail.recordDetail` for hosts that pass no title, and one
  // heading on one control should not get two translations that can drift
  // apart. Both entries must exist HERE too — a provider-less host (a
  // standalone list, this package's own tests) never reaches the locale packs.
  'detail.recordDetail': 'Record Detail',
  'detail.recordDetailWithLabel': '{{label}} Detail',
};

/**
 * Safe wrapper for useObjectTranslation that falls back to English defaults
 * when I18nProvider is not available (e.g., standalone usage outside console).
 *
 * Delegates to `@object-ui/i18n`'s `createSafeTranslation`. The local copy
 * this replaced wrapped the hook in try/catch — the very thing the comment on
 * `useListViewObjectLabel` below warns against (objectui#2879).
 *
 * Exported for this package's `ObjectGallery` only (objectui#12217), which
 * draws `ListEmptyState`'s `list.*` copy when no `ListView` is around it; the
 * package barrel does not re-export it.
 */
export const useListViewTranslation = createSafeTranslation(
  LIST_DEFAULT_TRANSLATIONS,
  'list.recordCount',
);

/**
 * Thin selector over useObjectLabel. The underlying hook is provider-safe
 * (optional context + global i18n fallback), so no try/catch — wrapping a
 * hook call in try/catch violates rules-of-hooks: a throw after other hooks
 * ran would desync hook order on the next render (same fix as
 * fields#useFieldLabel, objectui#2595).
 */
function useListFieldLabel() {
  const { fieldLabel, actionLabel, objectLabel } = useObjectLabel();
  return { fieldLabel, actionLabel, objectLabel };
}

/**
 * The page size a PAGED list falls back to when no usable one is declared: the
 * flat grid view, which this component pages on the server (`paginate`), so
 * the window it fetches is the page on screen and the size it hands the child
 * grid's pager (objectui#9853, ruling 5824040487, structure B: "page size"
 * means one page only where there is a pager).
 *
 * READ from `@objectstack/spec`, not restated, the same read `ObjectGrid`
 * makes: `LIST_VIEW_DEFAULT_PAGE_SIZE` is the value the protocol's pagination
 * config fills in for an undeclared `pageSize`.
 */
const DEFAULT_LIST_DISPLAY_PAGE_SIZE = LIST_VIEW_DEFAULT_PAGE_SIZE;

/**
 * Who locked the view configuration, when the `sharing` block names someone —
 * the one live key of the spec's `ViewSharingSchema`, and the only thing the
 * toolbar's sharing indicator draws.
 *
 * objectstack#29037 retired the block's ownership `type` (ADR-0049): this
 * indicator was its one reader, and it labelled a view "Personal view" that
 * every user who can read the object was shown, because nothing restricts a
 * view to one user. No view is labelled personal or shared any more; a block
 * without `lockedBy` draws nothing.
 */
function sharingLockedBy(sharing: { lockedBy?: unknown } | undefined): string | undefined {
  const lockedBy = sharing?.lockedBy;
  return typeof lockedBy === 'string' && lockedBy !== '' ? lockedBy : undefined;
}

/**
 * The `$top` of the ONE unpaged fetch a list view makes when no usable page
 * size is declared: every view this component does not page on the server
 * (`paginate` is false), which is every kind but the flat grid, plus a grouped
 * grid's window. Those views have no pager, so rows past this number are not
 * reachable at all (`dataLimitReached` says so).
 *
 * A fetch batch, ⛔ not a page size (objectui#9853, ruling 5824040487,
 * structure B): its value is kept, and it does not follow the display default,
 * so no view silently loses reachable records when the protocol's page size
 * moves. A DECLARED `pagination.pageSize` still sizes this fetch on every
 * view but a windowed calendar; only the undeclared fallback is split by kind.
 * A calendar with a start date bound walks its visible days in steps of this
 * batch whatever page size is declared, so a declared size no longer sizes its
 * fetch (`calendarWindowed`, objectui#12081).
 *
 * Exported for pins that assert "the fetch batch" rather than its value
 * (objectui#9853, ruling record 5909000462); the package index does not
 * re-export it.
 */
export const DEFAULT_LIST_FETCH_BATCH_SIZE = 100;

/**
 * The view's kanban block, as the board branch reads it: the spec's block
 * alone. It was merged over the legacy `options.kanban` bag, per key, until
 * #25923 retired the bag (objectui#10380's underlay); a stored bag is folded
 * onto the block by the spec's D2 conversion before a row is served. One
 * reading for the branch and for `kanbanLanesPaged`, so the lane the board is
 * built on and the lane its query is gated on are one answer.
 */
function kanbanBlockOf(schema: ListViewSchema): Record<string, any> {
  return { ...(schema.kanban || {}) };
}

/** objectstack#36423 — the board's `kanban.cardFooter` as its two members, absent ones off. */
type BoardCardFooter = { comments?: boolean; attachments?: boolean };
function boardCardFooterOf(block: Record<string, any> | undefined): BoardCardFooter {
  const footer = block?.cardFooter;
  if (!footer || typeof footer !== 'object' || Array.isArray(footer)) return {};
  return {
    ...(footer.comments === true ? { comments: true } : {}),
    ...(footer.attachments === true ? { attachments: true } : {}),
  };
}

/**
 * The `cardFooter` a footer toggle writes: the member on (`true`) or gone, and
 * no block at all (`undefined`, "the block without this key") once neither is on.
 */
function nextCardFooter(current: BoardCardFooter, member: keyof BoardCardFooter, on: boolean): BoardCardFooter | undefined {
  const next: BoardCardFooter = { ...current };
  if (on) next[member] = true;
  else delete next[member];
  return next.comments || next.attachments ? next : undefined;
}

/**
 * The host-composed `rowActionDefs` (objectui#8653): declared on no list
 * mirror because the spec refuses it by name, so this is its one narrow cast,
 * typed as the `object-grid` child that consumes it declares it.
 */
function hostRowActionDefsOf(schema: ListViewSchema): DataTableSchema['rowActionDefs'] {
  return (schema as Pick<DataTableSchema, 'rowActionDefs'>).rowActionDefs;
}

/**
 * The board's lane field: the block's `groupByField`, else the object's
 * declared lifecycle (ADR-0085 `stageField`, through the shared detector).
 */
function kanbanLaneFieldOf(schema: ListViewSchema, objectDef: unknown): string | undefined {
  return kanbanBlockOf(schema).groupByField || detectStatusField(objectDef as any) || undefined;
}

/** The lane statistics that aggregate a field (`KanbanLaneSummarySchema`). */
const LANE_STATISTIC_AGGREGATES = ['sum', 'avg', 'min', 'max'] as const;

/**
 * objectstack#36370, objectstack#36880 — may a board's lane statistic `fn`
 * aggregate a field of `type`? The aggregate × field-type table's row for
 * that function, the verdict `@objectstack/lint` gives `kanban.summary` (a
 * percent does not add, a formula stores no value; `min` / `max` also take a
 * date, a date-time or a time), less the spec's boolean class
 * (`BOOLEAN_VALUE_TYPES`, objectstack#36520): a board aggregates values, not
 * yes / no counts.
 */
function laneStatisticAccepts(fn: (typeof LANE_STATISTIC_AGGREGATES)[number], type: unknown): boolean {
  return typeof type === 'string' && !BOOLEAN_VALUE_TYPES.has(type)
    && isAggregateCompatibleWithFieldType(fn, type);
}

/**
 * How many of the view's columns a card carries when the kanban block names
 * no card fields of its own (objectui#12619).
 */
export const KANBAN_VIEW_CARD_FIELD_COUNT = 2;

/**
 * The card fields a board takes from the VIEW's columns (objectui#12619): the
 * first {@link KANBAN_VIEW_CARD_FIELD_COUNT} that are not the card's title,
 * its lane or its owner, by field name.
 *
 * The board used to be handed the view's columns whole, as entries — and a
 * view's columns are `{ field }` objects as often as names, which the card
 * reads as field names, so a card over `[{ field: 'name' }, { field:
 * 'account' }, …]` drew nothing below its title. Names only, here, through the
 * same `columnIdentity` the grid and this view's `$select` read a column by.
 * The kanban block's own `columns` is the author's card list and is not cut.
 */
function kanbanCardFieldsFromView(columns: readonly unknown[], skip: ReadonlyArray<string | undefined>): string[] {
  const skipped = new Set(skip.filter((name): name is string => !!name));
  const out: string[] = [];
  for (const column of columns) {
    const name = columnIdentity(column);
    if (!name || skipped.has(name) || out.includes(name)) continue;
    out.push(name);
    if (out.length === KANBAN_VIEW_CARD_FIELD_COUNT) break;
  }
  return out;
}

/**
 * The field a `400 INVALID_FIELD` load failure refused, or `null`
 * (objectstack#31893).
 *
 * Read from the answer's structured `details.field` only: `@objectstack/rest`
 * answers the refusal flat (`{ error, code, field, object }`), and both list
 * read paths keep that body on `details` (`@objectstack/client`'s wrapper, and
 * the adapter's raw `$expand`/`$search` branch). ⛔ Never the sentence: its
 * wording is the server's and moves with it. Any other code, or an
 * `INVALID_FIELD` that names no field, answers `null` and keeps the generic
 * rejected panel.
 */
function refusedQueryField(err: unknown): string | null {
  const e = err as { code?: unknown; details?: { field?: unknown } } | null | undefined;
  if (e?.code !== 'INVALID_FIELD') return null;
  const field = e.details?.field;
  return typeof field === 'string' && field.trim() !== '' ? field : null;
}

/** What the server states about a related-record condition it refused (objectstack#43834). */
type RefusedRelatedCondition =
  | { reason: 'relation_filter_limit'; field: string; limit: number }
  | { reason: 'relation_filter_unsupported'; field: string }
  /** The data API does not list the records these reference fields lead to. */
  | { reason: 'object_not_listed'; lookups: readonly string[] }
  /** The server does not filter by the related field a condition through these reference fields names, as a formula field. */
  | { reason: 'field_not_filtered'; lookups: readonly string[] }
  /** The server does not check the list's own condition on this field, as on a formula field (objectstack#45129). */
  | { reason: 'own_condition'; field: string }
  /** The server refused a field the listed object has, and not (only) a condition on it: the general panel, without a retry. */
  | { reason: 'own_use' };

/** What the refused query asked for, to tell whose refusal it was. */
interface RefusedListQuery {
  objectName: string | undefined;
  /** The filter's conditions on related records. */
  related: () => ReadonlyArray<NonNullable<ReturnType<typeof parseRelatedColumn>>>;
  /**
   * What of the query's own a refusal of this field of the listed object may be
   * about: `condition` when the object has the field and the filter alone names
   * it, `other` for any other use of it, `null` when the query does not order,
   * group, bound, search or filter by it. A field it only reads is `null`: a
   * read is refused only for a field the object does not have.
   */
  ownUse: (field: string) => 'condition' | 'other' | null;
}

/**
 * Why the server refused a condition on a related record's field, or one on a
 * field the listed object has (objectstack#45129), or `null` for any other
 * failure (objectstack#43834). Read from the answer's structured
 * `details` only, never its sentence, as {@link refusedQueryField} does.
 *
 * An object whose `enable` closes its list, one of a disabled package, and a
 * field that cannot be filtered by, answer under the same codes whether they
 * are the listed object's or a related one's. The answer's `object` is the one it is about, so another name
 * than the listed object's says that a condition on a related record was
 * refused. Its `field`, on `INVALID_FIELD`, is the related record's field, and
 * so tells which condition it was among several that reach that object.
 *
 * A lookup may lead back to the listed object. The name then tells nothing, and
 * the refusal is a condition's only when one names that field and the query
 * asks for it in no other way the server refuses.
 */
function refusedRelatedCondition(err: unknown, query: RefusedListQuery): RefusedRelatedCondition | null {
  const e = err as { code?: unknown; details?: { reason?: unknown; field?: unknown; limit?: unknown; object?: unknown } } | null | undefined;
  const closed = isApiAccessDeniedError(err) || e?.code === 'OBJECT_PACKAGE_DISABLED';
  if (closed || e?.code === 'INVALID_FIELD') {
    const { object, field } = e?.details ?? {};
    if (!query.objectName || typeof object !== 'string' || object === '') return null;
    const ofTheList = object === query.objectName;
    if (ofTheList) {
      if (closed || typeof field !== 'string') return null;
      const use = query.ownUse(field);
      if (use) return use === 'condition' ? { reason: 'own_condition', field } : null;
    }
    const reaching = query.related().filter((c) => c.target === object);
    const named = closed ? [] : reaching.filter((c) => c.field === field);
    if (ofTheList && named.length === 0) return null;
    const lookups = [...new Set((named.length > 0 ? named : reaching).map((c) => c.lookup))];
    return { reason: closed ? 'object_not_listed' : 'field_not_filtered', lookups };
  }
  if (e?.code !== 'INVALID_FILTER') return null;
  const { reason, field, limit } = e.details ?? {};
  if (typeof field !== 'string') return null;
  if (reason === 'relation_filter_unsupported') return { reason, field };
  return reason === 'relation_filter_limit' && typeof limit === 'number' ? { reason, field, limit } : null;
}

/**
 * The view column whose field is `field`, by the same `columnIdentity` the
 * `$select` projection reads a column by (objectstack#31893). A bare-string
 * column has no authored label, so it answers `{ label: undefined }`.
 */
function refusedFieldColumn(
  columns: unknown,
  field: string,
): { label?: string | Record<string, string> } | null {
  if (!Array.isArray(columns)) return null;
  for (const column of columns) {
    if (columnIdentity(column) !== field) continue;
    return typeof column === 'object' && column !== null
      ? { label: (column as { label?: string | Record<string, string> }).label }
      : {};
  }
  return null;
}

/**
 * The record field holding a record's owner, when the object has one
 * (objectui#12619) — the board shows the owner's avatar off it. Read from the
 * spec's own declaration, never guessed: `resolveInjectedSystemColumns` answers
 * whether the object's ownership model gives its records an owner, and
 * `SystemFieldName.OWNER_ID` names the field the platform injects for it. The
 * object definition has to declare that field too, or there is nothing to read.
 */
/**
 * Does a `search` on this object resolve to at least one field? (objectui#12966)
 *
 * The platform refuses a non-blank `search` over an object whose resolved
 * search set is empty with `400 INVALID_FIELD` (`param: 'search'`) — a
 * junction object of two lookups and a composed formula title is the common
 * shape — so the toolbar does not offer a quick-search box there.
 *
 * The answer is the spec's `resolveSearchFieldResolution`, run over the inputs
 * the engine gives it: the object's field map with every `internal: true`
 * field left out (the engine never scans one) and the OBJECT's declared
 * `searchableFields`. ⛔ No second list of searchable types lives here.
 * `displayField` is not passed: it orders the auto-default set and never
 * changes its membership. The record pickers ask the same question through
 * `@object-ui/fields`' `objectResolvesSearch`, which is this function's twin.
 *
 * The VIEW's `searchableFields` is not an input: the toolbar sends it as the
 * `$searchFields` override, which the server intersects with the set resolved
 * here and refuses outside it, so it narrows a non-empty set and can never make
 * an empty one searchable.
 *
 * `undefined` = the schema is not known (none, or no field map): the toolbar
 * keeps the box, as it did before.
 */
function objectResolvesSearch(objectDef: unknown): boolean | undefined {
  if (!objectDef || typeof objectDef !== 'object') return undefined;
  const def = objectDef as { fields?: unknown; searchableFields?: unknown };
  const raw = def.fields;
  if (!raw || typeof raw !== 'object') return undefined;
  // Keyed by name or an array of named definitions — the two shapes this file
  // already reads `objectDef.fields` in.
  const entries: Array<[unknown, unknown]> = Array.isArray(raw)
    ? raw.map((f) => [(f as { name?: unknown } | null)?.name, f])
    : Object.entries(raw as Record<string, unknown>);
  const fields: Record<string, SearchFieldMeta> = {};
  for (const [name, meta] of entries) {
    if (typeof name !== 'string' || !meta || typeof meta !== 'object') continue;
    if ((meta as { internal?: unknown }).internal === true) continue;
    fields[name] = meta as SearchFieldMeta;
  }
  const searchableFields = Array.isArray(def.searchableFields)
    ? def.searchableFields.filter((f): f is string => typeof f === 'string')
    : undefined;
  return resolveSearchFieldResolution({ fields, searchableFields }).allowed.length > 0;
}

function kanbanOwnerFieldOf(objectDef: any): string | undefined {
  if (!objectDef || typeof objectDef !== 'object') return undefined;
  if (!resolveInjectedSystemColumns(objectDef).owner) return undefined;
  return objectDef.fields?.[SystemFieldName.OWNER_ID] ? SystemFieldName.OWNER_ID : undefined;
}

/**
 * The rows of one `find` answer, in every envelope this view's fetch accepts: a
 * bare array, or an object carrying `data`, `records` or `value`. One reader
 * for the single window and for the calendar's date-window walk
 * (objectui#12081), so the two accept the same answers.
 */
function readListRows(results: unknown): any[] {
  if (Array.isArray(results)) return results;
  if (results && typeof results === 'object') {
    if (Array.isArray((results as any).data)) return (results as any).data;
    if (Array.isArray((results as any).records)) return (results as any).records;
    if (Array.isArray((results as any).value)) return (results as any).value;
  }
  return [];
}

/**
 * What the contract admits as a page size. The spec's view pagination config
 * declares the member a POSITIVE INTEGER with a default, and the spec's own
 * suite pins the refusals under the names `should reject zero pageSize` and
 * `should reject negative pageSize`; the `limit` that this package's
 * `ElementDataSourceMapping` lowers `pagination.pageSize` into is declared
 * positive as well. So `0` is not a spelling whose meaning this renderer may
 * choose — it is a value the contract already refuses.
 */
function isUsablePageSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * The ONE resolver for this view's page size, for the reason objectui#9853
 * gave when it landed the same shape on `ObjectGrid`: one resolver at every
 * entry is what keeps the answer single.
 *
 * Before objectui#9897 this was a bare `??` chain, and `??` rejects only
 * `null` and `undefined` — so an authored `pageSize: 0` was not nullish and
 * survived as a real page size, reaching every consumer of the resolved value.
 * Measured in this renderer over a twelve-row fixture rather than inferred:
 * `$top: 0` went out on the wire, the data source was asked for nothing,
 * nothing came back, and the view drew its EMPTY STATE — the child grid never
 * rendered at all, so there was no table, no record-count bar and no pager,
 * and nothing on screen named the cause. A negative goes out the same way
 * (`$top: -10`). A non-integer is worse than silent: `25.5` reached the wire,
 * became the child grid's page size, and turning the page asked for a
 * fractional `$skip`.
 *
 * Picks by PRECEDENCE first — a size chosen at runtime through the
 * rows-per-page control outranks the authored one — and validates the winner
 * once. The `??` here is deliberate and is not the defect: it picks by
 * PRESENCE, so an explicit `0` is SEEN by the guard instead of being skipped
 * by falsiness. Skipping it is what a `||` would do, and quietly substituting
 * a number the author never wrote is the quieter half of this same defect.
 *
 * ⚠️ The refusal is FAIL-SOFT on purpose. Throwing would take out the whole
 * list over one declaration, which is a worse outcome than the defect. The
 * value is dropped, this view's own default is used, and
 * `describeRefusedPageSize` states it once through the channel this component
 * already uses for "you declared it, the renderer dropped it". ⛔ Not a silent
 * clamp: without the loud half this is a substitution the author cannot see.
 */
function resolvePageSize(chosen: unknown, authored: unknown, fallback: number): number {
  const candidate = chosen ?? authored;
  return isUsablePageSize(candidate) ? candidate : fallback;
}

/**
 * The diagnostic half. `null` means "nothing to say" — an absent key is not a
 * mistake, and a usable page size is not either, so the message is CONDITIONAL
 * and the silence controls in the pin are what keep it from being an always-on
 * marker that states nothing.
 *
 * ⛔ NOT a second guard: the predicate lives once, in `isUsablePageSize`, and
 * this reads it. Two predicates would be free to drift, and the drift would be
 * invisible — a value refused by one and admitted by the other.
 */
function describeRefusedPageSize(
  chosen: unknown,
  authored: unknown,
  objectName: unknown,
  paged: boolean,
): string | null {
  const candidate = chosen ?? authored;
  if (candidate === undefined || candidate === null) return null;
  if (isUsablePageSize(candidate)) return null;
  const where =
    typeof objectName === 'string' && objectName ? `list-view on ${objectName}` : 'list-view';
  const fellBackTo = paged
    ? `its default page size (${DEFAULT_LIST_DISPLAY_PAGE_SIZE})`
    : `its default fetch batch (${DEFAULT_LIST_FETCH_BATCH_SIZE}), since this view does not page`;
  return (
    `[ObjectUI] ListView pagination: ${where} declared pageSize: ${String(candidate)}, `
    + 'which is not a positive integer. A page size must be a positive integer '
    + '(the spec refuses zero and negative values), so it was ignored and this '
    + `list fell back to ${fellBackTo}.`
  );
}

/**
 * objectstack#34807 (ruling 6946403206) — the fields an object definition
 * marks as existing only in the DRAFT. Under the console's draft preview
 * (`?preview=draft`) the host's data source answers `getObjectSchema` with the
 * published document plus each field only the draft declares, carrying this
 * undeclared key. The data door validates every `$select`, `$expand`,
 * `$filter` and `$orderby` name against the PUBLISHED object and answers
 * `400 INVALID_FIELD` for one it does not know, so a single draft-only column
 * used to refuse the whole list. Such a name is left out of every request this
 * component makes and of the Filter and Sort pickers; its column is drawn
 * empty under the field's draft label, and a filter or sort that names it is
 * left out with a note (`list.draftOnlyQueryDropped`).
 *
 * An underscore-private convention between `@object-ui/app-shell`, which sets
 * it, and this package: never an authoring key, never declared, never written
 * back. Outside the preview no definition carries it, and every reader below
 * answers exactly as it did before.
 */
const DRAFT_ONLY_FIELD_KEY = '_draftOnly';
const NO_DRAFT_ONLY_FIELDS: ReadonlySet<string> = new Set<string>();
/** No field that holds several values is known (yet). */
const NO_MULTI_VALUE_FIELDS: ReadonlySet<string> = new Set<string>();
const NO_DRAFT_ONLY_QUERY_DROPS: readonly string[] = [];

/** The names `objectDef` marks {@link DRAFT_ONLY_FIELD_KEY}, in either field-map shape. */
export function readDraftOnlyFieldNames(objectDef: unknown): ReadonlySet<string> {
  const raw = (objectDef as { fields?: unknown } | null | undefined)?.fields;
  if (!raw || typeof raw !== 'object') return NO_DRAFT_ONLY_FIELDS;
  const entries: Array<[unknown, unknown]> = Array.isArray(raw)
    ? raw.map((f) => [(f as { name?: unknown } | null)?.name, f])
    : Object.entries(raw as Record<string, unknown>);
  const names = new Set<string>();
  for (const [name, def] of entries) {
    if (typeof name === 'string' && !!def && typeof def === 'object'
        && (def as Record<string, unknown>)[DRAFT_ONLY_FIELD_KEY] === true) names.add(name);
  }
  return names.size > 0 ? names : NO_DRAFT_ONLY_FIELDS;
}

/** Whether a field reference (`owner` or a dotted `owner.name`) starts at a draft-only field. */
function refersToDraftOnlyField(ref: unknown, draftOnly: ReadonlySet<string>): ref is string {
  return typeof ref === 'string' && draftOnly.has(ref.split('.')[0]);
}

/** `fields` (either field-map shape) without the draft-only ones. */
function withoutDraftOnlyFields(fields: unknown, draftOnly: ReadonlySet<string>): any {
  if (Array.isArray(fields)) {
    return fields.filter((f) => !draftOnly.has((f as { name?: unknown } | null)?.name as string));
  }
  if (!fields || typeof fields !== 'object') return fields;
  return Object.fromEntries(Object.entries(fields as Record<string, unknown>).filter(([name]) => !draftOnly.has(name)));
}

/**
 * Field-level READ for the field lists the toolbar offers: the Filter panel's
 * (`filterFields`, objectui#11925), the Sort picker's (`sortFields`,
 * objectui#11943), and since objectui#11984 the list the hide-fields popover,
 * the Group editor and the Row color select share (`allFields`, which the
 * compact toolbar's View settings popover reads too) and the user-filter
 * chips (`filterElements`). The first two lists used to disagree:
 * objectui#11925 wrote this predicate inside the filter memo, so the sort
 * picker never asked it. It now lives once, here, and every list calls it.
 * Which lists exist is re-derived by the enumeration pin in
 * `ListView.fieldListRead-11984.test.tsx`, not by this comment.
 *
 * It is the same call the column gate (`effectiveFields`) makes,
 * `perms.checkField(objectName, field, 'read')`, behind the same gate: until
 * the permission answer has loaded, or with no object to ask about, it answers
 * true. An unanswered policy filters nothing, exactly as the columns defer.
 *
 * A plain function of the permission value and the object name rather than a
 * hook. Every memo that calls it already depends on those two, so none depends
 * on a function's identity (AGENTS.md #10).
 */
export function canReadField(
  perms: ReturnType<typeof usePermissions>,
  objectName: string | undefined,
  field: string,
): boolean {
  return !perms?.isLoaded || !objectName || perms.checkField(objectName, field, 'read');
}

/**
 * Whether the reader's OWN permission answer closes a field, also while a
 * shared view is designed and `canReadField` answers for the definition
 * (objectstack#46825): `ServerReadScope` leaves `getFieldPermissions` the
 * provider's. For what the design does not offer (a sort, a board's lane
 * field) and for a read the server would refuse (a total, a count). A field
 * that one of several roles opens is open.
 */
export function isFieldClosedToReader(
  perms: ReturnType<typeof usePermissions>,
  objectName: string | undefined,
  field: string,
): boolean {
  if (!perms?.isLoaded || !objectName) return false;
  const entries = perms.getFieldPermissions(objectName).filter((entry) => entry.field === field);
  return entries.length > 0 && entries.every((entry) => !entry.read);
}

/**
 * Whether a filter names a field the reader may not use, outside the design of
 * a shared view, where the field may be named (objectstack#46825): one their
 * permission answer closes, or one missing from the definition they are served.
 * `name` is a field of the object, a key inside one (`address.city`) or, by its
 * path, a field of a related record, which its lookup closes too.
 */
export function isConditionFieldClosed(
  perms: ReturnType<typeof usePermissions>,
  objectName: string | undefined,
  def: ServedDefinition,
  name: string,
  inlineRows?: readonly unknown[] | null,
): boolean {
  const closed = (object: string | undefined, field: string) =>
    isFieldClosedToReader(perms, object, field) && !canReadField(perms, object, field);
  const related = parseRelatedColumn(name, def?.fields);
  return closed(objectName, name.split('.')[0]) || (!!related && closed(related.target, related.field))
    || isMissingFromServedDefinition(perms, objectName, def, name, inlineRows);
}

/**
 * Whether the object definition marks a field `hidden: true`: the injected
 * system columns `@objectstack/spec` hides from pickers (`organization_id`,
 * `queue`, the `__search` companion). The toolbar's field lists ask this one
 * predicate. The Filter panel's list and the Sort picker's list leave such a
 * field out unless the current filter or sort already names it, so that row
 * is not blank and can be removed; the hide-fields lists never offer one to
 * add. A plain function of the definition's field map, like `canReadField`.
 */
export function isDeclaredHidden(
  defs: Record<string, { hidden?: unknown } | undefined> | undefined,
  field: string,
): boolean {
  return defs?.[field]?.hidden === true;
}

/**
 * A field's declared `options` (an array of `{ value, label }` or a keyed
 * object) as the array the pickers' value lists read, before the host
 * translates the labels. `undefined` when none are declared.
 */
export function conditionOptionsOf(raw: unknown): Array<{ value: any; label: string; [k: string]: any }> | undefined {
  if (!raw) return undefined;
  return Array.isArray(raw)
    ? raw.map((o: any) => ({
        value: o?.value ?? o,
        label: o?.label ?? String(o?.value ?? o),
        ...(o && typeof o === 'object' ? o : {}),
      }))
    : Object.entries(raw as Record<string, any>).map(([value, meta]) => ({
        value,
        label: (meta as any)?.label || value,
        ...(meta as any),
      }));
}

/** One field the Filter and Sort pickers may name, as the object definition declares it. */
export interface ConditionCandidateField {
  value: string;
  label: string;
  type: string;
  multiple?: boolean;
  options?: any;
  referenceTo?: string;
  displayField?: string;
  currencyField?: string;
  valueDomain?: string;
}

/** The object a field points at; `undefined` when it names none that can be read. */
function referenceTargetNamed(def: unknown): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    // The spec's reader throws on a `reference` that is not a name. One such
    // field must not take the whole list down: its chip keeps the id.
    return undefined;
  }
}

/**
 * The fields an object definition offers the condition controls, in the
 * definition's own order: the base set both pickers narrow (see
 * `candidateFields` in `ListView` for every rule this reads). Shared with any
 * host of the same controls over the same object (the related tab's condition
 * row, objectstack#35892), so the two lists never drift.
 */
export function conditionCandidatesOf(
  defs: Record<string, any>,
  label: (field: string, fallback: string) => string,
  options: (field: string, raw: unknown) => any[] | undefined,
  /** The reader's language, in which a country field's options are named. Absent, it has none. */
  locale?: string,
): ConditionCandidateField[] {
  return Object.entries(defs).map(([key, field]: [string, any]) => ({
    value: key,
    label: label(key, field.label || key),
    type: field.type || 'text',
    // With the type, whether the field's value is a list: the filter
    // offers a multi-value field only the operators the server takes.
    multiple: field.multiple === true,
    options: options(key, field.options),
    // The target by the spec's own rule, as the value picker and the server's
    // `expand` read it: the object `reference` names, and `sys_user` for a
    // `user` field, whose type fixes it, so the definition may leave it out.
    // `referenceTo` is this descriptor's own spelling.
    referenceTo: referenceTargetNamed(field),
    // objectui#10545 — the display field is read in the DECLARED spelling
    // and only in it. `FieldSchema` declares `displayField`; it refuses
    // `display_field` and `reference_field` with `unrecognized_keys`. This is
    // the single spelling `plugin-grid`'s copy set reads
    // (`RELATIONAL_META_READ_SET`, objectui#7155). A stored pre-strict
    // `display_field` is folded onto `displayField` once, at ingestion
    // (`normalizeSchemaReferenceKeys`, objectui#7650), never here.
    //
    // No id column is read: `FieldSchema` declares none for a lookup (it
    // refuses `idField` and `id_field` alike), so the filter's value
    // picker keys the lookup by its own `id` default.
    displayField: field.displayField,
    // ADR-0144 D6: a `record`-mode amount's row pairs with its code
    // field, so the filter compares within one currency.
    ...(recordCurrencyField(field) ? { currencyField: recordCurrencyField(field) } : {}),
    // A text field that holds a country code is filtered by the country list.
    ...(locale && isCountryCodeField(field) ? { valueDomain: field.valueDomain, options: countryChoices(locale) } : {}),
  }));
}

/**
 * The FILTER picker's fields, in the order its list draws them (see
 * `filterFields` in `ListView` for why each rule is there): readable, not
 * declared hidden and not draft-only unless a held condition names it; this
 * list's columns first in column order, then the other business fields, then
 * the system fields, then a hidden field kept by a held condition.
 *
 * A field computed on read closes the list, marked `disabled`: the server
 * refuses a condition on it, so no new one is offered, and the mark still names
 * a condition that is already held on it.
 */
export function filterConditionFieldsOf<T extends { value: string; type: string; disabled?: boolean }>(
  candidates: ReadonlyArray<T>,
  opts: {
    defs: Record<string, { hidden?: unknown; system?: boolean } | undefined> | undefined;
    perms: ReturnType<typeof usePermissions>;
    objectName: string | undefined;
    /** The fields the held filter rows name. */
    held: ReadonlySet<string>;
    /** The list's columns, in the order it shows them. */
    columnOrder: ReadonlyArray<string>;
    draftOnly: ReadonlySet<string>;
  },
): T[] {
  const { defs, perms, objectName, held, columnOrder, draftOnly } = opts;
  const isHidden = (name: string) => isDeclaredHidden(defs, name);
  const isComputed = (field: T) => UNMATERIALIZED_FIELD_TYPES.has(field.type);
  const columnRank = new Map<string, number>();
  for (const name of columnOrder) {
    if (name && !columnRank.has(name)) columnRank.set(name, columnRank.size);
  }
  // 0: a column of this view · 1: another business field · 2: a system
  // field · 3: a hidden field kept only because a held condition names it ·
  // 4: a computed field, which no new condition may name.
  const tierOf = (name: string) =>
    isHidden(name) ? 3 : columnRank.has(name) ? 0 : isSystemManagedField(name, defs?.[name]) ? 2 : 1;
  return candidates
    .filter((f) => canReadField(perms, objectName, f.value))
    .filter((f) => !isHidden(f.value) || held.has(f.value))
    // objectstack#34807 — a draft-only field cannot filter the list (the
    // data door refuses it), so it is not offered; a held condition naming
    // one keeps its row, so it can be removed.
    .filter((f) => !draftOnly.has(f.value) || held.has(f.value))
    .map((field, index) => ({ field, index, tier: isComputed(field) ? 4 : tierOf(field.value) }))
    .sort((a, b) =>
      a.tier - b.tier ||
      (a.tier === 0 ? columnRank.get(a.field.value)! - columnRank.get(b.field.value)! : a.index - b.index),
    )
    .map(({ field, tier }) => (tier === 4 ? { ...field, disabled: true } : field));
}

/** A related record's field as the Filter picker lists it: the mapping its own object's fields take. */
export function relatedConditionFieldOf({ path, label, def }: Pick<RelatedConditionSource, 'path' | 'label' | 'def'>, locale: string): ConditionCandidateField {
  return conditionCandidatesOf({ [path]: def }, () => label, (_field, raw) => conditionOptionsOf(raw), locale)[0];
}

/**
 * The SORT picker's fields (see `sortFields` in `ListView` for why each rule
 * is there): readable, not declared hidden, not relational and one the
 * platform orders by; a field the current sort already names stays listed,
 * removable only. Also says whether a relational field was left out
 * (`excluded`) and whether the current sort names one (`picked`).
 */
export function sortConditionFieldsOf(
  candidates: ReadonlyArray<{ value: string; label: string; type: string }>,
  opts: {
    defs: Record<string, { hidden?: unknown } | undefined> | undefined;
    perms: ReturnType<typeof usePermissions>;
    objectName: string | undefined;
    /** The fields the current sort names. */
    inUse: ReadonlySet<string>;
    platformSortability: ReturnType<typeof readObjectSortability>;
    draftOnly: ReadonlySet<string>;
    /** Appended to a relational field's label when the sort keeps it (it orders by the stored id). */
    byIdSuffix: string;
  },
): { fields: Array<{ value: string; label: string; disabled?: boolean; type?: string }>; excluded: boolean; picked: boolean } {
  const { defs, perms, objectName, inUse, platformSortability, draftOnly, byIdSuffix } = opts;
  let excluded = false;
  let picked = false;
  const fields: Array<{ value: string; label: string; disabled?: boolean; type?: string }> = [];
  for (const field of candidates) {
    // A sort is no part of what a shared view's design offers from the
    // definition: it asks the reader's own answer there too (objectstack#46825).
    const offered = canReadField(perms, objectName, field.value)
      && !isFieldClosedToReader(perms, objectName, field.value)
      && !isDeclaredHidden(defs, field.value);
    if (!offered && !inUse.has(field.value)) continue;
    const relational = EXPANDABLE_FIELD_TYPES.has(field.type);
    const platformSortable = !draftOnly.has(field.value) && (platformSortability
      ? isPlatformSortableField(platformSortability, field.value)
      : !UNMATERIALIZED_FIELD_TYPES.has(field.type));
    if (offered && !relational && platformSortable) {
      fields.push({ value: field.value, label: field.label, type: field.type });
      continue;
    }
    if (inUse.has(field.value)) {
      if (relational) picked = true;
      fields.push({
        value: field.value,
        label: relational ? `${field.label} ${byIdSuffix}` : field.label,
        disabled: true,
      });
      continue;
    }
    if (relational) excluded = true;
  }
  return { fields, excluded, picked };
}

/** The item a value none of a picker's options carries is shown by. */
const OUTSIDE_OPTIONS = 'outside';

/**
 * The view faces handed the host's `rowOpensRecord`: each draws its rows as
 * something to open, and draws them plain when the host says a click opens
 * nothing. No other face reads the prop.
 */
const ROW_OPENS_RECORD_VIEW_TYPES: ReadonlySet<string> = new Set(['object-grid', 'object-gallery', 'object-kanban']);

/**
 * The export block a list view that declares none is read as (objectstack#39475):
 * every member unset, so the menu offers the default formats and every other
 * member keeps its own default. A list offers export unasked, as a report does;
 * who may use it is the caller's export grant, read through `exportPermitted`.
 * Frozen, so no reader can write into the shared default.
 */
const UNDECLARED_EXPORT_OPTIONS: Readonly<ListViewExportOptions> = Object.freeze({});

/**
 * objectui#11865 — the toolbar's "Color by field" and the record-count bar's
 * rows-per-page selector, drawn with the shared `Select`, the control the rest
 * of the console picks with. Both used to be browser-native `<select>`
 * elements. What a pick writes is unchanged: `onPick` receives the picked
 * option's own value, the string the native control's `change` carried, and
 * each caller turns it into what it wrote before. Re-picking the current
 * option writes nothing, as it did there.
 *
 * "Color by field" is the twin of `ViewSettingsPopover`'s `ColorFieldPicker`
 * (the compact toolbar's copy of this popover, whose header asks the two to
 * stay in step), and it draws an outside value and "None" the same way:
 *
 * - Items carry their option's INDEX, not its value: "None" is the option whose
 *   value is `''`, which `SelectItem` refuses.
 * - A value none of the options carries gets an item of its own, labelled with
 *   the value, so the trigger shows what the view holds. The native control
 *   showed its first option there. Picking that item writes nothing.
 */
function ListOptionPicker({
  value,
  options,
  onPick,
  className,
  testId,
}: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onPick: (value: string) => void;
  className: string;
  testId: string;
}) {
  const at = options.findIndex((o) => o.value === value);
  return (
    <Select
      value={at !== -1 ? String(at) : OUTSIDE_OPTIONS}
      onValueChange={(token) => {
        // `undefined` for the outside item: it is the view's own value, so there is nothing to write.
        const picked = options[Number(token)];
        if (picked) onPick(picked.value);
      }}
    >
      <SelectTrigger className={className} data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {at === -1 && <SelectItem value={OUTSIDE_OPTIONS}>{value}</SelectItem>}
        {options.map((o, i) => (
          <SelectItem key={`${i}:${o.value}`} value={String(i)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * What a function `toolbarLeading` is called with (objectstack#35548).
 * `recordCount` is the count the record-count bar says — the server's total
 * under paging and while the list loads as it scrolls (objectstack#35554: the
 * matching rows, not the rows loaded so far), the rows otherwise, a paged board's view total — or `null`
 * while the list says none (loading, a windowed calendar, `showRecordCount:
 * false`). `layout` is the visualization on screen.
 */
export interface ListToolbarLeadingState {
  recordCount: number | null;
  layout: string;
}

/**
 * The list's export door, handed to a host that draws it in a menu
 * (objectstack#36113):
 * the formats this reader may export the list as, and the act that exports
 * the list as one of them — the same `handleExport` the 视图设置 footer runs
 * where no host is handed this door (objectstack#46212),
 * behind the same permission and format verdicts (`run` does nothing for a
 * format outside `formats`).
 */
export interface ListExportDoor {
  formats: readonly string[];
  run: (format: string) => void;
  /** A server-streamed export is in flight. */
  busy: boolean;
  /** The last export's failure, said in the list's words; `null` ⇒ none. A toast says it too, the menu having closed. */
  error: string | null;
  /**
   * objectstack#44901 — the host's own `exportGrantLink`, handed back where
   * this reader lacks only the export grant: `formats` is then empty, and the
   * host draws Export disabled, with the reason and this link.
   */
  grantLink?: ExportGrantLink;
}

/** What `toolbarTrailing` is called with besides the tools (objectstack#36113). */
export interface ListToolbarTrailingState {
  /** Absent ⇒ no format is offered, or the reader may not export and is offered no `grantLink`. */
  export?: ListExportDoor;
}

/**
 * Imperative handle exposed by ListView via React.forwardRef.
 * Allows parent components to trigger a data refresh programmatically.
 *
 * @example
 * ```tsx
 * const listRef = React.useRef<ListViewHandle>(null);
 * <ListView ref={listRef} schema={schema} />
 * // After a mutation:
 * listRef.current?.refresh();
 * ```
 */
export interface ListViewHandle {
  /** Force the ListView to re-fetch data from the DataSource */
  refresh(): void;
}

export const ListView = React.forwardRef<ListViewHandle, ListViewProps>(({
  schema: propSchema,
  className,
  onViewChange,
  onFilterChange,
  onSortChange,
  onGroupingChange,
  onSearchChange,
  onHiddenFieldsChange,
  addedFields,
  onAddedFieldsChange,
  // objectstack#36370 — by name, so it never rides the `{...props}` forward.
  onKanbanChange,
  onColumnStateChange,
  onColumnSummaryPick,
  columnSummaryPickFields,
  onRowClick,
  showViewSwitcher: showViewSwitcherProp,
  userFilterSelections,
  onUserFilterSelectionsChange,
  initialFilters,
  initialSearchTerm,
  toolbarLeading,
  toolbarTrailing,
  exportGrantLink,
  fieldCreation,
  fieldEditing,
  conditionRowEnd,
  emptyStateAction,
  rowAdornment,
  recordLinkAdornment,
  openReferencedRecord,
  rowOpensRecord,
  editingHeld,
  compact = false,
  capped = false,
  onTotalChange,
  onTotalDeclined,
  onRowsChange,
  onFindParamsChange,
  onEffectiveFilterChange,
  viewDefaults,
  onRestoreViewDefaults,
  onPersonalizationChange,
  onToolbarFiltersChange,
  onRowColorChange,
  onRenameView,
  onSaveView,
  saveViewRefusal,
  onResetView,
  page,
  onPageChange,
  hostDrawnConditionFields,
  ...props
}: ListViewProps & { [key: string]: any }, ref) => {
  // The switcher can be enabled either by the host component (prop) or by
  // the schema itself (ADR-0047 — ObjectView/InterfaceListPage stamp it on
  // the schema when appearance.allowedVisualizations whitelists >1 type).
  const showViewSwitcher = showViewSwitcherProp ?? (propSchema as any)?.showViewSwitcher ?? false;
  // i18n support for record count and other labels
  const { t } = useListViewTranslation();
  // objectstack#35702 — the grid's footer row leads with the list's own count wording.
  const recordCountLead = React.useCallback((count: number) => t('list.recordCount', { count }), [t]);
  // objectstack#35702 — keyed on content, never the host array's identity.
  const columnSummaryPickKey = columnSummaryPickFields ? columnSummaryPickFields.join('\n') : undefined;
  const { fieldLabel: resolveFieldLabel, actionLabel: resolveActionLabel, objectLabel: resolveObjectLabel } = useListFieldLabel();
  const { translateOptions } = useSafeFieldLabel();
  // The audience's BCP-47 tag (tenant locale → UI language → `en`), used below
  // to resolve the inline locale map the nested `aria` bag admits.
  const displayLocale = useDisplayLocale();

  // Canonicalize the view vocabulary ONCE, here, before anything reads it
  // (#2890): the legacy `fields` folds into the spec's `columns`, and `viewType`
  // is defaulted to a RENDERABLE kind. Nothing on this path parses the schema
  // through zod, so this call site — not `ListViewSchema` — is what guarantees
  // the fold runs. See `normalizeListViewSchema` for why the legacy key is
  // dropped rather than dual-read.
  // Perf: the normalizer returns propSchema by reference when there is nothing
  // to fold, so downstream useMemos keep a stable dependency identity on the
  // already-canonical path (the common case).
  const schema = React.useMemo(() => normalizeListViewSchema(propSchema), [propSchema]);

  // objectui#10607 — the node's own `filter`, with every placeholder resolved
  // once against the host's session scope and held (see
  // `useResolvedFilter` in `@object-ui/react`). The fetch, the page-reset signature, the
  // self-querying views, the child view's node, the export and the empty-state
  // copy below all read THIS, never the raw `schema.filter`.
  const filterScope = useFilterScope();
  const authoredFilter = useResolvedFilter(schema.filter, filterScope);

  // Convenience: resolve field label with schema.objectName pre-bound
  const tFieldLabel = React.useCallback(
    (fieldName: string, fallback: string) =>
      schema.objectName ? resolveFieldLabel(schema.objectName, fieldName, fallback) : fallback,
    [schema.objectName, resolveFieldLabel],
  );

  // Convenience: resolve action label with schema.objectName pre-bound.
  // Falls back to title-casing the action key when no i18n resource is found,
  // matching the previous local `formatActionLabel` helper.
  const tActionLabel = React.useCallback(
    (actionName: string) => {
      const fallback = formatActionLabel(actionName);
      if (schema.objectName && typeof resolveActionLabel === 'function') {
        return resolveActionLabel(schema.objectName, actionName, fallback);
      }
      return fallback;
    },
    [schema.objectName, resolveActionLabel],
  );

  // Declared ahead of `toolbarFlags`, which reads it: which view is ON SCREEN
  // decides whether a filter control has anything to reach (objectui#10327).
  const [currentView, setCurrentView] = React.useState<ListViewVisualization>(
    (schema.viewType as ListViewVisualization)
  );

  /**
   * Is the view on screen a `chart` bound to a semantic `dataset`?
   * (objectui#10327, ruling 5825582592, letter A.)
   *
   * Such a chart takes its scope FROM THE DATASET. Its node (`case 'chart'`,
   * the `'dataset'` shape) carries no `filter`: `ObjectChart` hands
   * `queryDataset` the dimensions and measures and nothing else, and a dataset's
   * field namespace need not be the list object's, so the list's filter has no
   * door into that query. The ruling refused the mapping that would build one
   * (option B). Both filter controls this toolbar offers therefore reach
   * nothing drawn on this view:
   *
   *   - the Filter builder (`showFilters` below);
   *   - the `UserFilters` chips (`showUserFilters` below). They feed the SAME
   *     effective filter (`buildEffectiveFilter`), whose only reader here is
   *     this component's own fetch of the list object's rows — the record-count
   *     bar, never the chart.
   *
   * So neither is offered on this view. The authored half — a view `filter` on
   * a dataset chart — is refused at authoring by `@object-ui/types`'
   * `ListViewSchema`.
   *
   * Two readers, one answer: the toolbar flags below, and the APPLIED user
   * filter (`appliedFilters` / `appliedUserFilterConditions`, objectui#10512).
   * A group the host restores at mount, or one set on a grid before a switch,
   * therefore does not go on narrowing this component's fetch — and with it the
   * record-count bar — with no control on screen to show or clear it. ⛔ The
   * held state itself is kept: switching back to a view that offers the
   * controls applies it again. The view's own `schema.filter` is not the
   * user's filter and stays applied.
   *
   * Asked of `resolveListChartBinding`, the SAME resolver `case 'chart'` routes
   * on, so the toolbar and the render branch cannot disagree about the shape.
   * A primitive, so the memo below keys on the answer, not on an identity
   * (AGENTS.md #10). ⛔ The `'unbound'` chart keeps both controls: its node
   * carries the effective filter (objectui#10250), and `ObjectChart` refuses
   * it on screen (objectui#8168). The object-bound chart that used to draw
   * here retired with the legacy axes (objectui#6152 round 15).
   */
  const datasetChartOnScreen =
    currentView === 'chart' && resolveListChartBinding(schema).shape === 'dataset';

  /**
   * Is the view on screen one whose own query carries no search term?
   * (objectui#10326, ruling 5825585515, letter A.)
   *
   * `tree` and `chart` draw what they query for themselves, and neither query
   * has a search channel: `ObjectTree`'s object-provider `find` sends
   * `$filter`, `$top` and `$expand`; `ObjectChart`'s queries — the aggregate
   * (`field`, `function`, `groupBy`, `filter`), its `find` fallback and the
   * dataset query — take no term. A typed term changed only this component's
   * own fetch — the record-count bar and the export — and nothing drawn. The
   * ruling withholds the control instead of widening either query (option B).
   *
   * Every chart binding: the dataset shape carries no term either.
   *
   * Two readers, one answer: `showSearch` below, and the APPLIED term
   * (`searchTerm`, after the toolbar flags). A term restored at mount or
   * carried across a view switch therefore does not go on narrowing this
   * component's fetch with no control on screen to show or clear it. ⛔ The
   * typed term itself is kept: switching back to a view that draws the
   * fetched rows applies it again.
   */
  // `timesheet` (objectstack#34382) is searchless for the same reason: its
  // week query takes the view filter and the date window, and no term.
  const searchlessViewOnScreen = currentView === 'tree' || currentView === 'chart' || currentView === 'timesheet';

  // The object definition. Declared here because the toolbar's search decision
  // reads it; the data fetch below waits until it has settled. Read again in
  // place when definitions changed on the server (objectstack#48074).
  const { ready: objectDefLoaded, def: objectDef } = useSettledSchema<any>(schema.objectName ?? '', props.dataSource);
  // objectstack#35702 — the grid draws its resident footer row, which says the record count.
  const [gridDrawsCount, setGridDrawsCount] = React.useState(false);

  /**
   * ONE read of the served per-column sortability projection
   * (objectstack#10235 ruling A, consumed through `@object-ui/core`), for every
   * leg of this component that asks it: the sort this list SENDS (`serverSort`
   * below), the sort picker's list, and the sort it emits for a host to persist
   * (`emitSortChange`). Read more than once, two copies could answer
   * differently about the same field on the same render, which is the drift
   * `isPlatformSortableField` was consolidated to end.
   *
   * Declared beside `objectDef` because the data fetch reads it, and that
   * effect's dependency list is evaluated where the effect is declared.
   * `undefined` is "no signal served" (an older deployment, an inline or mock
   * data source, or `objectDef` not yet read), never "nothing is sortable".
   */
  const platformSortability = React.useMemo(
    () => readObjectSortability(objectDef),
    [objectDef],
  );

  /**
   * objectstack#34807 — the fields `objectDef` marks as existing only in the
   * draft preview (see `readDraftOnlyFieldNames`). Read once, beside the
   * definition, for every leg that keeps them out of a request: the
   * projection, `$expand`, the filter (`buildEffectiveFilter`), the sort
   * (`serverSort`) and the Filter and Sort pickers. One shared empty set
   * outside the preview, so no dependency list sees a new identity there.
   */
  const draftOnlyFields = React.useMemo(() => readDraftOnlyFieldNames(objectDef), [objectDef]);

  /**
   * objectstack#34901 — the names a disabled package withholds from this
   * object (`_withheldFields` on the served read, see `readWithheldFieldNames`
   * in `@object-ui/core`). The data door refuses each of them on every axis,
   * exactly as it refuses a draft-only name, so `queryDropFields` is the one
   * set every request leg below leaves out. Unlike a draft-only field the
   * definition does not declare a withheld one, so its column is hidden by
   * derivation (`effectiveFields`), never written to the view or to the
   * user's list preferences: re-enabling the package brings it back with no
   * write. The persist boundary keeps it (`emitSortChange`).
   */
  const withheldFields = React.useMemo(() => readWithheldFieldNames(objectDef), [objectDef]);
  const queryDropFields = React.useMemo<ReadonlySet<string>>(() => {
    if (withheldFields.size === 0) return draftOnlyFields;
    if (draftOnlyFields.size === 0) return withheldFields;
    return new Set([...draftOnlyFields, ...withheldFields]);
  }, [draftOnlyFields, withheldFields]);
  // objectstack#43856 — the fields that hold several values, where "is any of"
  // is asked as membership. Every read of the filter waits for the definition.
  const multiValuedFields = React.useMemo(() => multiValueFieldNames(objectDef?.fields), [objectDef?.fields]);

  /**
   * objectstack#34807 — the view's `searchableFields` as every query this list
   * makes or hands down sends them: without a draft-only field, which the data
   * door refuses as `$searchFields` (`400 INVALID_FIELD`, an unknown field)
   * and with it the whole list. The authored list itself outside the preview,
   * or when it names none. When every entry is draft-only nothing is sent, and
   * the term searches the object's default fields.
   */
  const searchFieldsSent = React.useMemo(() => {
    const declared = schema.searchableFields;
    if (!declared || queryDropFields.size === 0) return declared;
    const kept = declared.filter((f) => !refersToDraftOnlyField(f, queryDropFields));
    return kept.length === declared.length ? declared : kept;
  }, [schema.searchableFields, queryDropFields]);

  /**
   * objectui#12966 — the object's `search` resolves to no field, so the server
   * refuses any term with `400 INVALID_FIELD`: no quick-search box, and a term
   * restored at mount or carried across a view switch is not applied, for the
   * same two-readers reason as `searchlessViewOnScreen` above. Decided only
   * from the definition (`objectResolvesSearch`); a definition the data source
   * cannot serve keeps the box, as before.
   *
   * Until the definition is read the box is drawn, as before the card. On a
   * searchless object it is withdrawn when the read lands; the list is in its
   * loading state for that read anyway, since the data fetch waits on it.
   */
  const searchlessObject = React.useMemo(
    () => objectResolvesSearch(objectDef) === false,
    [objectDef],
  );

  // A boolean, so the memo below does not follow the handler's identity.
  const hostAddsRecord = !!props.onAddRecord;

  // Resolve toolbar visibility flags: userActions overrides showX flags
  const toolbarFlags = React.useMemo(() => {
    // Every toolbar toggle reads from `userActions` (#2890). The legacy bare
    // `show*` flags are folded into it by `normalizeListViewSchema` above, so
    // there is no dual-read here — one vocabulary, one place.
    //
    // The DEFAULTS are per-toggle and read the spec's own defaults
    // (`UserActionsConfigSchema`): the four view-shaping affordances, grouping
    // and column visibility are on unless turned off; row coloring is off
    // unless turned on. `hideFields` defaults ON by maintainer ruling on #28912
    // — a reader hides and shows columns for themselves, and an app withholds
    // the control with `hideFields: false`. Where the choice is stored (the
    // reader's own list state, or session-only on a system view with no
    // `columns`) is the host's call, not this read's.
    //
    // This is the VIEW half of a NAME COLLISION, and the right half here:
    // `userActions` on a VIEW is toolbar policy (`UserActionsConfigSchema`),
    // while `userActions` on an OBJECT is the CRUD-predicate block
    // (`edit`/`delete`/`create` with `visibleWhen`/`disabledWhen`). So this
    // read stays `schema`-only and must never gain an
    // `?? (objectDef as any)?.userActions` fallback: the object block carries
    // no toolbar key, and the mirrored mistake — reading VIEW-first where only
    // the object block is interpretable — is exactly what the `$select`
    // predicate harvest below was fixed for (objectui#5398, the sibling of
    // objectui#5240). Pinned by `__tests__/ListView.userActionsCollision.test.tsx`.
    const ua = schema.userActions as Record<string, boolean | undefined> | undefined;
    // objectstack#43732 — no host handler, no button: see `onAddRecord`.
    const addRecordEnabled = hostAddsRecord && schema.addRecord?.enabled === true && ua?.addRecordForm !== false;
    const addRecordPlacement = resolveAddRecordPlacement(schema.addRecord?.position);
    return {
      // Not offered on `tree` or `chart`: see `searchlessViewOnScreen`.
      // Nor on an object whose search resolves to no field: see `searchlessObject`.
      showSearch: ua?.search !== false && !searchlessViewOnScreen && !searchlessObject,
      showSort: ua?.sort !== false,
      // Not offered on a dataset-bound chart: see `datasetChartOnScreen`.
      showFilters: ua?.filter !== false && !datasetChartOnScreen,
      showUserFilters: !datasetChartOnScreen,
      showRefresh: ua?.refresh !== false,
      showDensity: ua?.rowHeight !== false,
      showGroup: ua?.group !== false,
      showHideFields: ua?.hideFields !== false,
      showColor: ua?.rowColor === true,
      // The bundled "Display" form is the default (objectui#12423): the bar
      // keeps Filter, Sort, Display and Search. `compactToolbar: false` is the
      // way back to one toolbar button per control.
      compactToolbar: schema.compactToolbar !== false,
      // objectstack#27520 row 17 — the empty-state Create, read apart from
      // the inline add-record slots: offered with a host create path unless
      // the author opts out.
      emptyStateAddRecord: hostAddsRecord && schema.addRecord?.enabled !== false && ua?.addRecordForm !== false,
      // The two placement slots. `position: 'both'` renders both buttons — it
      // used to collapse to `top` through a binary ternary (#2941).
      showAddRecordTop: addRecordEnabled && addRecordPlacement.top,
      showAddRecordBottom: addRecordEnabled && addRecordPlacement.bottom,
    };
  }, [schema.userActions, schema.compactToolbar, schema.addRecord, hostAddsRecord, datasetChartOnScreen, searchlessViewOnScreen, searchlessObject]);

  // What the user typed, or what the host restored at mount.
  const [searchInput, setSearchInput] = React.useState(() => initialSearchTerm ?? '');
  // The term this component APPLIES — its fetch, the export, the Search
  // trigger. Empty on a view whose own query carries no term
  // (`searchlessViewOnScreen`, objectui#10326). A primitive, so each list that
  // names it re-runs on a switch into or out of such a view and on nothing else.
  const searchTerm = searchlessViewOnScreen || searchlessObject ? '' : searchInput;
  const [showSearchPopover, setShowSearchPopover] = React.useState(false);
  // Below `sm` the list search is an icon that expands into a field in place.
  const [phoneSearchOpen, setPhoneSearchOpen] = React.useState(false);
  // objectstack#35883 / #35884 — below `sm` the list draws the phone's one
  // toolbar row and opens its sort, filter and view-settings panels as
  // bottom sheets (`./phone/PhoneListPanels.tsx`); which one is open.
  const belowSm = useBelowSm();
  // objectstack#45521 — the table's 「+」 the view settings' 「Add column」 is open from.
  const [addColumnFrom, setAddColumnFrom] = React.useState<{ readonly button: HTMLElement } | null>(null);
  const [phonePanel, setPhonePanel] = React.useState<'sort' | 'filter' | 'settings' | null>(null);

  // Sort State
  const [currentSort, setCurrentSort] = React.useState<SortItem[]>(() =>
    parseSortConfig(schema.sort),
  );

  // Sync when parent schema.sort changes (view switch / reload pulls a
  // saved override). Compare by stringified payload to avoid render loops.
  const schemaSortKey = React.useMemo(
    () => JSON.stringify(schema.sort || []),
    [schema.sort]
  );
  React.useEffect(() => {
    setCurrentSort(parseSortConfig(schema.sort));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schemaSortKey]);

  /**
   * objectstack#30024 — the sort this list ASKS THE SERVER FOR: `currentSort`
   * less every entry the served projection refuses.
   *
   * `currentSort` is seeded from the stored view `sort` (and a URL or
   * restored user sort), so it can name a field the platform will not order
   * by: a `formula`, an unknown name, or one its author marked
   * `sortable: false`. The Data API answers such a sort `400 INVALID_SORT`, so
   * sending it failed the whole list on its first fetch. Every request this
   * component makes, and every child view that fetches its own rows from the
   * `sort` handed to it, reads this list instead, so a refused entry never
   * reaches the server and the rows load in the order of the entries left,
   * kept in their original order.
   *
   * The refused entry stays in `currentSort`: the sort picker still lists it
   * removable-only, and the persist boundary (`emitSortChange`) drops it from
   * the next write. No signal served ⇒ sent unchanged, as before
   * objectstack#10235, because there is no verdict to filter by.
   */
  const serverSort = React.useMemo(() => {
    const sortable = platformSortability
      ? filterPlatformSortableSort(currentSort, platformSortability)
      : currentSort;
    // objectstack#34807 — a draft-only field is not sortable by the data door
    // whatever the projection served (the published one does not name it, and
    // an older deployment or a never-published object serves none at all).
    // objectstack#34901 — nor is a field a disabled package withholds.
    return queryDropFields.size > 0
      ? sortable.filter((item) => !refersToDraftOnlyField(item.field, queryDropFields))
      : sortable;
  }, [currentSort, platformSortability, queryDropFields]);

  /**
   * The view's DECLARED sort, for the "reset to default" affordance
   * (objectui#4243).
   *
   * One click on a column header replaces the whole sort array with that one
   * column, so a view shipping a two-level default lost it for the rest of the
   * session — the declared `sort` acted as an initial value with no way back
   * short of a page reload.
   *
   * Read through `parseSortConfig(schema.sort)` — THE resolver the initial
   * state and the view-switch effect above already use, not a re-derivation:
   * "what did this view declare" must have exactly one answer, or the reset
   * button and the first render could disagree about it.
   */
  //
  // objectstack#28948 — a host that lays the user's own sort over the view's
  // in `schema` hands the view's in `viewDefaults`, and that is the default a
  // reset returns to: the label says "view default", and the host clears the
  // stored sort on it, so the list must show what a reload would.
  const viewDefaultSortKey = JSON.stringify((viewDefaults ? viewDefaults.sort : schema.sort) || []);
  const declaredSort = React.useMemo(
    () => parseSortConfig(viewDefaults ? viewDefaults.sort : schema.sort),
    // Keyed on the stringified payload; `schema.sort` and `viewDefaults.sort`
    // are fresh array identities on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewDefaultSortKey],
  );

  // Compared by (field, order) IN ORDER — never by `id`, which `parseSortConfig`
  // mints fresh from `crypto.randomUUID()` on every call, so an id comparison
  // would report "differs" against the view's own declared sort.
  const sortDiffersFromDeclared = React.useMemo(() => {
    if (currentSort.length !== declaredSort.length) return true;
    return currentSort.some(
      (item, i) => item.field !== declaredSort[i].field || item.order !== declaredSort[i].order,
    );
  }, [currentSort, declaredSort]);


  const [currentFilters, setCurrentFilters] = React.useState<FilterBuilderRowGroup>(() =>
    initialFilters && Array.isArray(initialFilters.conditions)
      ? initialFilters
      : {
          id: 'root',
          logic: 'and',
          conditions: []
        }
  );

  // Data State
  const dataSource = props.dataSource;
  // objectstack#43834: the related records' fields the filter reaches, those
  // its conditions name and, once the reader opens a filter panel, those it offers.
  const [filterFieldsAskedOf, setFilterFieldsAskedOf] = React.useState<string | undefined>(undefined);
  // The field a column's menu asked to filter by: a new object, a new request.
  const [filterAsked, setFilterAsked] = React.useState<{ field: string } | undefined>(undefined);
  const { relatedColumn, targets: relatedTargets } = useRelatedColumns({
    dataSource, objectName: schema.objectName, fields: objectDef?.fields, columns: Array.isArray(schema.columns) ? schema.columns : undefined,
  });
  const shownRelatedColumns = React.useMemo(() => {
    const shown = new Map<string, RelatedColumnFace>();
    for (const column of Array.isArray(schema.columns) ? schema.columns : []) {
      const face = relatedColumn(column);
      if (face) shown.set(`${face.lookup}.${face.field}`, face);
    }
    return shown;
  }, [schema.columns, relatedColumn]);
  const relatedConditions = useRelatedConditions({
    dataSource,
    objectName: schema.objectName,
    fields: objectDef?.fields,
    filters: currentFilters,
    viewFilter: authoredFilter,
    leftOut: queryDropFields,
    asked: !!schema.objectName && (filterFieldsAskedOf === schema.objectName || phonePanel === 'filter'),
    shown: shownRelatedColumns,
  });
  const relatedScope = relatedConditions.scope;
  const [data, setData] = React.useState<any[]>([]);
  // Load failure (network / server error) is distinct from "empty": we must
  // not tell a user to "create your first record" when the fetch actually
  // failed. Captured here so the render can show a retryable error panel.
  const [loadError, setLoadError] = React.useState<string | null>(null);
  // What KIND of failure `loadError` is — drives which error panel copy shows.
  // Classified by the shared `classifyLoadError` (`@object-ui/react`,
  // objectui#4693 — lifted from this file so `RecordAttachmentsPanel` can
  // reuse the same "api-disabled is retry-invariant" verdict).
  const [loadErrorKind, setLoadErrorKind] = React.useState<LoadErrorKind>('network');
  // objectui#12966 — the failure is the server refusing this request's search
  // term (`INVALID_FIELD` on a request that carried `$search`). The panel then
  // shows the server's own sentence, which names the object and the remedies,
  // instead of the generic "query was rejected" copy.
  const [loadErrorIsSearchRefusal, setLoadErrorIsSearchRefusal] = React.useState(false);
  // objectstack#29704 — the server's code and sentence when it ANSWERED the
  // failed read (a 404 `OBJECT_NOT_FOUND`, a 500 it explained). A `network`
  // kind with an answer shows them instead of "check your connection", which
  // is only true of a request that got no answer. `null` = no answer.
  const [loadErrorAnswer, setLoadErrorAnswer] = React.useState<AnsweredLoadFailure | null>(null);
  // objectstack#31893 — the field a `400 INVALID_FIELD` refused, read from the
  // answer's structured `details.field` (never its sentence). The rejected
  // panel names it, and the column that asked for it when it is one of this
  // view's columns. `null` = not such a refusal.
  const [loadErrorRefusedField, setLoadErrorRefusedField] = React.useState<string | null>(null);
  // objectstack#43834 — the related-record condition the server refused.
  const [loadErrorRelated, setLoadErrorRelated] = React.useState<RefusedRelatedCondition | null>(null);
  // Start in loading state when we will fetch from a dataSource so the empty
  // state doesn't flash before the first effect runs. Inline data (schema.data
  // as an array or a `value` provider) starts as not-loading.
  const [loading, setLoading] = React.useState<boolean>(() => {
    if (Array.isArray(schema.data)) return false;
    if (
      schema.data &&
      typeof schema.data === 'object' &&
      (schema.data as any).provider === 'value' &&
      Array.isArray((schema.data as any).items)
    ) {
      return false;
    }
    return true;
  });
  const [refreshKey, setRefreshKey] = React.useState(0);
  // objectstack#39927 — until the list has answered once (`ListLoadingState`).
  const firstLoad = useListFirstLoad(loading);
  // objectstack#46560 — on a return the last rows stand almost at once: no grey bars before them.
  const [returning] = React.useState(() => hasShownRows(dataSource?.heldListReads, schema.objectName));
  // objectstack#43826 — until this list's own read answers, the request whose
  // rows from the last visit are on screen (`null`: none); `undefined` once it
  // has. The read behind them failed: `refreshFailed`, said above the rows.
  const heldRequestRef = React.useRef<string | null | undefined>(null);
  const [refreshFailed, setRefreshFailed] = React.useState(false);
  const [dataLimitReached, setDataLimitReached] = React.useState(false);

  // --- P1: Imperative refresh API ---
  React.useImperativeHandle(ref, () => ({
    refresh: () => setRefreshKey(k => k + 1),
  }), []);

  // --- P2: Auto-subscribe to DataSource mutation events ---
  // Refetch whenever the bound object is mutated through the DataSource. This
  // is the ONLY refresh signal for inline-edit cell saves: ObjectGrid persists
  // those edits by calling dataSource.update() directly, with no form-success
  // handler to bump an external refreshTrigger — so subscribing even when
  // `refreshTrigger` is provided is required, not redundant. Form/delete flows
  // also bump refreshTrigger; the extra refetch that produces is harmless
  // because find() coalesces concurrent identical reads into one round-trip.
  //
  // objectstack#35685 — except a cell save the select-first grid makes and
  // redraws from its own answer: it holds its record in `ownWrites` (provided
  // to the grid below) for the length of the write, so that write re-reads no
  // row here or on the bus, and the edited row keeps its place.
  const ownWrites = React.useMemo(createOwnWrites, []);
  React.useEffect(() => {
    if (!dataSource?.onMutation || !schema.objectName) return;
    const unsub = dataSource.onMutation((event: any) => {
      if (event.resource !== schema.objectName) return;
      if (ownWrites.absorbs({ objectName: event.resource, recordId: event.id != null ? String(event.id) : undefined })) return;
      setRefreshKey(k => k + 1);
    });
    return unsub;
  }, [dataSource, schema.objectName, ownWrites]);

  // Dynamic page size state (wired from pageSizeOptions selector)
  const [dynamicPageSize, setDynamicPageSize] = React.useState<number | undefined>(undefined);
  const authoredPageSize = schema.pagination?.pageSize;

  // --- Server-side pagination (objectstack-ai/objectstack#2212) ---
  // ListView owns the fetch, so it owns paging too: it requests one window at a
  // time ($skip = (page-1)*size) and reads the real match `total` from the
  // result. That total + page controls are handed DOWN to the flat grid view so
  // its existing (single) DataTable pager becomes server-driven — records past
  // the first window are reachable, and we never stack a second pager on top.
  //
  // objectstack#30850 — a host that passes `page` owns the number: the list
  // reads it every render and asks for every move through `onPageChange` (the
  // pager, the reset to page 1, the clamp past the last page). Without it the
  // list keeps the page itself, exactly as before.
  //
  // `setServerPage` is stable and reads the latest committed page and host
  // callback through a ref: the fetch effect's clamp and the sort handlers
  // call it from closures taken renders ago. A move to the page already shown
  // tells the host nothing.
  const [ownPage, setOwnPage] = React.useState(1);
  // objectstack#35554 — the infinite list's windows (see `infiniteScroll`).
  // The key the list's scroll position is kept under: this list as the
  // address bar names it, read once.
  //
  // objectstack#37029 — without the record drawer's own parameters
  // (`recordId`, `recordObject`: app-shell's `RECORD_DRAWER_PARAM` and
  // `RECORD_DRAWER_OBJECT_PARAM`). The drawer opens and closes over the list
  // without remounting it, so they are not the list's address: the record
  // page's ✕ returns to the list without them (app-shell `listOriginOf`),
  // while browser Back returns to the entry the record was opened from,
  // drawer and all. Keyed with them, the two exits read two keys, and Back —
  // or any return after the list mounted under an open drawer — missed the
  // kept position. Every other parameter stays: it can change the rows.
  const [scrollRestoreKey] = React.useState(() => {
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    params.delete('recordId');
    params.delete('recordObject');
    const search = params.toString();
    return `${schema.objectName ?? ''}|${window.location.pathname}${search ? `?${search}` : ''}`;
  });
  const [keptScroll] = React.useState(() => readListScrollState(scrollRestoreKey));
  const restoreRows = keptScroll?.rows ?? null;
  const [loadedWindows, setLoadedWindows] = React.useState<number | null>(null);
  const infiniteAppendSkipRef = React.useRef<number | null>(null);
  const pageControlled = page !== undefined;
  const serverPage = pageControlled ? page : ownPage;
  const pageMoveRef = React.useRef({ controlled: pageControlled, current: serverPage, onPageChange });
  React.useLayoutEffect(() => {
    pageMoveRef.current = { controlled: pageControlled, current: serverPage, onPageChange };
  });
  const setServerPage = React.useCallback((next: number) => {
    const { controlled, current, onPageChange: notify } = pageMoveRef.current;
    if (!controlled) setOwnPage(next);
    if (next !== current) notify?.(next);
  }, []);
  /**
   * The match total the LAST fetch reported, exactly as it came back
   * (objectui#7394). Read through the derived `serverTotal` below, never
   * directly: this is the server's answer about the QUERY, while `serverTotal`
   * is the answer about the SURFACE, and keeping the two apart is what lets the
   * fetch effect stop depending on which visualization is on screen.
   */
  const [fetchedTotal, setFetchedTotal] = React.useState<number | null>(null);
  // The params of the last successful fetch — the query behind the window this
  // view is currently showing (objectui#4501). Handed DOWN with that window, in
  // the same block as `rowCount`/`page`: whoever renders the rows may need to
  // re-issue the query (the grid's cross-page "select all N matching" fans out
  // over the whole match set), and this view is the only side that knows what it
  // asked for. Held in state rather than a ref so a consumer re-renders when the
  // query moves, and written only inside the stale-request guard below, so it is
  // always the query that produced the rows on screen.
  const [lastFindParams, setLastFindParams] = React.useState<Record<string, unknown> | null>(null);

  // Grouping state (initialized from schema, user can add/remove via popover).
  // Supports three input shapes from the schema:
  //   1. Spec-compliant `grouping: { fields: [...] }` (preferred — supports
  //      arbitrary nesting depth).
  //   2. Shorthand `groupBy: 'fieldname'` written by the view config UI for
  //      the primary group.
  //   3. Optional `groupBy2: 'fieldname'` for a secondary (nested) group,
  //      enabling Airtable-style two-level grouping from the visual editor.
  // Any combination of (2) + (3) is normalized into a multi-level
  // GroupingConfig so the renderer honors grouping configured visually.
  const initialGroupingConfig = React.useMemo(() => {
    if (schema.grouping?.fields?.length) return schema.grouping;
    const primary = typeof schema.groupBy === 'string' ? schema.groupBy.trim() : '';
    const secondary = typeof schema.groupBy2 === 'string' ? schema.groupBy2.trim() : '';
    const fields: Array<{ field: string; order: 'asc'; collapsed: boolean }> = [];
    if (primary) fields.push({ field: primary, order: 'asc', collapsed: false });
    if (secondary && secondary !== primary) {
      fields.push({ field: secondary, order: 'asc', collapsed: false });
    }
    return fields.length > 0 ? { fields } : undefined;
  }, [schema.grouping, schema.groupBy, schema.groupBy2]);
  // The grouping the reader chose: what both Group editors show and edit, and
  // what is compared with the view's own. What the list QUERIES with is
  // `groupingConfig`, derived from it below.
  const [chosenGroupingConfig, setGroupingConfig] = React.useState(initialGroupingConfig);
  const [showGroupPopover, setShowGroupPopover] = React.useState(false);
  // The one door a USER's grouping edit goes through, from both editors, so
  // the host hears of it (objectui#11860). The re-sync below sets the state
  // directly: a schema delta is the host's own value, not news to report.
  const changeGrouping = React.useCallback((next: GroupingConfig | undefined) => {
    setGroupingConfig(next);
    onGroupingChange?.(next);
  }, [onGroupingChange]);

  // Re-sync grouping when the underlying schema-driven config changes (e.g. the
  // user edits `groupBy` in the view designer). User-driven changes via the
  // popover keep the latest interaction since this only fires on schema deltas.
  const lastSchemaGroupingRef = React.useRef(initialGroupingConfig);
  React.useEffect(() => {
    if (lastSchemaGroupingRef.current !== initialGroupingConfig) {
      lastSchemaGroupingRef.current = initialGroupingConfig;
      setGroupingConfig(initialGroupingConfig);
    }
  }, [initialGroupingConfig]);

  /**
   * A reader's grouping the server refuses is not queried (objectstack#32631).
   *
   * The aggregate door refuses a group key naming a VIRTUAL field (a
   * `formula`: computed on read, no stored column) with `400 INVALID_FIELD`,
   * judged by the spec's `isVirtualSearchField`; this reads the same predicate
   * over the same declaration. Neither Group editor offers such a field
   * (`groupFieldOptions`), but a reader's grouping also arrives from where the
   * host keeps it, a URL above all, and one that names such a field turned the
   * whole list into the grid's load-error panel, kept there by the URL.
   *
   * So a level the READER added that names one is left out of the query, and
   * the list says so above its rows (`list-grouping-unstored-notice`), with a
   * button that writes the grouping without it back through `changeGrouping`.
   * A level whose field the VIEW groups by (`viewDefaults.grouping`, else the
   * schema's own, and the `groupBy` / `groupBy2` shorthand either way, which
   * no host writes a reader's grouping to) is queried as declared, and its
   * refusal stays the error panel: that is a defect of the view's metadata,
   * for its author to see.
   * Nothing is judged before the object's declaration is read (`objectDef`);
   * the list's own fetch waits for that read too.
   *
   * `groupingConfig` keeps the chosen value's identity whenever nothing is
   * left out, and a reduced value is cached on the chosen value and the names
   * left out, never on a memo identity (AGENTS.md #10): the fetch effect
   * re-runs on it.
   */
  const declaredGroupingFieldNames = new Set([
    ...((viewDefaults && 'grouping' in viewDefaults ? viewDefaults.grouping : initialGroupingConfig)?.fields ?? [])
      .map((level) => level.field),
    ...[schema.groupBy, schema.groupBy2].flatMap((name) => (typeof name === 'string' && name.trim() ? [name.trim()] : [])),
  ]);
  const unstoredGroupingFields = (chosenGroupingConfig?.fields ?? [])
    .map((level) => level.field)
    .filter((field) => !declaredGroupingFieldNames.has(field)
      && isVirtualSearchField(objectDef?.fields?.[field] as SearchFieldMeta | undefined));
  // objectstack#34901 — a level on a field a disabled package withholds is
  // left out of the query as well, whoever added it, and kept in the chosen
  // grouping: no button writes it away, and it groups again once the package
  // is enabled. Named by `list.withheldFieldsLeftOut`.
  const withheldGroupingFields = (chosenGroupingConfig?.fields ?? [])
    .map((level) => level.field)
    .filter((field) => refersToWithheldField(field, withheldFields));
  // objectstack#46825 — a level on a field the caller may not read is no level
  // of theirs: it groups nothing here, and neither Group editor shows, counts
  // or hands it back. The host's save keeps it in the view.
  const groupingPerms = usePermissions();
  const readableLevels = (fields: GroupingConfig['fields'] | undefined) =>
    (fields ?? []).filter((level) => canReadField(groupingPerms, schema.objectName, level.field));
  const offeredGroupingFields = readableLevels(chosenGroupingConfig?.fields);
  const offeredGroupingConfig: GroupingConfig | undefined = chosenGroupingConfig && offeredGroupingFields.length < chosenGroupingConfig.fields.length
    ? (offeredGroupingFields.length > 0 ? { ...chosenGroupingConfig, fields: offeredGroupingFields } : undefined)
    : chosenGroupingConfig;
  const groupingLeftOut = [
    ...unstoredGroupingFields,
    ...withheldGroupingFields,
    ...(chosenGroupingConfig?.fields ?? []).filter((level) => !offeredGroupingFields.includes(level)).map((level) => level.field),
  ];
  const reducedGroupingRef = React.useRef<{
    chosen: typeof chosenGroupingConfig;
    key: string;
    value: typeof chosenGroupingConfig;
  } | null>(null);
  let groupingConfig = chosenGroupingConfig;
  if (chosenGroupingConfig && groupingLeftOut.length > 0) {
    const key = JSON.stringify(groupingLeftOut);
    const cached = reducedGroupingRef.current;
    if (cached && cached.chosen === chosenGroupingConfig && cached.key === key) {
      groupingConfig = cached.value;
    } else {
      const kept = chosenGroupingConfig.fields.filter((level) => !groupingLeftOut.includes(level.field));
      groupingConfig = kept.length > 0 ? { ...chosenGroupingConfig, fields: kept } : undefined;
      reducedGroupingRef.current = { chosen: chosenGroupingConfig, key, value: groupingConfig };
    }
  }

  /**
   * Does THIS surface page server-side, and where does its window start?
   * (objectui#7394)
   *
   * Window the request only for the flat grid view. Grouped grids and the
   * visual views (kanban/calendar/gantt/gallery) consume the whole batch, so
   * they keep their single-window fetch and in-memory handling.
   *
   * ⭐ Hoisted out of the fetch effect DELIBERATELY, and the position is the
   * whole point rather than tidying. `currentView` used to be named in that
   * effect's dependency list, so every visualization switch re-issued the
   * query — and the query does not read `currentView`. It reads this `skip`,
   * which is the ONLY way the current visualization reaches the wire. At page
   * 1 that number is 0 on both sides of a grid/kanban switch, so the re-issued
   * request was byte-for-byte the one already on screen: the duplicate
   * `GET /api/v1/data/…` this card measured. Keying the effect on `fetchSkip`
   * keeps every re-fetch that changes the window (turning the page, leaving a
   * paged grid from page 3) and drops the ones that change nothing.
   *
   * `serverTotal` is derived here for the same reason. It used to be LATCHED
   * at fetch time as `paginate ? knownTotal : null`, which is a statement about
   * the render that wrote it — so it could only stay true by re-fetching on
   * every switch. Derived, it answers for the render that READS it, and the
   * values every consumer sees are the ones they saw before.
   */
  const paginate = currentView === 'grid' && !(groupingConfig?.fields?.length);
  // [objectui#9897] Through the resolver rather than a bare `??` chain. This
  // value is resolved ONCE and then feeds six consumers — the `$top` window,
  // the `$skip` step that turns the page, the has-more gate behind the
  // "showing first N" cap, the page size handed down to the child grid, the
  // record cap printed in that banner, and the rows-per-page control's own
  // displayed value. `??` rejects only null/undefined, so one refused
  // declaration used to reach all six.
  //
  // [objectui#9853] Undeclared, what it falls back to depends on whether this
  // surface pages (structure B): a paged surface falls back to the display
  // default the spec declares, and an unpaged one to the fetch batch. So with
  // no declared size, switching between the paged grid and an unpaged kind
  // moves the window and re-issues the fetch, where a declared size keeps one
  // window across the switch (objectui#7394).
  //
  // objectstack#26613 — the capped posture's window IS its cap: the authored
  // size (a page block's `dataSource.limit` lands on `pagination.pageSize`), or
  // `CAPPED_LIST_DEFAULT_LIMIT`. Not the spec's display default, which sizes a
  // page of the object list, and not a size the user picked, because the
  // capped posture draws no pager to pick one with.
  const cappedWindow = capped && !compact && paginate;
  // objectstack#47996 — either short posture draws no filter control, so what
  // such a control holds is not applied, as on a dataset-bound chart
  // (`datasetChartOnScreen`): the list would be narrowed with nothing on screen
  // to show or clear it. A region's width is not known on the first render, so
  // the full toolbar can mount, and its bar report a default tab, before this
  // turns true. The view's own `schema.filter` stays applied.
  const filterControlsUndrawn = datasetChartOnScreen || ((compact || capped) && paginate);
  const effectivePageSize = cappedWindow
    ? resolvePageSize(undefined, authoredPageSize, CAPPED_LIST_DEFAULT_LIMIT)
    : resolvePageSize(
      dynamicPageSize,
      authoredPageSize,
      paginate ? DEFAULT_LIST_DISPLAY_PAGE_SIZE : DEFAULT_LIST_FETCH_BATCH_SIZE,
    );

  // [objectui#9897] The loud half, on the channel this component already uses
  // for "you declared it, the renderer dropped it". Keyed on the declaration
  // (and on which fallback it names), so it is one warning per declaration
  // rather than one per render.
  React.useEffect(() => {
    const message = describeRefusedPageSize(dynamicPageSize, authoredPageSize, schema.objectName, paginate);
    if (message) console.warn(message);
  }, [dynamicPageSize, authoredPageSize, schema.objectName, paginate]);

  // objectstack#35554 — a grid list with no DECLARED `pagination` loads as it
  // scrolls: no pager, the next window is asked for as the table nears its
  // end (`onLoadMore` below) and appended. A view that declares `pagination`
  // keeps its pager. Spec `pagination` is optional with no default
  // (`view.zod.ts`), so its presence is the declaration. The capped posture
  // (a page block's bounded list) keeps its one window.
  const infiniteScroll = paginate && !cappedWindow && schema.pagination === undefined;
  // objectstack#39270 (ruling C) — a scroll-loading list whose view hides its
  // record count (`showRecordCount: false`) declines the total (`$count:
  // false`): nothing on screen reads it, it pages on "the last window came back
  // full" (`hasMoreRows`), and the server then skips the `count(*)` it would
  // otherwise run over the whole filtered table beside every window. A view
  // that keeps a numbered pager keeps asking (the pager needs the total), and so
  // does the compact posture, whose header prints the total.
  const totalDeclined = infiniteScroll && !compact && schema.showRecordCount === false;
  // objectstack#37029 — this mount returns to a kept position (the grid
  // restores it once its rows are back, `useInfiniteRowLoad`). Marked on the
  // list's root as `data-list-kept-position`, which the record drawer's
  // open-row scroll reads (`record-list-face.tsx` in @object-ui/components):
  // on a return to a list whose drawer is open, the kept position wins over
  // scrolling the drawer's record into view, as the record page's ✕ return
  // does. The attribute's name is spelled the same in both files.
  const returnsToKeptPosition = infiniteScroll && (keptScroll?.top ?? 0) > 0;
  // How many windows the list holds. `null` until the reader scrolls: then
  // it is the windows needed to cover the rows a kept position was taken over
  // (`readListScrollState`), so a return to the list loads back to the row it
  // left from, in one request.
  const loadedWindowCount = loadedWindows ?? Math.max(1, Math.ceil((restoreRows ?? 0) / effectivePageSize));
  const fetchSkip = infiniteScroll
    ? (loadedWindowCount - 1) * effectivePageSize
    : paginate ? (serverPage - 1) * effectivePageSize : 0;
  const serverTotal = paginate ? fetchedTotal : null;
  const hasMoreRows = infiniteScroll && (
    serverTotal != null ? data.length < serverTotal : dataLimitReached
  );
  const loadMoreRows = React.useCallback(() => {
    // The window this ask appends: the effect below appends it to the rows on
    // screen only when it is the one asked for here, so any other re-run with
    // several windows held (a refresh after a write) re-reads them all.
    infiniteAppendSkipRef.current = loadedWindowCount * effectivePageSize;
    setLoadedWindows(loadedWindowCount + 1);
  }, [loadedWindowCount, effectivePageSize]);

  // Row color state (initialized from schema, user can configure via popover)
  const [rowColorConfig, setRowColorConfig] = React.useState(schema.rowColor);
  // The one door a USER's row colour goes through, from every control that
  // offers it, so the host hears of it (objectstack#43728).
  const changeRowColor = (next: ListViewSchema['rowColor'] | undefined) => {
    setRowColorConfig(next);
    onRowColorChange?.(next ?? null);
  };
  const [showColorPopover, setShowColorPopover] = React.useState(false);

  // Bulk action state
  const [selectedRows, setSelectedRows] = React.useState<any[]>([]);

  // Request counter for debounce — only the latest request writes data
  const fetchRequestIdRef = React.useRef(0);


  // User Filters State (Airtable Interfaces-style)
  const [userFilterConditions, setUserFilterConditions] = React.useState<any[]>(UNREPORTED_USER_FILTERS);
  // The mounted chip bar's handle: the empty state's "Clear filters" clears
  // the chips through it (objectstack#29052). The selection stays the bar's.
  const userFiltersRef = React.useRef<ListUserFiltersHandle>(null);
  // objectstack#46825 — the chips whose selection ended with the design of a
  // shared view (the effect beside `applyPanelFilters`).
  const [endedChips, setEndedChips] = React.useState<ReadonlySet<string>>(NO_ENDED_CHIPS);

  // The user filter this component APPLIES — its fetch, the export, the node of
  // a view that queries for itself, the empty-state copy. Empty while the list
  // draws no filter control (`filterControlsUndrawn`): a dataset-bound chart
  // (objectui#10512) and the compact and capped lists (objectstack#47996).
  // The held `currentFilters` / `userFilterConditions` stay as they are, for
  // the controls and for the host's storage. Each is swapped only when it holds
  // something, so a switch with nothing held hands the fetch effect the
  // identities it already had and re-issues no query (objectui#7394).
  const appliedFilters =
    filterControlsUndrawn && currentFilters.conditions && currentFilters.conditions.length > 0
      ? WITHHELD_FILTER_GROUP
      : currentFilters;
  // objectstack#46980 — what the preset tab and the chips add is resolved as the
  // view's own filter is (`authoredFilter`), so a tab may name `{record_id}` or
  // `{current_user_id}` too. The held `userFilterConditions` stay as written:
  // a save keeps them (`onToolbarFiltersChange`), and a relative bound stays relative.
  const resolvedUserFilterConditions = useResolvedFilter(userFilterConditions, filterScope);
  const appliedUserFilterConditions =
    filterControlsUndrawn && resolvedUserFilterConditions.length > 0
      ? WITHHELD_USER_FILTER_CONDITIONS
      : resolvedUserFilterConditions;

  // The "In a queue" toggle (objectstack ADR-0142 D3). Offered only on an
  // object the server serves with its injected `queue` column, AND only when
  // the session says the organization has at least one queue (`hasAnyQueue`
  // on `/auth/me/permissions`, objectstack#28428) AND names this object among
  // those that use queues (`objectsUsingQueues`, objectstack#34602 and
  // objectstack#40241: an active assignment rule routes it into a queue);
  // an object whose records are only moved into a queue by hand gets no
  // toggle, the cost the server's rules-only answer accepts. Both ride
  // the permissions answer the console already holds, so a list mount reads
  // no queue list. An unknown answer (no provider, the role-based one,
  // anonymous) hides it.
  // Not offered on a view whose own filter pins `owner_id` to a value
  // (`viewFilterRequiresOwner`, objectstack#34580): no row of it can sit in a
  // queue. Withheld that way it contributes nothing and a pressed state is let
  // go, so a view that offers it again shows it off rather than re-applying it.
  // Withheld where the user filters are (`filterControlsUndrawn`). Ephemeral like
  // the toolbar's other unpersisted toggles: it narrows what is on screen.
  const [sittingInQueueOnly, setSittingInQueueOnly] = React.useState(false);
  const { hasAnyQueue, objectsUsingQueues } = usePermissions();
  const viewPinsOwner = React.useMemo(() => viewFilterRequiresOwner(authoredFilter), [authoredFilter]);
  const queueFilterOffered =
    hasAnyQueue === true
    && objectUsesQueues(objectsUsingQueues, schema.objectName)
    && objectHasOwnershipQueue(objectDef)
    && !viewPinsOwner;
  React.useEffect(() => {
    if (viewPinsOwner) setSittingInQueueOnly(false);
  }, [viewPinsOwner]);
  const appliedQueueSittingConditions =
    queueFilterOffered && sittingInQueueOnly && !filterControlsUndrawn
      ? QUEUE_SITTING_CONDITIONS
      : NO_QUEUE_SITTING_CONDITIONS;

  // objectstack#39085 — the effective filter, told to a host that asks
  // (`listEffectiveFilter.ts`): the node the fetch sends, on every layout.
  useListEffectiveFilterReport(
    onEffectiveFilterChange,
    () => buildEffectiveFilter(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, queryDropFields, multiValuedFields, relatedScope),
    objectDefLoaded && !relatedScope.pending,
  );

  /**
   * objectstack#34807 — the draft-only fields a sort or filter on this list
   * names, each left out of the request (`serverSort`, `buildEffectiveFilter`)
   * because the data door refuses it. Said in one line above the rows
   * (`list.draftOnlyQueryDropped`) while it is true, so the rows are not read
   * as filtered or sorted by it. Empty outside the draft preview.
   */
  const draftOnlyQueryDrops = React.useMemo<readonly string[]>(() => {
    if (draftOnlyFields.size === 0) return NO_DRAFT_ONLY_QUERY_DROPS;
    const dropped = new Set<string>();
    for (const item of currentSort) {
      if (refersToDraftOnlyField(item.field, draftOnlyFields)) dropped.add(item.field.split('.')[0]);
    }
    try {
      omitFilterFieldsNamed(
        mergeEffectiveFilterSources(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions),
        draftOnlyFields,
        dropped,
      );
    } catch (error) {
      // A malformed filter is the fetch's own load error to raise, not this line's.
      if (!(error instanceof FilterOperatorError)) throw error;
    }
    return dropped.size > 0 ? Array.from(dropped) : NO_DRAFT_ONLY_QUERY_DROPS;
  }, [draftOnlyFields, currentSort, authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions]);

  /**
   * objectstack#34901 — the withheld fields (see `withheldFields`) this list
   * names anywhere a request would carry them: a column, the sort, a grouping
   * level, `searchableFields` or the filter. Each is left out of every request
   * and its column is not drawn; this list is what the one line above the
   * rows names (`list.withheldFieldsLeftOut`). Empty while nothing is withheld.
   */
  const withheldViewRefs = React.useMemo<readonly string[]>(() => {
    if (withheldFields.size === 0) return NO_DRAFT_ONLY_QUERY_DROPS;
    const named = new Set<string>();
    const note = (ref: unknown) => {
      if (refersToWithheldField(ref, withheldFields)) named.add(ref.split('.')[0]);
    };
    if (Array.isArray(schema.columns)) for (const column of schema.columns as unknown[]) note(columnIdentity(column as any));
    for (const item of currentSort) note(item.field);
    for (const level of chosenGroupingConfig?.fields ?? []) note(level.field);
    for (const field of schema.searchableFields ?? []) note(field);
    // objectstack#34989 — the drawn kind's own bindings (a kanban lane field, a
    // calendar date, a gallery cover, a map coordinate…): a withheld one draws
    // nothing (every card in Uncategorized, every event unscheduled), so the
    // line says why. The calendar window and every renderer's own read leave
    // the name out of the request.
    for (const ref of viewBindingFieldRefs(...activeViewBindingBlocks(currentView, schema))) note(ref);
    try {
      omitFilterFieldsNamed(
        mergeEffectiveFilterSources(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions),
        withheldFields,
        named,
      );
    } catch (error) {
      // A malformed filter is the fetch's own load error to raise, not this line's.
      if (!(error instanceof FilterOperatorError)) throw error;
    }
    return named.size > 0 ? Array.from(named) : NO_DRAFT_ONLY_QUERY_DROPS;
  }, [withheldFields, schema.columns, currentSort, chosenGroupingConfig, schema.searchableFields, currentView, schema.kanban, schema.calendar, schema.gallery, schema.timeline, schema.gantt, schema.map, authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions]);

  // User filters render ONLY when explicitly configured (ADR-0047 §data
  // mode): saved list views already act as the preset switcher, so an
  // unconfigured view keeps a clean toolbar instead of growing auto-derived
  // dropdowns. When a config asks for dropdown/toggle elements without
  // naming fields, fill the field list from objectDef select-like fields so
  // authors can write `userFilters: { element: 'dropdown' }` as shorthand.
  const resolvedUserFilters = React.useMemo<ListViewSchema['userFilters'] | undefined>(() => {
    const configured = schema.userFilters;
    if (!configured) return undefined;
    if (configured.element === 'tabs') return configured;
    if (configured.fields && configured.fields.length > 0) return configured;
    if (!objectDef?.fields) return configured;

    const FILTERABLE_FIELD_TYPES = new Set(['select', 'multi-select', 'boolean']);
    const derivedFields: NonNullable<NonNullable<ListViewSchema['userFilters']>['fields']> = [];

    const fieldsEntries: Array<[string, any]> = Array.isArray(objectDef.fields)
      ? objectDef.fields.map((f: any) => [f.name, f])
      : Object.entries(objectDef.fields);

    for (const [key, field] of fieldsEntries) {
      // Include fields with a filterable type, or fields that have options without an explicit type
      if (FILTERABLE_FIELD_TYPES.has(field.type) || (field.options && !field.type)) {
        derivedFields.push({
          field: key,
          label: tFieldLabel(key, field.label || key),
          type: field.type === 'boolean' ? 'boolean' : field.type === 'multi-select' ? 'multi-select' : 'select',
        });
      }
    }

    if (derivedFields.length === 0) return configured;

    return { ...configured, fields: derivedFields };
  }, [schema.userFilters, objectDef, tFieldLabel]);
  // The chips the toolbar renders are `filterElements`, which asks the field
  // read; it is declared below `perms` (objectui#11984).

  // Hidden Fields State (initialized from schema)
  //
  // objectstack#48000 — the view hides a column in two places: its
  // `hiddenFields`, and `hidden: true` on the column itself. Both are the
  // view's own. What the reader chose is one whole list of hidden names, so a
  // column missing from it is shown, whatever the column declares. A host that
  // keeps that choice lays it over the view's in `schema` and hands the view's
  // own in `viewDefaults`: with no choice it passes one and the same value in
  // both, so another value is the reader's, also when it names the same
  // fields (the view hides A and declares B hidden; the reader showed B).
  const authoredHiddenColumns = React.useMemo(() => authoredHiddenColumnNames(schema.columns), [schema.columns]);
  const viewOwnHiddenFields = [
    ...new Set([...((viewDefaults ? viewDefaults.hiddenFields : schema.hiddenFields) || []), ...authoredHiddenColumns]),
  ];
  const openHiddenFields =
    viewDefaults && schema.hiddenFields && schema.hiddenFields !== viewDefaults.hiddenFields
      ? schema.hiddenFields
      : viewOwnHiddenFields;
  const [hiddenFields, setHiddenFields] = React.useState<Set<string>>(
    () => new Set(openHiddenFields)
  );
  // Sync when parent schema changes (e.g. switching between views, reload
  // pulls a saved override). Wrapped in JSON to avoid Set identity churn.
  const schemaHiddenKey = JSON.stringify(openHiddenFields);
  React.useEffect(() => {
    setHiddenFields(new Set(openHiddenFields));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schemaHiddenKey]);
  // The view's columns as the reader has them: one declared `hidden: true`
  // loses the mark once it is shown, so the grid draws it and the reads below
  // fetch what its cell needs. The view's own array, by identity, otherwise.
  const shownAgainKey = JSON.stringify(authoredHiddenColumns.filter((name) => !hiddenFields.has(name)));
  const listColumns = React.useMemo(
    () => columnsShownAgain(schema.columns, JSON.parse(shownAgainKey) as string[]),
    [schema.columns, shownAgainKey],
  );

  // Setter that also notifies parent for persistence (debounced upstream).
  const updateHiddenFields = React.useCallback(
    (next: Set<string>) => {
      setHiddenFields(next);
      onHiddenFieldsChange?.(Array.from(next));
    },
    [onHiddenFieldsChange]
  );
  const [showHideFields, setShowHideFields] = React.useState(false);
  // The object whose related fields the reader asked to see, by opening the
  // Fields level of 视图设置 once.
  const [relatedFieldsAskedOf, setRelatedFieldsAskedOf] = React.useState<string | undefined>(undefined);


  // Export State
  const [showExport, setShowExport] = React.useState(false);
  // Server-streamed export (xlsx / type-aware csv|json) in-flight + last error.
  const [exportBusy, setExportBusy] = React.useState(false);
  const [exportError, setExportError] = React.useState<string | null>(null);

  // Object-level export permission gate. Default-allow: export stays enabled
  // unless `allowExport === false` or `operations.export === false`, AND unless
  // the object's resolved export verdict closes it. That verdict is
  // `isObjectExportOffered` from `@object-ui/core`:
  // the object's `userActions.exportCsv` over its `managedBy` default
  // (objectstack#35619 — `exportCsv: false` hides the whole entry, every
  // format) ANDed with the server's effective API operation set
  // (/me/permissions `apiOperations`, objectstack#3391) when one is handed
  // down. A missing set (unrestricted object / old backend / no provider) and
  // an object definition still in flight keep the default, which offers
  // export in every bucket. The frontend consumes the effective set the server
  // resolved; it never reads the raw `apiMethods`. `handleExport` reads this
  // name, and every spot that draws the entry reads `exportOffered` /
  // `exportGrant` below, which fold it with the view's formats.
  const affordancePerms = usePermissions();
  const { getObjectApiOperations } = affordancePerms;
  const effectiveApiOps = schema.objectName ? getObjectApiOperations(schema.objectName) : undefined;
  const exportPermitted =
    schema.allowExport !== false &&
    schema.operations?.export !== false &&
    isObjectExportOffered(objectDef as SchemaLike | null, effectiveApiOps);

  // [objectstack#3720] Bulk-action gate for the NON-grid views (kanban / calendar /
  // gallery / …), whose bulk bar this component renders itself — the grid path
  // delegates to ObjectGrid, which gates its own. The built-in `delete` is
  // dropped unless the object's resolved delete affordance allows it: the ADR-0103 bucket lock ∧ `userActions.delete` ∧ the server's
  // effective API operation set (objectstack#3391). Custom action ids pass through
  // untouched — they route through the action runner with their own gates.
  // [#4096] ∧ the CURRENT PRINCIPAL's `allowDelete` — the three layers above
  // all describe the OBJECT, so without this the most destructive entry on a
  // kanban/gallery board stayed visible for an account with no delete grant.
  // `can()` answers `true` with no `PermissionProvider` (standalone embeds).
  // [objectui#12082] The four layers are the `listBulkDelete` row of the
  // affordance-to-grant map, resolved by `resolveAffordance` from
  // `@object-ui/core` — the one verdict every console affordance reads.
  // objectstack#40996 — a caller with no `delete` grant on an object with an
  // owner's delete door (the platform's tasks and notes) is offered the bar's
  // Delete through that door (the `listBulkDeleteOwn` row), over the selected
  // rows they own alone (`bulkDeleteEligibility` below).
  // ADR-0148 D2 — so is a caller whose whole say is `allowDeleteOwn`, through
  // the data door.
  const ownBulkDelete = React.useMemo(
    () => ownRowDeleteOf('listBulkDeleteOwn', {
      objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms: affordancePerms, userId: affordancePerms.userId,
    }),
    [objectDef, schema.objectName, affordancePerms],
  );
  const bulkDeleteVerdict = React.useMemo<AffordanceVerdict>(
    () => ownBulkDelete?.verdict
      ?? resolveAffordance('listBulkDelete', { objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms: affordancePerms }),
    [objectDef, schema.objectName, affordancePerms, ownBulkDelete],
  );
  // [objectstack#36496] The bar's actions are the object's actions placed at
  // `selection`, in the order its `actionLayout.selection` gives, then the
  // built-in Delete where the object allows it — the grid's own set and order
  // (`selectionBarActions`); a list view no longer lists them.
  const permittedBulkActions = React.useMemo(() => {
    const declared = selectionBarActions(
      objectDef?.actions as Parameters<typeof selectionBarActions>[0],
      (objectDef as { actionLayout?: { selection?: unknown } } | null | undefined)?.actionLayout?.selection,
    ).actions
      .map((action) => String(action.name))
      .filter((name) => name.toLowerCase() !== 'delete');
    return bulkDeleteVerdict.allowed ? [...declared, 'delete'] : declared;
  }, [objectDef, bulkDeleteVerdict]);

  /**
   * [objectstack#30394] What the non-grid bar DRAWS out of `permittedBulkActions`:
   * the grid's own rule (objectstack#30169, ruling C), folded by the grid's own
   * `resolveBulkActions` so the two bars cannot drift.
   *
   * A bare name draws only when the object declares an action of that name,
   * labelled from that declaration (through the app's i18n bundle, as the grid
   * labels it). The canonical `delete` keeps its own path: it is not an object
   * action but the built-in bulk delete, gated above by `bulkDeleteVerdict`,
   * so it is held out of the fold exactly as the grid holds it out. Since
   * objectstack#36496 every name comes from the object's own actions placed at
   * `selection`, so none can be undeclared and no warning is owed.
   *
   * [objectstack#30535] A declared action then passes the grid bar's OWN gate,
   * `useBulkActionItems`, before it draws: its `requiredPermissions` (ADR-0066
   * D4, the caller's held capabilities), its activation switch, and its
   * `visible`, evaluated once per selected record and offered when at least
   * one record passes. The fold carried the resolved definition all along; the
   * bar read only its label, so a gated action drew for every user and every
   * selection. A repeated name draws once, as the fold surfaces it once.
   */
  const nonGridBulkFold = React.useMemo(() => {
    const seen = new Set<string>();
    const names = ((permittedBulkActions ?? []) as unknown[]).filter((a): a is string => {
      if (typeof a !== 'string' || a === '') return false;
      // The built-in `delete` is one button whatever its spelling's case.
      const key = a.toLowerCase() === 'delete' ? 'delete' : a;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const { defs } = resolveBulkActions({
      bulkActions: names.filter((a) => a.toLowerCase() !== 'delete'),
      objectActions: objectDef?.actions,
      localizeLabel: (actionName, fallback) =>
        schema.objectName && typeof resolveActionLabel === 'function'
          ? resolveActionLabel(schema.objectName, actionName, fallback)
          : fallback,
    });
    return { names, defs };
  }, [permittedBulkActions, objectDef, schema.objectName, resolveActionLabel]);
  const nonGridBulkItems = useBulkActionItems({
    selectedRows,
    actions: undefined,
    actionDefs: nonGridBulkFold.defs,
    objectFields: objectDef?.fields,
  });
  const nonGridBulkBar = React.useMemo(() => {
    const labels = new Map(nonGridBulkItems.defs.map((def) => [def.name, def.label]));
    // Authored order, the built-in `delete` where the author put it.
    const drawn = nonGridBulkFold.names
      .filter((a) => a.toLowerCase() === 'delete' || labels.has(a))
      .map((name) => ({ name, label: labels.get(name) }));
    return { drawn };
  }, [nonGridBulkFold, nonGridBulkItems]);

  /**
   * [objectui#4420] The PER-RECORD half of the same key, for the same bar.
   *
   * `permittedBulkActions` above reads `userActions.delete` as a BOOLEAN — the
   * object-level verdict — and that is all it ever read. Since objectui#2614
   * the key also accepts `{ enabled?, visibleWhen?, disabledWhen? }`, whose
   * `visibleWhen` gates the affordance **per record**; the row kebab has
   * honoured it since, and this bar did not. Tick only a record the predicate
   * excludes and the bar still offered the red Delete — the same declared key
   * meaning two different things on two surfaces.
   *
   * ## What was ruled (maintainer, 2026-08-17 — behaviour 1 of three)
   *
   * Filter the operation and report the skipped. The bar evaluates
   * `visibleWhen` once per selected record, Delete runs over the allowed
   * SUBSET, and the excluded records are reported rather than silently
   * dropped. Two rejected alternatives, restated because each is a way to
   * misread this code: the button is **never hidden or disabled** by the
   * predicate (behaviour 2 — one stray tick would disable the whole bar), and
   * the predicate is **not** declared out of scope for set operations
   * (behaviour 3 — the key must not mean different things on two surfaces).
   * A selection where EVERY row is excluded therefore still renders the
   * button; what the user gets is a legible refusal, not an absence.
   *
   * ## Why `evalRowPredicate`, never `useRowPredicate`
   *
   * A bulk gate evaluates N records in a LOOP, and React forbids a hook per
   * iteration. `partitionRowsByPredicate` is that loop — the shared,
   * fail-closed fold in `@object-ui/core` that the grid's own bulk bar reads
   * through `partitionBulkRows`, so the two bars cannot drift on what
   * "eligible" means.
   *
   * ## Why `objectDef`, and only the built-in `delete`
   *
   * The predicates come off the OBJECT's `userActions` block (the CRUD
   * predicate vocabulary), never the VIEW's `schema.userActions` (toolbar
   * policy) — the same name collision `toolbarFlags` above is pinned against.
   * Only the built-in `delete` entry is filtered: custom action ids route
   * through the action runner carrying their own gates, exactly as the
   * object-level gate above leaves them alone.
   */
  // The predicate envelope rides the SAME `listBulkDelete` verdict
  // (objectui#12082): surfaced only when the bar's Delete itself is allowed,
  // which is the only case the bar offers Delete in.
  const deleteVisibleWhen = bulkDeleteVerdict.predicates?.visibleWhen;
  const predicateScope = usePredicateScope();
  const bulkDeleteEligibility = React.useMemo(() => {
    // objectstack#40996, ADR-0148 D2 — a caller who may delete only their own
    // rows: the others are left out, and the notice below says how many.
    const selected = selectedRows as Array<Record<string, unknown>>;
    const own = ownBulkDelete ? selected.filter((row) => ownBulkDelete.owns(row)) : selected;
    const partition = partitionRowsByPredicate(deleteVisibleWhen as never, own, {
      scope: predicateScope,
      fields: objectDef?.fields,
      label: 'delete',
    });
    const others = selected.length - own.length;
    // A task's owner is who made it, and its assignee is a field of its own, so
    // through the owner's door "not owned by you" would deny a task assigned to
    // the reader: there the row counts as not eligible, as it did before.
    return ownBulkDelete?.through === 'door'
      ? { ...partition, skipped: partition.skipped + others, notOwned: 0 }
      : { ...partition, notOwned: others };
  }, [deleteVisibleWhen, selectedRows, predicateScope, objectDef, ownBulkDelete]);

  /**
   * Is the grid editable in place? (objectstack#35684: there is no mode and no
   * toggle; the grid IS editable wherever this says so, and a click selects a
   * cell rather than editing it.)
   *
   * [#4647] The permission gate: the object's resolved affordance — ADR-0103
   * bucket ∧ `userActions.edit` ∧ the server's effective API operations
   * (objectstack#3391) — AND the current principal's grant (#4096), the
   * `listInlineEdit` row of the affordance-to-grant map, the same question the
   * record body's in-place editing asks. `can()` answers `true` with no
   * `PermissionProvider`, so standalone embeds and the Studio designer keep
   * their behavior.
   *
   * The view's opt-out: `ListViewSchema.userActions.editInline` defaults to
   * `true` (objectstack#22605), read here with that default (`!== false`), and
   * `editInline: false` turns editing off for the view. A view's boolean
   * `inlineEdit` reaches this read through the fold (objectui#5144):
   * `normalizeListViewSchema` folds it into `userActions.editInline` when the
   * view declares no `editInline` of its own, so a view or overlay that stores
   * `inlineEdit: false` (written by the console's old toggle) reads off, and
   * `userActions.editInline: true` turns it back on.
   */
  const inlineEditOffered = React.useMemo(() => {
    if ((schema.userActions as Record<string, boolean | undefined> | undefined)?.editInline === false) {
      return false;
    }
    // [objectui#12082] The `listInlineEdit` row of the affordance-to-grant map:
    // the same conjunction, read from the one table.
    return resolveAffordance('listInlineEdit', { objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms: affordancePerms }).allowed;
  }, [schema.userActions, schema.objectName, objectDef, affordancePerms]);

  /**
   * Whether the rows this list fetches must carry their concurrency token
   * (objectui#12292): exactly when the grid it hands them to is editable in
   * place — the same expression as that grid's `editable` below. The grid's
   * save sends each row's `updated_at` as `If-Match`, so the fetch projects it.
   * Every view of the list asks for it, not the grid alone, so a switch
   * between the grid and another view re-reads nothing (objectui#7394).
   *
   * A board or a calendar writes on a drag, inline edit or not, and that write
   * names the version too: a list that has one asks for it as well.
   */
  const rowsCarryConcurrencyToken =
    inlineEditOffered || !!schema.calendar?.startDateField ||
    ((!!schema.kanban || schema.viewType === 'kanban') && !!kanbanLaneFieldOf(schema, objectDef));

  // Normalize exportOptions: support both ObjectUI object format and spec string[] format.
  // An undeclared block is the default block, never "no export"
  // (objectstack#39475): who may export is `exportPermitted` (the caller's
  // export grant, through the server's effective `export` operation), and the
  // off switches are `exportOptions: { formats: [] }` on the view and
  // `userActions.exportCsv: false` on the object.
  const resolvedExportOptions = React.useMemo(() => {
    if (!schema.exportOptions) return UNDECLARED_EXPORT_OPTIONS;
    // Spec format: simple string[] like ['csv', 'xlsx']
    if (Array.isArray(schema.exportOptions)) {
      return { formats: schema.exportOptions };
    }
    // ObjectUI format: already an object
    return schema.exportOptions;
  }, [schema.exportOptions]);

  // Formats this list can actually deliver (objectui#2942): the server stream
  // handles csv/xlsx/json, the client fallback only csv/json, and pdf is no
  // export format (a printable document is a page that declares `print` —
  // objectstack#8346). Declared-but-dead
  // formats used to render as menu items whose click did nothing; now they're
  // dropped from the menu (with a one-time warning for the app author).
  // Annotated `string[]` rather than inferred: `resolvedExportOptions.formats`
  // is the spec's literal union, so the inferred element type made the
  // `exportableFormats.includes(f)` below (whose `f` is a plain `string`) a
  // TS2345. Only visible since objectui#4528 gave this render function a real
  // `schema` type — the index signature used to resolve it to `any`.
  const exportableFormats = React.useMemo<string[]>(() => {
    const declared = resolvedExportOptions?.formats || ['csv', 'json'];
    const serverAvailable = typeof dataSource?.exportDownload === 'function'
      && !!schema.objectName
      && resolvedExportOptions?.streaming !== false;
    const supported = serverAvailable ? ['csv', 'xlsx', 'json'] : ['csv', 'json'];
    return declared.filter((f: string) => supported.includes(f));
  }, [resolvedExportOptions, dataSource, schema.objectName]);
  React.useEffect(() => {
    const declared = resolvedExportOptions?.formats;
    if (!declared) return;
    const dropped = declared.filter((f: string) => !exportableFormats.includes(f));
    if (dropped.length > 0) {
      console.warn(`[ObjectUI] ListView export: unsupported format(s) hidden from the menu: ${dropped.join(', ')}`);
    }
  }, [resolvedExportOptions, exportableFormats]);

  // The one verdict every spot that draws the Export entry reads: offered, or
  // (objectstack#44901) drawn disabled with its reason, where the view offers
  // a format, only the caller's export grant is missing, and the host says
  // this reader may give it. `exportOptions: { formats: [] }`,
  // `allowExport: false`, `operations.export: false` and the object's
  // `userActions.exportCsv: false` leave neither.
  const exportOffered = exportPermitted && exportableFormats.length > 0;
  const exportGrant = !exportOffered
    && exportGrantLink
    && exportableFormats.length > 0
    && schema.allowExport !== false
    && schema.operations?.export !== false
    && !!schema.objectName
    && isExportGrantMissing(objectDef as SchemaLike | null, effectiveApiOps, affordancePerms.can(schema.objectName, 'read'))
    ? exportGrantLink
    : undefined;
  const exportEntryShown = exportOffered || !!exportGrant;
  // objectstack#46212 — from `sm` up a host's end of the bar is handed the
  // export door, and 视图设置 beside it repeats none of it. The phone's row
  // hands no door.
  const hostDrawsExport = !belowSm && !!toolbarTrailing;

  // Toolbar density, resolved from the spec-canonical `rowHeight` (#2890). The
  // legacy `densityMode` is folded into it by `normalizeListViewSchema` above —
  // it used to be read FIRST here, so a view carrying both rendered the legacy
  // value, backwards from every other pair's canonical-wins precedence.
  //
  // `rowHeightToDensityMode` answers only for the five spec row heights and
  // abstains for anything else (#4440), so an off-spec value lands on the same
  // `'compact'` an ABSENT `rowHeight` has always landed on — which is also
  // `ObjectGrid`'s own default (`schema.rowHeight ?? 'compact'`). Do NOT drop
  // the `??` and let `undefined` reach `useDensityMode`: its parameter default
  // is `'comfortable'`, so the coercion #4440 retired would simply reappear one
  // frame lower, and the two surfaces would disagree again.
  const resolvedDensity = React.useMemo(
    () => rowHeightToDensityMode(schema.rowHeight) ?? 'compact',
    [schema.rowHeight],
  );
  const density = useDensityMode(resolvedDensity, {
    onChange: schema.onDensityChange,
  });

  // ── Gallery card density ────────────────────────────────────────────
  // Separate from the table `density.mode` (which controls rowHeight) —
  // the gallery uses 3 column counts mapped to `GalleryConfig.cardSize`
  // (small/medium/large). Persisted per-object so users can keep
  // Accounts compact while leaving Products comfortable.
  type GalleryCardSize = 'small' | 'medium' | 'large';
  const galleryDensityKey = React.useMemo(
    () => `objectui:gallery:density:${schema.objectName ?? 'default'}`,
    [schema.objectName],
  );
  const [galleryCardSize, setGalleryCardSize] = React.useState<GalleryCardSize>(() => {
    if (typeof window === 'undefined') return (schema.gallery?.cardSize as GalleryCardSize) ?? 'medium';
    try {
      const v = window.localStorage.getItem(galleryDensityKey);
      if (v === 'small' || v === 'medium' || v === 'large') return v;
    } catch { /* private mode — fall through */ }
    return (schema.gallery?.cardSize as GalleryCardSize) ?? 'medium';
  });
  const cycleGalleryDensity = React.useCallback(() => {
    setGalleryCardSize((prev) => {
      const next: GalleryCardSize = prev === 'large' ? 'medium' : prev === 'medium' ? 'small' : 'large';
      try { window.localStorage.setItem(galleryDensityKey, next); } catch { /* ignore */ }
      return next;
    });
  }, [galleryDensityKey]);
  // The options menu's Row height level picks a gallery card size by name.
  const setGalleryDensityMode = React.useCallback((mode: 'compact' | 'comfortable' | 'spacious') => {
    const next: GalleryCardSize = mode === 'compact' ? 'small' : mode === 'comfortable' ? 'medium' : 'large';
    try { window.localStorage.setItem(galleryDensityKey, next); } catch { /* ignore */ }
    setGalleryCardSize(next);
  }, [galleryDensityKey]);

  const handlePullRefresh = React.useCallback(async () => {
    setRefreshKey(k => k + 1);
  }, []);


  const { ref: pullRef, isRefreshing, pullDistance } = usePullToRefresh<HTMLDivElement>({
    onRefresh: handlePullRefresh,
    enabled: !!dataSource && !!schema.objectName,
  });
  // objectstack#44064 — the empty list's clear buttons go with what they clear: focus goes to the toolbar.
  const leaveForToolbar = useFocusAfterRemoval(pullRef);

  const storageKey = React.useMemo(() => {
    return schema.id 
      ? `listview-${schema.objectName}-${schema.id}-view`
      : `listview-${schema.objectName}-view`;
  }, [schema.objectName, schema.id]);

  // Permissions context — must be read before the `$expand` memo below AND
  // before the data-fetch effect, so both can FLS-gate what they ask the server
  // for (preventing it from returning denied fields). Also feeds the column-list
  // gate further down the file.
  //
  // ⚠️ The position is load-bearing, not cosmetic: `useMemo` runs its callback
  // DURING the render that declares it, so a memo above this line that read
  // `perms` would hit the temporal dead zone and throw
  // `Cannot access 'perms' before initialization` — not a stale value, a crash.
  const perms = usePermissions();

  // The fields a bulk confirm sentence totals, by content (objectstack#48142).
  const bulkTotalledKey = bulkConfirmSumFields(schema.bulkActionDefs).join(',');

  // Auto-compute $expand fields from objectDef (lookup / master_detail).
  //
  // Important: include not only the user-declared `schema.columns` (table
  // columns) but also the runtime fields used by alternate view types
  // (kanban columns, calendar startDateField, gallery coverField, etc.).
  // Otherwise a kanban whose card shows `account` would request
  // `?select=...,account,...` but never `populate=account`, so the server
  // returns the bare FK ID instead of the expanded record. This is why
  // list view shows "Initech Solutions" but kanban used to show
  // "8UY9zHWBfjYjYor4" for the same field.
  const expandFields = React.useMemo(() => {
    const baseColumns = Array.isArray(schema.columns)
      ? (schema.columns as any[])
          .map((f) => columnIdentity(f))
          .filter((v): v is string => typeof v === 'string' && v.length > 0)
      : [];
    const collected = new Set<string>(baseColumns);
    const collectViewFields = (v: any) => {
      if (!v) return;
      const candidates = [
        // The blocks' spec keys only. The pre-#2231 aliases and the undeclared
        // knobs this list also named (`groupField`, `groupBy`, `cardTitle`,
        // `dateField`, `endField`, `imageField`, `swimlaneField`, `valueField`,
        // `cardFields`) left with the readers that honoured them
        // (objectui#6152 round 14): nothing draws them any more, so fetching
        // them would only widen the query.
        v.groupByField,
        v.summarizeField,
        v.titleField,
        v.startDateField, v.endDateField,
        v.colorField, v.allDayField,
        v.coverField,
        // The map's coordinate bindings (objectui#10370). Its title rides
        // `titleField` above; an expanded lookup there resolves to the related
        // record's display name.
        //
        // ⛔ NOT `descriptionField`, which the `$select` twin below does
        // collect. `ObjectMap` renders the marker description as a React
        // child, so an EXPANDED lookup there (an object) throws "Objects are
        // not valid as a React child" when the marker is clicked, where a bare
        // id renders as text — measured on objectui#10370. That crash is
        // already reachable wherever every relation is expanded (a column-less
        // list, `ObjectMap`'s own fetch); this collector must not add a route.
        v.locationField, v.latitudeField, v.longitudeField,
        // Spec `columns` = the fields shown on each kanban card.
        // ⛔ No timeline chip-field list (the retired `metaFields`) is
        // collected: the spec declares none, and the timeline no longer reads
        // one (objectui#10222).
        ...(Array.isArray(v.columns) ? v.columns : []),
        ...(Array.isArray(v.visibleFields) ? v.visibleFields : []),
      ];
      for (const f of candidates) {
        if (typeof f === 'string' && f) collected.add(f);
      }
    };
    collectViewFields(schema.kanban);
    collectViewFields(schema.calendar);
    collectViewFields(schema.gallery);
    collectViewFields(schema.timeline);
    collectViewFields(schema.gantt);
    // [objectui#10370] The map, read through the resolver its render branch
    // and capability gate share — see the `$select` twin below for why the
    // resolver rather than the two blocks one at a time. A coordinate or title
    // binding that names a lookup is then expanded, the row shape `ObjectMap`'s
    // own fetch and a column-less list already deliver: both expand every
    // relation. The description binding is left out on purpose (see the
    // candidate list above).
    collectViewFields(resolveListMapConfig(schema));
    // [objectui#7179] The GRID's grouping block, which this collector had no
    // arm for: it reads `groupByField` (kanban / gantt / timeline) but the grid
    // groups through `grouping.fields[]`, a different key with a different
    // shape. Without this, a grid grouped by a LOOKUP gets the field into
    // `$select` but never into `populate`, so every row carries the bare
    // foreign key and the groups bucket by raw id instead of by name — the
    // exact failure the comment above this memo records for kanban
    // ("list view shows 'Initech Solutions' but kanban used to show
    // '8UY9zHWBfjYjYor4'"). Better than one `(empty)` bucket, still wrong.
    //
    // Unguarded AGAINST UNKNOWN KEYS is safe here, and here only:
    // `buildExpandFields` returns a subset of the object's declared
    // reference-bearing fields, so a grouping field the object does not have —
    // or has as a non-relation — is dropped structurally. The `$select` half
    // below needs a real gate for that, and takes one. It is NOT unguarded
    // against FLS: that gate is on this helper's OUTPUT, below (objectui#7215),
    // where every route into the expand list — columns, view bindings and this
    // grouping union alike — passes through it exactly once.
    for (const f of collectGroupingFieldRefs(groupingConfig)) collected.add(f);
    // [ADR-0144 D2] A shown amount that follows its parent's currency reads the
    // parent's code off its `master_detail`, so that relation is expanded even
    // when no column shows it (`shownRecordCurrencyReads`).
    for (const read of shownRecordCurrencyReads(listColumns, objectDef?.fields)) {
      if (read.expand) collected.add(read.field);
    }
    // objectstack#41073 — the fields a card may draw beyond the shown
    // columns: the object's `highlightFields` (a board whose view leaves it no
    // card field, or the phone card of a list that declares no columns,
    // objectstack#45792) and its declared name field (a phone card's title,
    // objectstack#40742). The `$select` twin below already asks for both; a
    // reference among them arrived as its bare id, so the card's lookup line
    // read `4lB0r8Ys…` with the unresolved marker where the table, showing
    // the field as a column, read the name. Only a list that already narrows
    // the expansion is augmented: with nothing collected every relation is
    // expanded, and adding these would narrow it to them.
    if (collected.size > 0) {
      const highlights = (objectDef as { highlightFields?: unknown } | undefined)?.highlightFields;
      for (const f of [declaredNameField(objectDef), ...(Array.isArray(highlights) ? highlights : [])]) {
        if (typeof f === 'string' && f) collected.add(f);
      }
      // objectstack#48142: an amount a bulk confirm sentence totals, the same.
      for (const read of shownRecordCurrencyReads(bulkTotalledKey.split(','), objectDef?.fields)) {
        if (read.expand) collected.add(read.field);
      }
    }
    const augmented = collected.size > 0 ? Array.from(collected) : undefined;
    // objectstack#34807 — a draft-only lookup is not expanded: the data door
    // refuses a relation the published object does not declare.
    const expandable = buildExpandFields(
      draftOnlyFields.size > 0 ? withoutDraftOnlyFields(objectDef?.fields, draftOnlyFields) : objectDef?.fields,
      augmented,
    );
    // [objectui#7215] FIELD-LEVEL SECURITY ON `$expand`, the half objectui#6898
    // left open on both projection sites. `$select` on a denied lookup asks for
    // its BARE FOREIGN KEY; `$expand` asks the server to RESOLVE it and return
    // the related record, so the larger disclosure was the ungated one.
    //
    // ON THIS SITE IT ALSO REOPENED `$select`, which is not a second defect but
    // the measured reach of this one: the projection below gates the columns
    // (`rawCols.filter(c => perms.checkField(...))`) and then adds these roots
    // back unconditionally — `for (const e of expandFields) required.add(e)`,
    // on the ground that they are "known-valid because `buildExpandFields()`
    // derived them from the object schema". Valid, yes; READABLE, never asked.
    // A denied lookup column walked straight back through that union, so
    // objectui#6898's gate was being defeated here by the expand roots rather
    // than by its own filter. Gating at this single point closes both halves.
    //
    // ⭐ THE GATE GOES ON THE OUTPUT, NOT ON `augmented`, for two measured
    // reasons (`__tests__/ListView.expandFls-7215.test.tsx` pins both):
    // `buildExpandFields` reads an EMPTY column list as "no column restriction"
    // and falls back to every declared relation, so gating its INPUT would
    // WIDEN a view whose collected columns are all denied from one expansion to
    // all of them; and the no-columns case passes `undefined`, which has no
    // input to gate at all. Gating the output also gives the required ordering
    // structurally — this helper returns a subset of the object's DECLARED
    // reference-bearing fields, so every name judged here is declared and the
    // "`checkField` answers false for an undeclared key" trap is unreachable.
    //
    // An unanswered policy filters nothing, exactly as the `$select` gate
    // defers; `perms` is in the dep list so the expansion is rebuilt the moment
    // the answer arrives, and the fetch effect already depends on `perms` too.
    if (!perms?.isLoaded || !schema.objectName) return expandable;
    return expandable.filter((f) => perms.checkField(schema.objectName!, f, 'read'));
  }, [
    objectDef,
    objectDef?.fields,
    groupingConfig,
    listColumns,
    schema.kanban,
    schema.calendar,
    schema.gallery,
    schema.timeline,
    schema.gantt,
    schema.map,
    bulkTotalledKey,
    perms,
    schema.objectName,
    draftOnlyFields,
  ]);

  /**
   * Does a GROUPED grid query for itself? (objectui#7189, maintainer ruling A)
   *
   * Grouping on a list view is server-side: the set of groups and every number
   * in a group header are properties of the query, and the rows inside a
   * group are paged. This component's fetch is one window (`$top:
   * effectivePageSize`), and a grid handed that window as `data` can only
   * group the window — measured on 186 rows in five units of 86/61/31/7/1 with
   * `$top: 100`: two headers (86, 14) or five page slices (31/31/30/7/1), by
   * row order alone, every row past the window unreachable, and nothing on
   * screen saying so. So when the data source can answer the group header
   * query (`queryGroupHeaders`), the grid is handed NO rows: it asks the server
   * for its groups and pages each group's rows itself, with the SAME effective
   * filter this component would have sent (see `selfQueryFilter` below).
   *
   * A toolbar search included (objectui#11021). The header query takes
   * ADR-0061 `search` / `searchFields` beside `where`, and the grid sends the
   * term on it and on every group's row query as one pair, so the groups and
   * their counts are the searched rows'. The grid is handed this component's
   * term as `search`, and the view's `searchableFields` on its node — the pair
   * a flat list's own fetch sends as `$search` / `$searchFields`.
   *
   * This component then sends no query for the list at all (objectstack#42687).
   * It used to send its window all the same, held the grid back until the
   * window answered, and drew none of it.
   */
  const gridOwnsGroupedFetch =
    currentView === 'grid' &&
    (groupingConfig?.fields?.length ?? 0) > 0 &&
    !Array.isArray(schema.data) &&
    (schema.data as any)?.provider !== 'value' &&
    !!schema.objectName &&
    typeof dataSource?.queryGroupHeaders === 'function';

  // objectstack#42687 — this component sends no window for that grid, so the
  // grid's own answer, told through `hostedFetch` below, is what the empty
  // state, the error panel and the busy marks here are drawn from.
  const groupedGridLoad = useGroupedGridLoad(gridOwnsGroupedFetch, () => setLoading(true));
  // objectstack#44673 — the grid's bulk action dialog is open. A panel drawn in
  // the grid's place keeps the grid beside it, drawing that dialog alone, so
  // the run's result stays until the person closes it.
  const [bulkDialogOpen, setBulkDialogOpen] = React.useState(false);
  // A read is in flight for what this list shows, whichever side sent it.
  const listBusy = loading || groupedGridLoad.busy;

  /**
   * Is a GROUPED grid refused here? (objectui#10881, maintainer ruling F)
   *
   * The other half of `gridOwnsGroupedFetch`: a grouped grid over a data
   * source that cannot answer the group header query. This component would
   * fetch one window and hand it down as `data`, and the grid takes rows it
   * is handed as the whole set — it would group the window as if nothing
   * were withheld, page-slice counts and missing groups included, and it
   * cannot tell. So the refusal is made HERE, before a grid is mounted: the
   * same sentence the grid refuses with, no window fetched
   * (`groupingNeedsHeaderQuery` stands the fetch effect down), and no
   * record-count bar.
   *
   * Only where THIS component fetches: rows handed in whole (`schema.data` as
   * an array, or a `value` provider) are grouped where they are, exactly. The
   * grouping counts the entries the grid would group by
   * (`collectGroupingFieldRefs`: a named `field`), not the raw array, so a
   * grouping of empty holes refuses nothing. A toolbar search does not lift
   * the refusal: the data source cannot answer the header query either way.
   */
  const groupingNeedsHeaderQuery =
    currentView === 'grid' &&
    collectGroupingFieldRefs(groupingConfig).length > 0 &&
    !Array.isArray(schema.data) &&
    (schema.data as { provider?: unknown } | undefined)?.provider !== 'value' &&
    !!schema.objectName &&
    !!dataSource &&
    typeof dataSource.queryGroupHeaders !== 'function';

  /**
   * Does the surface rendered below draw the rows THIS component fetched?
   *
   * objectui#7210. The record-count bar at the foot of this component reports
   * this component's own paged query — `data.length` (or `serverTotal`), the
   * `dataLimitReached` warning that goes with `$top: effectivePageSize`, and a
   * rows-per-page selector that re-issues it. It is the only paging disclosure
   * on the screen, so a reader takes it as describing whatever is drawn above
   * it.
   *
   * On `gantt` that reading is false, and the bar is then worse than no bar.
   * MEASURED rather than inferred: the registered `object-gantt` renderer
   * (`plugin-gantt/src/index.tsx`) resolves to
   * `< ObjectGantt schema={bound} dataSource={dataSource} / >` and forwards no
   * other prop — unlike `object-grid` / `object-kanban` / `object-calendar` /
   * `object-map` / `object-tree`, whose wrappers all spread `{...props}`. The
   * `data` handed to the SchemaRenderer below therefore never reaches the
   * chart, `ObjectGantt.reload` issues its OWN query, and that query carries no
   * `$top` at all. Harness: 18 rows, `pagination.pageSize: 6` — the chart drew
   * 18 rows while this bar read "6 records · Showing first 6 records. More data
   * may be available." The same harness on `grid` ("18 records", the server
   * total, no warning) and on `kanban` ("6 records …", and the board really is
   * drawing those 6) is why this is scoped to `gantt` alone: everywhere else
   * the bar is telling the truth and must keep telling it.
   *
   * ⛔ The correction is NOT to forward `data` to the chart. That would cap a
   * gantt at one page, turning a complete schedule into a quietly truncated one
   * that still looks like a schedule. Whether a non-grid view may fetch
   * unbounded is an open maintainer decision (objectui#7210, half 2) — this
   * line is correct whichever way that lands, which is why it did not wait for
   * it.
   *
   * ⛔ Nor does suppressing the bar make this component's query dead: `data`
   * still gates the loading skeleton and the load-error panel (so it decides
   * whether the chart mounts at all) and
   * is what the client-side CSV/JSON export writes out. Measured with the paged
   * response delayed: while it was in flight the skeleton was up and the chart
   * had 0 rows, though its own unbounded response had already arrived.
   *
   * objectui#7189 adds the second surface that draws rows it queried itself: a
   * grouped grid grouping on the server (`gridOwnsGroupedFetch`). Its group
   * headers carry the true counts and every group pages its own rows, so this
   * bar's "N records · Showing first N" would describe a window it never
   * fetched (objectstack#42687).
   * objectui#10881 adds the refused grouped grid (`groupingNeedsHeaderQuery`),
   * which draws no rows at all. objectui#12619 adds the board that pages its
   * own lanes (`kanbanLanesPaged`); the footer shows the view's total for it
   * instead (`boardRecordCountShown`).
   */
  /**
   * Does the board query its own lanes? (objectui#12619)
   *
   * A board under this view used to draw this component's window — on a view
   * declaring `pagination.pageSize: 25`, the grid's first 25 rows — bucketed
   * into lanes on the client. Measured on HotCRM's 45 opportunities: 25 cards,
   * the closed columns at 0, and the footer's "Showing first 25 records". A
   * lane is a query of its own, so the board is handed NO rows: it asks each
   * lane for its first page and its count (`lanePaging` on `ObjectKanban`),
   * under the same effective filter, search and sort this component would have
   * sent. The window this component still fetches feeds what it always fed
   * besides the board — the empty state and the export —
   * and its total is the record count the footer shows for the board.
   *
   * Only where the lanes are known before the query — the lane field's options
   * in the object definition — and with no swimlane grouping, because those
   * are the boards that page their lanes; any other board keeps the window, as
   * before. Only where THIS component fetches: rows handed in whole stay whole.
   */
  const kanbanLaneField = currentView === 'kanban' ? kanbanLaneFieldOf(schema, objectDef) : undefined;
  const kanbanLaneOptions: unknown = kanbanLaneField ? objectDef?.fields?.[kanbanLaneField]?.options : undefined;
  const kanbanLanesPaged =
    !!kanbanLaneField &&
    Array.isArray(kanbanLaneOptions) &&
    kanbanLaneOptions.length > 0 &&
    !(groupingConfig?.fields?.length) &&
    !Array.isArray(schema.data) &&
    (schema.data as any)?.provider !== 'value' &&
    !!schema.objectName &&
    typeof dataSource?.find === 'function';

  const surfaceDrawsFetchedRows =
    currentView !== 'gantt' && !gridOwnsGroupedFetch && !groupingNeedsHeaderQuery && !kanbanLanesPaged;

  // objectui#10572 — the data-invalidation bus (`notifyDataChanged` from
  // `@object-ui/react`), read the objectui#10494 way: the nonce moves when a
  // write to the object this list QUERIES is declared, and the fetch effect
  // below names it, so the rows are re-read in place (`RefreshIndicator` over
  // the current rows, no remount). A page action over raw HTTP fires no
  // `onMutation`, so the subscription above cannot see it; the bus can.
  // Subscribed only when the list fetches for itself — inline rows are not
  // this effect's query.
  const listFetchesForItself =
    !Array.isArray(schema.data) && (schema.data as any)?.provider !== 'value';
  // objectstack#35685 — nor a cell save the grid holds in `ownWrites` (above).
  // A column that shows a field of the related record changes when that record
  // is saved, so the objects such columns read from are listened to as well.
  const busNonce = useDataInvalidation(
    listFetchesForItself && schema.objectName ? [schema.objectName, ...relatedTargets] : undefined, undefined, ownWrites);
  // objectstack#44385 — the assistant beside the list may have written its
  // records. Rows this component holds are read again quietly, and what the
  // answer changed is then said on the bus (`settleQuietRead`); a surface that
  // reads for itself is told at once, as an action's own refresh tells it.
  const quietRereadRef = React.useRef(false);
  // A quiet read that has not answered yet.
  const quietOutRef = React.useRef(false);
  const [quietNonce, setQuietNonce] = React.useState(0);
  // What makes the read below run again: a change said on the bus, or a quiet read asked for.
  const invalidationNonce = `${busNonce}:${quietNonce}`;
  const [quietChanges, setQuietChanges] = React.useState(0);
  const rereadQuietly = () => {
    quietRereadRef.current = true;
    setQuietNonce((n) => n + 1);
  };
  // What the rows on screen asked of each related record, and whether that was
  // part of it.
  const askedOfRelatedRef = React.useRef<QueryParams['$expandFields']>(undefined);
  const [relatedInPart, setRelatedInPart] = React.useState(false);
  // Another view that draws these same rows needs the whole of each related
  // record, so they are read again. Said while rendering, so that a view that
  // reads its rows again anyway makes one read of it.
  if (relatedInPart && currentView !== 'grid' && surfaceDrawsFetchedRows) {
    setRelatedInPart(false);
    setRefreshKey((k) => k + 1);
  }
  const rowEdits = React.useMemo(createOpenRowEdits, []);
  // What waits for an edit to be over, its save included: the rows a quiet read
  // kept as they were, or a surface that takes its rows whole and so is told
  // only once no cell of it is being edited.
  const keptRowsRef = React.useRef<readonly string[]>([]);
  const surfaceWaitsRef = React.useRef(false);
  const reread = () => {
    if (surfaceDrawsFetchedRows) rereadQuietly();
    else if (rowEdits.has()) surfaceWaitsRef.current = true;
    else notifyDataChanged({ objectName: schema.objectName! });
  };
  const rereadRef = React.useRef(reread);
  React.useEffect(() => { rereadRef.current = reread; });
  React.useEffect(() => rowEdits.onClose(() => {
    const due = keptRowsRef.current.some((id) => !rowEdits.has(id)) || (surfaceWaitsRef.current && !rowEdits.has());
    if (!due) return;
    keptRowsRef.current = [];
    surfaceWaitsRef.current = false;
    rereadRef.current();
  }), [rowEdits]);
  useRereadAsked(reread, listFetchesForItself && !!schema.objectName);

  /**
   * objectstack#36871 — a board this component hands its window to (the lanes
   * are not known before the query: a lookup lane field, or swimlanes) is
   * handed the QUERY of that window too: the node's `filter` is the effective
   * filter (`selfQueryFilter`) and `laneStatisticQuery` carries the toolbar
   * search pair and the refetch signal. The board asks its lane statistic
   * (`kanban.summary`: `sum`, `avg`, `min`, `max`) over every record of each
   * lane with them, as a board that pages its own lanes does, never adding up
   * the one page it was handed. Only where THIS component fetches: rows
   * handed in whole stay whole, and the board adds those up itself.
   */
  const kanbanLaneStatisticHosted =
    currentView === 'kanban' &&
    !kanbanLanesPaged &&
    listFetchesForItself &&
    !!schema.objectName &&
    typeof dataSource?.find === 'function';
  /**
   * objectstack#38558 — can the board handed this component's window reach
   * every record of the view on its own? It can where its lanes come from the
   * data, flat, over a lookup or a text lane field, and the source has the
   * grouped-aggregate door: the board's lane read then draws a lane for every
   * value of the query, a lane past the page included, and each lane loads its
   * records past the page itself ("Load more", objectstack#37327,
   * objectstack#38120, objectstack#38506). The footer then says no
   * "Showing first N": the board is not a window. Any other lane field (a
   * number, boolean or date field), declared lanes or swimlanes draw the
   * page's lanes only, so the line stays.
   */
  const kanbanLaneFieldDef: { type?: unknown; reference?: unknown } | undefined =
    kanbanLaneField ? objectDef?.fields?.[kanbanLaneField] : undefined;
  const kanbanHostedBoardReachesEveryRecord =
    kanbanLaneStatisticHosted &&
    ((typeof kanbanLaneFieldDef?.reference === 'string' && kanbanLaneFieldDef.reference !== '') ||
      kanbanLaneFieldDef?.type === 'text') &&
    !kanbanDeclaredLanes(kanbanBlockOf(schema).lanes, undefined) &&
    !(groupingConfig?.fields?.length) &&
    typeof dataSource?.queryGroupHeaders === 'function';

  /**
   * The calendar's date bindings, for the fetch effect's window
   * (objectui#12081): the same two reads the calendar branch below makes for
   * the node it hands the calendar, so the window is on the field the calendar
   * draws by. Declared bindings only (objectui#7029): an undeclared one stays
   * absent. ⚠️ Change one pair, change both.
   */
  const calendarStartField: string | undefined = schema.calendar?.startDateField || undefined;
  const calendarEndField: string | undefined = schema.calendar?.endDateField || undefined;
  // objectstack#34989 — the window's filter names these two fields, and the
  // data door refuses a name a disabled package withholds (`400 INVALID_FIELD`),
  // and with it the whole calendar. A withheld start leaves the view unwindowed
  // (the one batch every non-grid kind gets; every record draws as
  // unscheduled), a withheld end windows on the start alone; the line above the
  // rows names the field (`withheldViewRefs`).
  const calendarWindowStartField = refersToWithheldField(calendarStartField, withheldFields) ? undefined : calendarStartField;
  const calendarWindowEndField = refersToWithheldField(calendarEndField, withheldFields) ? undefined : calendarEndField;

  /**
   * Does this view fetch a DATE WINDOW for the calendar it hosts?
   * (objectui#12081 item 2.)
   *
   * A hosted calendar draws the rows this component fetched. That fetch used
   * to be the one unpaged window every non-grid kind gets — the first
   * `DEFAULT_LIST_FETCH_BATCH_SIZE` records of the object, with no date
   * condition — so a month holding more than one batch drew whichever records
   * came first and never the rest (objectstack-ai/hotclm#87: 122 contracts, up
   * to 22 never drawn), with this view's "Showing first 100 records" as the only
   * sign. Now the fetch selects the days the calendar draws, on its start field
   * (and end field, where one is bound), and walks them in fetch-batch steps up
   * to the platform's non-grid ceiling (objectui#7210, ruling a′), whose
   * footnote this view draws under the calendar when it bites. ⛔ No bigger
   * `$top`: the step stays the batch (objectui#9853).
   *
   * Only where this component fetches, and only with a start binding: without
   * one the calendar draws its refusal (objectui#7029), and there is no field
   * to window on.
   *
   * The window comes from the calendar, which alone knows the days it draws:
   * `ObjectCalendar` reports them through `onVisibleRangeChange`. Until it
   * does, the window covers any month grid today can open on
   * (`initialCalendarWindow`), so the first fetch does not wait for the
   * calendar to mount and the calendar's first report falls inside it.
   */
  const calendarWindowed = currentView === 'calendar' && listFetchesForItself && !!calendarWindowStartField;
  // The window this view fetches for the calendar, and whether its last fetch
  // stopped at the ceiling: a truncated window is asked again for a narrower
  // range even when it covers it, since the narrower one may fit.
  const [heldCalendarWindow, setHeldCalendarWindow] = React.useState<{ window: CalendarWindow; truncated: boolean }>(
    () => ({ window: initialCalendarWindow(), truncated: false }),
  );
  const calendarWindow = heldCalendarWindow.window;
  // The ceiling result of the last window fetch, for the footnote.
  const [calendarCeiling, setCalendarCeiling] = React.useState<NonGridCeilingResult | null>(null);
  // The host callback the calendar reports its days through. A `useState`
  // initialiser, so its identity is React's guarantee rather than a memo's
  // (AGENTS.md #10); it reads only a setter. A range the held window already
  // covers moves nothing, so the calendar's first report, a view change inside
  // the month or the phone's switch to the day view asks for nothing.
  const [handleCalendarVisibleRange] = React.useState(() => (range: CalendarVisibleRange) => {
    const next = calendarWindowFor(range);
    setHeldCalendarWindow((held) =>
      calendarWindowCovers(held.window, next) && !held.truncated ? held : { window: next, truncated: false },
    );
  });
  // Leaving the calendar drops its window: the view pane is keyed on
  // `currentView`, so a calendar shown again is a new one, opening on today.
  // Adjusted during render, when the view changes, rather than in an effect, so
  // a calendar shown again never fetches the window the last one was left on.
  const [calendarWindowForView, setCalendarWindowForView] = React.useState(currentView);
  if (calendarWindowForView !== currentView) {
    setCalendarWindowForView(currentView);
    if (currentView !== 'calendar') {
      setHeldCalendarWindow({ window: initialCalendarWindow(), truncated: false });
      setCalendarCeiling(null);
    }
  }
  // The window as the fetch effect's dependency: a string, compared by value,
  // and empty when this view is not windowing, so the window of a calendar
  // that is not on screen re-runs nothing.
  const calendarWindowKey = calendarWindowed ? `${calendarWindow.from}/${calendarWindow.to}` : '';

  // objectui#10689 — the fetch effect's dep on the three view-level PREDICATE
  // carriers its projection harvests (objectui#3501), as a CONTENT key over the
  // operand NAMES alone: the shape `plugin-grid`'s `predicateProjectionKey`
  // takes for the grid's own load effect.
  //
  // The effect below reads `conditionalFormatting`, `rowActionDefs` and
  // `bulkActionDefs` through `listViewPredicates` and adds each operand to
  // `$select`, but none of the three was a dependency. So a rule added to a
  // mounted list never had its operand fetched: the rows kept arriving without
  // the field, and the rule, which reads it, never matched.
  //
  // Names ONLY: a rule's style, or an action's label, is a render-time concern
  // the projection cannot see, so changing it costs no round trip. The same
  // harvest over the same three inputs as the effect's; the object-level
  // `actions` / `userActions` it adds come from `objectDef`, not from the view,
  // and are outside this key. The `rowActionDefs` cast is
  // the NON-AUTHOR SURFACE exemption stated at the effect's own read of that
  // key. `__tests__/ListView.harvestInputsFetchKey-10689.test.tsx` pins each
  // input.
  const conditionalFormattingRaw = schema.conditionalFormatting as readonly unknown[] | undefined;
  const rowActionDefsRaw = hostRowActionDefsOf(schema);
  const bulkActionDefsRaw = (schema as { bulkActionDefs?: readonly unknown[] }).bulkActionDefs;
  const predicateProjectionKey = React.useMemo(
    () => JSON.stringify(collectPredicateFieldRefs(listViewPredicates({
      conditionalFormatting: conditionalFormattingRaw,
      rowActionDefs: rowActionDefsRaw,
      bulkActionDefs: bulkActionDefsRaw,
    }))),
    [conditionalFormattingRaw, rowActionDefsRaw, bulkActionDefsRaw],
  );

  // objectstack#35536 — the ONE thing the fetch effect reads off `schema.data`:
  // the rows a host handed in whole (`schema.data` as an array, the shorthand,
  // or a `provider: 'value'` block's `items`), else `null` and this component
  // reads them itself. The effect names THIS, not `schema.data`: every other
  // data block (`provider: 'object'` and the rest) changes nothing the read
  // sends — the query is built from `schema.objectName` and the view's keys —
  // so a new block of any content (a host re-serving the same view, e.g. on a
  // late `/meta/view` answer) must not re-arm the read. The rows themselves
  // stay compared by identity: a host that hands in new rows re-runs the
  // effect.
  const inlineRows: readonly unknown[] | null = Array.isArray(schema.data)
    ? schema.data
    : schema.data && typeof schema.data === 'object'
        && (schema.data as { provider?: unknown }).provider === 'value'
        && Array.isArray((schema.data as { items?: unknown }).items)
      ? (schema.data as { items: unknown[] }).items
      : null;

  // A failed read of this list's rows, for the error panel below: this
  // component's own fetch, or the grouped grid's (objectstack#42687).
  const showLoadFailure = (err: unknown) => {
    setLoadError((err as any)?.message ? String((err as any).message) : String(err ?? 'Unknown error'));
    const sentFilter = () => buildEffectiveFilter(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, queryDropFields, multiValuedFields, relatedScope);
    const related = refusedRelatedCondition(err, {
      objectName: schema.objectName,
      related: () => relatedConditionPaths(sentFilter()).flatMap((path) => parseRelatedColumn(path, objectDef?.fields) ?? []),
      ownUse: (field) => {
        // Not the columns, nor what a card or a block shows: one is refused only
        // for a field the object does not have, and no condition on such a
        // field is sent.
        const names = [
          ...serverSort.map((item) => item.field),
          ...collectGroupingFieldRefs(groupingConfig),
          kanbanLaneField,
          ...(calendarWindowed ? [calendarWindowStartField, calendarWindowEndField] : []),
          ...(searchTerm ? [...(searchFieldsSent ?? []), ...(objectDef?.searchableFields ?? [])] : []),
        ];
        if (names.includes(field)) return 'other';
        const inFilter = new Set<string>();
        omitFilterFieldsNamed(sentFilter(), new Set([field]), inFilter);
        if (inFilter.size === 0) return null;
        return objectDef?.fields?.[field] ? 'condition' : 'other';
      },
    });
    // Not this list's object: its filter reaches a closed one, so the filter is what was refused.
    setLoadErrorKind(related?.reason === 'object_not_listed' ? 'rejected' : classifyLoadError(err));
    setLoadErrorAnswer(answeredLoadFailure(err));
    // `searchTerm` is what put `$search` on this request's params.
    const isSearchRefusal = !related && !!searchTerm && (err as { code?: unknown } | null)?.code === 'INVALID_FIELD';
    setLoadErrorIsSearchRefusal(isSearchRefusal);
    // The search path above keeps its own panel; this read is for every
    // other `INVALID_FIELD` (objectstack#31893). Its sentence says that the
    // object does not have the field, so a field the definition holds never
    // takes it, and the same query would be refused again (objectstack#45129).
    const refusedField = related ? null : refusedQueryField(err);
    const ownFieldRefused = !!refusedField && !!objectDef?.fields?.[refusedField];
    setLoadErrorRefusedField(isSearchRefusal || ownFieldRefused ? null : refusedField);
    setLoadErrorRelated(ownFieldRefused ? { reason: 'own_use' } : related);
  };

  // Fetch data effect — supports schema.data (ViewDataSchema) provider modes
  React.useEffect(() => {
    let isMounted = true;
    const requestId = ++fetchRequestIdRef.current;
    // objectstack#44385 — a read over settled rows that shows nothing until its
    // answer differs from them. With no settled rows it is an ordinary read.
    // The next window asked for while one is out takes its place, as quietly.
    const quietCutShort = quietOutRef.current && infiniteAppendSkipRef.current === fetchSkip;
    const quiet = (quietRereadRef.current || quietCutShort) && !loading && !loadError;
    quietRereadRef.current = false;
    quietOutRef.current = quiet;

    // Rows handed in whole (`inlineRows`, above): no read, the search applied here.
    if (inlineRows) {
      let items = inlineRows as any[];
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        items = items.filter((row: any) =>
          Object.values(row).some(
            (v) => v != null && String(v).toLowerCase().includes(q),
          ),
        );
      }
      setData(items);
      setLoading(false);
      setDataLimitReached(false);
      return;
    }

    // [objectui#10881] A grouped grid this data source cannot count is refused
    // before it is mounted (`groupingNeedsHeaderQuery`), so no window is
    // fetched for it, and none held: the rows of an earlier query would
    // otherwise still feed the client export.
    if (groupingNeedsHeaderQuery) {
      setData([]);
      setLoading(false);
      setDataLimitReached(false);
      return;
    }

    // Wait for objectDef to load before fetching data so that $expand is computed,
    // and for the objects a related condition reaches, so one whose field is gone
    // is left out of the first query already.
    if (!objectDefLoaded || relatedScope.pending) return;
    
    const fetchData = async () => {
      if (!dataSource || !schema.objectName) {
        // No way to fetch — clear the loading state so the empty state
        // (or downstream view) can render instead of an indefinite skeleton.
        setLoading(false);
        return;
      }
      
      if (!quiet) setLoading(true);
      setLoadError(null);
      setLoadErrorIsSearchRefusal(false);
      setLoadErrorAnswer(null);
      setLoadErrorRefusedField(null);
      // [objectui#10384] Set when this result clamps the pager (see below).
      // The window it moves to is already being fetched, so loading stays on:
      // settling it here would paint the empty window — and with it the
      // first-run empty state — for one frame before the clamped rows arrive.
      let clampedToPage: number | null = null;
      // objectstack#43826 — the ask of this run, once it has gone out.
      let sentAsk: HeldListAsk | undefined;
      try {
        // Construct filter — shared with the export path so the file a user
        // downloads is built from the same three sources as the rows on screen.
        const finalFilter = buildEffectiveFilter(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, queryDropFields, multiValuedFields, relatedScope);

        // Convert sort to query format
        // Use array format to ensure order is preserved (Object keys are not guaranteed ordered)
        // `serverSort`, not `currentSort`: a stored entry the platform's
        // sortability projection refuses never reaches the server (objectstack#30024).
        const sort: any = serverSort.length > 0
          ? serverSort
              .filter(item => item.field) // Ensure field is selected
              .map(item => ({ field: item.field, order: item.order }))
          : undefined;

        // Build a $select projection from the columns the listview actually
        // shows (plus required relational keys). This trims server payload
        // significantly for wide objects.
        //
        // FLS: also drop columns the current user cannot read. Sending a
        // denied field in $select would leak the value at the server
        // boundary even though the UI hides it — server-side trust must
        // never be defeated by what the client requests.
        const selectFields = (() => {
          const rawCols = Array.isArray(schema.columns)
            ? (schema.columns as any[])
                .map(f => columnIdentity(f))
                .filter((v): v is string => typeof v === 'string' && v.length > 0)
            : [];
          // [objectui#10275] "Is there a projection?" is asked of the AUTHORED
          // columns, never of what survived the FLS gate below — the rule
          // `hasAuthoredColumns` applies to what the grid draws. No authored
          // column ⇒ no `$select`, as before. An authored list that FLS EMPTIES
          // used to land here too, so the request carried no `$select` key and
          // asked for every field, the denied ones included: an emptied list
          // read as "no restriction", the widening objectui#7215 measured on
          // `$expand`. It now falls through and projects to `id` plus the
          // routes below, each already FLS-gated as it enters (the `$expand`
          // roots, the view bindings, the grouping fields, the row predicates'
          // operands; the platform columns excepted, for the reason stated at
          // `addSpeculative`) — the shape `ObjectGrid` (`ensureId([])` keeps
          // `['id']`) and `RelatedList` (objectui#10186) send.
          if (rawCols.length === 0) return undefined;
          // objectstack#34807 — a column on a draft-only field is drawn (empty,
          // under its draft label) but never asked for: the data door knows
          // only the published object and refuses the whole query for it.
          // objectstack#34901 — nor is one a disabled package withholds.
          //
          // A column of the related record (`<lookup>.<field>`) asks for its
          // lookup, which `expandFields` resolves; the read check below then
          // judges the lookup.
          const requestedCols = columnRequestFields(rawCols, objectDef?.fields);
          const servedCols = queryDropFields.size > 0
            ? requestedCols.filter(c => !refersToDraftOnlyField(c, queryDropFields))
            : requestedCols;
          const cols = (perms?.isLoaded && schema.objectName)
            ? servedCols.filter(c => perms.checkField(schema.objectName!, c, 'read'))
            : servedCols;
          // Don't speculatively add `_id` / `name` — some backends reject
          // unknown select keys with an empty result set rather than
          // ignoring them. Stick to the user-requested columns plus the
          // expanded relation roots (which we know are valid because
          // buildExpandFields() derived them from the object schema).
          const required = new Set<string>(['id']);
          for (const c of cols) required.add(c);
          for (const e of expandFields) required.add(e);

          // Real fields of the object, used to gate the SPECULATIVE
          // view-binding fields below. The comment above is the tell: "some
          // backends reject unknown select keys with an empty result set
          // rather than ignoring them" — the cloud multi-tenant runtime does
          // exactly that, so a single unknown column in $select silently
          // zeroes the whole list (an AI-built `product` view auto-requesting
          // `status`/`due_date`/`image` then looks like "no data exists").
          // The user-declared `cols` and `expandFields` are already
          // known-valid (perms.checkField / buildExpandFields derived them
          // from the schema); only the auto-included view-binding fields are
          // unsafe. When the object schema isn't loaded yet we can't
          // validate, so we keep the prior permissive behavior (the data
          // fetch waits for objectDefLoaded, so this is virtually never hit).
          const knownObjectFields = (() => {
            const f = objectDef?.fields;
            if (!f) return null;
            const names = Array.isArray(f)
              ? (f as any[]).map(x => x?.name).filter((n): n is string => typeof n === 'string')
              : Object.keys(f);
            // objectstack#34807 — a draft-only field is no real field of the
            // object the data door reads, so no speculative binding asks for it.
            const s = new Set<string>(names.filter((n) => !draftOnlyFields.has(n)));
            s.add('id'); s.add('created_at'); s.add('updated_at');
            return s;
          })();
          // [objectui#7216] TWO gates, asked in this order and of this
          // population — they answer unrelated questions and neither
          // substitutes for the other:
          //
          //   1. KNOWN-FIELD gate (above) — keeps an UNKNOWN key out, because
          //      some backends answer an unknown `$select` key with an EMPTY
          //      result set rather than ignoring it.
          //   2. FLS gate (here) — keeps a KNOWN BUT DENIED key out, because
          //      sending it leaks the value at the server boundary even though
          //      the UI hides it (objectui#6898).
          //
          // A field can be perfectly well-declared and still denied; that is
          // the case this helper did not handle. The user-declared `cols` are
          // FLS-filtered a few lines up, so every OTHER route into `$select`
          // was gated and this one — the auto-included view bindings, the
          // predicate refs, the grouping fields — was not.
          //
          // ⚠️ ORDER IS LOAD-BEARING (objectui#7179's shape): intersect against
          // the declared fields FIRST, ask `checkField` only about the
          // survivors. `checkField` answers **false for an undeclared key**, so
          // asking it first would drop derived and computed bindings that are
          // not real object fields — and would be the REASON they were dropped,
          // which is a different and much worse failure than the known-field
          // gate declining them.
          //
          // ⚠️ The platform columns are carved out for the same reason they are
          // carved out of `addPredicateField`: every object CARRIES them and
          // none DECLARES them, so no field policy mentions them and
          // `checkField` answers false for every one. Without the carve-out a
          // calendar bound to `created_at` would go blank for everybody.
          const addSpeculative = (f: unknown) => {
            if (typeof f !== 'string' || !f) return;
            if (knownObjectFields && !knownObjectFields.has(f)) return;
            if (perms?.isLoaded && schema.objectName
                && knownObjectFields?.has(f)
                && !PLATFORM_RECORD_COLUMNS.has(f)
                && !perms.checkField(schema.objectName, f, 'read')) return;
            required.add(f);
          };
          // Predicate refs take the same guard, widened by the platform columns
          // every object carries but no object DECLARES (`owner_id` and the
          // audit FKs) — `record.owner_id == os.user.id` is the commonest
          // ownership gate there is, and `knownObjectFields` alone drops it.
          const addPredicateField = (f: string) => {
            if (PLATFORM_RECORD_COLUMNS.has(f)) required.add(f);
            else addSpeculative(f);
          };

          // [ADR-0144 D2] A shown record-mode amount's sibling code field: the
          // cell reads the row's code off it (`resolveFieldCurrency`), so a
          // list not showing the code drew the amount with no symbol. Through
          // the speculative gate: a declared field this user may read. A parent
          // path's `master_detail` arrives with the expand roots above.
          // The amount a board totals on each lane (`summarizeField`) reads its
          // cards' codes too, whether or not a card shows it (objectstack#44733).
          // So does a bulk confirm sentence its selected rows' (objectstack#48142).
          const laneTotalled = [schema.kanban?.summarizeField, ...bulkConfirmSumFields(schema.bulkActionDefs)];
          for (const columns of [listColumns, laneTotalled]) {
            for (const read of shownRecordCurrencyReads(columns, objectDef?.fields)) {
              if (!read.expand) addSpeculative(read.field);
            }
          }

          // [ADR-0158] A shown quantity's unit: a `record`-mode quantity's code
          // field, and the row's organization, which picks the unit's display
          // decimal places (`useQuantityUnit` reads both off the row). The
          // code field through the speculative gate; `organization_id` is a
          // platform column every object carries but none declares.
          // A board draws its own card fields, which the columns need not name,
          // and totals a quantity its cards need not show.
          for (const columns of [schema.columns, schema.kanban?.columns, laneTotalled]) {
            for (const f of shownQuantityUnitReads(columns, objectDef?.fields)) addPredicateField(f);
          }

          // View-specific runtime fields. Each non-grid view binds to one
          // or more record fields (groupBy for kanban, dates for calendar/
          // timeline/gantt, image/title for gallery). Without these in the
          // projection the view renders correctly-shaped records but with
          // blank values — e.g. a kanban grouped by `industry` puts every
          // card into the implicit "no value" column. Added via
          // addSpeculative so a binding naming a field this object lacks is
          // dropped instead of poisoning the query.
          const collectViewFields = (v: any) => {
            if (!v) return;
            const candidates = [
              // The blocks' spec keys only, as in the `expandFields` twin
              // (objectui#6152 round 14 retired the aliases and knobs there).
              v.groupByField,
              v.summarizeField,
              v.titleField,
              v.startDateField, v.endDateField,
              v.colorField, v.allDayField,
              v.coverField,
              // The map's row reads (objectui#10370): `ObjectMap` places a
              // marker from `locationField` or the `latitudeField` +
              // `longitudeField` pair (`extractCoordinates`) and shows
              // `descriptionField` under it. Its title rides `titleField` above.
              // The `expandFields` twin collects all of these but the
              // description, for the reason stated there.
              v.locationField, v.latitudeField, v.longitudeField,
              v.descriptionField,
              // Spec `columns` = the fields shown on each kanban card.
              // ⛔ No timeline chip-field list (the retired `metaFields`) is
              // collected: the spec declares none, and the timeline no longer
              // reads one (objectui#10222).
              ...(Array.isArray(v.columns) ? v.columns : []),
              ...(Array.isArray(v.visibleFields) ? v.visibleFields : []),
            ];
            for (const f of candidates) addSpeculative(f);
          };
          collectViewFields(schema.kanban);
          collectViewFields(schema.calendar);
          collectViewFields(schema.gallery);
          collectViewFields(schema.timeline);
          // Timeline plugin shows status / priority chips inline. Auto-include
          // them for every timeline view so views like `task_timeline`
          // ({ columns: ['subject', 'status'] }) still get priority badges out
          // of the box. Gated through addSpeculative: only added when the
          // object actually has these fields (a `product` with no
          // status/priority must not get them, or the list goes empty).
          //
          // Unconditional on purpose (objectui#10222, ruling batch #223 item
          // 5b, letter A): this used to be skipped when the block carried an
          // undeclared `metaFields` list, which the spec refuses and the
          // timeline no longer reads. The chips are always the built-in pair
          // now, so their values are always fetched.
          {
            const tCfg = schema.timeline;
            if (tCfg) {
              addSpeculative('status');
              addSpeculative('priority');
            }
          }
          collectViewFields(schema.gantt);
          // [objectui#10370] The MAP's bindings, which this collector had no
          // arm for: a map view whose columns omit its location field asked
          // for `id` plus those columns, and on a backend that honours
          // `$select` every row arrived without coordinates — a map with no
          // markers, no error, no warning.
          //
          // Read through `resolveListMapConfig`, the resolver `case 'map'` and
          // the capability gate already share, so the projection asks for
          // exactly the bindings the markers are drawn from. A top-level
          // `locationField` is no spelling at all — the spec's list view
          // refuses it by name and no map branch reads it — so it stays out.
          //
          // Through `addSpeculative`, like every binding here: a location field
          // the principal may not read is never requested, and a name the
          // object does not declare is never sent.
          collectViewFields(resolveListMapConfig(schema));

          // The fields the view's PREDICATES read (objectui#3501).
          // `$select` was built from the COLUMNS alone, so a row action gated on
          // `record.owner` while the view shows Title / Status asked the server
          // for everything except `owner` — and an absent key is a CEL FAULT
          // (`No such key`), not a null, which fail-closed hides the button for
          // everyone. Routed through addSpeculative for the same reason the view
          // bindings are: a typo'd predicate must not put an unknown column in
          // `$select` and zero the whole list.
          // [objectui#7179] The GRID's grouping fields. `collectViewFields`
          // above covers every OTHER view kind's grouping — they all spell it
          // `groupByField`, a plain string — but the grid spells it
          // `grouping.fields[]`, so it had no arm here and its projection was
          // built from `columns` alone. The measured symptom: one group
          // labelled `(empty)` holding every row, no error, no warning.
          //
          // Through `addSpeculative` for the reason stated at its definition,
          // which applies to a `grouping.fields[]` entry more sharply than to
          // anything else routed through it: this card's whole premise is that
          // the grouping field is NOT a column, so it has never been through
          // column validation, and `GroupingFieldSchema.field` is a bare
          // string. Unioned unguarded on a backend that rejects unknown
          // `$select` keys with an empty result set, it would turn one
          // `(empty)` group holding 186 rows into ZERO rows, just as silently.
          //
          // FLS-gated on top (objectui#6898): the grid half of this same fix
          // takes `passesProjectionGate`, and a grouping field can name a
          // denied field exactly as a column can.
          //
          // [objectui#7216] That FLS check used to live in an `addGroupingField`
          // wrapper right here. It now lives INSIDE `addSpeculative`, with a
          // byte-identical predicate, because every OTHER caller of that helper
          // needed the same gate and gating them one call site at a time is how
          // this asymmetry arose in the first place. The wrapper is gone rather
          // than left as a duplicate: two spellings of one gate is the shape
          // that lets them drift. `ListView.speculativeFls-7216.test.tsx` PIN 9
          // pins this path through the moved gate — plugin-list had no FLS pin
          // for grouping before it.
          for (const f of collectGroupingFieldRefs(groupingConfig)) addSpeculative(f);

          // [objectui#12376] The ROW COLOUR's field, which this harvest had no
          // arm for. `useRowColor` looks each row's `row[field]` up in the
          // `colors` map, and the spec's `rowColor.field` sets no column
          // requirement — so a list tinted by a field that is not a column
          // fetched rows without it and painted nothing, with no error.
          //
          // Read from `rowColorConfig`, the state a pick in the toolbar's
          // Color section replaces, not from `schema.rowColor`: the projection
          // follows the colour the list actually draws. ⛔ It is not in this
          // effect's dependency list on purpose: both Color pickers (the
          // toolbar's and `ViewSettingsPopover`'s) offer the COLUMNS only
          // (`allFields`), which every request already carries, so a pick
          // needs no new request; the next one simply reads the current rule.
          // Through
          // `addSpeculative`, like every binding here: a field the viewer may
          // not read is never requested (`offeredRowColorConfig` withholds the
          // whole rule from that viewer too), and a name the object does not
          // declare is never sent.
          addSpeculative(rowColorConfig?.field);

          // [objectui#11815] A shown DECLARED deadline's `settledWhen`
          // operands. The cells judge `isDeadlineSettled` against the row
          // they draw, and an absent key is a CEL fault (`No such key`), not
          // a null — so a list showing Title and Due but not `status` fetched
          // rows without it, and a done row's deadline still read overdue.
          // Asked of the columns that survived the FLS gate (`cols`): a
          // deadline the viewer may not read is not drawn, so nothing judges
          // it. Through `addSpeculative`, like every binding here: an operand
          // the viewer may not read is never requested, and that row's
          // deadline then stays unsettled (it fails toward overdue).
          const deadlineDefs = objectDef?.fields as Record<string, { dueLike?: unknown; settledWhen?: unknown } | undefined> | undefined;
          for (const f of collectPredicateFieldRefs(
            cols
              .map((c) => deadlineDefs?.[c])
              .filter((def) => def?.dueLike === true && def.settledWhen != null)
              .map((def) => def!.settledWhen),
          )) addSpeculative(f);

          // [objectstack#36806] The field locks' operands (`readonlyWhen`,
          // `uiReadonlyWhen`) of every field a person edits in place from
          // this list: the shown grid columns, the kanban's lane field (a card
          // drag writes it — the block's `groupByField`, else the lane field
          // the board detects off the object's lifecycle, `kanbanLaneFieldOf`)
          // and the calendar's start / end fields (an event drag writes them). Each surface judges the lock over the ROW
          // (`fieldReadOnlyByHand`), so a row projected without the operand
          // faulted `No such key`: open for `readonlyWhen` (the server drops
          // the write), locked for the hand lock (nothing behind it judges
          // one). Through `addSpeculative`, like every binding here: an
          // operand the viewer may not read is never requested — and that
          // viewer is never served the predicate either: the definition's FLS
          // scrub (`@objectstack/metadata-core`) deletes it and serves the
          // field `uiReadonly: true` in its place, so it stays locked by hand.
          // The hand lock is the EFFECTIVE one (`fieldLockPredicates`): a field
          // that declares none of its own inherits the object's `uiReadonlyWhen`.
          const lockDefs = objectDef?.fields as Record<string, FieldHandLockDef | undefined> | undefined;
          const editedInPlace = [
            ...cols,
            kanbanLaneFieldOf(schema, objectDef),
            (schema.calendar as { startDateField?: unknown } | undefined)?.startDateField,
            (schema.calendar as { endDateField?: unknown } | undefined)?.endDateField,
          ].filter((name): name is string => typeof name === 'string' && name.length > 0);
          for (const f of collectPredicateFieldRefs(
            editedInPlace
              .flatMap((name) => fieldLockPredicates(lockDefs?.[name], objectDef)),
          )) addSpeculative(f);

          // [objectui#13036] A shown `referenceVia` pointer column's TYPE
          // half. The grid draws such a column through `resolveRecordPointer`
          // (objectui#12608), which reads the sibling the field names off the
          // ROW and answers null when it is absent, so a list whose columns
          // show the id half but not its sibling fetched rows without it and
          // drew the raw record id. Asked of the columns that survived the
          // FLS gate (`cols`): a pointer the viewer may not read is not drawn.
          // Through `addSpeculative`, like every binding here: a sibling the
          // viewer may not read is never requested (that row keeps the stored
          // text, the half-addressed control), and a name the object does not
          // declare is never sent. `ObjectGrid`'s `getSelectFields` carries the
          // same arm for the fetch a grouped grid owns.
          const pointerDefs = objectDef?.fields as Record<string, { referenceVia?: unknown } | undefined> | undefined;
          for (const c of cols) addSpeculative(pointerDefs?.[c]?.referenceVia);

          // [objectui#13214] A shown column's DECLARED `dependsOn` siblings.
          // A faced column reads them off the ROW (`dependentValues={row}`):
          // the `recipient-picker` face names a stored id by the row's
          // `recipient_type`, and draws the stored text when it is absent. So
          // a list showing `recipient_id` but not `recipient_type` fetched
          // rows without the kind and drew the raw user id. Driven by the
          // declaration alone: every sibling the field names, nothing mapped
          // by name here. Asked of the columns that survived the FLS gate
          // (`cols`) and that the grid draws: a column authored `hidden: true`
          // pulls nothing. Through `addSpeculative`, like every binding here:
          // a sibling the viewer may not read is never requested, and a name
          // the object does not declare is never sent. `ObjectGrid`'s
          // `getSelectFields` carries the same arm for the fetch a grouped
          // grid owns.
          const hiddenColumns = new Set(authoredHiddenColumnNames(listColumns));
          const dependsOnDefs = objectDef?.fields as Record<string, { dependsOn?: DependsOnInput } | undefined> | undefined;
          for (const c of cols) {
            if (hiddenColumns.has(c)) continue;
            for (const f of resolveDependsOnFields(dependsOnDefs?.[c]?.dependsOn)) addSpeculative(f);
          }

          // [objectui#13116] The object's DECLARED name field. The bulk
          // confirm step names each affected record from the rows this fetch
          // hands the grid (`BulkActionDialog`, objectui#13107), so a
          // `nameField` no column shows arrived absent and the step fell to
          // the `Record #ID` floor. Read through `declaredNameField`, the
          // resolver's single spelling of the pointer, and asked by name
          // whatever its type: the server serves a formula field like any
          // other. Fetched, never drawn: it joins the projection, not the
          // columns. Through `addSpeculative`, like every binding here: a name
          // field the viewer may not read is never requested, and a pointer
          // the object does not declare is never sent. `ObjectGrid`'s
          // `getSelectFields` carries the same arm for the fetch a grouped
          // grid owns.
          addSpeculative(declaredNameField(objectDef));

          // [objectstack#37891] The object's `highlightFields` (ADR-0085). A
          // board whose view leaves it no card field draws them, and so does
          // the phone card of a list that declares no columns; a list that
          // declares them draws its own (objectstack#45792). Fetched, never
          // drawn as columns; asked whatever the viewport, like the name field
          // above. Through `addSpeculative`, like every binding here. `ObjectGrid`'s
          // `getSelectFields` carries the same arm for the fetch a grouped
          // grid owns.
          const highlights = (objectDef as { highlightFields?: unknown } | undefined)?.highlightFields;
          if (Array.isArray(highlights)) for (const f of highlights) addSpeculative(f);

          // ADR-0148 D2 — the owner, where the caller may delete only the rows
          // they own: the row menu and the bulk bar tell their rows by it.
          const ownerField = ownRowDeleteField({ objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms, userId: perms?.userId });
          if (ownerField) addSpeculative(ownerField);

          for (const f of collectPredicateFieldRefs(listViewPredicates({
            conditionalFormatting: schema.conditionalFormatting as unknown[] | undefined,
            /**
             * NON-AUTHOR SURFACE, cast on purpose — objectui#5091's 2026-08-19
             * ruling, extended to this reader by objectui#8653 item 2.
             *
             * `rowActionDefs` is PRODUCER-DERIVED, not authored: `app-shell`'s
             * `ObjectView` builds it from `objectDef.actions` filtered by
             * `actionRendersAt(action, 'record_row')` and writes it onto a
             * `fullSchema: ListViewSchema`; `plugin-view`'s `ObjectView`
             * composes the same key onto a `list-view` node. `@objectstack/spec/ui`
             * REFUSES it by name on both the list and the grid surface, and
             * `@object-ui/types` declares it on neither mirror — which is why
             * the read is a cast and ⛔ why declaring it would publish a key
             * the save gate rejects.
             *
             * ⛔ DO NOT delete this read to "tidy up" an unexplained cast. The
             * defs carry `visible` / `disabled` CELs and `recordIdField`, and
             * this is the harvest that puts their operands into `$select`.
             * Dropping it returns a row whose predicate operand was never
             * selected — objectui#3501's fail-closed CEL fault (`No such key`)
             * arriving with a success receipt. Pinned by name in
             * `__tests__/listViewNonAuthorKeys-8653.test.tsx` §4 SITE 2; the
             * declared sibling `bulkActionDefs` is that pin's control.
             */
            rowActionDefs: hostRowActionDefsOf(schema),
            bulkActionDefs: schema.bulkActionDefs,
            objectActions: (objectDef as any)?.actions,
            // KEY COLLISION — `userActions` names TWO different blocks, and
            // only the OBJECT's is interpretable here. This read is therefore
            // `objectDef`-only; it must never regain a
            // `(schema as any).userActions ??` left operand. Maintainer ruling
            // of 2026-08-20 on objectui#5240 (Q1=A), whose `plugin-grid` half
            // landed as objectui#5426 — this is the sibling read site named in
            // that ruling (objectui#5398), carrying the same shape and the same
            // reason on purpose rather than a second spelling of one fix. The
            // measurements, re-taken here against `@objectstack/spec@17.0.0`:
            //
            //   - VIEW-level `userActions` is TOOLBAR POLICY —
            //     `UserActionsConfigSchema` (`sort`, `search`, `filter`,
            //     `refresh`, `rowHeight`, `addRecordForm`, `editInline`,
            //     `buttons`), which REJECTS `edit` BY NAME
            //     (`unrecognized_keys`). `ListViewSchema` accepts it, so it is
            //     spec-legal and really authored — it is the very block
            //     `toolbarFlags` and `inlineEditOffered` read above, and
            //     `normalizeListViewSchema` MANUFACTURES one from a legacy
            //     `show*` view that never wrote the key at all.
            //   - OBJECT-level `userActions` is the CRUD-PREDICATE block
            //     (`edit` / `delete` / `create` carrying `visibleWhen` /
            //     `disabledWhen`, objectui#2614) — what
            //     `resolveEffectiveCrudAffordances` / `isObjectInlineEditable`
            //     consume off `objectDef` above, and the only shape
            //     `listViewPredicates` can read: its loop skips every
            //     non-object value, so a toolbar block yields ZERO predicates.
            //
            // Read view-first, a legitimately authored toolbar block therefore
            // SHADOWED the object's CRUD predicates and dropped their operands
            // from `$select`; CEL then faults `No such key`, fails CLOSED, and
            // the row Edit/Delete button vanishes for everyone with nothing
            // pointing at the projection (objectui#3501 — the whole reason this
            // harvest exists, stated six lines up).
            //
            // On THIS component the shadowing was TOTAL rather than occasional:
            // `app-shell/src/views/ObjectView.tsx` builds the `userActions` it
            // hands down as an object literal of two spreads, so the left
            // operand was `{}` at worst — never nullish, so `??` never fell
            // through and the object's CRUD block was never reached AT ALL on
            // that path.
            //
            // Pinned by `__tests__/ListView.userActionsCollision.test.tsx`.
            userActions: (objectDef as any)?.userActions,
          }))) addPredicateField(f);

          // [objectui#12292] The rows' concurrency token, which the grid's
          // inline-edit save sends as `If-Match`. A projection built from the
          // columns left it off every row no column showed it on, and that
          // save went out with no token. It is a platform column, admitted by
          // the same rule as a predicate operand.
          if (rowsCarryConcurrencyToken) addPredicateField('updated_at');

          return Array.from(required);
        })();

        // [objectui#12081] A hosted calendar's fetch is its date window (see
        // `calendarWindowed`): the window's node joins the effective filter
        // under one `and`, so every view filter, panel filter, user filter and
        // search still narrows it.
        const calendarWindowNode = calendarWindowed && calendarWindowStartField
          ? calendarWindowFilter(calendarWindow, calendarWindowStartField, calendarWindowEndField)
          : undefined;
        const queryFilter = calendarWindowNode ? mergeFilterNodes(finalFilter, calendarWindowNode) : finalFilter;

        // Only send $filter when there is one. Sending an empty array results in
        // `?filter=%5B%5D` which is wasted bandwidth and can defeat server-side
        // query parsing/caching. `buildEffectiveFilter` returns a non-empty AST
        // or `undefined`, so this is the whole test.
        const hasFilter = queryFilter !== undefined;

        // `fetchSkip` is resolved at render (see its definition) and named in
        // this effect's dependency list, so what reaches the wire and what
        // re-runs this effect are the same number — there is no second
        // spelling free to drift from it.
        // objectstack#35554 — an infinite list appends the window `loadMoreRows`
        // asked for; any other run with several windows held (a refresh, the
        // first load back to a kept position) re-reads them all from the top,
        // ONE WINDOW PER REQUEST: a host caps a read's `$top`
        // (`OS_DATA_MAX_PAGE_SIZE`, refused with 400 MAX_RECORDS_EXCEEDED, never
        // clamped), so the held rows are never asked for in one read.
        // objectstack#43826 — nor over the last visit's rows, whose own read is
        // still out: that run reads them again with the new window.
        const appendWindow = infiniteScroll && fetchSkip > 0 && infiniteAppendSkipRef.current === fetchSkip
          && !heldRequestRef.current && !quietCutShort;
        infiniteAppendSkipRef.current = null;
        const skip = infiniteScroll && !appendWindow ? 0 : fetchSkip;
        const rereadWindows = infiniteScroll && !appendWindow ? fetchSkip / effectivePageSize + 1 : 1;
        // Every row this run asks for, across its windows.
        const windowSize = rereadWindows * effectivePageSize;

        // Of each related record, only what the table draws of it. The other
        // views draw a related record in ways of their own and ask for it whole.
        const drawnOfRelated = currentView === 'grid' && expandFields.length > 0
          ? relatedReadFields({
              objectDef, expand: expandFields, columns: schema.columns, definitionOf: definitionsInHand(dataSource),
            })
          : undefined;
        // A quiet read is compared with the rows on screen, and one more window
        // joins them, so both ask for what those rows were asked for.
        const besideRowsOnScreen = quiet || appendWindow;
        const expandedFields = besideRowsOnScreen && carriesRelatedFields(askedOfRelatedRef.current, drawnOfRelated)
          ? askedOfRelatedRef.current
          : drawnOfRelated;

        // Hoisted out of the `find` call so the exact params that produced this
        // window can be handed down with it (objectui#4501). One object, one
        // query — a second literal reconstructed for the consumer would be a
        // copy free to drift from what was actually asked.
        const findParams: Record<string, unknown> = {
           ...(hasFilter ? { $filter: queryFilter } : {}),
           $orderby: sort,
           // [objectui#12081] The calendar's window is walked in fetch-batch
           // steps, so its first request asks for the batch; the walk sets
           // each later step's `$top` and `$skip` itself.
           $top: calendarWindowNode ? DEFAULT_LIST_FETCH_BATCH_SIZE : effectivePageSize,
           ...(skip > 0 ? { $skip: skip } : {}),
           // objectstack#39270 — see `totalDeclined`.
           ...(totalDeclined ? { $count: false } : {}),
           ...(selectFields ? { $select: selectFields } : {}),
           ...(expandFields.length > 0 ? { $expand: expandFields } : {}),
           ...(expandedFields ? { $expandFields: expandedFields } : {}),
           ...(searchTerm ? {
             $search: searchTerm,
             ...(searchFieldsSent && searchFieldsSent.length > 0
               ? { $searchFields: searchFieldsSent }
               : {}),
           } : {}),
        };

        // objectstack#42687 — the grid asks for its own groups and rows
        // (`gridOwnsGroupedFetch`), so the window is not sent and none is
        // held. The query is still built: a filter that will not lower is
        // refused above, and the client export asks for this window when the
        // reader exports. Nothing was awaited, so `loading` never shows.
        if (gridOwnsGroupedFetch) {
          setData([]);
          setFetchedTotal(null);
          setDataLimitReached(false);
          setLastFindParams(findParams);
          groupedGridLoad.askAgain();
          return;
        }

        // objectstack#43826 — a return to the list: the rows it last showed for
        // this very request, at once, and the read below behind them. The flat
        // table only (`heldListRows`).
        const heldReads = currentView === 'grid' && !calendarWindowNode ? heldListReadsOf(dataSource) : undefined;
        const heldAsk = heldListAsk(schema.objectName, findParams, infiniteScroll, perms);
        sentAsk = heldAsk;
        const askedAt = heldReads?.mark();
        let shown: readonly unknown[] | undefined;
        if (heldReads && heldRequestRef.current !== undefined) {
          const request = JSON.stringify(heldAsk.request);
          const last = takeHeldRows(heldReads, heldAsk, windowSize);
          // The line spoke of the rows of the request before this one.
          if (heldRequestRef.current !== request) setRefreshFailed(false);
          if (last) {
            shown = last.rows;
            heldRequestRef.current = request;
            setData(last.rows as any[]);
            setFetchedTotal(last.total);
            setLastFindParams(findParams);
            setDataLimitReached(last.full);
            setLoading(false);
          } else if (heldRequestRef.current !== null && heldRequestRef.current !== request) {
            // Another request before the first answer: not those rows.
            heldRequestRef.current = null;
            setData([]);
          }
        }

        // Stale request guard: only apply the latest request's results
        const isCurrentRequest = () => isMounted && requestId === fetchRequestIdRef.current;

        let results: unknown;
        let items: any[];
        // [objectui#12081] The calendar's date window, walked to its end or to
        // the platform ceiling (objectui#7210, ruling a′). The walk returns the
        // probe row past the ceiling, and `applyNonGridRowCeiling` cuts it off
        // and says whether it had to, for the footnote under the calendar.
        let windowCeiling: NonGridCeilingResult | null = null;
        if (calendarWindowNode) {
          const objectName = schema.objectName;
          const walked = await fetchCalendarWindow(
            (params) => dataSource.find(objectName, params),
            findParams,
            DEFAULT_LIST_FETCH_BATCH_SIZE,
            readListRows,
            isCurrentRequest,
          );
          if (walked === null) return;
          windowCeiling = applyNonGridRowCeiling(walked);
          results = walked;
          items = windowCeiling.rows;
        } else if (rereadWindows > 1) {
          // objectstack#35554 — the held windows, each its own read (above).
          const objectName = schema.objectName;
          const windows = await Promise.all(
            Array.from({ length: rereadWindows }, (_, w) =>
              dataSource.find(objectName, w === 0 ? findParams : { ...findParams, $skip: w * effectivePageSize })),
          );
          if (!isCurrentRequest()) return;
          results = windows[0];
          items = windows.flatMap((w) => readListRows(w));
        } else {
          results = await dataSource.find(schema.objectName, findParams);
          if (!isCurrentRequest()) return;
          items = readListRows(results);
        }

        if ((shown || quiet) && heldReads && askedAt && heldReads.mark().writes !== askedAt.writes) {
          // Written over the rows on screen while this read was out (a cell
          // save): the answer may lack that write, so it is asked again.
          quietRereadRef.current = quiet;
          setRefreshKey((k) => k + 1);
          return;
        }
        const quietly = quiet ? settleQuietRead(data, items, rowEdits.has) : undefined;
        if (appendWindow) setData((held) => [...held, ...items]);
        else if (quietly) {
          keptRowsRef.current = quietly.kept;
          setData(quietly.rows as any[]);
        }
        else if (!shown || !sameRows(shown, items)) setData(items);
        heldRequestRef.current = undefined;
        quietOutRef.current = false;
        askedOfRelatedRef.current = expandedFields;
        setRelatedInPart((held) => expandedFields !== undefined || (appendWindow && held));
        setRefreshFailed(false);
        if (windowCeiling) {
          const truncated = windowCeiling.truncated;
          setHeldCalendarWindow((held) => (held.truncated === truncated ? held : { ...held, truncated }));
        }
        setCalendarCeiling(windowCeiling);

        // Capture the real match total (objectstack-ai/objectstack#2212: findData now returns it).
        // With a known total the grid pages server-side, so the "showing first N"
        // cap warning no longer applies; without one we fall back to the old
        // single-window behaviour and keep the warning.
        // `total` only — the ONE count member `QueryResult` declares. The
        // `count` arm that used to sit behind it is gone on a measured zero
        // (objectui#6917): no `find()` producer in the repo emits `count`.
        const rawTotal = (results && typeof results === 'object')
          ? (results as any).total
          : undefined;
        const knownTotal = typeof rawTotal === 'number' ? rawTotal : null;
        // RAW, not gated on the surface: `serverTotal` applies that gate at
        // render (objectui#7394), so this effect no longer has to re-run just
        // because a different visualization is now drawing the same rows.
        setFetchedTotal(knownTotal);
        // [objectui#10384] Clamp the pager after a write empties this window.
        // `pageResetSignature` below deliberately leaves the refresh inputs out
        // (a write must not throw the user back to page 1), so a refetch that
        // lands on a page the data no longer reaches — every row of the last
        // page bulk-deleted, or a concurrent deleter — used to stay there with
        // zero rows and the FIRST-RUN empty state over an object that still
        // has records on earlier pages. The clamp lives HERE, on the result,
        // because only the result knows the page is now past the end.
        //
        // It fires only when this window came back empty past the first page
        // AND the server's total puts the last page strictly below the one
        // requested; it then moves `serverPage` there, which moves `fetchSkip`
        // and re-runs this effect once. It cannot loop: each firing strictly
        // lowers the page and the target is floored at 1, so the chain ends
        // at the first window the total says is reachable. A server whose
        // total disagrees with its own empty window (total still reaching this
        // page) gets no clamp, which is the other half of that guarantee.
        // Without a numeric total the grid is never handed a pager (the
        // `serverTotal != null` gate on the handoff), so no page past 1 is
        // reachable to clamp from.
        if (!infiniteScroll && skip > 0 && items.length === 0 && knownTotal !== null) {
          const lastReachablePage = Math.max(1, Math.ceil(knownTotal / effectivePageSize));
          const requestedPage = Math.floor(skip / effectivePageSize) + 1;
          if (lastReachablePage < requestedPage) {
            clampedToPage = lastReachablePage;
            setServerPage(lastReachablePage);
          }
        }
        // Past the stale-request guard, so this is the query behind the rows
        // that were just set — never an in-flight one that lost the race.
        setLastFindParams(findParams);
        // Saturation of the window THIS request carried, and nothing else.
        // The "…but the real total is known, so nothing is hidden" half of the
        // old expression moved to the banner's own render gate below, for the
        // same reason `serverTotal` did (objectui#7394).
        // A calendar's window is walked to its end, so it hides no reachable
        // row behind a batch: when the ceiling stops it, the a′ footnote says
        // so instead (objectui#12081).
        setDataLimitReached(!calendarWindowNode && items.length >= windowSize);
        if (heldReads && askedAt && clampedToPage === null) {
          holdRows(heldReads, heldAsk, {
            rows: items, total: knownTotal, asked: windowSize, full: items.length >= windowSize, mark: askedAt,
          }, appendWindow ? skip : 0);
        }
        if (quietly && quietly.changed.length > 0) {
          // Drawn above, so this list does not read again for them.
          setQuietChanges((n) => n + 1);
          for (const recordId of quietly.changed) {
            const release = ownWrites.hold(schema.objectName, recordId);
            notifyDataChanged({ objectName: schema.objectName, recordId });
            release();
          }
        }
      } catch (err) {
        // Only log + surface errors from the latest request. A failed fetch is
        // NOT an empty result — record it so the render shows an error panel
        // (with retry) rather than "Create your first record".
        if (requestId === fetchRequestIdRef.current) {
          console.error("ListView data fetch error:", err);
          // objectstack#43826 — no answer: the last visit's rows stay (and those
          // of a quiet read, objectstack#44385), and the line above them says so. A refusal drops every held answer, any other
          // answered failure the answer to this request.
          if ((heldRequestRef.current || quiet) && failureKeepsRows(err)) {
            setRefreshFailed(true);
            return;
          }
          heldRequestRef.current = undefined;
          setRefreshFailed(false);
          const kind = classifyLoadError(err);
          if (kind === 'forbidden' || kind === 'unauthorized') dataSource?.heldListReads?.clear();
          else if (sentAsk && !failureKeepsRows(err)) dataSource?.heldListReads?.drop(sentAsk);
          setData([]);
          // No query to export with: the one refused here was never sent.
          if (gridOwnsGroupedFetch) setLastFindParams(null);
          showLoadFailure(err);
        }
      } finally {
        if (isMounted && requestId === fetchRequestIdRef.current && clampedToPage === null) {
          setLoading(false);
        }
      }
    };

    fetchData();

    return () => { isMounted = false; };
    // objectui#6697 — this effect names the `expandFields` memo's INPUTS, not
    // the memo's OUTPUT. `useMemo` is a pure optimisation, not a correctness
    // dependency: React may discard the cache and recompute even when the
    // deps compare equal, and `buildExpandFields` hands back a FRESH array on
    // every call, so naming `expandFields` here re-issued the whole
    // `dataSource.find` on a discard alone. Its inputs are all props and
    // state, which a discard cannot move — so the effect is discard-immune
    // WITHOUT losing a single re-run it used to have.
    //
    // ⚠️ A value key over `expandFields` (`JSON.stringify(...)`) is NOT the
    // route here, and this is the measured reason: `buildExpandFields`
    // collapses the whole collected set down to the relation roots, so the
    // key it produces is not content-equivalent to what this effect reads —
    // the body builds `$select` from `schema.columns` and the view bindings
    // too. It also DEFEATS objectui#4567's live-dependency pin, which drives
    // "+ Add field" on the Studio grid: that appends an unpublished field, so
    // the producer's `gridColumns` rebuilds with EQUAL content and only a new
    // identity, and a value key cannot see it. objectui#4567 ruled that
    // "ListView's by-identity dependency is correct for a real column change"
    // and put the stabilisation at the PRODUCER; naming the props keeps that
    // ruling intact.
    //
    // The sibling re-keys in this fix take the other route on purpose:
    // `RelatedList`'s memos are keyed on exactly one primitive each, and
    // `PageTabsRenderer`'s probe memo is keyed on another MEMO's output
    // (`items`), which is not discard-immune. Key on the nearest
    // discard-immune thing — props/state where they are the memo's inputs, a
    // value key where they are not.
    //
    // objectui#7394 — `currentView` is NOT named below, and `fetchSkip` is.
    // The query this effect builds never reads the visualization; it reads the
    // WINDOW, and `fetchSkip` is where the visualization reaches that window.
    // Naming `currentView` therefore re-issued an identical `find` on every
    // switch — measured in a browser as two byte-identical
    // `GET /api/v1/data/showcase_task?top=100&select=…` round trips for one
    // board. `groupingConfig` stays named: it changes the projection the
    // effect asks for, so it moves the request itself.
    //
    // ⭐ TWO names left this list, not one: `serverPage` went with
    // `currentView`, and that is the SAME removal rather than a second,
    // undescribed change. `fetchSkip` is defined above as the exact expression
    // this effect used to compute inline — `paginate ? (serverPage - 1) *
    // effectivePageSize : 0` — so the page, the page size and whether this
    // surface pages at all are folded into the one number the query carries,
    // and the effect names that number instead of its three operands.
    // `serverPage` is untouched everywhere else; the pager still reads it, and
    // `__tests__/ListView.serverPagination.test.tsx` is what re-derives that
    // turning the page still refetches with the `$skip` it moved to.
    //
    // ⚠️ One consequence follows from the DEFINITION and is deliberate, and
    // nothing in the suite re-derives it, which is why it is spelled out here
    // rather than left to be inferred from a green run: on a surface where
    // `paginate` is false, `fetchSkip` is pinned at 0, so a `serverPage` change
    // under it moves nothing and no longer re-runs this effect. The reachable
    // instance is the page-reset effect below snapping a grid back to page 1 as
    // the user leaves it for a board — a second identical request under the old
    // list. Read it as a claim about this definition, ⛔ not as a measured one.
    //
    // objectui#10881 — `groupingNeedsHeaderQuery` is named because it flips
    // this effect between fetching and standing down. It reads `currentView`, so leaving a refused grouped grid for a
    // board re-runs this effect once, and that run is the board's fetch.
    //
    // objectui#10689 — `predicateProjectionKey` is the harvested predicate
    // operands, a string compared by value; see its declaration above.
    //
    // objectui#12081 — `calendarWindowKey` is the hosted calendar's date
    // window, a string compared by value and empty on every other view, so it
    // re-runs this effect when the calendar moves to days the held window does
    // not cover, and on a switch into or out of a windowed calendar — the one
    // switch whose query changes — and on nothing else (objectui#7394).
    //
    // objectstack#42687 — `gridOwnsGroupedFetch` flips this effect between
    // fetching and standing down, as `groupingNeedsHeaderQuery` does.
    //
    // objectstack#35536 — `inlineRows`, not `schema.data`: see its declaration
    // above. The array is the prop's own, so this stays discard-immune.
    //
    // ⚠️ The directive below governs the NEXT LINE. Anything written between it
    // and the dependency array detaches it from the array and turns it into an
    // unused directive — which `eslint .` reports as an ERROR, and which also
    // silently un-suppresses nothing, because the finding it was suppressing
    // simply moves elsewhere. Add prose ABOVE this point, never below it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema.objectName, inlineRows, dataSource, authoredFilter, effectivePageSize, serverSort, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, refreshKey, searchTerm, searchFieldsSent, listColumns, schema.kanban, schema.calendar, schema.gallery, schema.timeline, schema.gantt, schema.map, objectDef?.fields, objectDefLoaded, schema.refreshTrigger, perms, fetchSkip, infiniteScroll, totalDeclined, groupingConfig, predicateProjectionKey, invalidationNonce, groupingNeedsHeaderQuery, gridOwnsGroupedFetch, calendarWindowKey, rowsCarryConcurrencyToken, queryDropFields, relatedScope]); // Re-fetch on filter/sort/search/refreshTrigger/perms/window change; `rowsCarryConcurrencyToken` (objectui#12292) re-reads the rows with their token when inline edit turns on

  // Any change to the result-defining inputs (object, filters, sort, search,
  // grouping, page size) invalidates the current page number — snap back to
  // page 1 so the user never lands on a now-out-of-range window. We compare by
  // VALUE via a JSON signature (not effect deps): ListView re-initializes sort/
  // grouping references during mount, which would otherwise reset the page out
  // from under a user who just turned it. serverPage is deliberately NOT part of
  // the signature, so turning the page never triggers a reset.
  const pageResetSignature = JSON.stringify([
    schema.objectName, authoredFilter, effectivePageSize, currentSort,
    appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, searchTerm, currentView, groupingConfig,
  ]);
  const prevPageResetSignature = React.useRef(pageResetSignature);
  React.useEffect(() => {
    if (prevPageResetSignature.current !== pageResetSignature) {
      prevPageResetSignature.current = pageResetSignature;
      setServerPage(1);
      // objectstack#35554 — and an infinite list starts again from its first window.
      setLoadedWindows(1);
    }
  }, [pageResetSignature]);

  // Available view types based on schema configuration
  const availableViews = React.useMemo(() => {
    // Capability-resolvable types: a visualization is only offered when its
    // required field bindings resolve (ADR-0047) — kanban needs a groupBy,
    // calendar a start date, etc. `grid` always renders.
    const resolvable: ListViewVisualization[] = ['grid'];

    // Check for Kanban capabilities (spec config takes precedence)
    //
    // By the spec key, of the block the branch below reads: the gate and the
    // seam must answer one question (objectui#8193). The `groupField` alias
    // rungs retired with the render branch's (objectui#6152 round 14), and the
    // `options.kanban` bag with every other bag read (#25923).
    if (schema.kanban?.groupByField) {
      resolvable.push('kanban');
    }

    // Check for Gallery capabilities (spec config takes precedence)
    //
    // By the spec's `coverField`. The `imageField` alias rungs retired with the
    // render branch's (objectui#6152 round 14), the bag's rung with the bag
    // (#25923).
    if (schema.gallery?.coverField) {
      resolvable.push('gallery');
    }

    // Check for Calendar capabilities (spec config takes precedence)
    if (schema.calendar?.startDateField) {
      resolvable.push('calendar');
    }

    // Check for Timeline capabilities — the SAME resolution the render branch
    // buckets by, so the switcher can never offer a Timeline the renderer then
    // fails to bind (objectui#3129).
    if (resolveTimelineDateBinding(schema).startDateField) {
      resolvable.push('timeline');
    }

    // Check for Gantt capabilities (spec config takes precedence)
    if (schema.gantt?.startDateField) {
      resolvable.push('gantt');
    }

    // Check for Map capabilities (spec config takes precedence)
    //
    // Asked of the SAME config the render branch forwards
    // (`resolveListMapConfig`): the gate and the seam must answer one question, or a view that binds its coordinates in
    // the view-level `map` block renders fine but is filtered out of
    // `allowedVisualizations` below — whitelist ∩ resolvable — and falls back
    // to `['grid']`. That is what made the spec block inert for the SWITCHER
    // even where the forward alone would have been enough (objectui#5042).
    const mapConfig = resolveListMapConfig(schema);
    if (mapConfig.locationField || (mapConfig.latitudeField && mapConfig.longitudeField)) {
      resolvable.push('map');
    }

    // Check for Tree capabilities — a self-referencing parent pointer.
    if (schema.tree?.parentField || schema.viewType === 'tree') {
      resolvable.push('tree');
    }

    // Check for Chart capabilities — asked of `resolveListChartBinding`, the
    // SAME resolver `case 'chart'` routes on, so the gate and the renderer can
    // never disagree about what a usable chart block is (objectui#7544). There
    // was no check here at all: a declared, whitelisted `chart:` block was
    // filtered out of the author's own whitelist and the view fell back to
    // `['grid']` — `map`'s objectui#5042 one visualization over.
    if (resolveListChartBinding(schema).resolves) {
      resolvable.push('chart');
    }

    // Check for Timesheet capabilities — the three keys `ObjectTimesheet`'s
    // `resolveTimesheetConfig` requires, so the switcher never offers a grid
    // that would draw its "configuration required" screen (objectstack#34382).
    const timesheet = schema.timesheet;
    if (Array.isArray(timesheet?.rowFields) && timesheet.rowFields.length > 0 && timesheet?.dateField && timesheet?.valueField) {
      resolvable.push('timesheet');
    }

    // Always allow switching back to the viewType defined in schema — but only
    // when it names a visualization this renderer actually draws.
    //
    // The membership test was a nine-name literal array (`ca3942729`), a copy
    // of `LIST_VIEW_KINDS` in `@object-ui/core` that nothing compared against
    // it. `isListViewVisualization` IS that map's own predicate, so the gate and
    // the seam answer one question — the same rule the kanban/chart rungs above
    // were rewritten for (objectui#5042, objectui#7544). A spec-valid but
    // undrawable kind (`page`) must NOT be pushed here: offering a switch into
    // a branch that falls through to `grid` is the silent downgrade wearing a
    // button.
    if (schema.viewType && !resolvable.includes(schema.viewType as ListViewVisualization) &&
       isListViewVisualization(schema.viewType)) {
      resolvable.push(schema.viewType);
    }

    // appearance.allowedVisualizations is the author whitelist (ADR-0047):
    // effective options = whitelist ∩ resolvable. Types whose bindings don't
    // resolve are hidden even when whitelisted — a kanban without a groupBy
    // field renders garbage, so it must not be offered.
    const whitelist = schema.appearance?.allowedVisualizations;
    if (Array.isArray(whitelist) && whitelist.length > 0) {
      const filtered = whitelist.filter((v: any) => resolvable.includes(v)) as ListViewVisualization[];
      return filtered.length > 0 ? filtered : (['grid'] as ListViewVisualization[]);
    }

    return resolvable;
  }, [schema.viewType, schema.kanban, schema.calendar, schema.gantt, schema.gallery, schema.timeline, schema.map, schema.tree, schema.chart, schema.timesheet, schema.appearance?.allowedVisualizations]);

  /**
   * Whether the visualization switcher is actually WORTH drawing (objectui#7547).
   *
   * `showViewSwitcher` is the author's intent, and both faces that stamp it —
   * `app-shell/ObjectView` and `app-shell/InterfaceListPage` — compute it from
   * the LENGTH of `appearance.allowedVisualizations`, which is the whitelist
   * BEFORE this component intersects it with `availableViews` above. Those two
   * numbers are not the same number: a view whitelisting `['grid', 'timeline']`
   * with no timeline block whitelists two and resolves one, so the toolbar drew
   * switcher chrome — border, dropdown affordance and separator — around a
   * single Grid entry that cannot switch to anything.
   *
   * Neither face can compute this: `availableViews` is the whitelist ∩ the
   * capability gate, and the gate lives here. So the predicate is applied at
   * the one site that holds both halves, which also means it covers BOTH doors
   * at once and cannot drift from the list the dropdown is handed.
   *
   * ⚠️ NOT a second policy layer. An author who whitelists two RESOLVABLE types
   * still gets the switcher, and an author who whitelists none still gets none;
   * the only views this changes are the ones whose chrome offered no choice.
   */
  const viewSwitcherOffered = showViewSwitcher && availableViews.length > 1;

  // Sync view from props
  React.useEffect(() => {
     if (schema.viewType) {
        setCurrentView(schema.viewType as ListViewVisualization);
     }
  }, [schema.viewType]);

  // Load saved view preference (DISABLED: interfering with schema-defined views)
  /*
  React.useEffect(() => {
    try {
      const savedView = localStorage.getItem(storageKey);
      if (savedView && ['grid', 'kanban', 'calendar', 'timeline', 'gantt', 'map', 'gallery'].includes(savedView) && availableViews.includes(savedView as ListViewVisualization)) {
        setCurrentView(savedView as ListViewVisualization);
      }
    } catch (error) {
      console.warn('Failed to load view preference from localStorage:', error);
    }
  }, [storageKey, availableViews]);
  */

  const handleViewChange = React.useCallback((view: ListViewVisualization) => {
    setCurrentView(view);
    try {
      localStorage.setItem(storageKey, view);
    } catch (error) {
      console.warn('Failed to save view preference to localStorage:', error);
    }
    onViewChange?.(view);
  }, [storageKey, onViewChange]);

  const handleSearchChange = React.useCallback((value: string) => {
    setSearchInput(value);
    onSearchChange?.(value);
  }, [onSearchChange]);

  // objectstack#28908 — the empty state's "Clear filters": removes the
  // reader's whole query (the panel's conditions, the user-filter chips, the
  // "In a queue" toggle and the search) and leaves the view's declared filter
  // alone, which is not the reader's. The panel's group goes through the same
  // emit as a panel edit, so the toolbar badge clears and the host stores the
  // empty group. The chips clear through the bar's own handle, which reports
  // the cleared selection to the host as a chip's × does (objectstack#29052).
  const handleClearReaderQuery = React.useCallback(() => {
    const cleared: FilterBuilderRowGroup = { ...currentFilters, conditions: [] };
    setCurrentFilters(cleared);
    onFilterChange?.(cleared);
    userFiltersRef.current?.clear();
    setSittingInQueueOnly(false);
    if (searchInput) handleSearchChange('');
  }, [currentFilters, onFilterChange, searchInput, handleSearchChange]);

  // --- NavigationConfig support ---
  // No assertion, deliberately. `schema.navigation` is the spec-derived
  // `ListViewSchema['navigation']` and the hook's `NavigationConfig` is now the
  // spec's authored config verbatim — `mode` optional and all (objectui#4550).
  // Two spellings of one spec object, so they simply agree.
  //
  // This call carried `as NavigationConfig | undefined` from objectui#4528
  // until then. That cast bridged nothing real: the alias re-declared `mode` as
  // required while the hook it fronts defaults it (`navigation?.mode ?? 'page'`),
  // so the cast's only job was to get a valid value past an over-tight type.
  // objectui#4550 fixed that at the producer, which deleted the reason for the
  // cast — and a cast kept past its reason is how the next reader learns the
  // wrong thing about the contract. Neither the cast nor its removal touches
  // the runtime value.
  const navigation = useNavigationOverlay({
    navigation: schema.navigation,
    objectName: schema.objectName,
    onNavigate: schema.onNavigate,
    onRowClick,
  });

  // Heading of the record-detail overlay rendered at the bottom of this file.
  //
  // Keyed, not string-built (objectui#3426). This value is handed to
  // `NavigationOverlay`'s `title` prop, which means the overlay's own
  // `detail.recordDetail` default never applies here — whatever this computes
  // IS the visible heading of the drawer/modal/split/popover. Interpolating
  // the label through `detail.recordDetailWithLabel` instead of splicing it
  // into an English template lets each pack choose its own word order; the
  // no-label branch reuses the overlay's own key rather than a twin.
  //
  // English output is unchanged in all three branches (`Contacts Detail` /
  // `Contacts Detail` / `Record Detail`), including with no `I18nProvider`
  // mounted — `createSafeTranslation`'s fallback interpolates `{{label}}` from
  // `LIST_DEFAULT_TRANSLATIONS`.
  //
  // `label` is an `I18nLabel`, so it is a string OR an inline locale map, and
  // the map has to be resolved BEFORE it reaches the interpolation options
  // (`c1006ed8e`): `createSafeTranslation`'s options bag is a record of
  // `unknown`, so a raw map is accepted without a diagnostic and both
  // interpolators stringify it — the heading read `[object Object] Detail`.
  // This is the same resolution the view label and the nested `aria` bag
  // already do on this component's `displayLocale`.
  //
  // Resolve BEFORE the truthiness test, not inside the branch:
  // `resolveInlineI18nLabel` answers `undefined` for a map with no usable
  // entry and `''` for an empty entry, and both have to fall through to the
  // `objectName` branch the way a missing label always did. Testing the raw
  // `schema.label` cannot do that, because every object is truthy.
  const resolvedDetailLabel = resolveInlineI18nLabel(schema.label, displayLocale);
  const detailTitle = resolvedDetailLabel
    ? t('detail.recordDetailWithLabel', { label: resolvedDetailLabel })
    : schema.objectName
      ? t('detail.recordDetailWithLabel', {
          label: schema.objectName.charAt(0).toUpperCase() + schema.objectName.slice(1),
        })
      : t('detail.recordDetail');

  // The columns this view draws: the declared columns, minus the ones the user
  // may not read (`perms.checkField(objectName, field, 'read')`, skipped until
  // the permission answer loads or when there is no object name), minus the
  // hidden ones, in `fieldOrder`. Every child view receives it as `fields`, and
  // the grid also as `columns` when the author declared any. The kanban card
  // fields and the tree fields fall back to it, and the export's columns are
  // built from it. The Filter panel reads it only to order its list.
  //
  // The other field lists are not built from it, and each asks the same read
  // itself. The `$select` projection in the data-fetch effect filters the
  // declared columns with the same call; `perms` is read before that effect so
  // it can. The Filter panel's list, the Sort picker's list, the list the
  // hide-fields popover, the Group editor and the Row color select share
  // (`allFields`), and the user-filter chips (`filterElements`) ask through
  // `canReadField` (objectui#11925, objectui#11943, objectui#11984). Two
  // exceptions keep a field the current state already names: the Sort picker
  // lists it disabled, so its row can be removed but no other row and no "Add
  // sort" can choose it; a user-filter chip whose field a held selection names
  // stays, so that selection can be cleared.
  //
  // A column that shows a field of the related record is dropped with the
  // right to read that field; `relatedColumn` answers it from both objects.
  const effectiveFields = React.useMemo(() => {
    // Defensive: `columns` is `string[] | ListColumn[]`, but metadata is
    // user-authored — anything non-array degrades to "no declared columns".
    let fields: any[] = Array.isArray(listColumns) ? (listColumns as any[]) : [];

    // FLS: drop columns the current user cannot read.
    if (perms?.isLoaded && schema.objectName) {
      fields = fields.filter((f: any) => {
        const related = relatedColumn(f);
        if (related) return related.readable;
        const fieldName = columnRequestField(f, objectDef?.fields) ?? columnIdentity(f);
        if (!fieldName) return true;
        return perms.checkField(schema.objectName!, fieldName, 'read');
      });
    }

    // objectstack#34901 — a column on a field a disabled package withholds is
    // not drawn. Derived here on every render, never written to `hiddenFields`
    // or the view, so it is drawn again once the package is enabled.
    if (withheldFields.size > 0) {
      fields = fields.filter((f: any) => !refersToWithheldField(columnIdentity(f), withheldFields));
    }

    // Remove hidden fields
    if (hiddenFields.size > 0) {
      fields = fields.filter((f: any) => {
        const fieldName = columnIdentity(f);
        return fieldName != null && !hiddenFields.has(fieldName);
      });
    }

    // Apply field order
    if (schema.fieldOrder && schema.fieldOrder.length > 0) {
      const orderMap = new Map<string, number>(schema.fieldOrder.map((f: any, i: number) => [f as string, i]));
      fields = [...fields].sort((a: any, b: any) => {
        const orderA: number = orderMap.get(columnIdentity(a) as string) ?? Infinity;
        const orderB: number = orderMap.get(columnIdentity(b) as string) ?? Infinity;
        return orderA - orderB;
      });
    }
    
    return fields;
  }, [listColumns, schema.objectName, hiddenFields, schema.fieldOrder, perms, withheldFields, objectDef, relatedColumn]);

  /**
   * Did the AUTHOR declare a column projection at all? (objectui#6598)
   *
   * `effectiveFields` is `[]` in two situations the child grid cannot tell
   * apart, and sending the same empty array for both is what produced this
   * issue's headline symptom: `<list-view objectName="opportunity" />` on an
   * html-kind page rendered the row count, the toolbar and the index column —
   * and not one data column, with no diagnostic anywhere.
   *
   *   1. The author declared none (`columns` absent, or `[]`). `ObjectGrid`
   *      derives defaults from the object schema for exactly this case
   *      ("Default columns priority (when schema doesn't specify columns)"),
   *      and `normalizeColumns` already reads an empty `columns` as unauthored
   *      — the same rule `ElementDataSourceGate`'s precedence table states.
   *      But that derivation is gated on `schema.fields` being ABSENT, and an
   *      empty array is truthy, so the `fields: []` this component sent read as
   *      "show exactly these zero columns" and the defaults never ran.
   *      Single-variable measurement: a bare `<object-grid objectName="…" />`
   *      on the same tier, same data source, renders four default columns; the
   *      same object behind `<list-view>` renders none.
   *   2. The author declared some and the gates above removed them all — FLS
   *      denied every one, or every one is hidden. That case must KEEP sending
   *      the empty projection. Falling through to the grid's defaults there
   *      would show fields the author never asked for.
   *
   *      ⭐ THE REASON CHANGED; THE PREDICATE DID NOT (objectui#6799). This
   *      clause used to end "…and `ObjectGrid` re-applies FLS only on the
   *      DERIVED path, not on the explicit-columns one — so widening here would
   *      be a widening past the field gate." That is no longer true. As of
   *      objectui#6799 the grid re-applies FLS on ALL THREE of its default
   *      paths, the authored `columns` one included, so a fall-through here no
   *      longer escapes the field gate. The predicate stays exactly as it is
   *      for the half of the sentence that never depended on the grid: an empty
   *      projection is the AUTHOR's projection after filtering, and handing the
   *      grid "unauthored" would replace it with the object's default columns —
   *      fields the author never declared. FLS-checked now, but still not what
   *      was authored. AUTHORING INTENT is what this predicate protects, and
   *      that was always the load-bearing half.
   *
   * Hence the question is about the AUTHORED value and never about what
   * survived filtering.
   */
  const hasAuthoredColumns = React.useMemo(
    () => Array.isArray(schema.columns) && schema.columns.length > 0,
    [schema.columns],
  );

  /**
   * The columns the capped posture's table draws from (objectstack#26613); it
   * keeps the first four. Authored ⇒ the visible columns, as the grid gets
   * them. Unauthored ⇒ the object's `highlightFields` led by its name field,
   * the first of the grid's own default-column rules, read by the same
   * `leadWithNameField`, behind the same field-level read check. An object
   * declaring no `highlightFields` gives an empty list, and the table then
   * draws one column, each record's display name.
   */
  const cappedFields = React.useMemo((): readonly unknown[] => {
    if (hasAuthoredColumns) return effectiveFields;
    const declared: unknown = (objectDef as { highlightFields?: unknown } | null | undefined)?.highlightFields;
    if (!Array.isArray(declared) || declared.length === 0) return [];
    const highlighted = declared.filter(
      (n): n is string => typeof n === 'string' && !!objectDef?.fields?.[n],
    );
    return leadWithNameField(objectDef, highlighted).filter((name) =>
      !(perms?.isLoaded && schema.objectName) || perms.checkField(schema.objectName, name, 'read'),
    );
  }, [hasAuthoredColumns, effectiveFields, objectDef, perms, schema.objectName]);

  /**
   * The filter a SELF-QUERYING view queries with — `gantt` (objectui#10037),
   * `tree` and `chart` (objectui#10250).
   *
   * Most views draw the rows this component fetched, so the toolbar's Filter
   * control and the `UserFilters` chips reach them through `data`. Three views
   * run their OWN query from the node's `filter` instead, and a node carrying
   * only the authored `schema.filter` left both controls on screen, changing
   * this component's fetch and nothing the user could see:
   *
   *   - `gantt`: the registered `object-gantt` renderer forwards no host prop
   *     (`plugin-gantt/src/ObjectGantt.hostDataProp-7210.test.tsx` pins that)
   *     and `ObjectGantt.reload` hands
   *     `schema.filter` to `$filter`;
   *   - `tree`: `ObjectTree`'s object-provider branch runs its own `find` with
   *     `$filter: schema.filter`, and it runs BEFORE its host-`data` branch;
   *   - `chart` (the `'unbound'` shape, objectui#6152 round 15): `ObjectChart`
   *     reads no host rows, and the only query it runs before refusing the
   *     node takes `schema.filter`.
   *
   * Each of those nodes therefore carries the SAME effective filter this
   * component's own fetch sends (`buildEffectiveFilter`: authored filter AND
   * toolbar group AND chips), and each renderer hands it to its query
   * unchanged.
   *
   * ⭐ Stable for an equal payload, and keyed on the payload — not on a memo
   * identity (AGENTS.md #10). `ObjectGantt`'s reload effect and `ObjectTree`'s
   * record effect both list `schema.filter` as a dependency, so a fresh array
   * for a byte-identical filter would refetch the view on every density toggle
   * or discarded memo. The ref below hands back the previous object whenever
   * the serialised filter is unchanged. (`ObjectChart` keys its fetch on the
   * serialised filter already; it gets the same value for one rule.)
   *
   * ⚠️ A filter `buildEffectiveFilter` refuses (a `FilterOperatorError`) is
   * NOT turned into "no filter" here — that would widen the view to every row.
   * The node keeps the last filter it was handed (or, before any, the authored
   * one, exactly what it carried before objectui#10037), and this component's
   * own fetch, which throws the same refusal inside its load `try`, raises the
   * load-error panel that replaces the view.
   */
  const selfQueryFilterRef = React.useRef<{ key: string; value: unknown } | null>(null);
  let selfQueryFilter: unknown = authoredFilter;
  if (currentView === 'gantt' || currentView === 'tree' || currentView === 'chart' || currentView === 'timesheet' || gridOwnsGroupedFetch || kanbanLanesPaged || kanbanLaneStatisticHosted) {
    try {
      const value = buildEffectiveFilter(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, queryDropFields, multiValuedFields, relatedScope);
      const key = JSON.stringify(value ?? null);
      const cached = selfQueryFilterRef.current;
      if (cached && cached.key === key) {
        selfQueryFilter = cached.value;
      } else {
        selfQueryFilterRef.current = { key, value };
        selfQueryFilter = value;
      }
    } catch (error) {
      if (!(error instanceof FilterOperatorError)) throw error;
      selfQueryFilter = selfQueryFilterRef.current ? selfQueryFilterRef.current.value : authoredFilter;
    }
  }

  // objectstack#43834: a child that asks for rows of its own (a board's lane, a
  // calendar's window, a map) sends the view's filter as its node holds it, so
  // a condition on a related field stands there in the form the server reads.
  const childFilter = React.useMemo(() => {
    const read = toFilterNodeSafely(authoredFilter);
    if (!read.ok) return authoredFilter;
    const sent = omitRelatedConditions(lowerRelatedConditions(read.node, relatedScope.fields), relatedScope.gone);
    return sent === read.node ? authoredFilter : sent;
  }, [authoredFilter, relatedScope]);

  /**
   * The toolbar Search term the GANTT CHART queries with (objectui#10250).
   *
   * Same seam as `selfQueryFilter` above, other control: this component's own
   * fetch sends `$search` (and, when the view declares `searchableFields`,
   * `$searchFields`), and the chart — which queries for itself — never saw the
   * term. The gantt node carries it as `search`, which `ObjectGantt.reload`
   * sends as `$search` together with the node's `searchableFields`.
   *
   * Gantt-only, and a primitive: the memo below lists it as a dependency, so
   * scoping it keeps a keystroke from rebuilding every other view's node, and
   * a string compares by value, so an unchanged term rebuilds nothing.
   * ⛔ `tree` and `chart` are not handed a term: neither renderer has a search
   * channel in its own query today, so a key written onto their nodes would be
   * accepted and read by nothing. The toolbar does not offer Search on them
   * either (`searchlessViewOnScreen`, objectui#10326).
   */
  const ganttSearchTerm = currentView === 'gantt' ? searchTerm : '';

  // Generate the appropriate view component schema
  //
  // Typed `any` OPENLY, and the type did not change: these nodes are built at
  // runtime from a stored view, their `type` picked by a runtime switch, so
  // they are not `DeclaredNode` literals (`@object-ui/types` `base.ts`), and
  // `plugin-view`'s `generateViewSchema` states the same `any` for the same
  // reason. Until objectui#6152 round 14 this memo was `any` by INFERENCE: the
  // tree branch spread an untyped block (`...treeCfg`), and one `any` member
  // made the whole union `any`. That spread is retired, so the annotation now
  // says what the inference used to.
  // A primitive for the memo below: the host's handler is often an inline
  // arrow, and only its presence is read there (objectstack#27057).
  const hostRoutesRowClicks = !!onRowClick;
  const viewComponentSchema = React.useMemo((): any => {
    const densityRowHeight = density.mode === 'compact'
      ? 'compact'
      : density.mode === 'spacious'
        ? 'tall'
        : 'medium';
    const baseProps = {
      objectName: schema.objectName,
      fields: effectiveFields,
      // Spec-canonical `filter` (#2890). Every child view — ObjectGrid,
      // ObjectGallery, ObjectKanban, ObjectCalendar, ObjectGantt, ObjectMap,
      // ObjectTree, ObjectChart — reads `schema.filter`; ListView was the only
      // surface speaking `filters`, so a child that fetches its own rows (the
      // chart branch below, and any of these rendered standalone) never saw the
      // view's base filter at all.
      filter: childFilter,
      // `serverSort`: the kanban, calendar, timeline and gantt fetch their own
      // rows from this `sort`, so it carries no entry the platform refuses
      // (objectstack#30024).
      sort: serverSort,
      className: "h-full w-full",
      // Disable internal controls that clash with ListView toolbar
      showSearch: false,
      // Pass navigation click handler to child views
      onRowClick: navigation.handleClick,
      // Forward density to child views (overrides schema.rowHeight at runtime)
      rowHeight: densityRowHeight,
      // Suppress child grid's own row-height toggle since ListView toolbar controls it
      hideRowHeightToggle: true,
      // Forward column-state callback (resize/reorder) so a parent can
      // persist user adjustments alongside the view definition.
      ...(onColumnStateChange ? { onColumnStateChange } : {}),
      // Hydrate child grid with previously persisted column state.
      ...(schema.columnState ? { columnState: schema.columnState } : {}),
    };
    // objectstack#27057 — the calendar and the gantt give a row click to
    // whoever hands them one and keep their own record drawer for when nobody
    // does. So they carry this list's click router only when this list's HOST
    // routes record clicks (`onRowClick`, which the console's object, data and
    // interface pages all pass): the host then opens the record in the one
    // record page. A list with no host handler routes nothing by itself for a
    // view that authored no `navigation` (the absent key is the host's call,
    // `useNavigationOverlay`), so handing them the router there would turn
    // their drawer into a click that opens nothing.
    const { onRowClick: _listRouter, ...basePropsWithoutRouter } = baseProps;
    const routedByHost = hostRoutesRowClicks ? baseProps : basePropsWithoutRouter;

    switch (currentView) {
      // `default` deliberately shares the grid branch: an unrecognized
      // viewType must degrade to a working table, never to a typeless schema
      // (SchemaRenderer shows those as a red "Unknown component type" box).
      default:
      case 'grid':
        return {
          type: 'object-grid',
          ...baseProps,
          // Unauthored ⇒ hand the grid NO projection, so its default-columns
          // derivation runs (see `hasAuthoredColumns`). `fields` has to be
          // cleared with it: it rides in on `baseProps`, and it is the key the
          // derivation is gated on.
          ...(hasAuthoredColumns
            ? { columns: effectiveFields }
            : { fields: undefined, columns: undefined }),
          ...(schema.conditionalFormatting ? { conditionalFormatting: schema.conditionalFormatting } : {}),
          // [#4647] Editable exactly where the reader may edit and the view
          // does not opt out (`inlineEditOffered`); objectstack#35684 retired
          // the mode that used to gate this as well.
          editable: inlineEditOffered,
          // objectstack#39475 — a grid over an object offers export unasked;
          // this list's own toolbar, Display panel and page bar are the one
          // export door (`resolvedExportOptions`), so the grid draws none.
          exportOptions: { formats: [] },
          // objectstack#35702 — the resident footer row (the record count in
          // its first cell, so the list draws no count bar of its own), and,
          // for a reader who may change the view, each cell's calculation menu.
          // A view that hides its record count (`showRecordCount: false`)
          // keeps the old row: drawn only under a declared calculation.
          ...(!compact && !cappedWindow && schema.showRecordCount !== false
            ? {
                residentSummaryRow: true,
                summaryRowLead: recordCountLead,
                onResidentSummaryRowChange: setGridDrawsCount,
                ...(onColumnSummaryPick ? {
                  onColumnSummaryPick,
                  ...(columnSummaryPickKey !== undefined
                    ? { summaryPickFields: columnSummaryPickKey.split('\n').filter(Boolean) }
                    : {}),
                } : {}),
              }
            : {}),
          ...(schema.wrapHeaders != null ? { wrapHeaders: schema.wrapHeaders } : {}),
          ...(schema.resizable != null ? { resizable: schema.resizable } : {}),
          ...(schema.selection ? { selection: schema.selection } : {}),
          ...(schema.pagination ? { pagination: schema.pagination } : {}),
          ...(groupingConfig ? { grouping: groupingConfig } : {}),
          // objectui#7189 — a grid grouping on the server runs its own query,
          // so it carries the effective filter. See `gridOwnsGroupedFetch`.
          // objectui#11021 — and the fields the toolbar term may match, when
          // the view declares them; the term itself is a host prop (below).
          ...(gridOwnsGroupedFetch
            ? {
                filter: selfQueryFilter,
                ...(searchFieldsSent && searchFieldsSent.length > 0
                  ? { searchableFields: searchFieldsSent }
                  : {}),
              }
            : {}),
          ...(rowColorConfig ? { rowColor: rowColorConfig } : {}),
          ...(schema.rowActions ? { rowActions: schema.rowActions } : {}),
          /**
           * The RELAY half of the same non-author surface documented at the
           * `listViewPredicates` call above (objectui#5091, extended here by
           * objectui#8653 item 2). Undeclared on `ListViewSchema` — hence the
           * cast — but DECLARED one node down: `DataTableSchema.rowActionDefs`
           * is what `object-grid` hands `RowActionMenu`.
           *
           * ⛔ DO NOT delete this read. `baseProps` above is an explicit
           * picklist, so this line is the ONLY way the host's composed row
           * actions reach the row menu; dropping it removes the menu with no
           * type error, no lint finding and no test failure anywhere else in
           * the tree. Pinned by name in
           * `__tests__/listViewNonAuthorKeys-8653.test.tsx` §4 SITE 1, with
           * the declared `bulkActionDefs` below as that pin's control.
           */
          ...(hostRowActionDefsOf(schema) ? { rowActionDefs: hostRowActionDefsOf(schema) } : {}),
          ...(schema.bulkActionDefs ? { bulkActionDefs: schema.bulkActionDefs } : {}),
          // ⛔ No `options.grid` spread (objectui#6152 round 14). A grid has no
          // per-kind block: the spec refuses the whole `options` bag (#25923;
          // `options.grid` since round 12), and the raw spread that still put
          // its keys onto this node, after the node's own, is retired with the
          // other legacy readers. A grid's settings are top-level keys of the view.
        };
      case 'kanban': {
        // The spec's lane field is `groupByField`, the only spelling read here
        // (the pre-#2231 `groupField` alias retired in objectui#6152 round 14).
        // ADR-0085: without it, fall back to the object's declared
        // lifecycle (`stageField`, incl. strict-false suppression) via the shared
        // detector — mirrors ObjectView's default so both entry paths agree.
        // objectDef loads async: until it lands this stays undefined and the board
        // re-derives lanes once it does.
        const kanbanCfg = kanbanBlockOf(schema);
        // ⭐ THE BLOCK'S DECLARED KEYS ONLY (objectui#6152 round 14). The spec's
        // kanban block is `groupByField` / `columns` / `lanes` / `titleField` /
        // `summarizeField`, each read by name below. This branch used to read
        // the pre-#2231 `groupField` / `cardFields` aliases as well and to spread
        // the REST of the block onto the node after its own keys, so an undeclared
        // knob (`swimlaneField`, …) reached `ObjectKanban` and a block key named
        // like a node key (`objectName`) overrode the node's own value. Every
        // list-view door refuses those keys, so both retired; the `groupBy` the
        // rest once carried is the objectui#8365 case, closed the same way.
        //
        // `columns` is the spec's list of fields shown on each card.
        // ObjectKanban's own `columns` prop is its LANES, so it goes out as
        // `cardFields` (mirrors plugin-view's adapter), and the block's `lanes`
        // goes out as that `columns`.
        const { columns: kanbanCardColumns, titleField, summarizeField, lanes, summary: laneStatistic, showFieldLabels, hideEmptyFields, cardFooter } = kanbanCfg as Record<string, any>;
        const laneField = kanbanLaneFieldOf(schema, objectDef);
        // objectstack#28211 — the block's `lanes`, the lanes the board draws
        // in the author's order, go out as the node's `columns` (its lanes).
        // A record whose value is not listed lands in `Uncategorized`.
        const declaredLanes = kanbanDeclaredLanes(
          lanes,
          laneField ? objectDef?.fields?.[laneField]?.options : undefined,
        );
        // objectui#12619 — the card fields: the block's own `columns` when
        // the author named some (the spec's card-field key, every one of
        // them), else the view's first columns past the title, the lane and
        // the owner, by name (`kanbanCardFieldsFromView`).
        // Of the named ones, those the caller may read (objectstack#46825).
        const namedCardFields = (Array.isArray(kanbanCardColumns) ? kanbanCardColumns : [])
          .filter((name) => typeof name !== 'string' || canReadField(perms, schema.objectName, name));
        // While a shared view is designed, `perms` answers for the definition; a
        // lane statistic over a field the answer itself closes is still not
        // drawn: the server refuses its read, and the cards hold no value to
        // total.
        const closed = (field: unknown) => typeof field === 'string' && isFieldClosedToReader(perms, schema.objectName, field);
        const cardFields =
          namedCardFields.length > 0
            ? namedCardFields
            : kanbanCardFieldsFromView(effectiveFields, [
                titleField,
                resolveNameField(objectDef),
                laneField,
                kanbanOwnerFieldOf(objectDef),
              ]);
        // `groupBy` is the lane key and the ONLY one written here. This node
        // used to carry `groupField: laneField` alongside it — a duplicate the
        // `object-kanban` renderer never read (zero `groupField` sites under
        // `packages/plugin-kanban/`, against thirteen `schema.groupBy` reads in
        // `ObjectKanban.tsx`). objectui#7322 retired the key on that node on
        // both faces — `groupField?: never` on the TS interface and a
        // `retirementTombstone()` in the zod mirror — so the write made this
        // adapter emit a node the published contract refuses BY NAME. It was
        // inert only because the generated node never reaches
        // `safeValidateSchema` (SchemaRenderer runs the structural
        // `validateSchema`); the CLI's `os check` / `os validate` do run the
        // mirror, so the same node authored by hand was already rejected.
        // ⛔ Do not restore it: the tombstone is the contract.
        //
        // ⚠️ NODE-LOCAL: the VIEW-LEVEL `groupField` alias read here was a
        // separate key, and objectui#6152 round 14 retired it.
        return {
          type: 'object-kanban',
          ...baseProps,
          groupBy: laneField,
          ...(declaredLanes ? { columns: declaredLanes } : {}),
          ...(titleField ? { titleField } : {}),
          cardFields,
          ...(groupingConfig ? { grouping: groupingConfig } : {}),
          // objectui#11629: the board sums this field at the top of each lane.
          ...(summarizeField && !closed(summarizeField) ? { summarizeField } : {}),
          // objectstack#36370 — the lane statistic at each lane's foot, and
          // how a card draws its fields; each relayed only when the view says.
          ...(laneStatistic && typeof laneStatistic === 'object' && !closed(laneStatistic.field) ? { summary: laneStatistic } : {}),
          ...(typeof showFieldLabels === 'boolean' ? { showFieldLabels } : {}),
          ...(typeof hideEmptyFields === 'boolean' ? { hideEmptyFields } : {}),
          // objectstack#36423 — the counts at each card's foot, relayed only when declared.
          ...(cardFooter && typeof cardFooter === 'object' && !Array.isArray(cardFooter) ? { cardFooter } : {}),
          // objectui#12619 — a board that pages its own lanes queries with the
          // EFFECTIVE filter, as every view that queries for itself does
          // (`selfQueryFilter`): the toolbar Filter and the chips reach its
          // lanes only here. See `kanbanLanesPaged`.
          ...(kanbanLanesPaged ? { filter: selfQueryFilter } : {}),
          // objectstack#36871 — the board handed this component's window asks
          // its lane statistic under the same effective filter that window was
          // fetched with. See `kanbanLaneStatisticHosted`.
          ...(kanbanLaneStatisticHosted ? { filter: selfQueryFilter } : {}),
        };
      }
      case 'calendar': {
        // objectui#7029: only ever restate a binding the view actually
        // DECLARED. These two keys used to be floored at 'start_date' /
        // 'end_date' — field names no view had written and most objects do not
        // carry. `ObjectCalendar` decides whether it has a usable configuration
        // by asking whether a start-date binding is present, so a fabricated
        // one short-circuited its own refusal screen and every record landed on
        // today. The `titleField` rung next door has always been conditional;
        // these two now match it, and the whole branch matches the sibling
        // faces that never invent (`resolveTimelineDateBinding` above,
        // app-shell's `calendarViewOptions` / `defaultCalendarFromObject`).
        // ⚠️ The fetch windows on these same two reads, made again at component
        // scope as `calendarStartField` / `calendarEndField` (objectui#12081):
        // change one pair, change both.
        const startDateField = schema.calendar?.startDateField;
        const endDateField = schema.calendar?.endDateField;
        const titleField = schema.calendar?.titleField;
        // ⭐ THIS BRANCH FORWARDS THE BLOCK'S DECLARED KEYS ONLY. It used to end
        // with two raw spreads of the authored block, which is how `dateField` /
        // `endField` reached the generated `object-calendar` node WITHOUT this
        // file ever naming them — and why a text census of producers came back a
        // confident zero (objectui#8651 records that census and its two holes).
        // objectui#8355 (director seat 2026-09-16) destructured those two out of
        // the spread; objectui#6152 round 14 retired the spread itself, with the
        // `defaultView` lift beside it. The spec's calendar block is the five keys
        // read by name here, so `colorField` and `allDayField` (which only the
        // spread carried) are now named too, and nothing else reaches the node:
        // not an undeclared key, and not a block key named like a node key.
        // `defaultView` is a member of the `object-calendar` element, not of a
        // list view's calendar block, so the calendar opens on its own default.
        //
        // ⛔ STRIPPING IS ONLY THE QUIET HALF. The loud half is the read door:
        // `@object-ui/types` declares both spellings as `aliasKeyRefusal()` arms
        // on the view-level calendar block and on the flat node face (the
        // legacy `options.calendar` nesting is refused whole since #25923), so
        // an author meets a by-name refusal naming `startDateField` /
        // `endDateField` instead of a calendar that silently stops binding. Removing one half without the other is
        // what broke a live authoring path once already.
        //
        // ⛔ Deliberately NOT folded onto the canonical keys. Option A
        // (normalise here) was put to the director seat and REFUSED as the end
        // state: it keeps a second spelling alive at the producer, which is the
        // lenient alias AGENTS.md #0.1 names. The reads are canonical-only, so a
        // fold would re-create the dialect this closes.
        const colorField = schema.calendar?.colorField;
        const allDayField = schema.calendar?.allDayField;
        // The date the calendar opens on: a block key, not a field binding,
        // forwarded with the five so `ObjectCalendar` can seed its date from it.
        const initialDate = schema.calendar?.initialDate;
        // ⭐ objectstack#25923 — the five go out NESTED, as the node's own
        // `calendar` block: the spec's `ComponentPropsMap['object-calendar']`
        // refuses them flat, so the published `ObjectCalendarSchema` no longer
        // declares them flat either. `getCalendarConfig` reads this block FIRST
        // and returns it whole.
        //
        // ⛔ Only when a start binding is DECLARED (objectui#7029, above). The
        // block's `startDateField` is required, and `getCalendarConfig` takes a
        // present block as configured, so an empty or start-less block would skip
        // the renderer's own refusal screen; with no block the node reaches that
        // screen exactly as the flat spelling did, whose branch also asked for
        // `startDateField`.
        const calendarBlock = startDateField
          ? {
              startDateField,
              ...(endDateField ? { endDateField } : {}),
              ...(titleField ? { titleField } : {}),
              ...(colorField ? { colorField } : {}),
              ...(allDayField ? { allDayField } : {}),
              ...(initialDate ? { initialDate } : {}),
            }
          : undefined;
        return {
          type: 'object-calendar',
          ...routedByHost,
          ...(calendarBlock ? { calendar: calendarBlock } : {}),
          // objectui#12081 — the days the calendar draws come back here, and
          // this view's fetch windows on them (`calendarWindowed`). Handed only
          // where this view windows: elsewhere nothing would read the report.
          ...(calendarWindowed ? { onVisibleRangeChange: handleCalendarVisibleRange } : {}),
        };
      }
      case 'gallery': {
        // The spec's gallery block into the nested gallery prop
        const mergedGallery = {
          ...(schema.gallery || {}),
          // User's runtime override from the toolbar density button wins
          // over schema defaults. Persisted to localStorage in ListView.
          cardSize: galleryCardSize,
        };
        return {
          type: 'object-gallery',
          ...baseProps,
          // Nested gallery config (spec-compliant, used by ObjectGallery). Its
          // `coverField` is the cover binding: `ObjectGallery` reads it ahead
          // of any flat prop. ⛔ No flat `imageField` (objectui#6152 round 14):
          // its first rung restated this nested `coverField` and the other two
          // read the pre-#2231 `imageField` alias, which every list-view door
          // refuses by name.
          gallery: Object.keys(mergedGallery).length > 0 ? mergedGallery : undefined,
          // Deprecated top-level prop for backward compat
          titleField: schema.gallery?.titleField || 'name',
          ...(groupingConfig ? { grouping: groupingConfig } : {}),
        };
      }
      case 'timeline': {
        // The spec's timeline block into the nested timeline prop
        const mergedTimeline = { ...(schema.timeline || {}) };
        // The one resolution the capability gate above also uses (objectui#3129).
        const dateBinding = resolveTimelineDateBinding(schema);
        // The resolved axis has to appear on the NESTED config too, not just on
        // the flat prop: `ObjectTimeline` prefers `timeline.startDateField` over
        // `schema.startDateField`, so a timeline config object that exists but
        // carries no date key (app-shell emits one for every object view) would
        // otherwise mask a binding resolved from elsewhere.
        const resolvedTimeline = {
          ...mergedTimeline,
          ...(dateBinding.startDateField ? { startDateField: dateBinding.startDateField } : {}),
          ...(dateBinding.endDateField ? { endDateField: dateBinding.endDateField } : {}),
        };
        return {
          type: 'object-timeline',
          ...baseProps,
          // Nested timeline config (spec-compliant, used by ObjectTimeline)
          timeline: Object.keys(resolvedTimeline).length > 0 ? resolvedTimeline : undefined,
          // Deprecated top-level props for backward compat.
          //
          // `04a67b9dc` (step ③) — house posture, entered on the maintainer's
          // ruling of 2026-09-01 (总监批 #28): 日期轴永不虚构 — a date axis is
          // never fabricated. The two lines of prose that used to sit here
          // ("`created_at` stays the last resort for a view that declares no
          // date axis anywhere") were not an oversight, they stated a decision —
          // and that decision is what the ruling explicitly replaced. It was a
          // second, de-facto contract held at ONE face, on the very literal
          // objectui#3129 retired at the app-shell face, so the product held two
          // documented and opposite postures on one field name.
          //
          // `ObjectTimeline` reads this FLAT prop at the tail of its resolver
          // chain, so a floor here answered "the axis is bound" for every view
          // and made its refusal screen (objectui#7459, step ① of the same
          // ruling) unreachable from this route. Worse, the axis it invented was
          // never FETCHED: the `$select` projection is collected from the
          // DECLARED `timeline` block above, never from
          // this prop — so an undeclared view rendered a timeline bound to a
          // column the query had not requested and bucketed every record into
          // "No date". Absent is now absent, and the renderer says which keys to
          // declare instead.
          //
          // ⛔ `titleField` is NOT a date axis and keeps its floor — the same
          // display-name rung the gallery and gantt branches carry here, and
          // `timelineViewOptions` carries at app-shell.
          ...(dateBinding.startDateField ? { startDateField: dateBinding.startDateField } : {}),
          titleField: dateBinding.titleField || 'name',
          ...(dateBinding.endDateField ? { endDateField: dateBinding.endDateField } : {}),
          ...(schema.timeline?.groupByField ? { groupByField: schema.timeline.groupByField } : {}),
          ...(schema.timeline?.colorField ? { colorField: schema.timeline.colorField } : {}),
          ...(schema.timeline?.scale ? { scale: schema.timeline.scale } : {}),
        };
      }
      case 'gantt': {
        // `5f4514f7b`: only ever restate a binding the view actually DECLARED
        // — the same correction objectui#7029 made to the calendar branch above,
        // which fenced this one out and reported it separately. These two keys
        // used to be floored at 'start_date' / 'end_date', field names no view
        // had written and most objects do not carry. `ObjectGantt.getGanttConfig`
        // takes its flat branch as soon as BOTH date props are present, so a
        // fabricated pair short-circuited the renderer's own refusal screen and
        // produced a plausible, fully wrong chart instead. MEASURED first, since
        // #7029's mechanic is only correct where a refusal path exists:
        // ObjectGantt REFUSES an absent binding (it does not render empty and
        // does not throw) — pinned in
        // `plugin-gantt/src/ObjectGantt.unconfiguredRefusal-7070.test.tsx`.
        //
        // `progressField` / `dependenciesField` are NOT floored either, as of
        // objectui#7499 — the flavour-3 card `5f4514f7b` scoped out and left pinned
        // here so that whoever retired them had a place to declare it. This is
        // that declaration. The remedy is OMIT, not refuse, and the two differ:
        //
        //   - REFUSING would be wrong. Unlike a date axis, "no progress" and
        //     "no dependencies" are legitimate and common states — most gantt
        //     rows have neither — so an absent key must keep rendering exactly
        //     as it does today. That is why the date-axis conclusion (refuse)
        //     must NOT be imported here, and the 2026-09-01 ruling forbids importing it.
        //   - FABRICATING was also wrong. `|| 'progress'` / `|| 'dependencies'`
        //     manufactured a binding the author never wrote. Its failure is a
        //     per-row `undefined`, indistinguishable from the legitimate case
        //     above — so an author who spelled the key differently got a silent
        //     accidental hit on a same-named column, with no diagnostic.
        //
        // Omitting satisfies both: a declared value still reaches the renderer
        // verbatim through the declared-key copy below (which always had the
        // last word over these lines anyway — the floor was all they ever
        // contributed), and an undeclared one arrives as an ABSENT key rather
        // than a fabricated name. Deleting them cannot resurrect a
        // config: `getGanttConfig` gates on the two date fields alone, so the
        // refusal screen stays exactly as reachable as it was (pinned in
        // `plugin-gantt/src/ObjectGantt.unconfiguredRefusal-7070.test.tsx`).
        const startDateField = schema.gantt?.startDateField;
        const endDateField = schema.gantt?.endDateField;
        // ⭐ objectstack#25923 — the block goes out NESTED, as the node's own
        // `gantt`: `ComponentPropsMap['object-gantt']` refuses every
        // `GanttConfig` key written flat, so the published `ObjectGanttSchema`
        // no longer declares them flat either. `getGanttConfig` reads the block
        // FIRST and validates it against the spec's `GanttConfigSchema`.
        //
        // It is handed on under the two conditions the renderer's flat branch
        // applied to the flat spelling: only once BOTH date fields are declared (otherwise no block, and the
        // node reaches the renderer's "configuration required" screen, as a
        // partial flat spelling did), and with `titleField` floored at `'name'`
        // (the flat branch's own floor — a display-name default, not a date
        // axis — which the block, requiring `titleField`, cannot leave to it).
        // The one outcome that moves: the flat branch never validated, so a
        // binding carrying a value the spec refuses (a pre-door stored
        // `options.gantt`, say) used to draw and now reaches the renderer's
        // `gantt-invalid-config` refusal screen. Such a row is converted at the
        // store (ADR-0087), never tolerated here.
        const ganttBlock =
          startDateField && endDateField
            ? {
                // The block's DECLARED keys (objectui#6152 round 14). See
                // `GANTT_CONFIG_SPELLING` for what the raw spreads this replaced
                // let through. The `options.gantt` bag that sat under the block
                // per key is retired (#25923).
                ...pickFlatMapConfig(schema.gantt || {}, GANTT_CONFIG_SPELLING),
                startDateField,
                endDateField,
                titleField: schema.gantt?.titleField || 'name',
              }
            : undefined;
        return {
          type: 'object-gantt',
          ...routedByHost,
          // objectui#10037 — the EFFECTIVE filter, not the authored one: the
          // chart queries for itself, so this key is the only way the
          // toolbar's Filter control and the `UserFilters` chips reach it.
          // See `selfQueryFilter` above.
          filter: selfQueryFilter,
          // objectui#10250 — the toolbar Search term, by the same door and for
          // the same reason; `searchableFields` rides with it exactly as it
          // rides with this component's own `$search`. Absent keys, not
          // present-and-empty, when there is no term. See `ganttSearchTerm`.
          ...(ganttSearchTerm
            ? {
                search: ganttSearchTerm,
                ...(searchFieldsSent && searchFieldsSent.length > 0
                  ? { searchableFields: searchFieldsSent }
                  : {}),
              }
            : {}),
          // objectui#7334 — the view-level `navigation` the author wrote.
          //
          // `ObjectGantt` owns a record drawer of its own and resolves
          // `const navConfig = schema.navigation ?? { mode: 'drawer' }`, then
          // classifies the overlay mode (`drawer`, the one the spec keeps since
          // objectstack#26677) to decide whether to suppress the host's
          // `onRowClick`. Nothing put `navigation` on the node it receives, so
          // that `??` was the ONLY branch ever taken: a view authoring
          // `navigation: { mode: 'page' }` got a drawer, with no diagnostic.
          // The component knows every mode and was only ever handed the
          // default.
          //
          // ⭐ ON THE BRANCH, NOT ON `baseProps`, and that is a measurement
          // rather than a preference. SEVEN other child views read
          // `schema.navigation` for themselves, each at its own
          // `useNavigationOverlay` call — `ObjectGrid`, `ObjectGallery`,
          // `ObjectKanban`, `ObjectCalendar`, `ObjectMap`, `ObjectTimeline`,
          // `ObjectTree` (⛔ cited by symbol, not by line: objectui#8875). And
          // every one of them ALSO receives `onRowClick:
          // navigation.handleClick` from `baseProps`, which
          // `useNavigationOverlay` gives FULL priority over any `navigation` it
          // is handed. So putting the key on `baseProps` would deliver it to
          // seven views in two broken ways at once:
          //
          //   - six of them (grid, gallery, kanban, map, timeline, tree) pass
          //     `onRowClick` UNCONDITIONALLY, so the authored config would
          //     arrive and then be outranked — declared, delivered, and STILL
          //     not enforced, which is this card's own defect relocated;
          //   - calendar, when this was written, suppressed the host handler in
          //     drawer mode as gantt did, so it would have CHANGED BEHAVIOUR: fed
          //     an authored `page` it would stop suppressing and defer to
          //     ListView's overlay instead.
          //
          // That is two sources of truth for one question. `gantt` is the only
          // branch where forwarding settles the question rather than splitting
          // it: the router reaches it only when this list's host routes clicks
          // (`routedByHost`, objectstack#27057), and that host then decides how
          // the record opens (the console's object page reads the view's
          // `navigation` for it), so without one the schema path is the only
          // live carrier and `onRowClick` is not there to outrank anything.
          // Its wrapper forwards no other host prop (objectui#7210 /
          // objectui#7222).
          //
          // Conditional, not `navigation: schema.navigation` — an ABSENT key,
          // not present-and-undefined, the same distinction the two non-axis
          // keys below are omitted for. It is what keeps the `?? { mode:
          // 'drawer' }` fallback reachable for a view that authored nothing.
          //
          // ⛔ This is route A only. Forwarding host PROPS to the chart is
          // objectui#7210 half 2's scope and collides with objectui#7333.
          ...(schema.navigation ? { navigation: schema.navigation } : {}),
          // ViewData pass-through: a view authored with a `data` provider
          // block (`object` / `value`) must reach ObjectGantt, whose
          // getDataConfig prefers schema.data over the objectName fallback.
          ...(schema.data ? { data: schema.data } : {}),
          ...(ganttBlock ? { gantt: ganttBlock } : {}),
        };
      }
      case 'map': {
        // Whitelisted flatten (objectui#5177) — see `FLAT_MAP_CONFIG_SPELLING`,
        // which also carries `style` out as `mapStyle` (objectui#9950).
        // A raw spread of the block forwarded every key the author wrote,
        // including `style`, which `ObjectMap`'s `FlatMapConfigKeys` declares
        // OUT of this flat form. The block is the one source — see
        // `resolveListMapConfig` (the `options.map` bag retired in #25923).
        //
        // Emitted in the FLAT form, deliberately, exactly as before: a nested
        // `map` key would win OUTRIGHT at `getMapConfig` (objectui#5018) and
        // would trip `warnOnShadowedFlatMapKeys`. That precedence rule is
        // written around the flatten product — "neither flattener emits a `map`
        // key at all" — and this branch keeps that true.
        //
        // No camera is synthesized here: `pickFlatMapConfig` copies only keys
        // the author actually wrote, so an undeclared `zoom`/`center` stays
        // absent and `ObjectMap` still fits the camera to the queried records
        // (objectui#5000, objectui#4941).
        //
        // ⛔ NO `locationField: … || 'location'` FLOOR (objectui#8169 — ruled
        // 2026-09-07 「同意」, option B; the same correction `5f4514f7b` made
        // to the gantt date axes and objectui#7029 to the calendar). It stood
        // here as a duplicate of `getMapConfig`'s own default branch, and its
        // real effect was to SHADOW half of it: the floor forced the flat
        // branch, which returned that one key and no `latitudeField` /
        // `longitudeField`, so an undeclared view invented ONE name where the
        // component would have invented three. Both faces moved in one change:
        // the component's guesses are gone too, and an unbound map now renders
        // its "Map configuration required" refusal instead of an empty one.
        // ⇒ deleting this floor no longer widens anything — it is what makes
        // the refusal reachable from a list view at all.
        const mapConfig = resolveListMapConfig(schema);
        return {
          type: 'object-map',
          ...baseProps,
          ...mapConfig,
        };
      }
      case 'tree': {
        // Self-referencing tree-grid. Config lives under view.tree.* (the
        // `options.tree` bag retired in #25923). parentField auto-detects
        // from the object's tree/self-reference field when omitted.
        const treeCfg = schema.tree || {};
        return {
          type: 'object-tree',
          ...baseProps,
          // objectui#10250 — the EFFECTIVE filter: `ObjectTree`'s object
          // provider runs its own `find` from this key before it looks at the
          // `data` handed down, so the toolbar Filter and the chips reach the
          // tree only here. See `selfQueryFilter` above.
          filter: selfQueryFilter,
          // The spec's tree block is these four keys, each read by name.
          // objectui#6152 round 14 retired the undeclared `titleField` label
          // rung (the spec refuses it by name, objectui#8841) and the raw
          // `...treeCfg` spread after them, which forwarded every other key a
          // stored block carried and let a block key named like a node key
          // override the node's own value.
          parentField: treeCfg.parentField,
          labelField: treeCfg.labelField || 'name',
          fields: treeCfg.fields || effectiveFields,
          defaultExpandedDepth: treeCfg.defaultExpandedDepth,
        };
      }
      case 'timesheet': {
        // objectstack#34382 — the editable row × weekday grid. It runs its own
        // week query from `filter` (the effective filter, so the toolbar
        // Filter and the chips reach it — see `selfQueryFilter` above) and
        // reads the spec's `timesheet` block by name; `ObjectTimesheet`'s
        // `resolveTimesheetConfig` judges it and draws the refusal screen
        // when it is incomplete.
        return {
          type: 'object-timesheet',
          ...baseProps,
          filter: selfQueryFilter,
          timesheet: schema.timesheet,
        };
      }
      case 'chart': {
        // A `chart` list view renders a chart of an ADR-0021 `dataset`,
        // delegating to the same object-chart component the dashboard uses.
        // Read through `resolveListChartBinding` — the one source the capability
        // gate in `availableViews` also asks (objectui#7544). The routing and
        // the precedence below are its answers, not a second reading of the
        // block.
        const chartBinding = resolveListChartBinding(schema);
        const chartCfg = chartBinding.config;
        // ADR-0021 (objectstack-ai/objectstack#1890): the single author-facing shape binds to a semantic
        // `dataset` and selects dimensions/measures BY NAME, so the chart runs
        // through the governed queryDataset path (numbers consistent everywhere).
        //
        // ⛔ NO `filter` on this node, deliberately (objectui#10327, ruling
        // 5825582592, letter A): a dataset chart takes its scope from the
        // dataset. The list's filter addresses the LIST OBJECT's fields and a
        // dataset's namespace need not be that object's, so forwarding it here
        // would be the list-object → dataset mapping the ruling refused
        // (option B). The toolbar withholds its filter controls on this view
        // (`datasetChartOnScreen`), and `ListViewSchema` refuses an authored
        // view filter on it.
        if (chartBinding.shape === 'dataset') {
          const dims: string[] = chartBinding.dimensions;
          const vals: string[] = chartBinding.values;
          return {
            type: 'object-chart',
            dataset: chartBinding.dataset,
            dimensions: dims,
            values: vals,
            chartType: chartCfg.chartType || 'bar',
            xAxisKey: dims[0],
            series: vals.map((v: string) => ({ dataKey: v, label: v })),
            className: 'h-[400px] w-full',
          };
        }
        // ⛔ NO LEGACY INLINE AGGREGATE (objectui#6152 round 15). A block that
        // names no `dataset` used to be translated from the pre-ADR-0021 axes
        // (`xAxisField` / `categoryField`, `yAxisFields` / `valueField`,
        // `aggregation`) into an `aggregate`, floored at `'name'` / `'value'`
        // when it declared none. Every door refuses those axes by name, so that
        // render path retired with them, floors included (the remainder of
        // objectui#7547). What is left is the UNBOUND chart — reached only
        // through a `viewType` that forces it, since the gate never offers it:
        // an object-bound node that names no category, which `ObjectChart`
        // refuses on screen (objectui#8168, `chart-missing-category-axis`)
        // instead of aggregating on a name nobody wrote. It still carries the
        // effective filter (objectui#10250), which is all it hands a query.
        // ⛔ Do not restore a floor here: that is the binding nobody wrote.
        return {
          type: 'object-chart',
          objectName: schema.objectName,
          chartType: chartCfg.chartType || 'bar',
          filter: selfQueryFilter,
          className: 'h-[400px] w-full',
        };
      }
    }
  // objectDef is in the deps because the kanban default lane field derives
  // from it (ADR-0085 stageField) and it loads async — without it the board
  // would keep the null-def result forever.
  // `inlineEditOffered` joins the deps for #4647: the permission verdict lands
  // asynchronously (`/me/permissions`) and `objectDef` loads into state, so a
  // grid schema built before either resolved must be rebuilt when they do —
  // otherwise `editable` keeps the pre-verdict answer for the session.
  }, [currentView, schema, childFilter, serverSort, searchFieldsSent, effectiveFields, hasAuthoredColumns, groupingConfig, rowColorConfig, navigation.handleClick, hostRoutesRowClicks, density.mode, galleryCardSize, inlineEditOffered, objectDef, selfQueryFilter, ganttSearchTerm, gridOwnsGroupedFetch, calendarWindowed, handleCalendarVisibleRange, kanbanLanesPaged, kanbanLaneStatisticHosted, compact, cappedWindow, onColumnSummaryPick, columnSummaryPickKey, recordCountLead]);

  // The count the toolbar shows: a record-mode amount's code condition is
  // part of its amount row (objectstack#27188), not a filter of its own, and a
  // row with no value yet is not a filter at all (objectstack#27520).
  const appliedPanelFilters = React.useMemo(() => appliedFilterGroup(currentFilters), [currentFilters]);
  const shownFilterCount = (appliedPanelFilters.conditions ?? []).filter((c) => !isCurrencyCompanion(c, appliedPanelFilters)).length;
  const hasFilters = shownFilterCount > 0;

  /**
   * Every field this view can name, before any per-builder rule narrows it.
   *
   * Was `filterFields` — the whitelist used to be applied inside this memo, so
   * `filterableFields` was the ONLY base set either builder could see, and the
   * sort picker inherited a whitelist authored for filtering (objectui#4243).
   * The two narrowings now sit downstream of it, one per builder.
   */
  const candidateFields = React.useMemo(() => {
    let fields: Array<{ value: string; label: string; type: string; multiple?: boolean; options?: any; referenceTo?: string; displayField?: string; valueDomain?: string }>;

    // Translate select-field option labels through the i18n resolver.
    // fieldDef.options may be an array of { value, label } or a keyed object;
    // we normalize to array form so FilterBuilder's value-pickers show
    // localized option labels (e.g. 网站 instead of "Web").
    const buildOptions = (key: string, raw: any): any[] | undefined => {
      const arr = conditionOptionsOf(raw);
      if (!arr) return undefined;
      return schema.objectName ? translateOptions(schema.objectName, key, arr) : arr;
    };

    if (!objectDef?.fields) {
        // Fallback to the declared columns if objectDef not loaded yet
        fields = (Array.isArray(schema.columns) ? (schema.columns as any[]) : [])
          .flatMap((f: any) => {
           if (typeof f === 'string') return [{ value: f, label: f, type: 'text' }];
           // A column with no resolvable identity cannot be filtered or sorted
           // on — it used to become an option keyed `undefined`. Drop it.
           const fieldName = columnIdentity(f);
           if (!fieldName) return [];
           return [{
              value: fieldName,
              // The label falls back to the identity, not to the raw `name`:
              // after #3104 a legacy `name` mirrors the identity anyway, and
              // reading it here would resurrect the second spelling.
              label: tFieldLabel(fieldName, f.label || fieldName),
              type: f.type || 'text',
              // objectui#7531 (ruled): a list column declares no relational target; it comes from the object definition once loaded.
              // objectui#10547 (same ruling): nor select options — `ListColumnSchema` refuses `options` with `unrecognized_keys`; they come from the object definition once loaded.
           }];
        });
    } else {
        // The definition's fields, read by the one shared mapping
        // (`conditionCandidatesOf`, above), so every host of these controls
        // offers the same list.
        fields = conditionCandidatesOf(objectDef.fields, tFieldLabel, buildOptions, displayLocale);
    }

    return fields;
  }, [objectDef, schema.columns, schema.objectName, tFieldLabel, translateOptions, displayLocale]);

  /**
   * The FILTER builder's candidates, in the order its field list draws them.
   *
   * Membership: every field the user may read, minus the fields the object
   * marks `hidden: true` and those the server cannot filter by, a formula
   * (objectstack#43834: named here, never offered) — the list `@objectstack/spec` prescribes for the
   * Filter panel. There is no per-view whitelist: the spec retired the list
   * view's `filterableFields` in 18.0 (objectstack#24640, maintainer ruling C)
   * and no key replaces it, so objectui#13118 removed the branch that read it
   * here. A stored view that still carries the key gets this same list; the
   * spec's own conversion drops the key from stored and authored views. A
   * curated end-user filter bar is a different control, `userFilters`.
   *
   * objectui#11810 — the object definition is served with the injected system
   * columns FIRST, and this list used to be that map verbatim: the builder's
   * field list led with Organization, Created By, Owner …, and "Add filter"
   * (which seeds a row on the list's first entry) started every condition on
   * the HIDDEN `organization_id`. Now:
   *
   *   - a field the definition marks `hidden: true` (`organization_id`,
   *     `owning_company_id`, the `__search` companion) is not offered —
   *     unless a condition the panel already holds filters on it, which would
   *     otherwise draw a BLANK field trigger (a filter restored from the
   *     per-user cache, saved back when "Add filter" still defaulted to
   *     Organization);
   *   - the order is this view's columns, in the order the grid shows them
   *     (`effectiveFields`), then every other business field, then the system
   *     fields (the shared `isSystemManagedField`, which reads the spec's
   *     `system` flag), then a hidden field kept by the rule above; within a
   *     tier the definition's own order holds.
   *
   * So "Add filter" starts on the view's first visible column — no default is
   * chosen here or in the builder beyond "the first entry of this list".
   *
   * objectui#11925 — field-level read security, asked with the SAME call the
   * columns use (`perms.checkField(objectName, field, 'read')`, behind the same
   * `isLoaded` gate as `effectiveFields`): a field the user may not read is
   * never offered, whatever else would keep it — not a held condition.
   * Before this the list was built from the
   * object definition and the declared columns with no read check, so a field
   * the grid had dropped could still be picked here, and the two field lists
   * drifted. Both candidate sources pass through this one gate, the
   * definition's fields and the declared-columns fallback alike. An
   * unanswered policy filters nothing, exactly as the column gate defers.
   * The predicate is `canReadField`, which the Sort picker shares
   * (objectui#11943).
   */
  const ownFilterFields = React.useMemo(() => filterConditionFieldsOf(candidateFields, {
    defs: objectDef?.fields,
    perms,
    objectName: schema.objectName,
    held: fieldNamesOf(currentFilters.conditions),
    columnOrder: effectiveFields.map((column) => columnIdentity(column)).filter((name): name is string => !!name),
    draftOnly: draftOnlyFields,
  }), [candidateFields, currentFilters.conditions, effectiveFields, objectDef, schema.objectName, perms, draftOnlyFields]);
  // objectstack#43834: and the fields of related records, last.
  const { sources: relatedSources, loading: relatedLoading, goneLabel: relatedGoneLabel, closedCompared, unread: relatedUnread } = relatedConditions;
  // objectstack#46825: the one answer to which conditions this list says under a neutral name.
  const isConditionClosed = React.useCallback(
    (name: string) => closedCompared.has(name) || isConditionFieldClosed(perms, schema.objectName, objectDef, name, inlineRows),
    [closedCompared, perms, schema.objectName, objectDef, inlineRows],
  );
  const filterFields = React.useMemo(
    () => withClosedConditionFields(
      withRelatedConditionFields(
        ownFilterFields, candidateFields,
        { sources: relatedSources, loading: relatedLoading, goneLabel: relatedGoneLabel },
        (source) => relatedConditionFieldOf(source, displayLocale),
      ),
      {
        rows: currentFilters.conditions ?? [],
        viewFilter: authoredFilter,
        isClosed: isConditionClosed,
        // Not before the definition is read, or could not be.
        isUnread: (name) => !objectDefLoaded || relatedUnread.has(name),
        label: relatedGoneLabel,
        toField: (path, label) => relatedConditionFieldOf({ path, label, def: { type: 'text' } }, displayLocale),
      },
    ),
    [ownFilterFields, candidateFields, relatedSources, relatedLoading, relatedGoneLabel, currentFilters.conditions, authoredFilter, isConditionClosed, objectDefLoaded, relatedUnread, displayLocale],
  );

  // Sort candidates: ALL fields the view can name, minus the ones the sort
  // cannot honestly reach (objectui#4243 — previously ⊂ filter candidates).
  //
  // The base set used to be `filterFields`, so `filterableFields` doubled as
  // the sort whitelist: a field meant to be sortable but not offered as a
  // filter condition could not be expressed, and a view was free to DECLARE a
  // sort on a field this picker then refused to list — the declared sort
  // worked on load, while its rows rendered blank and the user could neither
  // reproduce nor modify it. The whitelist was a FILTER contract (retired since
  // objectui#13118, with the spec's own retirement of the key); sortability is
  // a separate question, answered by the two rules below.
  //

  // This view's sort becomes a server `$orderby` on the FLAT field name, and a
  // relational field stores a foreign-key id — so "sort by Owner" orders the
  // whole collection by `rec_7f3…` while the column shows names. It reads as
  // "sorting is broken", with nothing saying the key is something else. The
  // server cannot sort by the related record's name without a join
  // (objectstack#4256 settled that it won't), so the honest move is to stop
  // offering the illusion: relational fields leave the picker, and the hint
  // below points at the supported alternative (a stored field that
  // denormalizes the name onto this object, written when the source changes).
  //
  // Second rule — THE PLATFORM SAYS which field names it will order by
  // (objectstack#10235 ruling A, consumed here via #5729's landed spelling in
  // `@object-ui/core`). `isPlatformSortableField` is the contract: an entry
  // must EXIST in the served projection and say `sortable: true`. Absence is a
  // refusal — an unknown name, a dotted path, an unprovisioned audit column —
  // never a default of `true`. Withheld silently, so the relational hint below
  // stays strictly about relations, which is what its sentence describes.
  //
  // This picker used to re-derive that verdict from the field's TYPE, reading
  // `UNMATERIALIZED_FIELD_TYPES` (#3950 consolidated the local copy into core).
  // The two agree about `formula` — the platform computes its own projection
  // from the same `@objectstack/spec` storage fact — which is exactly why the
  // drift went unnoticed: they part company on everything the projection
  // encodes as ABSENCE, and on any verdict the runtime doors add later, where
  // a type read answers `sortable` and the platform answers `400 INVALID_SORT`.
  // One judgement, served; not a fourth copy of it drifting apart.
  //
  // NO SIGNAL SERVED (`undefined`) is a different question from "nothing is
  // sortable": a deployment older than objectstack#10235, an inline/mock data
  // source, or `objectDef` not yet loaded. That branch keeps the type read as a
  // compatibility floor — behaviour identical to before this card — and is
  // meant to be deleted when the supported floor passes that release.
  //
  // Exception (both rules): a field the CURRENT sort already uses stays listed
  // — relational ones flagged as ordering by ID — so opening this popover on a
  // view that was authored (or saved before this change) with such a sort
  // neither renders a blank row nor silently drops that sort on the next edit.
  // For a platform-refused field that exception is the only way to REMOVE the
  // offending row, since the sort it names is one the server refuses outright.
  //
  // Field-level read (objectui#11943) is asked before either rule, through
  // `canReadField`, the predicate the Filter panel's list uses. A field the
  // user may not read is not offered: the server answers a sort on it with a
  // 403, and the list blanks to its no-access state. A dropped field does not
  // raise the relational hint either; the hint explains a missing relation the
  // user could otherwise read. One the current sort already names (a stored
  // or URL sort) is told apart from the in-use exception: its level is a line
  // under the neutral name (`closedLevels`, objectstack#46825).
  //
  // A field the object definition marks `hidden: true` (`isDeclaredHidden`,
  // the rule the Filter panel's list follows) is withheld the same way as an
  // unreadable one: not offered, no relational hint, and kept by the in-use
  // exception alone.
  //
  // An entry the exception alone keeps is listed REMOVABLE ONLY
  // (objectui#11943): it carries `disabled`, which `SortBuilder` renders as an
  // unavailable option. Its own row still shows its label and can be changed
  // to another field or removed, but no row's dropdown offers it as a choice
  // and "Add sort" never seeds it. That holds for each reason the exception
  // keeps a field: hidden, relational, or refused by the platform
  // (or by the type read when no projection is served). A field the two rules
  // list anyway carries no flag, whether or not the sort names it.
  //
  // Both legs below — the list this picker renders, and the sort it emits for
  // a host to persist — read `platformSortability`, the ONE read of the served
  // projection declared beside `objectDef` (the same read `serverSort` filters
  // the request by).

  // A level on a field the reader may not use leaves these lists: the chip and
  // the panels say it under the neutral name (`closedLevels`, objectstack#46825).
  // Only the reader's own view, or a level the view does not store, lets it go.
  const ownView = !!viewDefaults && 'filters' in viewDefaults;
  const { sortFields, sortHasRelationalField, sortPicksRelationalField } = React.useMemo(() => {
    const closed = closedLevelFields(currentSort.map((item) => item.field), {
      isClosed: isConditionClosed,
      isUnread: () => !objectDefLoaded,
      isLocked: (name) => !ownView && declaredSort.some((item) => item.field === name),
      label: relatedGoneLabel,
    });
    const { fields, excluded, picked } = sortConditionFieldsOf(candidateFields.filter((f) => !closedLevelOf(f.value, closed)), {
      defs: objectDef?.fields,
      perms,
      objectName: schema.objectName,
      inUse: new Set(currentSort.map((item) => item.field).filter(Boolean)),
      platformSortability,
      draftOnly: draftOnlyFields,
      byIdSuffix: t('list.sortByIdSuffix'),
    });
    return { sortFields: [...fields, ...closed], sortHasRelationalField: excluded, sortPicksRelationalField: picked };
  }, [candidateFields, currentSort, declaredSort, ownView, isConditionClosed, relatedGoneLabel, objectDefLoaded, t, platformSortability, perms, schema.objectName, objectDef, draftOnlyFields]);

  /**
   * [#6455] THE persist boundary: what this picker LISTS is not what it
   * PERSISTS.
   *
   * The exception just above deliberately keeps a platform-refused field
   * listed while the CURRENT sort names it — it is the only way a user can
   * REMOVE a sort the server refuses outright. But the picker used to render
   * and emit from the SAME array, so any OTHER edit in the popover — adding a
   * second key, flipping a direction — re-emitted the refused entry, and the
   * host's `onSortChange` stored it (then through `persistViewPatch({ sort })`,
   * the toolbar's view write, retired in objectui#12504; today on the user's
   * own list state): a personalization write storing a column the platform
   * answers `400 INVALID_SORT` for, written by a user who never touched that
   * row.
   *
   * So the two legs part company HERE, at the one boundary every emit crosses,
   * exactly as #5729 parted them at the grid seam (`ObjectGrid`'s
   * `manualSort` / `manualOnSortChange` pair). The refused entry stays in
   * `currentSort`, listed and removable, while no write ever carries it.
   * Removing it persists the removal; a sort with nothing refused in it is
   * emitted unchanged.
   *
   * Nor does any REQUEST carry it (objectstack#30024): the fetch, the export
   * and the child views read `serverSort`, which drops it through the same platform verdict,
   * `filterPlatformSortableSort`. This boundary used to leave it in "the
   * order this list asks the server for", and the server answers such a sort
   * `400 INVALID_SORT`, so a stored view naming one failed its first fetch.
   *
   * Every `onSortChange` in this component goes through here rather than each
   * call site filtering for itself: a builder edit, a header click and a
   * "reset to default" are three doors onto ONE stored `sort`, and a filter
   * spelled three times is a filter one new door can be added without.
   *
   * Only under a served projection: with no signal there is no verdict to
   * filter by, and the pre-objectstack#10235 behaviour stands unchanged.
   *
   * objectstack#34901 — an entry on a field a disabled package withholds is
   * KEPT. The projection has no entry for it only while the package is off,
   * which is no verdict on the sort: dropping it here would lose it from the
   * user's stored sort for good. No request carries it (`serverSort`), and it
   * orders the rows again once the package is enabled.
   *
   * objectstack#46825 — nor is a missing entry a verdict for a field closed to
   * this reader, or missing from the definition they are served: the
   * projection is the reader's own, and the level is one the view stores (no
   * control offers it), so a save keeps it.
   */
  const emitSortChange = React.useCallback((next: SortItem[]) => {
    if (!onSortChange) return;
    onSortChange(
      platformSortability
        ? next.filter((item) => refersToWithheldField(item?.field, withheldFields)
            || isFieldClosedToReader(perms, schema.objectName, item?.field)
            || isMissingFromServedDefinition(perms, schema.objectName, objectDef, item?.field ?? '', inlineRows)
            || isPlatformSortableField(platformSortability, item?.field))
        : next,
    );
  }, [onSortChange, platformSortability, withheldFields, perms, schema.objectName, objectDef, inlineRows]);

  /**
   * A column-header sort from the child grid (#3106).
   *
   * It lands in `currentSort` — the same state the toolbar's sort builder
   * writes — so it becomes a server `$orderby` over the whole collection and
   * the two controls can never disagree about what the list is sorted by. The
   * table hands back `{field, order}`; `SortItem` carries an `id` for the
   * builder's React keys, so one is minted here exactly as `parseSortConfig`
   * does when reading a view's declared sort.
   *
   * The page goes back to 1: a new order makes "page 5" a different set of
   * rows, and staying there would show a slice of an ordering the user has not
   * seen the start of. `onSortChange` fires so a host persists this the same
   * way it persists a builder edit — a header sort is not a lesser sort.
   *
   * objectstack#35876 — the header menu hands back the ONE column the reader
   * picked. With no sort or a single level, that column replaces the sort.
   * With two levels or more it becomes the first level and every other level
   * keeps its place after it; a column already in the sort moves up and takes
   * the picked direction. No level is dropped.
   *
   * objectstack#46825 — nor is a single level on a field the reader may not
   * use: they were not told what the pick would replace.
   */
  const handleHeaderSort = React.useCallback((next: Array<{ field: string; order: 'asc' | 'desc' }>) => {
    const picked: SortItem[] = next.map((s) => ({
      id: crypto.randomUUID(),
      field: s.field,
      order: s.order,
    }));
    const lone = currentSort.length === 1 && picked.length === 1 && isConditionClosed(currentSort[0].field);
    const items: SortItem[] = lone ? [picked[0], currentSort[0]] : withHeaderSortPick(currentSort, picked);
    setCurrentSort(items);
    setServerPage(1);
    emitSortChange(items);
  }, [emitSortChange, currentSort, isConditionClosed]);

  /**
   * "Reset to the view's default sort" (objectui#4243) — the way back the
   * header click above does not leave.
   *
   * It restores the declared array WHOLE: multi-level, in declared order.
   * Clearing the sort would not put the view back, and rebuilding it by hand
   * is what the card reports as impossible. Deliberately the SIBLING of
   * `handleHeaderSort`, not a special case of it — same `currentSort`, same
   * page reset (a different order makes "page 5" a different set of rows), and
   * the same `onSortChange` notification, so a host persists a reset exactly
   * as it persists a header click or a builder edit.
   *
   * The header menu's own semantics are untouched by this (see
   * `handleHeaderSort`). The ruling adds a way back; it does not change it.
   *
   * objectstack#28948 — under `onRestoreViewDefaults` the host is told it was
   * a reset instead, and clears the user's stored sort rather than storing the
   * view's as their choice. `declaredSort` is the view's own there.
   */
  const handleResetSort = React.useCallback(() => {
    const restored = parseSortConfig(viewDefaults ? viewDefaults.sort : schema.sort);
    setCurrentSort(restored);
    setServerPage(1);
    if (onRestoreViewDefaults) onRestoreViewDefaults(['sort']);
    else emitSortChange(restored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewDefaultSortKey, emitSortChange, onRestoreViewDefaults]);

  // Export handler
  // `columnLabel` names a column as the list draws it. `menuCloses`: the menu
  // that runs the export closes with the pick, so a failure drawn in it alone
  // would not be seen.
  const handleExport = React.useCallback((
    format: 'csv' | 'xlsx' | 'json' | 'pdf',
    columnLabel: (name: string) => string,
    menuCloses: boolean,
  ) => {
    // Object-level export permission gate. Default-allow.
    if (!exportPermitted) return;
    const exportConfig = resolvedExportOptions;
    const maxRecords = exportConfig?.maxRecords || 0;
    const includeHeaders = exportConfig?.includeHeaders !== false;
    // Download filename: `<配置前缀|对象中文标签|API名>-<视图名>-<日期时间>.<ext>`,
    // e.g. `合同-进行中-20260714-153045.xlsx`. The translated object label
    // (client i18n override → server-translated objectDef.label) beats the raw
    // API name; a configured exportOptions.fileNamePrefix beats both (and
    // suppresses the view label).
    const translatedLabel = objectDef?.label && objectDef?.name && typeof resolveObjectLabel === 'function'
      ? resolveObjectLabel(objectDef)
      : objectDef?.label;
    const fileNameFor = (ext: string) => buildExportFileName(ext, {
      prefix: exportConfig?.fileNamePrefix,
      label: translatedLabel,
      objectName: schema.objectName,
      /**
       * The view's own label, resolved against the display locale — `label` is
       * `string | I18nLabel` (the spec's INLINE locale map) and `viewLabel` is
       * `string`, so the map has to be resolved before it gets here. Same
       * resolver, same argument order as `ObjectGrid`'s twin site.
       *
       * ⛔ NO legacy `title` arm. This read used to be
       * `schema.label || (schema as any).title`, and objectui#8653 item 1
       * retired the second operand — the objectui#7129 route, as taken for
       * `DashboardComponentSchema.title` at `5d0876c5c` — on two
       * measurements:
       *
       *   - `@objectstack/spec/ui`'s `ListViewSchema` REFUSES `title` BY NAME
       *     (`unrecognized_keys: ['title']`) while `ObjectGridPropsSchema`
       *     ACCEPTS it. `packages/types` mirrors the spec rather than ruling
       *     over it, so declaring `title` on `ListViewSchema` would make this
       *     repo accept what the platform save gate rejects. That asymmetry is
       *     also why objectui#6639 could take the DECLARE branch one package
       *     over and this site could not.
       *   - a parse-based census of `apps/ examples/ content/ packages/` found
       *     ZERO `list-view` nodes authoring `title`, so no author loses a
       *     filename to the retirement. Over that same corpus the instrument
       *     reports THREE `object-grid` nodes carrying the key: TWO AUTHORED,
       *     both in `content/docs/api/schema-reference.md`, plus one that is
       *     not authored at all — `plugin-view`'s `ObjectView` composes
       *     `title: schema.table?.title` onto a grid node it builds, so that
       *     third hit is a producer writing the key, not an author declaring
       *     it. Say "authored" or the two numbers disagree.
       *
       * ⭐ The `as any` was also laundering a defect of its own: `X || any`
       * collapses the whole expression to `any`, so a locale-map `label`
       * reached `sanitizeFileNameBase` UNRESOLVED and exported as
       * `[object Object]`. Both halves are pinned in
       * `__tests__/listViewNonAuthorKeys-8653.test.tsx` §3, which reads the
       * download anchor rather than re-implementing the filename.
       */
      viewLabel: resolveInlineI18nLabel(schema.label, displayLocale),
    });

    // Surface a failure instead of swallowing it (e.g. permission denied or a
    // server error): the toolbar shows the message. A refusal says the
    // Console's sentence, never the server's text, and names the related
    // column it is about when there is one.
    const sayExportFailure = (text: string) => {
      setExportError(text);
      if (menuCloses) toast.error(text, { duration: EXPORT_NOTICE_MS });
    };
    const labelsOf = (names: readonly string[]) => names.map(columnLabel).join(t('validation.formInvalidJoiner'));
    const showExportFailure = (err: unknown) => {
      console.error('ListView export failed:', err);
      const refused = relatedColumnRefused(err);
      sayExportFailure(refused ? columnsLeftOutText(refused, false, t, labelsOf)
        : isPermissionError(err) ? t('view.exportNotPermitted')
          : exportTooLarge(err) ? t('view.exportTooLarge')
          : err instanceof Error ? err.message : String(err));
    };

    // objectstack#45725 — said once the file is there, on a toast as the
    // columns left out are: the menu that ran the export has closed by now.
    // `known` is the total that came with the rows of the file.
    const sayFewerRecords = async (held: number, query: Record<string, unknown>, known?: number | null) => {
      const count = async () => (known != null ? { total: known } : dataSource!.find(schema.objectName!, { ...query, $top: 0 }));
      const text = await exportedFewerText(held, count, t, displayLocale);
      if (text) toast.warning(text, { duration: EXPORT_NOTICE_MS });
    };

    // Server-streamed path: csv / xlsx / json via dataSource.exportDownload.
    // XLSX is server-only; type-aware value formatting, field resolution and
    // permission enforcement all happen server-side. Mirrors the active view's
    // filter + SEARCH + sort so the exported file matches what the user sees.
    //
    // The search half was missing, and this comment asserted the match anyway:
    // exporting during a search downloaded the unsearched superset. The client
    // fallback below was always right (it serializes `data`, already searched);
    // only this path was wrong, and it is the one that handles xlsx.
    const serverEligible = (format === 'csv' || format === 'xlsx' || format === 'json')
      && typeof dataSource?.exportDownload === 'function'
      && !!schema.objectName
      && exportConfig?.streaming !== false;
    if (serverEligible) {
      // A draft-only column (objectstack#34807) is drawn empty, never asked for.
      const { fields, leftOut } = columnExportFields(
        effectiveFields.filter((f) => !refersToDraftOnlyField(columnIdentity(f), queryDropFields)),
        objectDef?.fields, relatedColumn, affordancePerms,
      );
      const nothingToExport = fields.length === 0 && columnsLeftOutText(leftOut, false, t, labelsOf);
      if (nothingToExport) {
        sayExportFailure(nothingToExport);
        return;
      }

      // The rows on screen were asked for with `serverSort`, so the file is too:
      // a refused entry would fail the export the way it failed the list.
      const sort = serverSort.length > 0
        ? serverSort
            .filter(item => item.field)
            .map(item => ({ field: item.field, direction: item.order as 'asc' | 'desc' }))
        : undefined;

      setExportError(null);
      setExportBusy(true);
      void (async () => {
        try {
          // The same three filter sources as the data fetch, from the same
          // function — built INSIDE this `try` (objectui#10789). The lowering
          // refuses a malformed filter with a `FilterOperatorError`, and built
          // before it, the refusal threw out of the Export click uncaught: no
          // file, no message. Here it lands in the catch below, which names it
          // in the toolbar the way the data fetch's own `try` names it in the
          // load-error panel — and nothing is exported unfiltered.
          const finalFilter = buildEffectiveFilter(authoredFilter, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, queryDropFields, multiValuedFields, relatedScope);
          const blob = await dataSource!.exportDownload!(schema.objectName!, {
            format: format as 'csv' | 'xlsx' | 'json',
            fields: fields.length ? fields : undefined,
            filter: finalFilter,
            // The other half of what the list is showing. Without it an export
            // taken during a search returned the UNSEARCHED superset — more rows
            // than the screen, in a file that looks authoritative. Needs a server
            // with objectstack#4230; older ones ignore it and behave as before.
            ...(searchTerm ? {
              search: searchTerm,
              ...(searchFieldsSent && searchFieldsSent.length > 0
                ? { searchFields: searchFieldsSent }
                : {}),
            } : {}),
            sort,
            includeHeaders,
            limit: maxRecords > 0 ? maxRecords : undefined,
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fileNameFor(format);
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          setShowExport(false);
          // On a toast: the menu that ran the export has closed by now.
          const notice = columnsLeftOutText(leftOut, true, t, labelsOf);
          if (notice) toast.warning(notice, { duration: EXPORT_NOTICE_MS });
          void sayFewerRecords(exportRowLimit(maxRecords), {
            ...(finalFilter !== undefined ? { $filter: finalFilter } : {}),
            ...(searchTerm ? {
              $search: searchTerm,
              ...(searchFieldsSent && searchFieldsSent.length > 0 ? { $searchFields: searchFieldsSent } : {}),
            } : {}),
          });
        } catch (err) {
          showExportFailure(err);
        } finally {
          setExportBusy(false);
        }
      })();
      return;
    }

    // Client-side fallback (csv / json only).
    const writeClientFile = (rows: ReadonlyArray<Record<string, unknown>>, total: number | null | undefined) => {
      const exportData = maxRecords > 0 ? rows.slice(0, maxRecords) : rows;

      if (format === 'csv') {
        const fields = effectiveFields.map((f: any) => columnIdentity(f)).filter(Boolean) as string[];
        const lines: string[] = [];
        if (includeHeaders) {
          lines.push(fields.join(','));
        }
        exportData.forEach(record => {
          lines.push(fields.map((f: string) => {
            const val = record[f];
            // Type-safe serialization: handle arrays, objects, null/undefined
            let str: string;
            if (val == null) {
              str = '';
            } else if (Array.isArray(val)) {
              str = val.map(v =>
                (v != null && typeof v === 'object') ? JSON.stringify(v) : String(v ?? ''),
              ).join('; ');
            } else if (typeof val === 'object') {
              str = JSON.stringify(val);
            } else {
              str = String(val);
            }
            // Escape CSV special characters
            const needsQuoting = str.includes(',') || str.includes('"')
              || str.includes('\n') || str.includes('\r');
            return needsQuoting ? `"${str.replace(/"/g, '""')}"` : str;
          }).join(','));
        });
        const blob = csvBlob(lines.join('\n'));
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileNameFor('csv');
        a.click();
        URL.revokeObjectURL(url);
      } else if (format === 'json') {
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileNameFor('json');
        a.click();
        URL.revokeObjectURL(url);
      }
      setShowExport(false);
      // Only the rows the list has loaded are in this file.
      if (dataSource && schema.objectName && lastFindParams) {
        const { $filter, $search, $searchFields } = lastFindParams;
        void sayFewerRecords(exportData.length, {
          ...($filter !== undefined ? { $filter } : {}),
          ...($search !== undefined ? { $search } : {}),
          ...($searchFields !== undefined ? { $searchFields } : {}),
        }, total);
      }
    };
    // objectstack#42687 — a grouped grid asks for its own rows and this list
    // holds none, so the window the file is written from is read here, with
    // the query the list would have sent for it.
    if (!gridOwnsGroupedFetch || !dataSource || !schema.objectName || !lastFindParams) {
      writeClientFile(data, fetchedTotal);
      return;
    }
    const objectName = schema.objectName;
    setExportError(null);
    setExportBusy(true);
    void (async () => {
      try {
        const window = await dataSource.find(objectName, lastFindParams);
        writeClientFile(readListRows(window), window?.total);
      } catch (err) {
        showExportFailure(err);
      } finally {
        setExportBusy(false);
      }
    })();
    // `searchTerm` / `searchableFields` belong here: the export now narrows by
    // the active search, so a stale closure would export the wrong row set.
  }, [data, fetchedTotal, gridOwnsGroupedFetch, lastFindParams, effectiveFields, resolvedExportOptions, schema.objectName, authoredFilter, searchFieldsSent, exportPermitted, dataSource, appliedFilters, appliedUserFilterConditions, appliedQueueSittingConditions, serverSort, searchTerm, objectDef, resolveObjectLabel, t, displayLocale, queryDropFields, affordancePerms, relatedColumn, relatedScope]);

  // All available fields for hide/show (with i18n)
  //
  // objectui#11984 — this one list is what the hide-fields popover, the Group
  // editor and the Row color select offer, in the toolbar and in the compact
  // toolbar's View settings popover alike, so the field read is asked here,
  // once, through `canReadField`: a column the caller may not read is offered
  // by none of them. Until the permission answer loads, nothing is withheld,
  // as the column gate defers. A grouping level that already names a withheld
  // field still shows: `GroupingEditor` mounts a value its options do not
  // carry as its own entry, labelled with the field name, so the level can be
  // removed, and no other level or "Add group field" offers it.
  //
  // objectstack#30077 — the label, in order: the translation of the field,
  // then the column's own `label`, then the object definition's field label,
  // then the field name. A column with no label of its own (a bare `{ field }`
  // or name, and every column a reader added) is listed under the label the
  // definition declares, the source the grid's header falls back to, rather
  // than under its machine name.
  //
  // objectstack#32631 — a field the object declares virtual (a `formula`)
  // carries `groupable: false`: the server refuses it as a group key, so
  // neither Group editor offers it (`groupFieldOptions`). Hide fields and Row
  // color still list it.
  const allFields = React.useMemo((): ViewSettingsField[] => {
    const definitionLabel = (name: string): string | undefined => {
      const label = objectDef?.fields?.[name]?.label;
      return typeof label === 'string' && label ? label : undefined;
    };
    // objectstack#36204 — and the declared type, which the Group editors
    // offer a field by (`groupFieldOptions`).
    const groupability = (name: string): Pick<ViewSettingsField, 'groupable' | 'type' | 'multiple'> => {
      const def = objectDef?.fields?.[name] as (SearchFieldMeta & { type?: unknown; multiple?: unknown }) | undefined;
      return {
        ...(isVirtualSearchField(def) ? { groupable: false } : {}),
        ...(typeof def?.type === 'string' ? { type: def.type } : {}),
        ...(def?.multiple === true ? { multiple: true } : {}),
      };
    };
    return (Array.isArray(schema.columns) ? (schema.columns as any[]) : []).flatMap((f: any): ViewSettingsField[] => {
      const related = relatedColumn(f);
      if (related) {
        if (!related.readable) return [];
        const own = f && typeof f === 'object' ? resolveInlineI18nLabel(f.label, displayLocale) : undefined;
        return [{ name: columnIdentity(f)!, label: related.header(own), groupable: false, colorable: false }];
      }
      if (typeof f === 'string') {
        if (!canReadField(perms, schema.objectName, f)) return [];
        return [{ name: f, label: tFieldLabel(f, definitionLabel(f) || f), ...groupability(f) }];
      }
      // `name` here is this popover's OWN key (it drives `hiddenFields`), which
      // is why it keeps that shape — but the value is the column identity, so
      // hiding a column and projecting it now agree (#3104).
      const name = columnIdentity(f);
      // No resolvable identity → nothing to hide or show; it used to render a
      // checkbox keyed `undefined` that could never match a column.
      if (!name || !canReadField(perms, schema.objectName, name)) return [];
      return [{ name, label: tFieldLabel(name, f.label || definitionLabel(name) || name), ...groupability(name) }];
    });
  }, [schema.columns, tFieldLabel, perms, schema.objectName, objectDef, relatedColumn, displayLocale]);
  const exportAs = (format: string, menuCloses = false) => handleExport(
    format as 'csv' | 'xlsx' | 'json' | 'pdf',
    (name) => allFields.find((field) => field.name === name)?.label ?? name,
    menuCloses,
  );

  // The order the reader's grid columns are drawn in (the column state the
  // header drag keeps), handed to the View settings menu's Fields level and,
  // objectstack#36204, to both Group editors, which list and pick fields in
  // the column order. Another visualization has no column order of its own.
  const gridColumnOrder = currentView === 'grid'
    ? (schema.columnState as { order?: string[]; widths?: Record<string, number> } | undefined)?.order
    : undefined;

  // objectstack#36204 — what both Group editors offer: the fields of a type a
  // list can be grouped by (`isGroupableField`: single select, radio, tick,
  // person, linked record; one value each), the view's columns first in the
  // reader's column order, then the object's other fields of those types
  // that the caller may read and the definition does not hide: business
  // fields, then system ones such as the owner (not the created-by and
  // updated-by provenance), as the Filter panel orders them, each in the
  // definition's order. Until the definition's read answers nothing is
  // offered and "Add group field" waits, disabled (`groupOptionsLoading`), so
  // it never says "nothing to group by" before the types are known. A host
  // with no definition to read (no `getObjectSchema`, or the read failed)
  // knows no type: every column is offered then, as before. Plain per-render
  // values, not memos (AGENTS.md #10).
  const groupOptionsLoading = !objectDefLoaded;
  const definedFields = objectDef?.fields as
    | Record<string, { type?: unknown; multiple?: unknown; label?: unknown; hidden?: unknown; system?: unknown } | undefined>
    | undefined;
  const groupOptions: Array<{ value: string; label: string }> = groupOptionsLoading
    ? []
    : !definedFields
      ? groupFieldOptions(allFields, gridColumnOrder, false)
      : (() => {
          const extra = Object.entries(definedFields).flatMap(([name, def]) => {
            if (!def || allFields.some((f) => f.name === name)) return [];
            // Record provenance (created by, updated by) is offered only as a
            // column the view shows: on every object, it would otherwise
            // leave no object without a field to group by.
            if (def.hidden === true || AUDIT_FIELD_NAMES.has(name)) return [];
            if (!canReadField(perms, schema.objectName, name)) return [];
            if (isVirtualSearchField(def as SearchFieldMeta)) return [];
            if (!isGroupableField({ type: typeof def.type === 'string' ? def.type : undefined, multiple: def.multiple === true })) return [];
            const label = typeof def.label === 'string' && def.label ? def.label : name;
            return [{ value: name, label: tFieldLabel(name, label), system: isSystemManagedField(name, def as { system?: boolean }) }];
          });
          // The Filter panel's tiers: business fields, then the system ones
          // (the owner, created by …), each in the definition's order.
          return [
            ...groupFieldOptions(allFields, gridColumnOrder),
            ...extra.filter((f) => !f.system).map(({ value, label }) => ({ value, label })),
            ...extra.filter((f) => f.system).map(({ value, label }) => ({ value, label })),
          ];
        })();
  // The levels on a field missing from the definition the reader is served, by
  // their neutral name (objectstack#46825). One the permission answer closes is
  // not among the offered levels at all.
  const viewLevels = (viewDefaults && 'grouping' in viewDefaults ? viewDefaults.grouping : initialGroupingConfig)?.fields ?? [];
  const closedGroupLevels = closedLevelFields(offeredGroupingFields.map((level) => level.field), {
    isClosed: isConditionClosed,
    isUnread: () => !objectDefLoaded,
    isLocked: (name) => !ownView && viewLevels.some((level) => level.field === name),
    label: relatedGoneLabel,
  });
  // The label a level shows for a field the editor does not offer (a view
  // grouped by a text or number field keeps showing it, under its label).
  const groupFieldLabel = (field: string): string | undefined => {
    const column = allFields.find((f) => f.name === field);
    if (column?.label) return column.label;
    const label = definedFields?.[field]?.label;
    return typeof label === 'string' && label ? tFieldLabel(field, label) : undefined;
  };

  // objectui#11984 — what the two hide-fields lists (the toolbar popover and
  // the View settings section) are handed of `hiddenFields`. An entry naming a
  // field the caller may not read is WITHHELD from them: not listed, not
  // counted in their badges, not cleared by their "Show all", and put back by
  // every write they make, so the stored list keeps it. Hiding such a column
  // changes nothing for this caller, since the column gate already drops it,
  // and a "Show all" that cleared it would rewrite the view for its other
  // viewers through an entry this caller was never shown. With nothing
  // withheld (full read, or no answer loaded yet) both are exactly
  // `hiddenFields` and `updateHiddenFields`. Plain per-render values, not
  // memos (AGENTS.md #10).
  const withheldHiddenFields = [...hiddenFields].filter((name) =>
    !(relatedColumn(name)?.readable ?? canReadField(perms, schema.objectName, name)));
  const offeredHiddenFields = withheldHiddenFields.length === 0
    ? hiddenFields
    : new Set([...hiddenFields].filter((name) => !withheldHiddenFields.includes(name)));
  const updateOfferedHiddenFields = (next: Set<string>) =>
    updateHiddenFields(withheldHiddenFields.length === 0 ? next : new Set([...next, ...withheldHiddenFields]));

  // objectstack#30077 — the fields a reader may add to their own list, offered
  // by both hide-fields lists after the view's columns when the host wires
  // `onAddedFieldsChange`: every field of the object's definition that is not
  // already a column (`allFields`, which carries the added ones the host
  // appended), that the caller may read (`canReadField`, the predicate every
  // field list asks), and that the definition does not mark `hidden: true`.
  // Business fields first, then the system fields, each in the definition's
  // order, as the Filter panel ranks them. Nothing is offered until the
  // definition has loaded. Plain per-render values, not memos (AGENTS.md #10).
  const addedFieldNames = addedFields ?? [];
  const addableFields: Array<{ name: string; label: string }> = [];
  if (onAddedFieldsChange && objectDef?.fields) {
    const defs = objectDef.fields as Record<string, { label?: string; hidden?: unknown; system?: boolean } | undefined>;
    const listed = new Set(allFields.map((f) => f.name));
    const candidates = Object.entries(defs).filter(([name]) =>
      !listed.has(name) && !isDeclaredHidden(defs, name) && canReadField(perms, schema.objectName, name));
    for (const tier of [false, true]) {
      for (const [name, def] of candidates) {
        if (isSystemManagedField(name, def) !== tier) continue;
        addableFields.push({ name, label: tFieldLabel(name, def?.label || name) });
      }
    }
  }
  // And the fields of the records its lookups point at, which 视图设置 offers
  // under each lookup, less the ones that are columns already. The related
  // objects' definitions are read once the reader opens that level.
  const relatedFieldChoices = useRelatedFieldChoices({
    dataSource,
    objectName: schema.objectName,
    fields: objectDef?.fields as Record<string, unknown> | undefined,
    enabled: relatedFieldsAskedOf !== undefined && relatedFieldsAskedOf === schema.objectName && !!onAddedFieldsChange,
  });
  const offeredRelatedFields: RelatedFieldGroup[] = relatedFieldChoices.map(({ lookup, status, fields }) => ({
    lookup,
    pending: status === 'pending',
    fields: fields
      .filter((f) => !allFields.some((column) => column.name === f.name))
      .map(({ name, ...face }) => ({ value: name, ...face })),
  }));
  // What both hide-fields lists write through. Unticking a column the reader
  // added takes it off their list (`onAddedFieldsChange` without it) rather
  // than hiding it; every other change is a hide or a show, as before.
  const updateListedFields = (next: Set<string>) => {
    const dropped = onAddedFieldsChange
      ? addedFieldNames.filter((name) => next.has(name) && !offeredHiddenFields.has(name))
      : [];
    if (dropped.length === 0) {
      updateOfferedHiddenFields(next);
      return;
    }
    onAddedFieldsChange!(addedFieldNames.filter((name) => !dropped.includes(name)));
    const hidden = new Set([...next].filter((name) => !dropped.includes(name)));
    if (hidden.size !== offeredHiddenFields.size || [...hidden].some((name) => !offeredHiddenFields.has(name))) {
      updateOfferedHiddenFields(hidden);
    }
  };
  // objectstack#35955 — "Hide column" in the grid's column menu is the eye's
  // own choice, made on one column: it goes through the same writer, so the
  // host holds it in the list's draft (Discard brings the column back, Save
  // keeps it hidden), and an added column leaves the reader's added fields as
  // it does there. A key that names no column this list draws is the table's
  // own business and is not reported.
  const hideColumnFromMenu = (field: string) => {
    if (offeredHiddenFields.has(field)) return;
    if (!effectiveFields.some((column: unknown) => columnIdentity(column as any) === field)) return;
    updateListedFields(new Set([...offeredHiddenFields, field]));
  };
  // objectstack#43834 — "Filter by this column" in the same menu: the filter
  // panel on the column's field, where the panel offers that field.
  const filterByColumnFromMenu = (field: string) =>
    (filterPanelOffers(filterFields, field) ? () => setFilterAsked({ field }) : undefined);
  // Ticking an offered field adds it to the reader's list. A stale hidden
  // entry with the same name (a column the view has since dropped) is cleared
  // with it, or the added column would be drawn hidden.
  const addListedField = (name: string) => {
    if (!onAddedFieldsChange || addedFieldNames.includes(name)) return;
    onAddedFieldsChange([...addedFieldNames, name]);
    if (offeredHiddenFields.has(name)) {
      updateOfferedHiddenFields(new Set([...offeredHiddenFields].filter((n) => n !== name)));
    }
  };

  // objectui#11984 — a row-color rule on a field the caller may not read is
  // withheld from both Row color selects the same way: they show "None" with
  // no Clear, and the trigger is not marked active. The rule itself stays in
  // `rowColorConfig`, which only a pick in those selects ever replaces. It
  // colors nothing for this caller: their fetch does not ask for a field they
  // may not read and the server masks it out of their rows, so the rows carry
  // no value to color by.
  // One on a field missing from the definition they are served is withheld too
  // (objectstack#46825).
  const offeredRowColorConfig =
    rowColorConfig && canReadField(perms, schema.objectName, rowColorConfig.field) && !isConditionClosed(rowColorConfig.field)
      ? rowColorConfig : undefined;

  /**
   * objectui#12423 — what the Display control counts on its trigger and what
   * its "Reset to view default" hands back: each setting it offers whose value
   * differs from the VIEW'S OWN. For most settings that is the value this list
   * was handed in `schema`.
   *
   * objectui#12949 — hidden fields and density are the exception wherever a
   * host persists them as the USER'S preference (the console, since
   * objectui#12474): it lays that preference over the view's value in
   * `schema`, so `schema` there is the user's own choice, and a comparison
   * against it reads "nothing to reset" straight after a reload. Such a host
   * hands the view's own value in `viewDefaults`, and these two settings
   * compare against that; the reset clears them through
   * `onRestoreViewDefaults` where the host wires it (objectstack#28948), else
   * writes them through the controls' doors. Without `viewDefaults`, `schema`
   * is the view's own. Plain per-render values, never memo identities
   * (AGENTS.md #10).
   */
  const authoredGalleryCardSize: GalleryCardSize = (schema.gallery?.cardSize as GalleryCardSize | undefined) ?? 'medium';
  // The same resolution `resolvedDensity` applies to `schema.rowHeight`.
  const viewDefaultDensity = viewDefaults
    ? rowHeightToDensityMode(viewDefaults.rowHeight) ?? 'compact'
    : resolvedDensity;
  // objectstack#35955 — the view's own layout and row colour, when the host
  // lays the reader's unsaved choice into `schema` (see `viewDefaults`).
  const viewDefaultViewType = viewDefaults && 'viewType' in viewDefaults ? viewDefaults.viewType : schema.viewType;
  const viewDefaultRowColor = viewDefaults && 'rowColor' in viewDefaults ? viewDefaults.rowColor : schema.rowColor;
  const sortedNames = (names: Iterable<string> | undefined) => JSON.stringify([...(names ?? [])].sort());
  const displayDeviation = {
    layout: viewSwitcherOffered && !!viewDefaultViewType && currentView !== viewDefaultViewType,
    group: toolbarFlags.showGroup
      && JSON.stringify(offeredGroupingFields) !== JSON.stringify(readableLevels(initialGroupingConfig?.fields)),
    color: toolbarFlags.showColor && (rowColorConfig?.field ?? '') !== (viewDefaultRowColor?.field ?? ''),
    hiddenFields: toolbarFlags.showHideFields && sortedNames(hiddenFields) !== sortedNames(viewOwnHiddenFields),
    density: toolbarFlags.showDensity && (currentView === 'gallery'
      ? galleryCardSize !== authoredGalleryCardSize
      : density.mode !== viewDefaultDensity),
  };
  const displayChangedCount = Object.values(displayDeviation).filter(Boolean).length;

  /**
   * The user-filter chips the toolbar renders (ADR-0053: `userFilters`, dropdown
   * or tabs, is the sole page filter control).
   *
   * objectui#11984 — the dropdown and toggle chips are a field list too, whether
   * the author named the fields or `resolvedUserFilters` derived them from the
   * object definition, so each asks `canReadField`. A chip on a field the caller
   * may not read, or that the definition served to them lacks
   * (objectstack#46825), is dropped: a value chosen on it is a filter the server refuses
   * with 403, and the list blanks. The exception is a chip whose field a held
   * selection already names, the applied user filter or a selection the host
   * restored (`userFilterSelections`): it stays, so the filter it holds can be
   * cleared, as the Sort picker keeps a field its current sort names. The
   * preset tabs carry filters, not a field list, and pass through unchanged.
   */
  const filterElements = React.useMemo(() => {
    if (!resolvedUserFilters?.fields?.length) return resolvedUserFilters;
    const held = new Set(Object.keys(userFilterSelections ?? {}).filter((field) => userFilterSelections?.[field]?.length));
    for (const condition of userFilterConditions) if (Array.isArray(condition)) held.add(condition[0]);
    return {
      ...resolvedUserFilters,
      fields: resolvedUserFilters.fields.filter((f) =>
        (held.has(f.field) && !endedChips.has(f.field))
          || (canReadField(perms, schema.objectName, f.field) && !isConditionClosed(f.field))),
    };
  }, [resolvedUserFilters, userFilterConditions, userFilterSelections, endedChips, perms, schema.objectName, isConditionClosed]);
  // The chips above that stay only to be cleared: the bar draws them under a
  // neutral name (objectstack#46825).
  const closedUserFilters = React.useMemo(
    () => new Set((filterElements?.fields ?? []).map((f) => f.field).filter(isConditionClosed)),
    [filterElements, isConditionClosed],
  );

  /**
   * objectstack#28950 — what of this list differs from its view, reported to a
   * host that marks a personalized list (`onPersonalizationChange`). Judged
   * against the view's own wherever the host composes the reader's state into
   * `schema`: the sort and the grouping against `viewDefaults`, as the Display
   * deviations above already are for hidden fields and density. The gallery
   * card size is kept per object, so it is no part of this view's list.
   * Reported by its joined key, so an equal set re-renders nothing upstream
   * (AGENTS.md #10: no memo identity is named).
   */
  const viewGroupingFields = viewDefaults && 'grouping' in viewDefaults
    ? viewDefaults.grouping?.fields
    : initialGroupingConfig?.fields;
  const groupingKey = (fields: ReadonlyArray<{ field: string; order?: string }> | undefined) =>
    JSON.stringify((fields ?? []).map((f) => [f.field, f.order ?? 'asc']));
  const personalizationParts: ListPersonalizationPart[] = [];
  if (sortDiffersFromDeclared) personalizationParts.push('sort');
  const viewPanelFilters = viewDefaults?.filters;
  // objectstack#43728 — chips are a change once they differ from the ones the
  // view turns on: its defaults alone are the view, and a default the reader
  // cleared is a change that holds no condition.
  const chipsChanged = userFilterConditions !== UNREPORTED_USER_FILTERS
    && chipConditionsKey(userFilterConditions) !== chipConditionsKey(defaultUserFilterConditions(filterElements));
  const panelFiltersChanged = viewPanelFilters
    ? filterRowsKey(appliedPanelFilters) !== filterRowsKey(appliedFilterGroup(viewPanelFilters))
    : appliedPanelFilters.conditions.length > 0;
  if (
    panelFiltersChanged
    || chipsChanged
    || appliedQueueSittingConditions.length > 0
  ) personalizationParts.push('filters');
  if (searchTerm.trim()) personalizationParts.push('search');
  if (groupingKey(offeredGroupingFields) !== groupingKey(readableLevels(viewGroupingFields))) personalizationParts.push('grouping');
  if (displayDeviation.hiddenFields) personalizationParts.push('hiddenFields');
  if (displayDeviation.density && currentView !== 'gallery') personalizationParts.push('density');
  if (displayDeviation.layout) personalizationParts.push('layout');
  if (displayDeviation.color) personalizationParts.push('rowColor');
  const personalizationKey = personalizationParts.join(',');
  const onPersonalizationChangeRef = React.useRef(onPersonalizationChange);
  React.useEffect(() => {
    onPersonalizationChangeRef.current = onPersonalizationChange;
  });
  React.useEffect(() => {
    onPersonalizationChangeRef.current?.(personalizationKey ? (personalizationKey.split(',') as ListPersonalizationPart[]) : []);
  }, [personalizationKey]);
  const toolbarFiltersKey = onToolbarFiltersChange
    ? JSON.stringify({ conditions: [...(chipsChanged ? lowerMultiValueMembership(userFilterConditions, multiValuedFields) : []), ...appliedQueueSittingConditions], chipsChanged })
    : null;
  const onToolbarFiltersChangeRef = React.useRef(onToolbarFiltersChange);
  React.useEffect(() => {
    onToolbarFiltersChangeRef.current = onToolbarFiltersChange;
  });
  React.useEffect(() => {
    if (toolbarFiltersKey !== null) onToolbarFiltersChangeRef.current?.(JSON.parse(toolbarFiltersKey));
  }, [toolbarFiltersKey]);
  /**
   * Every setting back to the view's own, each through the door its control
   * writes through. objectstack#28948 — except, under `onRestoreViewDefaults`,
   * the two the host stores as the user's preference: hidden fields and the
   * table density. Those are named to the host as a reset in one call, which
   * clears them, so the user follows the view afterwards.
   */
  const resetDisplayToViewDefault = () => {
    const restoredParts: Array<'hiddenFields' | 'rowHeight'> = [];
    if (displayDeviation.layout) handleViewChange(viewDefaultViewType as ListViewVisualization);
    if (displayDeviation.group) changeGrouping(initialGroupingConfig);
    if (displayDeviation.color) changeRowColor(viewDefaultRowColor);
    if (displayDeviation.hiddenFields) {
      if (onRestoreViewDefaults) {
        setHiddenFields(new Set(viewOwnHiddenFields));
        restoredParts.push('hiddenFields');
      } else {
        updateHiddenFields(new Set(viewOwnHiddenFields));
      }
    }
    if (displayDeviation.density) {
      if (currentView === 'gallery') {
        setGalleryCardSize(authoredGalleryCardSize);
        try { window.localStorage.setItem(galleryDensityKey, authoredGalleryCardSize); } catch { /* private mode */ }
      } else if (onRestoreViewDefaults) {
        restoredParts.push('rowHeight');
      } else {
        density.setMode(viewDefaultDensity);
      }
    }
    if (onRestoreViewDefaults && restoredParts.length > 0) onRestoreViewDefaults(restoredParts);
  };

  /**
   * The list region's ARIA attributes, read through the ONE reader of the
   * nested bag (objectui#11083).
   *
   * The NESTED bag is the spec's `AriaPropsSchema`, whose `ariaLabel` is
   * `I18nLabel`: a plain string **or** an inline locale map
   * (`{ en: 'Accounts', 'zh-CN': '客户' }`). `resolveInlineAriaProps` from
   * `@object-ui/react` maps its three keys (`ariaLabel`, `ariaDescribedBy`,
   * `role`) and resolves the label against the display locale, so this
   * component keeps no mapping of its own. A key that resolves to nothing is
   * left out: no accessible name beats a garbage one. This read site once spread
   * the label with `as string`, so a map reached the DOM as
   * `aria-label="[object Object]"` (objectui#5134).
   *
   * What stays here is only what is this view's own:
   *   - the default role, `region`, when the author declares none;
   *   - `aria.live`, the one key objectui's `ListViewSchema` adds to the spec's
   *     bag (`.extend({ live })`, kept by objectui#2890). The shared reader does
   *     not read it, because the spec's shape does not declare it.
   *
   * ⚠️ The FLAT `schema.ariaLabel` is a different vocabulary — objectui's
   * keyed `{ key, defaultValue?, params? }` ref, resolved by `SchemaRenderer`'s
   * `resolveKeyedI18nLabel` — and is deliberately NOT touched here. Neither
   * resolver accepts the other's shape.
   */
  const regionAria = resolveInlineAriaProps(schema.aria, displayLocale);

  /**
   * The view's description, resolved — not type-tested (objectui#7199).
   *
   * `ListViewSchema.description` is `I18nLabel`, the same vocabulary as the
   * sibling `label`: a plain string **or** an inline locale map
   * (`{ en: 'Open work only', 'zh-CN': '仅未完成' }`). This read site used to
   * be `typeof schema.description === 'string' ? schema.description : ''`,
   * which is not a resolution — it is a type test that answers the empty
   * string for every map an author is entitled to write. So a locale-map
   * description rendered as a blank strip in EVERY locale, which is the same
   * silent-blank symptom as the dropped relay one layer up, reached by a
   * second route.
   *
   * `pickLocalized` is the spelling a TEXT NODE wants (`''` on a miss) — the
   * same helper `TabBar.tsx` resolves the sibling `label` with, one component
   * tree away. The attribute next door deliberately uses the spec's resolver
   * instead, for its `undefined`; the two agree limb for limb, pinned by
   * `i18nLabel-resolver-parity.test.ts` in this package.
   *
   * Guarding on the RESOLVED text rather than on `schema.description` is what
   * keeps a map with no usable entry from drawing an info control with no
   * text (once an empty strip, objectui#12528): the raw value is a truthy
   * object, its resolution is `''`.
   */
  const viewDescription = pickLocalized(schema.description, displayLocale);

  // objectui#12440 — the host's leading toolbar node. `null`, `undefined` and
  // `false` draw nothing in React, so they draw no wrapper either: a host that
  // passes one of them gets today's row.
  const hasToolbarLeading = toolbarLeading != null && toolbarLeading !== false;

  // objectui#12528 — the description no longer takes a row above the toolbar
  // (it moved the toolbar down by a line on the views that have one). A host
  // tab strip carries it on the active tab (see `toolbarLeading`); without one
  // — the console below `sm`, any other host — it is this info control's
  // tooltip and accessible name, inside the toolbar row's own height.
  // `appearance.showDescription: false` still shows it nowhere.
  const showDescriptionInfo =
    !!viewDescription && schema.appearance?.showDescription !== false && !hasToolbarLeading;

  // The footer row: the record count (objectui#12528 drew the grid's column
  // summaries here too; since objectstack#35548 the grid draws them in its own
  // table, each under its column).
  const recordCountShown =
    !loading && data.length > 0 && surfaceDrawsFetchedRows && schema.showRecordCount !== false;
  // objectstack#35702 — a grid that draws its resident footer row says the
  // count there, in its first cell; the bar keeps only the cap warning.
  const recordCountTextShown = recordCountShown && !(currentView === 'grid' && gridDrawsCount);
  // objectstack#38558 — the board handed this component's window counts each
  // lane over the whole query, so the footer counts the whole query too: the
  // total this component's own query answered, not the window's length. The
  // "Showing first N" line goes only where the board reaches every record
  // itself (`kanbanHostedBoardReachesEveryRecord`).
  const hostedBoardTotal: number | null =
    kanbanLaneStatisticHosted && typeof fetchedTotal === 'number' ? fetchedTotal : null;
  const recordCountFigure = hostedBoardTotal ?? serverTotal ?? data.length;
  const dataLimitWarningShown =
    recordCountShown && dataLimitReached && !(paginate && serverTotal != null) && !infiniteScroll &&
    !(hostedBoardTotal !== null && kanbanHostedBoardReachesEveryRecord);
  // objectui#12619 — a board that pages its own lanes draws every record of the
  // view, a page per lane at a time, so the footer counts the VIEW: the total
  // this component's own query answered, which is the sum of the board's lane
  // counts. No "Showing first N" line: the board is not a window. Without a
  // total the footer says nothing rather than count its own window.
  const boardRecordCountShown =
    kanbanLanesPaged && !loading && data.length > 0 && typeof fetchedTotal === 'number' && schema.showRecordCount !== false;
  // objectstack#35548 — the count the view switcher shows beside the view's
  // name: the record-count bar's own figure, and none where that bar says none.
  const leadingRecordCount: number | null = boardRecordCountShown
    ? (fetchedTotal as number)
    : !loading && surfaceDrawsFetchedRows && schema.showRecordCount !== false && !calendarWindowed && !kanbanLanesPaged
      ? recordCountFigure
      : null;
  const drawnToolbarLeading = typeof toolbarLeading === 'function'
    ? toolbarLeading({ recordCount: leadingRecordCount, layout: currentView })
    : toolbarLeading;

  // objectui#12703 — the compact posture a narrow page region asks for (the
  // `compact` host prop). Only over a paged grid that draws the rows this
  // component fetched: there the rows ARE the list, and two lines each say
  // what a grid row said. A board, a calendar or a grouped grid keeps its own
  // rendering, because its structure is its meaning.
  // objectstack#31893 — the rejected panel's sentence for a refused field: the
  // column that asked for it when it is one of this view's columns (its
  // authored label, else the field name), otherwise the field alone with the
  // filter remedy. The server's projection door runs before its filter door,
  // so a field that is a column is always the column's refusal.
  const refusedFieldCopy = (() => {
    if (!loadErrorRefusedField || isConditionClosed(loadErrorRefusedField)) return null;
    const objectName = (objectDef?.label && objectDef?.name && typeof resolveObjectLabel === 'function'
      ? resolveObjectLabel(objectDef)
      : objectDef?.label) || schema.objectName || '';
    const column = refusedFieldColumn(schema.columns, loadErrorRefusedField);
    if (column) {
      const label = column.label == null ? undefined
        : typeof column.label === 'string' ? column.label
          : pickLocalized(column.label, displayLocale);
      return t('list.loadErrorUnknownColumnMessage', {
        column: label || loadErrorRefusedField,
        field: loadErrorRefusedField,
        object: objectName,
      });
    }
    return t('list.loadErrorUnknownFieldMessage', { field: loadErrorRefusedField, object: objectName });
  })();
  // objectstack#43834 — a refused related-record condition says which reference
  // field to narrow, by its label. The filter bar above stays usable. A field
  // that no condition of this list crosses (a deeper hop's), or one the reader
  // is not offered, is not named: the general panel stands. The list's own
  // field is always named, a hidden one too: the condition is on this list, and
  // the definition served to this reader holds its label.
  const relatedRefusalCopy = (() => {
    if (loadErrorRelated?.reason === 'own_use') return null;
    if (loadErrorRelated?.reason === 'own_condition') {
      const refused = loadErrorRelated.field;
      const field = isConditionClosed(refused) ? relatedConditions.goneLabel : candidateFields.find((f) => f.value === refused)?.label ?? refused;
      return { title: t('list.loadErrorRejectedTitle'), message: t('list.loadErrorConditionRefusedMessage', { field }) };
    }
    if (loadErrorRelated && 'lookups' in loadErrorRelated) {
      const refused = ownFilterFields.filter((f) => loadErrorRelated.lookups.includes(f.value));
      if (refused.length === 0) return null;
      const lookup = refused.map((f) => f.label).join(t('validation.formInvalidJoiner'));
      return loadErrorRelated.reason === 'object_not_listed'
        ? { title: t('list.loadErrorRelatedClosedTitle', { lookup }), message: t('list.loadErrorRelatedClosedMessage', { lookup }) }
        : { title: t('list.loadErrorRelatedUnsupportedTitle'), message: t('list.loadErrorRelatedUnsupportedMessage', { lookup }) };
    }
    if (!loadErrorRelated || !relatedConditions.lookups.has(loadErrorRelated.field)) return null;
    const lookup = ownFilterFields.find((f) => f.value === loadErrorRelated.field)?.label;
    if (!lookup) return null;
    return loadErrorRelated.reason === 'relation_filter_limit'
      ? {
          title: t('list.loadErrorRelatedLimitTitle'),
          message: t('list.loadErrorRelatedLimitMessage', { lookup, limit: loadErrorRelated.limit.toLocaleString(displayLocale) }),
        }
      : {
          title: t('list.loadErrorRelatedUnsupportedTitle'),
          message: t('list.loadErrorRelatedUnsupportedMessage', { lookup }),
        };
  })();
  const compactPosture = compact && paginate && surfaceDrawsFetchedRows;
  const compactTitle = compactPosture
    ? (resolveInlineI18nLabel(schema.label, displayLocale)
      || (objectDef?.label && objectDef?.name && typeof resolveObjectLabel === 'function'
        ? resolveObjectLabel(objectDef)
        : objectDef?.label)
      || undefined)
    : undefined;
  // The count the full list's footer would print: the server's total, or the
  // rows in hand when the whole result is in memory.
  const compactCount = compactPosture && !loading && !loadError ? (serverTotal ?? data.length) : null;

  // objectstack#26613 — the capped posture a page region half the page or
  // wider asks for (the `capped` host prop), over the same surfaces as the
  // compact one. Its window was sized at the fetch (`cappedWindow`).
  const cappedPosture = cappedWindow && surfaceDrawsFetchedRows;
  // Either short posture draws none of the object list's chrome.
  const listChromeShown = !compactPosture && !cappedPosture;
  // The user-filter bar is on screen (the toolbar draws it below). Its chips
  // are the reader's filter, so the empty state's "Clear filters" counts them;
  // preset tabs are the view's presets and are not cleared.
  const userFilterBarShown = listChromeShown && !!filterElements && toolbarFlags.showUserFilters;
  // objectstack#42833 — the chips' `showCount` counts, over the whole filtered
  // set and never the page in `data`. Rows handed in whole (`inlineRows`) are
  // the set, so the bar counts those itself.
  const countedFields = userFilterBarShown && !inlineRows && objectDefLoaded
    ? countedFilterFields(filterElements, objectDef).filter((field) =>
        !queryDropFields.has(field) && canReadField(perms, schema.objectName, field) && !isFieldClosedToReader(perms, schema.objectName, field)
        && !isConditionClosed(field))
    : NO_COUNTED_FIELDS;
  const userFilterCounts = useUserFilterCounts({
    dataSource,
    objectName: schema.objectName,
    fields: countedFields,
    filterWithout: (field) => buildEffectiveFilter(
      authoredFilter,
      appliedFilters,
      appliedUserFilterConditions.filter((condition) => !Array.isArray(condition) || condition[0] !== field),
      appliedQueueSittingConditions,
      queryDropFields,
      multiValuedFields,
      relatedScope,
    ),
    search: searchTerm,
    searchFields: searchFieldsSent,
    reloadKey: `${refreshKey}:${String(schema.refreshTrigger ?? '')}`,
  });
  const userFilterChipsClearable =
    userFilterBarShown && filterElements?.element !== 'tabs' && appliedUserFilterConditions.length > 0;
  // The records the query matched, once a load settles: the server's total, or
  // the rows in hand when the whole result is in memory. The capped list's
  // 「View all N」 and the tab badge (`onTotalChange`) both say this number.
  // objectstack#39270 — none where the list declined the total
  // (`totalDeclined`): the rows in hand are a window, not the match count.
  const settledTotal = paginate && surfaceDrawsFetchedRows && !loading && !loadError && !totalDeclined
    ? (serverTotal ?? data.length)
    : null;
  // Read through a ref, so the report below keys on the number alone and never
  // on the identity of the callback a host hands down (AGENTS.md #10).
  const onTotalChangeRef = React.useRef(onTotalChange);
  const onTotalDeclinedRef = React.useRef(onTotalDeclined);
  React.useEffect(() => {
    onTotalChangeRef.current = onTotalChange;
    onTotalDeclinedRef.current = onTotalDeclined;
  });
  // A load in flight keeps the last answer: the badge does not blink out while
  // the list refetches.
  // objectstack#39270 — a declined total is said once per settled load
  // (`onTotalDeclined`), so a host clears what a counted view told it before.
  const declinedSettled = totalDeclined && paginate && surfaceDrawsFetchedRows && !loading && !loadError;
  React.useEffect(() => {
    if (settledTotal != null) onTotalChangeRef.current?.(settledTotal);
    else if (declinedSettled) onTotalDeclinedRef.current?.();
  }, [settledTotal, declinedSettled]);
  // objectstack#26679 — the rows on show, for a host that steps through them.
  // Keyed on the ids in their order (never on the identity of `data` or of
  // the callback, AGENTS.md #10), so an equal refetch reports nothing new; a
  // load in flight keeps the last answer, as the count does.
  const onRowsChangeRef = React.useRef(onRowsChange);
  React.useEffect(() => {
    onRowsChangeRef.current = onRowsChange;
  });
  // objectstack#28461 — a grouped grid and a board hold their rows group by
  // group (a server-grouped grid and a lane-paged board fetch them
  // themselves), so they report what they draw (`onRowGroupsChange`) and this
  // component relays it. Held with the kind that reported it: a report from a
  // view no longer on screen is never relayed.
  const rowGroupsSource: 'grid' | 'kanban' | null =
    currentView === 'kanban'
      ? 'kanban'
      : currentView === 'grid' && !paginate && !groupingNeedsHeaderQuery
        ? 'grid'
        : null;
  const [reportedRowGroups, setReportedRowGroups] = React.useState<{
    source: 'grid' | 'kanban';
    key: string;
    groups: ReadonlyArray<ListViewRowGroup>;
  } | null>(null);
  const reportRowGroups = React.useCallback(
    (source: 'grid' | 'kanban', groups: ReadonlyArray<ListViewRowGroup>) => {
      const key = JSON.stringify(
        groups.map((group) => [group.key, group.label, group.rows.map((row: any) => row?.id ?? row?._id ?? null)]),
      );
      setReportedRowGroups((prev) => (prev && prev.source === source && prev.key === key ? prev : { source, key, groups }));
    },
    [],
  );
  const handleGridRowGroups = React.useCallback(
    (groups: ReadonlyArray<ListViewRowGroup>) => reportRowGroups('grid', groups),
    [reportRowGroups],
  );
  const handleBoardRowGroups = React.useCallback(
    (groups: ReadonlyArray<ListViewRowGroup>) => reportRowGroups('kanban', groups),
    [reportRowGroups],
  );
  const shownRowGroups =
    rowGroupsSource && reportedRowGroups?.source === rowGroupsSource ? reportedRowGroups : null;
  const rowSequenceShown = paginate && surfaceDrawsFetchedRows;
  const shownRowsSettled = rowSequenceShown ? !loading && !loadError : true;
  const shownRowsKey = shownRowGroups
    ? `${shownRowGroups.source}:${shownRowGroups.key}`
    : rowSequenceShown
      ? JSON.stringify(data.map((row: any) => row?.id ?? row?._id ?? null))
      : '[]';
  const shownRowsRef = React.useRef(data);
  shownRowsRef.current = rowSequenceShown ? data : [];
  const shownRowGroupsRef = React.useRef(shownRowGroups);
  shownRowGroupsRef.current = shownRowGroups;
  React.useEffect(() => {
    if (!shownRowsSettled) return;
    const grouped = shownRowGroupsRef.current;
    if (grouped) {
      onRowsChangeRef.current?.(grouped.groups.flatMap((group) => group.rows), grouped.groups);
      return;
    }
    onRowsChangeRef.current?.(shownRowsRef.current);
  }, [shownRowsKey, shownRowsSettled]);
  // objectstack#36554 — the query behind those rows, reported beside them and
  // keyed the same way: on its content, never on the identity of the params
  // object or of the callback (AGENTS.md #10). Not serialised for a host that
  // does not ask.
  const onFindParamsChangeRef = React.useRef(onFindParamsChange);
  React.useEffect(() => {
    onFindParamsChangeRef.current = onFindParamsChange;
  });
  const shownFindParams = rowSequenceShown ? lastFindParams : null;
  const shownFindParamsRef = React.useRef(shownFindParams);
  shownFindParamsRef.current = shownFindParams;
  const shownFindParamsKey = onFindParamsChange && shownFindParams ? JSON.stringify(shownFindParams) : null;
  React.useEffect(() => {
    if (!shownRowsSettled) return;
    onFindParamsChangeRef.current?.(shownFindParamsRef.current);
  }, [shownFindParamsKey, shownRowsSettled]);

  // The Display panel (objectui#12423) is the default form of the toolbar's
  // settings cluster, drawn whenever it has a control to offer. Refresh is not
  // one of them: the default toolbar has no Refresh (objectstack#35878), so
  // `userActions.refresh` alone never draws the panel (objectstack#36002).
  const displayOffered = toolbarFlags.compactToolbar && !!(
    viewSwitcherOffered || toolbarFlags.showGroup || toolbarFlags.showColor || toolbarFlags.showDensity
    || toolbarFlags.showHideFields || currentView === 'grid'
    || (exportEntryShown && !hostDrawsExport)
  );
  // A design host around the list (Studio) keeps its own authoring.
  const hostAuthoring = useGridFieldAuthoring();
  // Below the app's own breakpoint the grid draws cards, which have no table to end.
  const drawsCards = useIsViewportBelow(768);
  const createsFieldAtEnd = !belowSm && !drawsCards && !!fieldCreation?.atTableEnd && displayOffered && toolbarFlags.showHideFields;
  // The 「+」 goes (a phone's width, a host that takes it away): nothing stays opened from it.
  if (addColumnFrom && !createsFieldAtEnd) setAddColumnFrom(null);
  const fieldCreationMarks = fieldCreation?.columnMarks;
  const stagedColumnLabels = fieldCreation?.columnLabels;
  // The column whose field is being edited, by field.
  const [editedField, setEditedField] = React.useState<string | null>(null);
  const addColumnLabel = t('list.optionsMenu.addColumn', { defaultValue: 'Add column' });
  const gridAuthoring = React.useMemo(
    () => hostAuthoring ?? (createsFieldAtEnd || fieldCreationMarks || fieldEditing
      ? {
          ...(createsFieldAtEnd ? { onAddColumnFrom: (button: HTMLElement) => setAddColumnFrom({ button }), addColumnLabel } : {}),
          columnMarks: fieldCreationMarks,
          columnLabels: stagedColumnLabels,
          ...(fieldEditing
            ? {
                columnMenuEntry: {
                  label: fieldEditing.label,
                  note: fieldEditing.note,
                  offers: fieldEditing.offers,
                  onSelect: (field: string) => { if (fieldEditing.onStart()) setEditedField(field); },
                },
              }
            : {}),
          // An image, so the header keeps its opaque ground over the rows scrolling under it.
          markedColumnClassName: 'bg-linear-to-b from-primary/10 to-primary/10',
        }
      : null),
    [hostAuthoring, createsFieldAtEnd, fieldCreationMarks, stagedColumnLabels, fieldEditing, addColumnLabel],
  );
  // The condition controls (objectstack#35549, objectstack#35550): the Filter
  // and Sort triggers open the shared field list, and the condition row under
  // the view bar draws the sort and filter chips. The fields the view shows,
  // in column order, lead the field list.
  const shownFieldNames = React.useMemo(
    () => effectiveFields.map((column) => columnIdentity(column)).filter((name): name is string => !!name),
    [effectiveFields],
  );
  const applyPanelFilters = React.useCallback((next: FilterBuilderRowGroup) => {
    // The panel keeps every row; the host stores only the filter that
    // applies (objectstack#27520).
    setCurrentFilters(next);
    if (onFilterChange) onFilterChange(appliedFilterGroup(next));
  }, [onFilterChange]);
  // objectstack#46825 — conditions and quick filter chips picked while a shared
  // view was designed, on fields the caller may not read, end with it: the
  // server refuses them, and with them the whole list. One that was held under
  // this answer already stays the caller's to remove.
  const permsBefore = React.useRef(perms);
  React.useEffect(() => {
    const before = permsBefore.current;
    permsBefore.current = perms;
    if (before === perms || !before.isLoaded) return;
    const mayRead = (answer: typeof perms, name: string) => {
      const related = parseRelatedColumn(name, objectDef?.fields);
      return canReadField(answer, schema.objectName, related?.lookup ?? name)
        && (!related || canReadField(answer, related.target, related.field));
    };
    const closed = (name: string) => mayRead(before, name) && !mayRead(perms, name);
    const conditions = currentFilters.conditions.filter((condition) => ![...fieldNamesOf([condition])].some(closed));
    if (conditions.length < currentFilters.conditions.length) applyPanelFilters({ ...currentFilters, conditions });
    const chips = (resolvedUserFilters?.fields ?? []).map((f) => f.field).filter(closed);
    if (chips.length > 0) {
      setEndedChips(new Set(chips));
      userFiltersRef.current?.clear(chips);
    }
  }, [perms, schema.objectName, objectDef?.fields, currentFilters, applyPanelFilters, resolvedUserFilters]);
  const applySort = React.useCallback((next: SortItem[]) => {
    // `setCurrentSort` takes the array WHOLE (the in-use exception depends on
    // it); `emitSortChange` is what the host persists.
    setCurrentSort(next);
    setServerPage(1);
    emitSortChange(next);
  }, [emitSortChange, setServerPage]);
  // 「Reset」 on the condition row: the reader's filter and sort back to the
  // view as saved. Search stays, and so does the view's own filter, which is
  // never the reader's (`handleClearReaderQuery` clears search too). The
  // 「Personalized」 badge keeps its own reset.
  const conditionsDifferFromView =
    hasFilters || sortDiffersFromDeclared || appliedUserFilterConditions.length > 0 || sittingInQueueOnly;
  const handleResetConditions = React.useCallback(() => {
    const cleared: FilterBuilderRowGroup = { ...currentFilters, conditions: [] };
    setCurrentFilters(cleared);
    onFilterChange?.(cleared);
    userFiltersRef.current?.clear();
    setSittingInQueueOnly(false);
    if (sortDiffersFromDeclared) handleResetSort();
  }, [currentFilters, onFilterChange, sortDiffersFromDeclared, handleResetSort]);
  // The advanced panel behind the Filter panel's footer and an OR group's
  // chip: the panel the Filter trigger opened before, today's `FilterBuilder`
  // with its props unchanged. The Sort panel's advanced step is
  // `sortPanelBody`, below.
  const advancedFilterBuilder = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b pb-2">
        <h4 className="font-medium text-sm">{t('list.filterRecords')}</h4>
      </div>
      <AdvancedFilterBuilder
        fields={advancedFilterFields(filterFields, currentFilters)}
        value={currentFilters}
        extraOperators={LIST_VIEW_EXTRA_OPERATORS}
        onChange={applyPanelFilters}
      />
    </div>
  );
  // Under the Sort panel's field list: why a linked column is not listed
  // (objectui#12528), and that a picked one sorts by the stored ID.
  const sortPanelNote = (sortHasRelationalField || sortPicksRelationalField) ? (
    <div className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
      {sortHasRelationalField && (
        <span
          role="img"
          tabIndex={0}
          title={t('list.sortRelationalHint')}
          aria-label={t('list.sortRelationalHint')}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="sort-relational-info"
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      )}
      {sortPicksRelationalField && (
        <p className="truncate" data-testid="sort-relational-picked">
          {t('list.sortRelationalPicked')}
        </p>
      )}
    </div>
  ) : undefined;
  // The Sort panel: every sort level at once. The condition row's sort chip
  // draws it as the shared field list's advanced step (objectstack#35550,
  // objectstack#35878).
  const sortPanelBody = (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b pb-2">
        <div className="flex items-center gap-1">
          <h4 className="font-medium text-sm">{t('list.sortRecords')}</h4>
          {/* objectui#12528 — the note on why linked columns are not
              listed, as this control's tooltip and accessible name
              beside the field list, instead of a standing paragraph
              that took about half the popover on every open. Drawn
              under the paragraph's own condition: a relational field
              was left out. */}
          {sortHasRelationalField && (
            <span
              role="img"
              tabIndex={0}
              title={t('list.sortRelationalHint')}
              aria-label={t('list.sortRelationalHint')}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="sort-relational-info"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
        </div>
        {/* Reset to the view's declared sort (objectui#4243).
            Rendered only when the view DECLARES one: with nothing
            declared there is no default to return to, and a control
            under this label that merely cleared the sort would be a
            second, differently-named way to do what removing the
            rows already does. Disabled — not hidden — while the
            active sort already equals the declared one, so the
            affordance stays discoverable and says "you are at the
            default" instead of vanishing. */}
        {declaredSort.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-primary"
            disabled={!sortDiffersFromDeclared}
            onClick={handleResetSort}
            data-testid="sort-reset-default"
          >
            {t('list.resetSortToDefault')}
          </Button>
        )}
      </div>
      <AllSortLevels
        fields={sortFields}
        value={currentSort}
        onChange={(newSort) => {
          // `setCurrentSort` takes the array WHOLE (the in-use
          // exception depends on it); `emitSortChange` is what the
          // host persists. See the boundary's docblock above.
          setCurrentSort(newSort);
          emitSortChange(newSort);
        }}
      />
      {sortPicksRelationalField && (
        <p className="truncate text-xs text-muted-foreground" data-testid="sort-relational-picked">
          {t('list.sortRelationalPicked')}
        </p>
      )}
    </div>
  );

  // Search, phone form: the icon expands into a field in place, with the
  // bar's touch size. Enter or Escape folds it back to the icon, which then
  // carries the active keyword as the desktop trigger does; the clear button
  // empties the term and folds it. Below `sm` it is a chip of the phone
  // toolbar (objectstack#35883), which draws the list's one search.
  const phoneSearch = toolbarFlags.showSearch ? (phoneSearchOpen ? (
              <div className="relative flex items-center sm:hidden" data-testid="phone-search">
                <Search
                  className="pointer-events-none absolute start-2 h-3.5 w-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  placeholder={t('table.search')}
                  aria-label={t('list.search')}
                  value={searchTerm}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') setPhoneSearchOpen(false);
                  }}
                  onBlur={() => {
                    if (!searchTerm) setPhoneSearchOpen(false);
                  }}
                  // 16px text: a smaller font makes iOS Safari zoom on focus.
                  className="h-7 w-36 ps-7 pe-7 text-base max-sm:h-11 max-sm:pe-11 [&::-webkit-search-cancel-button]:hidden"
                  autoFocus
                  data-testid="phone-search-input"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute end-0 h-7 w-7 p-0 text-muted-foreground hover:text-primary max-sm:h-11 max-sm:w-11"
                  aria-label={t('list.clearSearch')}
                  title={t('list.clearSearch')}
                  onClick={() => {
                    handleSearchChange('');
                    setPhoneSearchOpen(false);
                  }}
                  data-testid="phone-search-clear"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  PHONE_CHIP,
                  'sm:hidden',
                  searchTerm ? PHONE_CHIP_ACTIVE : 'text-muted-foreground',
                )}
                aria-label={searchTerm ? `${t('list.search')}: ${searchTerm}` : t('list.search')}
                title={searchTerm ? `${t('list.search')}: ${searchTerm}` : t('list.search')}
                onClick={() => setPhoneSearchOpen(true)}
                data-testid="phone-search-trigger"
              >
                <Search className="h-4 w-4" />
                {searchTerm && (
                  <span className="max-w-[5rem] truncate text-xs" data-testid="phone-search-active-keyword">
                    {searchTerm}
                  </span>
                )}
              </Button>
            )) : null;

  // objectstack#36370 — a board's own settings for 视图设置 and its lanes'
  // 「⋯」 and 「+」: what the view's kanban block holds now (the host lays the
  // list's draft over it), and the whole next block a change writes. Plain
  // per-render values, not memos (AGENTS.md #10).
  const kanbanBlock = currentView === 'kanban' ? kanbanBlockOf(schema) : undefined;
  const boardCardFooter = boardCardFooterOf(kanbanBlock);
  const boardLaneField = kanbanBlock ? kanbanLaneFieldOf(schema, objectDef) : undefined;
  const writeKanban = kanbanBlock && onKanbanChange
    ? (patch: Record<string, unknown>) => {
        // `undefined` here is "the block without this key": `null` on the wire.
        onKanbanChange!(Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === undefined ? null : value])));
      }
    : undefined;
  const boardLaneDef = boardLaneField
    ? (objectDef?.fields as Record<string, { type?: unknown; options?: unknown } | undefined> | undefined)?.[boardLaneField]
    : undefined;
  // The lanes the lane field offers: its options, in their own order, under
  // the labels the board draws. A field with no options (a person, a linked
  // record) has its lanes from the data, and the panel lists none. One removed
  // from the field is left out, unless the view lists it: hiding a lane would
  // write it as chosen.
  const boardLaneOptions: Array<{ value: string; label: string; removed: boolean }> = (() => {
    const listed: unknown[] = Array.isArray(kanbanBlock?.lanes) ? kanbanBlock!.lanes : [];
    const raw = Array.isArray(boardLaneDef?.options) ? (boardLaneDef!.options as unknown[]) : [];
    const translated = schema.objectName && boardLaneField ? translateOptions(schema.objectName, boardLaneField, raw as any[]) : raw;
    return (translated as Array<{ value?: unknown; label?: unknown; visibleWhen?: unknown } | string>).flatMap((option) => {
      const value = typeof option === 'string' ? option : option?.value;
      const removed = typeof option === 'object' && isOptionWithdrawn(option);
      if (typeof value !== 'string' || value === '' || (removed && !listed.includes(value))) return [];
      const label = typeof option === 'object' && typeof option?.label === 'string' && option.label ? option.label : value;
      return [{ value, label, removed }];
    });
  })();
  const boardShownLanes: string[] = Array.isArray(kanbanBlock?.lanes) && kanbanBlock!.lanes.length > 0
    ? (kanbanBlock!.lanes as unknown[]).filter((v): v is string => typeof v === 'string')
    : boardLaneOptions.map((o) => o.value);
  // `lanes` is written only while it differs from every option in its own
  // order: the view with no `lanes` draws exactly that, but for the lane of a
  // removed option, which it has only while a card is in it.
  const writeShownLanes = writeKanban
    ? (lanes: string[]) => {
        if (lanes.length === 0) return;
        const all = boardLaneOptions.map((o) => o.value);
        writeKanban({ lanes: lanes.length === all.length && !boardLaneOptions.some((o) => o.removed) && lanes.every((v, i) => v === all[i]) ? undefined : lanes });
      }
    : undefined;
  // objectstack#46825 — what the view stores and the caller may not read (a card
  // field, the field a lane statistic aggregates, the lane field) is withheld
  // from these settings: not shown under any name, and kept as stored by every
  // write they make, as the hidden fields above are.
  // One missing from the definition they are served is withheld as well, but
  // for the lane field, which the board still stands on: its row says the
  // neutral name.
  const withheldByAnswer = (name: string) => !canReadField(perms, schema.objectName, name);
  const withheldFromBoard = (name: string) => withheldByAnswer(name) || isConditionClosed(name);
  const storedCardFields: string[] = Array.isArray(kanbanBlock?.columns)
    ? (kanbanBlock!.columns as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const shownCardFields = storedCardFields.filter((name) => !withheldFromBoard(name));
  const boardCardFields: string[] = shownCardFields.length > 0
    ? shownCardFields
    : kanbanBlock
      ? kanbanCardFieldsFromView(effectiveFields, [
          kanbanBlock.titleField,
          resolveNameField(objectDef),
          boardLaneField,
          kanbanOwnerFieldOf(objectDef),
        ])
      : [];
  // The fields a card may show: the object's fields the caller may read and
  // the definition does not hide, business ones first, then the system ones.
  const boardCardFieldCandidates: ViewSettingsField[] = (() => {
    if (!kanbanBlock) return [];
    const defs = objectDef?.fields as Record<string, { label?: string; hidden?: unknown; system?: boolean } | undefined> | undefined;
    if (!defs) return boardCardFields.map((name) => ({ name, label: tFieldLabel(name, name) }));
    const candidates = Object.entries(defs).filter(([name]) =>
      !isDeclaredHidden(defs, name) && canReadField(perms, schema.objectName, name));
    const out: ViewSettingsField[] = [];
    for (const tier of [false, true]) {
      for (const [name, def] of candidates) {
        if (isSystemManagedField(name, def) !== tier) continue;
        out.push({ name, label: tFieldLabel(name, def?.label || name) });
      }
    }
    return out;
  })();
  // The lane statistic the board draws: the view's `summary`, else the sum
  // of its `summarizeField` (objectui#11629), else none.
  const storedLaneStatistic: { type: string; field?: string } | null = (() => {
    const own = kanbanBlock?.summary as { type?: unknown; field?: unknown } | undefined;
    if (own && typeof own.type === 'string') {
      return own.type === 'none' ? null : { type: own.type, ...(typeof own.field === 'string' ? { field: own.field } : {}) };
    }
    return typeof kanbanBlock?.summarizeField === 'string' && kanbanBlock.summarizeField
      ? { type: 'sum', field: kanbanBlock.summarizeField }
      : null;
  })();
  // One over a field the caller may not read reads as none, as the board draws
  // it; only a pick replaces it.
  const boardLaneStatistic = storedLaneStatistic?.field && withheldFromBoard(storedLaneStatistic.field) ? null : storedLaneStatistic;
  // The fields each lane statistic may aggregate: the object's fields the
  // table accepts for that function (objectstack#36880) that the caller may
  // read.
  const boardStatisticFields: ViewSettingsKanbanSummaryFields = (() => {
    const readable = kanbanBlock
      ? Object.entries((objectDef?.fields ?? {}) as Record<string, { type?: unknown; label?: string; hidden?: unknown; multiple?: unknown } | undefined>)
          .filter(([name, def]) =>
            !!def && def.multiple !== true && def.hidden !== true && canReadField(perms, schema.objectName, name))
      : [];
    const out = {} as ViewSettingsKanbanSummaryFields;
    for (const fn of LANE_STATISTIC_AGGREGATES) {
      out[fn] = readable
        .filter(([, def]) => laneStatisticAccepts(fn, def?.type))
        .map(([name, def]) => ({ value: name, label: tFieldLabel(name, def?.label || name) }));
    }
    return out;
  })();
  const offeredLaneField = boardLaneField && withheldByAnswer(boardLaneField) ? undefined : boardLaneField;
  const closedLane = offeredLaneField ? closedLevelFields([offeredLaneField], {
    isClosed: isConditionClosed, isUnread: () => !objectDefLoaded, isLocked: () => true, label: relatedGoneLabel,
  })[0] : undefined;
  const kanbanSettings: ViewSettingsKanban | undefined = kanbanBlock
    ? {
        laneField: offeredLaneField,
        ...(closedLane ? { laneFieldName: closedLane.unread ? <UnreadCondition /> : closedLane.label } : {}),
        // objectstack#36370 — the fields the board can lane on: a select or a
        // radio, whose options are the lanes, and a single-valued reference
        // (`EXPANDABLE_FIELD_TYPES`: lookup, user, master-detail, tree), whose
        // lanes are the referenced records, keyed by the foreign key and
        // titled by name (objectstack#36643). A many-valued reference puts one
        // card in several lanes and a drag cannot say which to replace, and a
        // boolean has no options to title its lanes, so the picker leaves
        // them out. While a shared view is designed, a field this reader's own
        // answer closes is left out as well: the board reads each lane by it.
        laneFieldOptions: groupOptions.filter((option) => {
          if (isFieldClosedToReader(perms, schema.objectName, option.value)) return false;
          const def = (objectDef?.fields as Record<string, { type?: unknown; multiple?: unknown } | undefined> | undefined)?.[option.value];
          const type = typeof def?.type === 'string' ? def.type : undefined;
          if (type === 'select' || type === 'radio') return true;
          return !!type && EXPANDABLE_FIELD_TYPES.has(type) && def?.multiple !== true;
        }),
        // A new lane field draws every lane it offers: the lanes chosen on the
        // old field name none of its values.
        onLaneFieldChange: writeKanban ? (field) => writeKanban({ groupByField: field, lanes: undefined }) : undefined,
        lanes: offeredLaneField ? boardLaneOptions : [],
        shownLanes: offeredLaneField ? boardShownLanes : [],
        onShownLanesChange: writeShownLanes,
        cardFields: boardCardFields,
        cardFieldCandidates: boardCardFieldCandidates,
        onCardFieldsChange: writeKanban
          ? (fields) => writeKanban({ columns: keepWithheldEntries(storedCardFields, fields, withheldFromBoard) })
          : undefined,
        // Both default to on: what every board drew before the keys. Turning
        // one back on writes no key (the view's absence is "on").
        ...(writeKanban
          ? {
              showFieldLabels: {
                value: kanbanBlock.showFieldLabels !== false,
                onChange: (next: boolean) => writeKanban({ showFieldLabels: next ? undefined : false }),
              },
              hideEmptyFields: {
                value: kanbanBlock.hideEmptyFields !== false,
                onChange: (next: boolean) => writeKanban({ hideEmptyFields: next ? undefined : false }),
              },
              // objectstack#36423 — the counts at each card's foot: off unless
              // the view asks. Each is offered only where the object has it
              // (comments: `enable.feeds`, opt-out; attachments: `enable.files`,
              // opt-in); turning the last one off writes no `cardFooter`.
              ...(objectDef?.enable?.feeds !== false
                ? {
                    footerComments: {
                      value: boardCardFooter.comments === true,
                      onChange: (next: boolean) => writeKanban({ cardFooter: nextCardFooter(boardCardFooter, 'comments', next) }),
                    },
                  }
                : {}),
              ...(objectDef?.enable?.files === true
                ? {
                    footerAttachments: {
                      value: boardCardFooter.attachments === true,
                      onChange: (next: boolean) => writeKanban({ cardFooter: nextCardFooter(boardCardFooter, 'attachments', next) }),
                    },
                  }
                : {}),
            }
          : {}),
        summary: writeKanban
          ? {
              value: boardLaneStatistic,
              fields: boardStatisticFields,
              // 「None」 over a view that sums `summarizeField` says so
              // (`{ type: 'none' }`); over one that shows nothing, the key goes.
              onChange: (next) => writeKanban({
                summary: next ?? (kanbanBlock.summarizeField ? { type: 'none' } : undefined),
              }),
            }
          : undefined,
      }
    : undefined;
  // The lane header's 「⋯」 and 「+」 (objectstack#36370, `KanbanLaneMenu.ts` in
  // plugin-kanban): hiding a lane is unticking it here; 「+」 opens the host's
  // create form on a new record carrying the lane's value, as the calendar's
  // empty-day hand-off does (`onEdit` with a record that has no id).
  const boardLaneValue = (laneId: string): unknown => {
    const type = typeof boardLaneDef?.type === 'string' ? boardLaneDef.type : undefined;
    if (type === 'boolean' || type === 'toggle') return laneId === 'true' ? true : laneId === 'false' ? false : laneId;
    return laneId;
  };
  const boardLaneMenu = kanbanBlock
    ? {
        // objectstack#36370 — each reader's own, per object and view.
        collapseKey: schema.objectName
          ? [filterScope.currentUserId || '-', schema.objectName, props.laneCollapseKey || schema.id || '-'].join(':')
          : undefined,
        onHideLane: writeShownLanes && boardLaneOptions.length > 0
          ? (laneId: string) => {
              if (!boardShownLanes.includes(laneId) || boardShownLanes.length <= 1) return;
              writeShownLanes(boardShownLanes.filter((v) => v !== laneId));
            }
          : undefined,
        onCreateInLane: props.onAddRecord && props.onEdit && boardLaneField
          ? (laneId: string) => props.onEdit!({ [boardLaneField]: boardLaneValue(laneId) })
          : undefined,
      }
    : undefined;

  // 视图设置's props, once: the desktop draws them as the popover beside the
  // view's name, the phone as the content of its bottom sheet
  // (objectstack#35883: a row of the view panel opens it there).
  const viewSettingsElement = (
    <ViewSettingsPopover
      t={t as any}
      allFields={allFields as any}
      kanban={kanbanSettings}
      fieldType={(name) => {
        const related = relatedColumn(name);
        if (related) return related.declared ? (related.def.type as string | undefined) : undefined;
        const type = (objectDef?.fields as Record<string, { type?: unknown } | undefined> | undefined)?.[name]?.type;
        return typeof type === 'string' ? type : undefined;
      }}
      layout={viewSwitcherOffered ? (closeMenu) => (
        <ViewSwitcherDropdown
          currentView={currentView}
          availableViews={availableViews}
          onViewChange={(view) => {
            // Choosing a layout completes the choice: Display closes
            // (objectui#12621).
            closeMenu();
            handleViewChange(view);
          }}
        />
      ) : undefined}
      showGroup={toolbarFlags.showGroup}
      groupingConfig={offeredGroupingConfig}
      setGroupingConfig={changeGrouping}
      groupOptions={groupOptions}
      groupOptionsLoading={groupOptionsLoading}
      groupFieldLabel={groupFieldLabel}
      closedGroupLevels={closedGroupLevels}
      showColor={toolbarFlags.showColor}
      rowColorConfig={offeredRowColorConfig}
      setRowColorConfig={changeRowColor}
      showDensity={toolbarFlags.showDensity}
      density={currentView === 'gallery'
        ? {
            mode: galleryCardSize === 'small' ? 'compact' : galleryCardSize === 'medium' ? 'comfortable' : 'spacious',
            cycle: cycleGalleryDensity,
            setMode: setGalleryDensityMode,
          }
        : density as any}
      showHideFields={toolbarFlags.showHideFields}
      hiddenFields={offeredHiddenFields}
      updateHiddenFields={updateListedFields}
      addableFields={addableFields}
      onAddField={addListedField}
      relatedFields={offeredRelatedFields}
      onFieldsOpen={() => setRelatedFieldsAskedOf(schema.objectName)}
      fieldCreation={belowSm ? undefined : fieldCreation}
      addColumnFrom={addColumnFrom}
      onAddColumnFromClose={() => setAddColumnFrom(null)}
      addColumnWithin={createsFieldAtEnd ? pullRef : undefined}
      changedCount={displayChangedCount}
      // objectstack#35551 — the view's name and its rename head the
      // menu; the field order is the grid's column order, the state
      // the header's column drag writes.
      viewName={typeof schema.label === 'string' && schema.label && (onRenameView || onPersonalizationChange)
        ? { label: schema.label, onRename: onRenameView }
        : undefined}
      fieldOrder={gridColumnOrder}
      onFieldOrderChange={currentView === 'grid' && onColumnStateChange
        ? (order) => onColumnStateChange({ ...(schema.columnState as { order?: string[]; widths?: Record<string, number> } | undefined), order })
        : undefined}
      // objectstack#28950 — a host that marks a personalized list owns
      // the one reset. It hands it over while there is something to
      // restore, and the menu draws it as 恢复默认, dimmed between
      // times (objectstack#35551); the list offers none of its own.
      onReset={onResetView ?? (onPersonalizationChange ? () => {} : resetDisplayToViewDefault)}
      resetDisabled={onResetView ? false : onPersonalizationChange ? true : undefined}
      onSave={onSaveView}
      saveRefusal={saveViewRefusal}
      exportFormats={exportOffered && !hostDrawsExport ? exportableFormats : undefined}
      exportGrantLink={hostDrawsExport ? undefined : exportGrant}
      onExport={(format) => exportAs(format)}
      exportBusy={exportBusy}
      exportError={hostDrawsExport ? null : exportError}
    />
  );
  // objectstack#36113 — the same door, for the host to draw at the view bar's
  // end (`toolbarTrailing`'s state).
  const exportDoor: ListExportDoor | undefined = exportGrant
    ? { formats: [], run: () => {}, busy: false, error: null, grantLink: exportGrant }
    : exportOffered
    ? {
        formats: exportableFormats,
        // A format outside `formats` (one the server cannot stream, say) is
        // refused here, as the footer never offers it.
        run: (format) => {
          if (exportableFormats.includes(format)) exportAs(format, true);
        },
        busy: exportBusy,
        error: exportError,
      }
    : undefined;
  const phonePanels: ListPhonePanels | null = React.useMemo(
    () => ({ openViewSettings: displayOffered ? () => setPhonePanel('settings') : undefined }),
    [displayOffered],
  );

  // What stands in the view's place: the load error, the loading face or the
  // empty state, first match wins.
  const drawsLoadError = !!loadError && data.length === 0;
  const drawsLoading = loading && data.length === 0 && !calendarWindowed;
  const drawsEmptyState = gridOwnsGroupedFetch
    // objectstack#42687 — this component holds no rows of a grouped grid:
    // the list is empty when the grid says its query matched nothing.
    ? groupedGridLoad.empty
    : !loading && data.length === 0 && (currentView === 'grid' || currentView === 'gallery' || currentView === 'tree');
  const drawsPanel = groupingNeedsHeaderQuery || drawsLoadError || drawsLoading || drawsEmptyState;

  return (
    <OwnWritesContext.Provider value={ownWrites}>
    <OpenRowEditsContext.Provider value={rowEdits}>
    <div
      ref={pullRef}
      className={cn('@container/list flex flex-col h-full bg-background relative min-w-0 overflow-hidden', className)}
      {...regionAria}
      role={regionAria.role ?? 'region'}
      {...(schema.aria?.live ? { 'aria-live': schema.aria.live } : {})}
      aria-busy={listBusy || undefined}
      data-state={listBusy ? 'loading' : 'idle'}
      {...(returnsToKeptPosition ? { 'data-list-kept-position': '' } : {})}
    >
      {pullDistance > 0 && (
        <div
          className="flex items-center justify-center text-xs text-muted-foreground"
          style={{ height: pullDistance }}
        >
          {isRefreshing ? t('list.refreshing') : t('list.pullToRefresh')}
        </div>
      )}

      {/* objectui#12703 — the compact posture's header stands where the
          toolbar stands: the list's title and its record count. */}
      {compactPosture && (
        <ListViewCompactHeader
          title={typeof compactTitle === 'string' ? compactTitle : undefined}
          count={compactCount}
          countLabel={compactCount != null ? t('list.recordCount', { count: compactCount }) : undefined}
        />
      )}

      {/* Unified toolbar — Tabs + UserFilters (left) + Tool buttons (right) on one row.
          The right-hand cluster is wrapped in a single rounded pill container
          with vertical dividers (Linear / Notion style) so utility buttons
          read as one segmented control rather than a loose bag of icons.
          Not in the compact posture (objectui#12703), nor in the capped one
          (objectstack#26613). */}
      {/* objectstack#35883 — below `sm`, one row of pills: the view, Sort,
          Filter and Search, and the host's end (its Save) at the right. The
          counts on Sort and Filter say what is in force, so there is no
          condition row. Authored quick filters keep a line of their own. */}
      {listChromeShown && belowSm && (
        <ListPhonePanelsContext.Provider value={phonePanels}>
          <PhoneListToolbar
            lead={hasToolbarLeading ? drawnToolbarLeading : undefined}
            sortCount={toolbarFlags.showSort ? currentSort.length : null}
            filterCount={toolbarFlags.showFilters ? (appliedPanelFilters.conditions ?? []).length : null}
            onOpenSort={() => setPhonePanel('sort')}
            onOpenFilter={() => setPhonePanel('filter')}
            trailing={(
              <>
                {toolbarTrailing ? toolbarTrailing(phoneSearch, {}) : phoneSearch}
                {/* objectstack#43732 — Add record (top position), as a chip. */}
                {toolbarFlags.showAddRecordTop && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(PHONE_CHIP, 'text-muted-foreground')}
                    data-testid="add-record-button"
                    aria-label={t('list.addRecord')}
                    title={t('list.addRecord')}
                    onClick={() => props.onAddRecord?.()}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </>
            )}
            end={conditionRowEnd}
          />
          {((filterElements && userFilterBarShown) || (queueFilterOffered && !datasetChartOnScreen)) && (
            <div className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5" data-testid="phone-list-quick-filters">
              {filterElements && userFilterBarShown && (
                <div className={TOOLBAR_USER_FILTERS} data-testid="user-filters">
                  <ClosedUserFilters.Provider value={closedUserFilters}>
                    <UserFilters
                      ref={userFiltersRef}
                      config={filterElements}
                      objectDef={objectDef}
                      objectDefPending={!objectDefLoaded}
                      data={inlineRows ? data : undefined}
                      optionCounts={inlineRows ? undefined : userFilterCounts}
                      onFilterChange={setUserFilterConditions}
                      maxVisible={3}
                      initialSelections={userFilterSelections}
                      onSelectionsChange={onUserFilterSelectionsChange}
                    />
                  </ClosedUserFilters.Provider>
                </div>
              )}
              {queueFilterOffered && !datasetChartOnScreen && (
                <Button
                  type="button"
                  variant={sittingInQueueOnly ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-10 shrink-0 gap-1 rounded-full px-3 text-xs"
                  aria-pressed={sittingInQueueOnly}
                  title={t('list.sittingInQueueHint')}
                  data-testid="queue-sitting-filter"
                  onClick={() => setSittingInQueueOnly((on) => !on)}
                >
                  <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('list.sittingInQueue')}
                </Button>
              )}
            </div>
          )}
          {toolbarFlags.showSort && (
            <PhoneSortSheet
              open={phonePanel === 'sort'}
              onOpenChange={(open) => setPhonePanel(open ? 'sort' : null)}
              fields={sortFields}
              shownFields={shownFieldNames}
              value={currentSort}
              onApply={applySort}
              note={sortPanelNote}
            />
          )}
          {toolbarFlags.showFilters && (
            <PhoneFilterSheet
              open={phonePanel === 'filter'}
              onOpenChange={(open) => setPhonePanel(open ? 'filter' : null)}
              fields={filterFields}
              shownFields={shownFieldNames}
              value={currentFilters}
              onApply={applyPanelFilters}
              dataSource={dataSource}
            />
          )}
          {displayOffered && (
            <PhonePanelSheet
              open={phonePanel === 'settings'}
              onOpenChange={(open) => setPhonePanel(open ? 'settings' : null)}
              title={t('list.viewSettings')}
              testId="phone-view-settings-panel"
            >
              <ViewSettingsContent {...viewSettingsElement.props} closeMenu={() => setPhonePanel(null)} />
            </PhonePanelSheet>
          )}
        </ListPhonePanelsContext.Provider>
      )}

      {listChromeShown && !belowSm && (
      <div className={cn(TOOLBAR_ROW, hasToolbarLeading && TOOLBAR_ROW_LEADING_PHONE)}>
        {/* With a host's leading node the left group grows (`flex-1`) so that
            node's `flex-1` wrapper has the width the tool cluster leaves —
            a width-fitted tab strip folds whatever does not fit
            (objectui#12440). Without one, the group is unchanged. Below
            `sm` the row wraps around that node instead (objectstack#33833,
            `./listToolbarRow.ts`). */}
        <div className={hasToolbarLeading ? TOOLBAR_LEFT_GROUP_LEADING : TOOLBAR_LEFT_GROUP}>
          {showDescriptionInfo && (
            <span
              role="img"
              tabIndex={0}
              title={viewDescription}
              aria-label={viewDescription}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="view-description-info"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
          {hasToolbarLeading && (
            <div className={TOOLBAR_LEADING} data-testid="list-toolbar-leading">
              {drawnToolbarLeading}
            </div>
          )}
          {/* 视图设置 (objectstack#35878, the Display panel of objectui#12423):
              beside the view's name, not at the far end of the bar. Its
              first level is the content itself: the view's name, its
              columns, then Group, Row height and the rest. Every control
              writes through the same door as its wide-form button; the panel
              adds no storage of its own. */}
          {displayOffered && viewSettingsElement}
          {/* User Filters — filter elements (dropdown chips / preset tabs /
              toggles). Mutually exclusive with view tabs above, so at most
              one filter element group ever renders here. On mobile we keep
              them visible (single line, scrollable) to match the Airtable
              Interface pattern. Withheld on a dataset-bound chart, which they
              cannot reach (`datasetChartOnScreen`, objectui#10327). */}
          {filterElements && userFilterBarShown && (
              <div className={cn(TOOLBAR_USER_FILTERS, hasToolbarLeading && TOOLBAR_USER_FILTERS_LEADING_PHONE)} data-testid="user-filters">
                <ClosedUserFilters.Provider value={closedUserFilters}>
                  <UserFilters
                    ref={userFiltersRef}
                    config={filterElements}
                    objectDef={objectDef}
                    objectDefPending={!objectDefLoaded}
                    data={inlineRows ? data : undefined}
                    optionCounts={inlineRows ? undefined : userFilterCounts}
                    onFilterChange={setUserFilterConditions}
                    maxVisible={3}
                    initialSelections={userFilterSelections}
                    onSelectionsChange={onUserFilterSelectionsChange}
                  />
                </ClosedUserFilters.Provider>
              </div>
          )}
          {/* "In a queue" (objectstack ADR-0142 D3): the records sitting in an
              ownership queue, waiting to be claimed. Rendered only where the
              served object carries the injected `queue` column; a pressed
              toggle, so its state is announced and printed like a chip. */}
          {queueFilterOffered && !datasetChartOnScreen && (
            <Button
              type="button"
              variant={sittingInQueueOnly ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 shrink-0 gap-1 px-2 text-xs"
              aria-pressed={sittingInQueueOnly}
              title={t('list.sittingInQueueHint')}
              data-testid="queue-sitting-filter"
              onClick={() => setSittingInQueueOnly((on) => !on)}
            >
              <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
              {t('list.sittingInQueue')}
            </Button>
          )}
        </div>

        {/* `data-print-hide`: the tool cluster is pure interaction (print,
            share, export, filter, sort, density, search) and reads as clutter
            on paper. The RULE lives in the shared print sheet
            (`@object-ui/app-shell/styles.css`, objectui#4462) — this is only
            the marker it needs, because the cluster carries no stable
            selector of its own and its Tailwind class string is not
            distinguishable from a content div's. The left half of the toolbar
            (view tabs + active filter chips) deliberately still prints: it
            says WHICH slice of the data is on the page. */}
        <div className={cn(TOOLBAR_CLUSTER, hasToolbarLeading && TOOLBAR_CLUSTER_LEADING_PHONE)} data-print-hide>
          {/* Visualization switcher — compact dropdown (Airtable-style
              "List ▾"), first slot of the right tool cluster so the whole
              toolbar stays a single row. The Display form carries it as its
              Layout row instead (objectui#12423). */}
          {viewSwitcherOffered && !toolbarFlags.compactToolbar && (
            <>
              <ViewSwitcherDropdown
                currentView={currentView}
                availableViews={availableViews}
                onViewChange={handleViewChange}
              />
              <div className="h-4 w-px bg-border/60 mx-0.5" />
            </>
          )}
          {/* Hide Fields — hidden on mobile (collapsed into ViewSettingsPopover) */}
          {toolbarFlags.showHideFields && !toolbarFlags.compactToolbar && (
          <Popover open={showHideFields} onOpenChange={setShowHideFields}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  "hidden sm:inline-flex h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150",
                  offeredHiddenFields.size > 0 && "text-primary"
                )}
              >
                <EyeOff className="h-3.5 w-3.5 me-1.5" />
                <span className="hidden sm:inline">{t('list.hideFields')}</span>
                {offeredHiddenFields.size > 0 && (
                  <span className="ms-1 flex h-4 min-w-[16px] items-center justify-center text-xs font-medium text-muted-foreground tabular-nums">
                    {offeredHiddenFields.size}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b pb-2">
                  <h4 className="font-medium text-sm">{t('list.hideFieldsTitle')}</h4>
                  {offeredHiddenFields.size > 0 && (
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => updateOfferedHiddenFields(new Set())}>
                      {t('list.showAll')}
                    </Button>
                  )}
                </div>
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {allFields.map((field: any) => (
                    <label key={field.name} className="flex items-center gap-2 text-sm py-1 px-1 rounded hover:bg-muted cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!offeredHiddenFields.has(field.name)}
                        onChange={() => {
                          const next = new Set(offeredHiddenFields);
                          if (next.has(field.name)) {
                            next.delete(field.name);
                          } else {
                            next.add(field.name);
                          }
                          updateListedFields(next);
                        }}
                        className="rounded border-input"
                      />
                      <span className="truncate">{field.label}</span>
                    </label>
                  ))}
                  {/* objectstack#30077 — the object's other readable fields, to add to the reader's list. */}
                  {addableFields.length > 0 && (
                    <div className="border-t pt-1 space-y-1" data-testid="hide-fields-addable">
                      {addableFields.map((field) => (
                        <label key={field.name} className="flex items-center gap-2 text-sm py-1 px-1 rounded hover:bg-muted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={false}
                            onChange={() => addListedField(field.name)}
                            className="rounded border-input"
                          />
                          <span className="truncate">{field.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </PopoverContent>
          </Popover>
          )}

          {/* --- Separator: Hide Fields | Data Manipulation --- */}
          {toolbarFlags.showHideFields && !toolbarFlags.compactToolbar && (toolbarFlags.showFilters || toolbarFlags.showSort || toolbarFlags.showGroup) && (
            <div className="hidden sm:block h-5 w-px bg-border/50 mx-1 shrink-0" />
          )}

          {/* Filter and Sort are not on the bar (objectstack#35878): the
              condition row under it carries them, as 「Filter」 and 「Sort」
              before anything is set and as their chips after. */}

          {/* Group — hidden on mobile (collapsed into ViewSettingsPopover) */}
          {toolbarFlags.showGroup && !toolbarFlags.compactToolbar && (
          <Popover open={showGroupPopover} onOpenChange={setShowGroupPopover}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  "hidden sm:inline-flex h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150",
                  offeredGroupingConfig && "text-foreground font-medium"
                )}
              >
                <Group className="h-3.5 w-3.5 me-1.5" />
                <span className="hidden sm:inline">{t('list.group')}</span>
                {offeredGroupingConfig && offeredGroupingConfig.fields?.length > 0 && (
                  <span className="ms-1 flex h-4 min-w-[16px] items-center justify-center text-xs font-medium text-muted-foreground tabular-nums">
                    {offeredGroupingConfig.fields.length}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b pb-2">
                  <h4 className="font-medium text-sm">{t('list.groupBy')}</h4>
                  {clearsGrouping(offeredGroupingConfig, closedGroupLevels) && (
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => changeGrouping(clearedGrouping(offeredGroupingConfig, closedGroupLevels))} data-testid="clear-grouping">
                      {t('list.clear')}
                    </Button>
                  )}
                </div>
                <div data-testid="group-field-list">
                  <AllGroupLevels
                    closed={closedGroupLevels}
                    value={offeredGroupingConfig as any}
                    fieldOptions={groupOptions}
                    askFieldOnAdd
                    fieldOptionsLoading={groupOptionsLoading}
                    fieldLabel={groupFieldLabel}
                    maxLevels={3}
                    labels={{
                      addGroup: t('list.addGroup', { defaultValue: 'Add group field' }),
                      collapseTitle: t('list.collapsedByDefault', { defaultValue: 'Collapsed by default' }),
                      removeTitle: t('list.removeGroup', { defaultValue: 'Remove' }),
                      noFields: t('list.noGroupableFields', { defaultValue: 'No field here can group the list' }),
                    }}
                    onChange={changeGrouping}
                  />
                </div>
              </div>
            </PopoverContent>
          </Popover>
          )}

          {/* --- Separator: Data Manipulation | Appearance --- */}
          {!toolbarFlags.compactToolbar && (toolbarFlags.showFilters || toolbarFlags.showSort || toolbarFlags.showGroup) && (toolbarFlags.showColor || toolbarFlags.showDensity) && (
            <div className="hidden sm:block h-5 w-px bg-border/50 mx-1 shrink-0" />
          )}

          {/* Color — hidden on mobile (collapsed into ViewSettingsPopover) */}
          {toolbarFlags.showColor && !toolbarFlags.compactToolbar && (
          <Popover open={showColorPopover} onOpenChange={setShowColorPopover}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  "hidden sm:inline-flex h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150",
                  offeredRowColorConfig && "text-foreground font-medium"
                )}
              >
                <Paintbrush className="h-3.5 w-3.5 me-1.5" />
                <span className="hidden sm:inline">{t('list.color')}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b pb-2">
                  <h4 className="font-medium text-sm">{t('list.rowColor')}</h4>
                  {offeredRowColorConfig && (
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => changeRowColor(undefined)} data-testid="clear-row-color">
                      {t('list.clear')}
                    </Button>
                  )}
                </div>
                <div className="space-y-2" data-testid="color-field-list">
                  <label className="text-xs text-muted-foreground">{t('list.colorByField')}</label>
                  {/* The value is the OFFERED rule's field: a rule on a field
                      the caller may not read reaches this picker as `''`
                      ("None"), so its outside-value item can never name that
                      field (objectui#11984). */}
                  <ListOptionPicker
                    className="h-8 rounded px-2 text-xs"
                    testId="color-field-select"
                    value={offeredRowColorConfig?.field || ''}
                    options={[
                      { value: '', label: t('list.none') },
                      ...allFields.filter((field) => field.colorable !== false).map((field) => ({ value: field.name, label: field.label ?? field.name })),
                    ]}
                    onPick={(field) => {
                      if (!field) {
                        changeRowColor(undefined);
                      } else {
                        changeRowColor({ field, colors: offeredRowColorConfig?.colors || {} });
                      }
                    }}
                  />
                </div>
              </div>
            </PopoverContent>
          </Popover>
          )}

          {/* Row Height / Density Mode — table-style density (rowHeight) */}
          {toolbarFlags.showDensity && !toolbarFlags.compactToolbar && currentView !== 'gallery' && (() => {
            const DensityIcon = density.mode === 'compact' ? Rows4 : density.mode === 'comfortable' ? Rows3 : Rows2;
            const modeLabel =
              density.mode === 'compact'
                ? t('grid.toolbar.densityCompact', { defaultValue: 'Compact' })
                : density.mode === 'comfortable'
                  ? t('grid.toolbar.densityComfortable', { defaultValue: 'Comfortable' })
                  : t('grid.toolbar.densitySpacious', { defaultValue: 'Spacious' });
            const densityLabel = t('grid.toolbar.densityMode', { defaultValue: 'Density' });
            const ariaLabel = `${densityLabel}: ${modeLabel}`;
            const titleLabel = t('grid.toolbar.densityCycleHint', {
              defaultValue: '{{label}} (click to cycle)',
              label: ariaLabel,
            });
            return (
              <Button
                variant="ghost"
                size="sm"
                aria-label={ariaLabel}
                className={cn(
                  "hidden sm:inline-flex h-7 w-7 p-0 text-muted-foreground hover:text-primary transition-colors duration-150",
                  density.mode !== 'compact' && "text-foreground font-medium"
                )}
                onClick={density.cycle}
                title={titleLabel}
              >
                <DensityIcon className="h-3.5 w-3.5" />
              </Button>
            );
          })()}

          {/* Gallery card density — same toolbar slot, only when gallery view is active */}
          {toolbarFlags.showDensity && !toolbarFlags.compactToolbar && currentView === 'gallery' && (() => {
            const GalleryDensityIcon = galleryCardSize === 'small' ? Rows4 : galleryCardSize === 'medium' ? Rows3 : Rows2;
            const modeLabel =
              galleryCardSize === 'small'
                ? t('grid.toolbar.densityCompact', { defaultValue: 'Compact' })
                : galleryCardSize === 'medium'
                  ? t('grid.toolbar.densityComfortable', { defaultValue: 'Comfortable' })
                  : t('grid.toolbar.densitySpacious', { defaultValue: 'Spacious' });
            const densityLabel = t('grid.toolbar.densityMode', { defaultValue: 'Density' });
            const ariaLabel = `${densityLabel}: ${modeLabel}`;
            const titleLabel = t('grid.toolbar.densityCycleHint', {
              defaultValue: '{{label}} (click to cycle)',
              label: ariaLabel,
            });
            return (
              <Button
                variant="ghost"
                size="sm"
                aria-label={ariaLabel}
                className={cn(
                  "hidden sm:inline-flex h-7 w-7 p-0 text-muted-foreground hover:text-primary transition-colors duration-150",
                  galleryCardSize !== 'small' && "text-foreground font-medium",
                )}
                onClick={cycleGalleryDensity}
                title={titleLabel}
              >
                <GalleryDensityIcon className="h-3.5 w-3.5" />
              </Button>
            );
          })()}


          {/* --- Separator: Appearance | Export (wide form) --- */}
          {!toolbarFlags.compactToolbar && (toolbarFlags.showColor || toolbarFlags.showDensity) && exportEntryShown && (
            <div className="h-5 w-px bg-border/50 mx-1 shrink-0" />
          )}

          {/* Refresh — re-fetch the current view from the backend without a full page
              reload. Filters / sort / pagination / search all live in component state,
              so bumping refreshKey re-queries while preserving the view. Wide form
              only, a bar button (mobile + desktop): the default (Display) toolbar
              has no Refresh, neither on the bar nor in the panel (objectstack#35878). */}
          {toolbarFlags.showRefresh && !toolbarFlags.compactToolbar && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-primary transition-colors duration-150"
              onClick={() => setRefreshKey(k => k + 1)}
              disabled={listBusy}
              title={t('list.refresh')}
              aria-label={t('list.refresh')}
              data-testid="refresh-button"
            >
              <RotateCw className={cn('h-3.5 w-3.5', listBusy && 'animate-spin')} />
            </Button>
          )}

          {/* Export — wide form only; the Display form's footer carries it. */}
          {!toolbarFlags.compactToolbar && exportEntryShown && (
            <Popover open={showExport} onOpenChange={setShowExport}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150"
                  aria-label={t('list.export')}
                >
                  <Download className="h-3.5 w-3.5 me-1.5" />
                  <span className="hidden sm:inline">{t('list.export')}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className={cn('p-2', exportGrant ? 'w-64' : 'w-48')}>
                <div className="space-y-1">
                  {exportGrant && <ExportGrantNotice link={exportGrant} t={t} />}
                  {exportOffered && exportableFormats.map((format: any) => (
                    <Button
                      key={format}
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start h-8 text-xs"
                      disabled={exportBusy}
                      onClick={() => exportAs(format)}
                    >
                      {exportBusy
                        ? <Loader2 className="h-3.5 w-3.5 me-2 animate-spin" />
                        : <Download className="h-3.5 w-3.5 me-2" />}
                      {t('list.exportAs', { format: format.toUpperCase() })}
                    </Button>
                  ))}
                  {exportError && (
                    <div
                      className="px-2 py-1 text-xs text-destructive"
                      role="alert"
                    >
                      {exportError}
                    </div>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          )}

          {/* Sharing — a read-only lock indicator from the spec's
              `ViewSharingSchema.lockedBy`, never a button: no view-sharing
              control or endpoint exists to open, so a clickable "Share" here
              was a dead button. `lockedBy` is the spec's free string ("User
              who locked the view configuration"), rendered as written. The
              block's ownership `type` is retired (objectstack#29037): it
              claimed "Personal view" for a view everyone could read. */}
          {(() => {
            const lockedBy = sharingLockedBy(schema.sharing);
            if (!lockedBy) return null;
            const lockedLabel = t('list.sharingLockedBy', { user: lockedBy });
            return (
              <span
                className="inline-flex h-7 items-center px-2 text-muted-foreground text-xs"
                title={lockedLabel}
                data-testid="sharing-locked-by"
              >
                <Lock className="h-3 w-3 me-1" aria-hidden="true" />
                <span className="hidden sm:inline">{lockedLabel}</span>
              </span>
            );
          })()}

          {/* Print — hands off to the browser's own print dialog against the
              shared `@media print` sheet in `@object-ui/app-shell/styles.css`.
              It is NOT a PDF export: a list export produces no documents, and
              a printable document is a page that declares `print`
              (objectstack#8346). It was being accepted against "export
              PDF" requirements precisely because nothing said so
              (objectui#4462). `aria-label` + `title` carry that sentence —
              same two-attribute shape as the density button below. */}
          {schema.allowPrinting && (() => {
            const printHint = t('common.printDialogHint');
            return (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150"
                onClick={() => window.print()}
                aria-label={`${t('list.print')}: ${printHint}`}
                title={printHint}
                data-testid="print-button"
              >
                <Printer className="h-3.5 w-3.5 me-1.5" />
                <span className="hidden sm:inline">{t('list.print')}</span>
              </Button>
            );
          })()}

          {/* --- Separator: Print/Share/Export | Search --- */}
          {(() => {
            const hasLeftSideItems = schema.allowPrinting || sharingLockedBy(schema.sharing) !== undefined
              || (!toolbarFlags.compactToolbar && exportEntryShown);
            return toolbarFlags.showSearch && hasLeftSideItems ? (
              <div className="h-5 w-px bg-border/50 mx-1 shrink-0" />
            ) : null;
          })()}


          {/* Add Record (top position) */}
          {toolbarFlags.showAddRecordTop && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150"
              data-testid="add-record-button"
              aria-label={t('list.addRecord')}
              onClick={() => props.onAddRecord?.()}
            >
              <Plus className="h-3.5 w-3.5 me-1.5" />
              <span className="hidden sm:inline">{t('list.addRecord')}</span>
            </Button>
          )}
          {/* objectstack#35878 — the right end of the view bar: the list's
              search, then whatever the host puts after it (the page's
              create button and ⋮ More), or the search alone. The host may
              swap the whole end for what a selection offers. */}
          {(() => {
            const searchTools = (
              <>
            {/* Search, scoped to this list. From `sm` up an icon button opens
                a popover; below `sm` the icon expands into a field in place (the
                phone form after this popover). Both write the same term. */}
            {toolbarFlags.showSearch && (
              <Popover open={showSearchPopover} onOpenChange={setShowSearchPopover}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "hidden sm:inline-flex h-7 text-muted-foreground hover:text-foreground text-sm transition-colors duration-150",
                      // objectstack#36113 — a list narrower than 48rem keeps
                      // the icon alone, still pressed in the term's colour.
                      searchTerm ? "px-2 text-foreground font-medium @max-[48rem]/list:w-7 @max-[48rem]/list:px-0" : "w-7 p-0"
                    )}
                    data-testid="search-icon-button"
                    title={searchTerm ? `${t('list.search')}: ${searchTerm}` : t('list.search')}
                    // An icon-only button names itself (objectui#12450), the same
                    // two-attribute shape as Refresh: `title` alone is a tooltip,
                    // and with a keyword the button's text was the bare keyword.
                    aria-label={searchTerm ? `${t('list.search')}: ${searchTerm}` : t('list.search')}
                  >
                    <Search className="h-3.5 w-3.5" />
                    {/* Persisted keyword restored from storage keeps filtering after
                        navigation while the popover starts closed — surface it on the
                        trigger so the active search is visible without opening it. */}
                    {searchTerm && (
                      <span
                        className="ms-1.5 max-w-[8rem] truncate text-xs @max-[48rem]/list:hidden"
                        data-testid="search-active-keyword"
                      >
                        {searchTerm}
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[calc(100vw-2rem)] sm:w-64 p-2" data-testid="search-popover">
                  <div className="relative">
                    <Search className="absolute start-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder={t('table.search')}
                      value={searchTerm}
                      onChange={(e) => handleSearchChange(e.target.value)}
                      className="ps-7 h-8 text-xs"
                      autoFocus
                    />
                    {searchTerm && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute end-0.5 top-1/2 -translate-y-1/2 h-5 w-5 p-0 hover:bg-muted-foreground/20"
                        onClick={() => handleSearchChange('')}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            )}

            {phoneSearch}
              </>
            );
            return toolbarTrailing ? toolbarTrailing(searchTools, { export: exportDoor }) : searchTools;
          })()}
        </div>
      </div>
      )}

      {/* The condition row under the view bar (objectstack#35548): the slot
          the filter and sort conditions are drawn in. It is always there
          (objectstack#35878): with nothing set it holds the dashed 「Sort」
          and 「Filter」 buttons, so the first condition does not push the
          table down a row. One line; what does not fit scrolls sideways. */}
      {listChromeShown && !belowSm && (
        <div
          data-slot="list-condition-row"
          data-testid="list-condition-row"
          className="empty:hidden flex min-h-10 flex-nowrap items-center gap-1.5 border-b px-4 py-1.5 bg-background"
        >
          {/* objectstack#35549 / #35550: sort chips, the view's own
              conditions as locked chips, the reader's filter chips, then
              「Add filter」 and 「Reset」. It draws nothing while there is
              nothing to show, so the slot stays empty and takes no height.
              objectstack#35727: a condition the host draws as its own tag is
              no locked chip here, and 「Reset」 is drawn only while the
              reader has something of their own to reset. */}
          <ConditionChipRow
            sort={currentSort}
            sortFields={sortFields}
            onSortChange={applySort}
            filters={currentFilters}
            filterFields={filterFields}
            onFiltersChange={applyPanelFilters}
            viewFilter={authoredFilter}
            hostDrawnFields={hostDrawnConditionFields}
            dataSource={dataSource}
            shownFields={shownFieldNames}
            renderAdvanced={advancedFilterBuilder}
            onFilterOpen={() => setFilterFieldsAskedOf(schema.objectName)}
            filterAsked={filterAsked}
            renderSortLevels={() => sortPanelBody}
            onReset={conditionsDifferFromView ? handleResetConditions : undefined}
            end={conditionRowEnd}
            filterOffered={toolbarFlags.showFilters}
            renderSortPanel={toolbarFlags.showSort ? (close) => (
              <SortPanel
                fields={sortFields}
                shownFields={shownFieldNames}
                value={currentSort}
                onChange={applySort}
                onDone={close}
                footer={sortPanelNote}
                renderAdvanced={() => sortPanelBody}
              />
            ) : undefined}
          />
        </div>
      )}

      {/* Filters Panel - Removed as it is now in Popover */}

      {/* objectstack#32631 — a level of the reader's grouping the server
          refuses as a group key is left out of the query (see
          `unstoredGroupingFields`); this line says so, and its button writes
          the grouping without it, through the editors' own door. */}
      {unstoredGroupingFields.length > 0 && (
        <div
          role="status"
          data-testid="list-grouping-unstored-notice"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {t('list.groupingUnstoredNotice', {
              fields: unstoredGroupingFields
                .map((field) => allFields.find((f) => f.name === field)?.label
                  || tFieldLabel(field, objectDef?.fields?.[field]?.label || field))
                .join(', '),
              defaultValue: 'This list cannot be grouped by {{fields}}: its value is calculated when shown, not stored. The list is shown without that grouping.',
            })}
          </span>
          <Button
            variant="outline"
            size="sm"
            className={cn('h-6 px-2 text-xs', PHONE_TOUCH_TARGET)}
            data-testid="list-grouping-unstored-remove"
            onClick={() => changeGrouping(groupingConfig)}
          >
            {t('list.groupingUnstoredRemove', { defaultValue: 'Remove from grouping' })}
          </Button>
        </div>
      )}

      {/* objectstack#34807 — a sort or filter naming a field that exists only
          in the draft preview is left out of the query (see
          `draftOnlyQueryDrops`); this line says so, instead of the data door
          refusing the whole list. */}
      {draftOnlyQueryDrops.length > 0 && (
        <div
          role="status"
          data-testid="list-draft-only-query-notice"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {t('list.draftOnlyQueryDropped', {
              fields: draftOnlyQueryDrops
                .map((field) => allFields.find((f) => f.name === field)?.label
                  || tFieldLabel(field, objectDef?.fields?.[field]?.label || field))
                .join(', '),
            })}
          </span>
        </div>
      )}

      {/* objectstack#34901 — the fields a disabled package withholds that this
          view names (`withheldViewRefs`): each is left out of every request
          and its column is not drawn; this line says why. */}
      {withheldViewRefs.length > 0 && (
        <div
          role="status"
          data-testid="list-withheld-fields-notice"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {t('list.withheldFieldsLeftOut', { fields: withheldViewRefs.join(', ') })}
          </span>
        </div>
      )}

      {/* objectstack#43834: a condition on a related record's field that is no
          longer there, or that this reader may not read, is left out of every
          query (`relatedScope.gone`); its chip is marked, and this line says
          the rows are not filtered by it. */}
      {relatedScope.gone.size > 0 && (
        <div
          role="status"
          data-testid="list-related-condition-notice"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('list.relatedConditionLeftOut')}</span>
        </div>
      )}

      {refreshFailed && (
        <ListRefreshFailedNotice
          message={t('list.refreshFailed')}
          retryLabel={t('list.retry')}
          onRetry={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {/* View Content */}
      <div key={currentView} className="flex-1 min-h-0 bg-background relative overflow-hidden animate-in fade-in-0 duration-200">
        {/* Re-fetch indicator: thin top progress bar shown when refreshing
            existing data (filter/sort/search change). Skipped during the
            initial load — the full skeleton below handles that case. A grid
            that fetches for this list holds the rows itself, so it is the grid
            that says it is asking again (objectstack#42687). */}
        <RefreshIndicator active={(loading && data.length > 0) || groupedGridLoad.refreshing} ariaLabel={t('list.refreshing')} />
        {/* Empty state is rendered here ONLY for tabular/list-like views.
            Structural views (kanban/calendar/gallery/gantt/timeline/map) own
            their own empty rendering so their column/lane/grid structure
            stays visible — otherwise users see a generic "No items found"
            on Task Board / Calendar etc. even though the view exists. */}
        {/* Loading state — shown when fetching with no data yet. Rendered at
            the ListView level so every inner view (grid/kanban/calendar/...)
            gets a consistent indicator instead of momentarily showing an
            empty state on slow networks. */}
        {/* objectui#10881 — a grouped grid this data source cannot count is
            refused before it is mounted, with the grid's own sentence (see
            `groupingNeedsHeaderQuery`). No Retry: the verdict is a property
            of the data source, so a retry re-reaches the same refusal. The
            toolbar stays, and removing the grouping there lifts it. */}
        {groupingNeedsHeaderQuery ? (
          <DataErrorState
            role="alert"
            data-testid="list-grouping-needs-header-query"
            className="h-full min-h-[200px] p-8 gap-1 [&>h3]:text-lg [&>h3]:font-medium [&>h3]:text-foreground [&>p]:max-w-md"
            icon={<AlertTriangle className="h-12 w-12 text-destructive/60" />}
            iconWrapperClassName="mb-3"
            title={t('list.loadErrorTitle')}
            message={t('grid.grouping.needsHeaderQuery')}
          />
        ) : drawsLoadError ? (
          <DataErrorState
            // This panel IS the load failure, and since objectui#7143 it is
            // rendered by the component named for that — `DataErrorState` —
            // rather than borrowing `DataEmptyState` for its layout. The two
            // primitives share a layout and differ by declared role, so the
            // migration moved no pixels: the only rendered changes are two
            // `data-slot` renames — this node's, from `data-empty-state` to
            // `data-error-state`, and the icon wrapper's to match.
            //
            // `role="alert"` stays spelled out here, as objectui#7132 left it.
            // It is now the primitive's own default rather than an override, and
            // it is kept at the call site on purpose: this panel must announce a
            // 403 or an outage as an alert whatever the component it is drawn
            // with, and that property is pinned against THIS call site.
            role="alert"
            data-testid="list-error-state"
            data-error-kind={loadErrorKind}
            className="h-full min-h-[200px] p-8 gap-1 [&>h3]:text-lg [&>h3]:font-medium [&>h3]:text-foreground [&>p]:max-w-md"
            icon={loadErrorKind === 'network'
              ? <AlertTriangle className="h-12 w-12 text-destructive/60" />
              : <ShieldAlert className="h-12 w-12 text-destructive/60" />}
            iconWrapperClassName="mb-3"
            title={relatedRefusalCopy ? relatedRefusalCopy.title : t(
              loadErrorKind === 'api-disabled' ? 'list.loadErrorApiDisabledTitle'
                : loadErrorKind === 'forbidden' ? 'list.loadErrorForbiddenTitle'
                  : loadErrorKind === 'unauthorized' ? 'list.loadErrorUnauthorizedTitle'
                    : loadErrorKind === 'rejected' ? 'list.loadErrorRejectedTitle'
                      : 'list.loadErrorTitle',
            )}
            // A refused search term shows the server's sentence: it names the
            // object and the two remedies, and clearing the term (the toolbar
            // box stays) is the reader's way out (objectui#12966).
            // A server that answered a plain failure (kind `network`: no special
            // verdict) is quoted, with its code below — the network sentence is
            // only for a request that got no answer (objectstack#29704).
            message={loadErrorIsSearchRefusal ? loadError
              : relatedRefusalCopy ? relatedRefusalCopy.message
              : loadErrorKind === 'rejected' && refusedFieldCopy ? refusedFieldCopy
              : loadErrorKind === 'network' && loadErrorAnswer ? loadErrorAnswer.message
              : t(
              loadErrorKind === 'api-disabled' ? 'list.loadErrorApiDisabledMessage'
                : loadErrorKind === 'forbidden' ? 'list.loadErrorForbiddenMessage'
                  : loadErrorKind === 'unauthorized' ? 'list.loadErrorUnauthorizedMessage'
                    : loadErrorKind === 'rejected' ? 'list.loadErrorRejectedMessage'
                      : 'list.loadErrorMessage',
            )}
          >
            {/* The retry control rides `children`, not `onRetry`: the built-in
                button carries neither this `data-testid` nor the RotateCw glyph,
                and `children` renders at the identical position `action` did on
                the empty state. `DataErrorState` grew three icon props for this
                migration and no fourth — an `action` prop would be a second
                spelling of an affordance it already has. */}
            {loadErrorKind === 'network' && loadErrorAnswer?.code ? (
              <code
                data-testid="list-error-code"
                className="mb-3 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
              >
                {loadErrorAnswer.code}
              </code>
            ) : null}
            {loadErrorKind === 'api-disabled' || loadErrorKind === 'forbidden' || loadErrorRelated ? null : (
              // No Retry for an `enable`-block denial or a permission refusal
              // (403). Neither verdict is one a retry can change (the first is
              // a pure function of the object's metadata, the second a grant
              // only an administrator can give), so every retry re-fetches the
              // identical refusal (as it does for a refused related-record
              // condition, objectstack#43834, and for any refused field the
              // object has, objectstack#45129) — offering the button is the same wrong
              // advice as "check your connection", just spelled as a control.
              // A transient failure (network, 5xx) keeps it.
              <Button
                variant="outline"
                size="sm"
                data-testid="list-error-retry"
                onClick={() => setRefreshKey((k) => k + 1)}
              >
                <RotateCw className="h-4 w-4 me-1.5" />
                {t('list.retry')}
              </Button>
            )}
          </DataErrorState>
        ) : drawsLoading ? (
          // [objectui#12081] Not over a windowed calendar: the calendar holds
          // the date it shows, and this panel would unmount it, so a refetch
          // after moving to an empty month would reopen it on today. It draws
          // its own loading state from the `loading` it is handed below.
          // objectstack#39927 — the first load in the grid draws the route
          // skeleton's table rows in place; see `ListLoadingState`.
          <ListLoadingState firstLoad={firstLoad} returning={returning} view={currentView} label={t('list.loading')} />
        ) : drawsEmptyState ? (
          // objectui#12217 — the gallery draws the grid's empty state, through
          // the one shared component: the authored `emptyState`, resolved
          // against the display locale, otherwise the localized `list.*` copy.
          // It used to hand the empty list to `ObjectGallery`, which drew a
          // hard-coded English line and never read the view's `emptyState`.
          // The tree takes the same branch: `ObjectTree` reads no `emptyState`
          // and drew the generic `common.noData`. This component's fetch runs
          // with the very filter the tree's own query is handed
          // (`selfQueryFilter`) and no search term (`searchlessViewOnScreen`),
          // so an empty `data` is the tree's empty answer too.
          <ListEmptyState
            title={schema.emptyState?.title}
            message={schema.emptyState?.message}
            // objectui#5935: the authored name is normalised through the ONE
            // icon seam. This site once had its own inline `split('-')` and no
            // rename map, so `home` and every snake_case spelling fell through
            // to the fallback here while resolving elsewhere. What an
            // unresolvable name draws is the empty state's own decision.
            icon={resolveIcon(schema.emptyState?.icon)}
            // objectui#12270 — the authored `{ label, url }` link, followed
            // through the action runner by the one shared `EmptyStateLink`.
            link={schema.emptyState?.link}
            hostAction={emptyStateAction}
            // What the view itself brings: its `filter`, the chips or the tab it
            // turns on, a saved view's own panel rows (objectstack#44879).
            // `hasUserQuery` below wins once the reader changes one of them.
            hasBaseFilter={hasDeclaredFilter(authoredFilter) || appliedUserFilterConditions.length > 0 || appliedFilterGroup(appliedFilters).conditions.length > 0}
            // objectstack#25898 — a "my …" view (its filter names the caller).
            baseFilterNamesCurrentUser={filterNamesCurrentUser([authoredFilter, appliedUserFilterConditions, appliedFilters?.conditions], filterScope.currentUserId)}
            // objectstack#25898 — the `listNew` row of the affordance-to-grant
            // map, the verdict the page's own New reads; asked only once the
            // permission answer has loaded, since an unloaded provider answers
            // every grant closed. Unknown keeps today's copy.
            mayCreate={affordancePerms.isLoaded
              ? resolveAffordance('listNew', { objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms: affordancePerms }).allowed
              : undefined}
            // The USER's query (objectui#11687): the search box, and the
            // user-filter chips and filter-panel conditions once they differ
            // from the ones the view opens with (objectstack#44879). What the
            // view itself brings is `hasBaseFilter`, not this.
            hasUserQuery={
              !!(searchTerm && searchTerm.trim()) ||
              (chipsChanged && appliedUserFilterConditions.length > 0) ||
              appliedQueueSittingConditions.length > 0 ||
              // A panel row with no value yet is not the user's query
              // (objectstack#27520): the list is not "no matches" for it.
              (panelFiltersChanged && Array.isArray(appliedFilters?.conditions) && appliedFilterGroup(appliedFilters).conditions.length > 0)
            }
            // objectstack#27520 row 17 — the empty list offers Create whenever
            // the host hands a create path (the console hands its header New's
            // create only when that New is offered, objectui#13089) and the
            // user may create (`mayCreate`). The view no longer has to author
            // an inline `addRecord` block for an empty list to say how to
            // start; an author's explicit `addRecord: { enabled: false }`, or
            // `userActions.addRecordForm: false`, still withholds it.
            onAddRecord={toolbarFlags.emptyStateAddRecord ? () => props.onAddRecord?.() : undefined}
            // objectstack#27520 row 7 — the search persists across
            // navigation, so a user can come back to a list their own search
            // emptied: the empty state offers the way out.
            onClearSearch={searchTerm && searchTerm.trim() ? () => {
              leaveForToolbar(0, document.activeElement);
              handleSearchChange('');
            } : undefined}
            // objectstack#28908 — a filter the reader applied (the panel's
            // finished conditions, the user-filter chips, the queue toggle) is
            // part of the empty query: the one clear action removes it, the
            // search with it.
            onClearFilters={
              userFilterChipsClearable ||
              appliedQueueSittingConditions.length > 0 ||
              (Array.isArray(appliedFilters?.conditions) && appliedFilterGroup(appliedFilters).conditions.length > 0)
                ? () => {
                    leaveForToolbar(0, document.activeElement);
                    handleClearReaderQuery();
                  }
                : undefined
            }
            t={t}
            displayLocale={displayLocale}
          />
        ) : null}
        {/* objectstack#44673 — the view, unless a panel stands in its place. A
            grid whose bulk action dialog is open stays beside the panel.
            objectstack#46431 — `ReferenceReads`: one read of the records the
            cells name, not one per row, whichever posture draws them. */}
        <ReferenceReads>
        {drawsPanel && !bulkDialogOpen ? null : compactPosture ? (
          // objectui#12703 — the compact posture's rows, in place of the grid:
          // no row-number column, no header row, no pager.
          <ListViewCompactRows
            rows={data}
            fields={effectiveFields}
            objectName={schema.objectName}
            objectDef={objectDef}
            relatedColumn={relatedColumn}
            onRowClick={navigation.handleClick}
          />
        ) : cappedPosture ? (
          // objectstack#26613 — the capped posture's rows, in place of the
          // grid: the view's first four columns, no row-number column, no pager.
          <ListViewCappedRows
            rows={data}
            fields={cappedFields}
            objectName={schema.objectName}
            objectDef={objectDef}
            relatedColumn={relatedColumn}
            total={settledTotal}
            onRowClick={navigation.handleClick}
          />
        ) : (
          <GridFieldAuthoringProvider value={gridAuthoring}>
          <SchemaRenderer
            schema={viewComponentSchema}
            {...props}
            {...(gridOwnsGroupedFetch || kanbanLanesPaged
              // Withheld, not dropped. See `gridOwnsGroupedFetch` for the
              // grouped grid, which a window of rows would turn back into
              // page-scoped grouping (objectui#7189), and `kanbanLanesPaged`
              // for the board, which it would turn back into a board of one
              // page (objectui#12619).
              ? {}
              : { data })}
            {...(kanbanLanesPaged
              // objectui#12619 — the board pages its own lanes: it is handed
              // the toolbar term to query with and this component's refresh
              // signal (the Refresh button, a host's `refreshTrigger`), host
              // props both, never node keys.
              ? {
                  lanePaging: {
                    search: searchTerm,
                    ...(searchFieldsSent && searchFieldsSent.length > 0
                      ? { searchFields: searchFieldsSent }
                      : {}),
                    reloadKey: `${refreshKey}:${String(schema.refreshTrigger ?? '')}`,
                  },
                }
              : {})}
            {...(kanbanLaneStatisticHosted && viewComponentSchema.type === 'object-kanban'
              // objectstack#36871 — the board is handed this component's
              // window, and with it the query of that window, so its lane
              // statistic covers every record of each lane, not the window:
              // the toolbar term and this component's refetch signal (the
              // Refresh button, a host's `refreshTrigger`, a declared write).
              // Host props, never node keys. See `kanbanLaneStatisticHosted`.
              ? {
                  laneStatisticQuery: {
                    search: searchTerm,
                    ...(searchFieldsSent && searchFieldsSent.length > 0
                      ? { searchFields: searchFieldsSent }
                      : {}),
                    reloadKey: `${refreshKey}:${String(schema.refreshTrigger ?? '')}:${busNonce}:${quietChanges}`,
                  },
                }
              : {})}
            {...(viewComponentSchema.type === 'object-kanban' && kanbanOwnerFieldOf(objectDef)
              // objectui#12619 — the owner field the object declares, for the
              // avatar on each card (a host prop; the board guesses none).
              ? { ownerField: kanbanOwnerFieldOf(objectDef) }
              : {})}
            {...(gridOwnsGroupedFetch
              // objectui#11021 — the grid that groups on the server queries for
              // itself, so it is handed the toolbar term to query with (an
              // empty one too: the term is this component's, never the grid's).
              // objectstack#42687 — and this component's refresh signal, with
              // where to say how its load stands. A failure draws the panel
              // above in the grid's place; Retry asks again.
              ? {
                  search: searchTerm,
                  hostedFetch: {
                    reloadKey: `${refreshKey}:${String(schema.refreshTrigger ?? '')}`,
                    onLoadChange: (load) => {
                      groupedGridLoad.report(load.status);
                      // A grid kept beside the panel (objectstack#44673) tells
                      // its failure after every render: it is shown once, and
                      // goes when the grid has an answer.
                      if (load.status === 'failed') {
                        if (!loadError) showLoadFailure(load.error);
                      } else if (loadError && (load.status === 'ready' || load.status === 'empty')) {
                        setLoadError(null);
                      }
                    },
                  } satisfies GroupedGridHostedFetch,
                }
              : {})}
            {...(viewComponentSchema.type === 'object-grid' && objectDef?.fields
              // objectui#10657 — the grid is handed the rows this component
              // fetched, so they paint before the grid's own read of the
              // object definition settles; until then an untyped column over a
              // `password` / `secret` field has no type, and the grid can only
              // withhold it. This component read that definition BEFORE its
              // rows (the data fetch waits for `objectDefLoaded`), so it hands
              // the field catalogue down with them and the grid has no window
              // at all. `objectFields` is the host channel for the catalogue
              // (decision batch #70): `SchemaRenderer` refuses an AUTHORED
              // one, and this React prop is not authored. Only the grid reads
              // it, so only the grid is handed it.
              ? { objectFields: objectDef.fields }
              : {})}
            {...(onRowsChange && rowGroupsSource === 'grid' && viewComponentSchema.type === 'object-grid'
              // objectstack#28461 — the grouped grid's open groups and their
              // rows, on the grid's host channel (a React prop, never a node key).
              ? { onRowGroupsChange: handleGridRowGroups }
              : {})}
            {...(onRowsChange && rowGroupsSource === 'kanban' && viewComponentSchema.type === 'object-kanban'
              // objectstack#28461 — the board's open lanes and their cards, on
              // the board's host channel (a React prop, never a node key).
              ? { onRowGroupsChange: handleBoardRowGroups }
              : {})}
            {...(viewComponentSchema.type === 'object-kanban' && boardLaneMenu
              // objectstack#36370 — the lane header's 「⋯」 and 「+」, on the
              // board's host channel (a React prop, never a node key).
              ? { laneMenu: boardLaneMenu }
              : {})}
            {...(viewComponentSchema.type === 'object-grid'
              // objectstack#44673 — on the grid's host channel (a React prop,
              // never a node key).
              ? { bulkDialogHost: { onOpenChange: setBulkDialogOpen, dialogOnly: drawsPanel } satisfies ObjectGridComponentProps['bulkDialogHost'] }
              : {})}
            {...(viewComponentSchema.type === 'object-grid' && rowAdornment
              // objectui#13330 — the host's node beside each row's title, on
              // the grid's host channel (a React prop, never a node key).
              ? { rowAdornment }
              : {})}
            {...(viewComponentSchema.type === 'object-grid' && recordLinkAdornment
              // objectstack#26681 — the host's node beside each row's record
              // link, on the grid's host channel (a React prop, never a node key).
              ? { recordLinkAdornment }
              : {})}
            {...(viewComponentSchema.type === 'object-grid' && openReferencedRecord
              // objectstack#36015 — a lookup chip opens its record in the host's
              // place, on the grid's host channel (a React prop, never a node key).
              ? { openReferencedRecord }
              : {})}
            {...(viewComponentSchema.type === 'object-grid'
              // objectstack#35684 — the list page's grid selects a cell on a
              // click and edits on double-click, Enter or typing, on the
              // grid's host channel (a React prop, never a node key).
              // objectstack#35876 — and its column header opens the column
              // menu instead of sorting on a click.
              ? { cellSelection: true, headerMenu: true }
              : {})}
            {...(viewComponentSchema.type === 'object-grid'
              // objectstack#35955 — the column menu's "Hide column" is the
              // hide-fields eye's choice (`hideColumnFromMenu`), on the grid's
              // host channel (a React prop, never a node key).
              // objectstack#43834 — its "Filter by this column" needs the
              // condition row, which holds the filter panel.
              ? {
                  onColumnHide: hideColumnFromMenu,
                  ...(toolbarFlags.showFilters && !belowSm ? { onColumnFilter: filterByColumnFromMenu } : {}),
                }
              : {})}
            {...(ROW_OPENS_RECORD_VIEW_TYPES.has(viewComponentSchema.type) && rowOpensRecord !== undefined
              // objectstack#33317, objectstack#33548 — whether the host's row
              // click opens anything, on the view's host channel (a React
              // prop, never a node key).
              ? { rowOpensRecord }
              : {})}
            {...(viewComponentSchema.type === 'object-grid' && editingHeld ? { editingHeld } : {})}
            // [objectui#12081] A windowed calendar keeps drawing while the
            // next window loads (the refresh bar above says so), and shows its
            // own loading state only when it has nothing to draw.
            loading={calendarWindowed ? loading && data.length === 0 : loading}
            onRowSelect={setSelectedRows}
            {...((paginate && serverTotal != null) || infiniteScroll
              ? {
                  // Drive the flat grid's single (DataTable) pager from the
                  // server: it renders THIS window as the current page, the real
                  // total sets the page count, and turning the page asks ListView
                  // to refetch the next window. One pager, server-backed (objectstack-ai/objectstack#2212).
                  manualPagination: true,
                  rowCount: serverTotal ?? data.length,
                  ...(infiniteScroll
                    ? {
                        // objectstack#35554 — no pager: every loaded window is
                        // one page of rows, the grid asks for the next as it
                        // nears its end, and `rowCount` stays the match total.
                        page: 1,
                        pageSize: Math.max(data.length, effectivePageSize),
                        onPageChange: () => {},
                        onLoadMore: loadMoreRows,
                        hasMoreRows,
                        scrollRestoreKey,
                      }
                    : {
                        page: serverPage,
                        pageSize: effectivePageSize,
                        onPageChange: (p: number) => setServerPage(p),
                        onPageSizeChange: (n: number) => { setDynamicPageSize(n); setServerPage(1); },
                      }),
                  // …and its sort from the same place (#3106). The column
                  // headers and the toolbar's sort builder are two controls over
                  // ONE `currentSort`, so a header click is a shortcut into the
                  // builder rather than a second, page-local sort with its own
                  // rules. That is what makes "priority of a header sort vs. the
                  // saved view's sort" a non-question: there is one sort.
                  sort: currentSort,
                  onSortChange: handleHeaderSort,
                  // …and the query itself (objectui#4501). The grid's
                  // cross-page "select all N matching" re-issues it to collect
                  // the whole match set; on this path the grid never ran a
                  // fetch, so without this it had no query to replay and asked
                  // the server for the unfiltered object. Handed down here
                  // rather than anywhere else because this block IS the
                  // handoff: the window, its total, its page — and what was
                  // asked to get them.
                  findParams: lastFindParams,
                }
              : {})}
          />
          </GridFieldAuthoringProvider>
        )}
        </ReferenceReads>
      </div>

      {/* objectui#12081 — the hosted calendar's window stopped at the platform
          ceiling (objectui#7210, ruling a′): it draws the first N, and this
          says so, with both numbers. Under the calendar, as the chart's
          footnote sits under the chart (objectui#7148); renders nothing when
          the window fit. */}
      {calendarWindowed && calendarCeiling && <NonGridRowCeilingNote result={calendarCeiling} />}

      {/* Add Record (bottom position) */}
      {toolbarFlags.showAddRecordBottom && listChromeShown && (
        <div className="border-t px-2 sm:px-4 py-1 bg-background shrink-0">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-muted-foreground hover:text-primary text-xs transition-colors duration-150"
            data-testid="add-record-button"
            aria-label={t('list.addRecord')}
            onClick={() => props.onAddRecord?.()}
          >
            <Plus className="h-3.5 w-3.5 me-1.5" />
            <span className="hidden sm:inline">{t('list.addRecord')}</span>
          </Button>
        </div>
      )}

      {/* Bulk Actions Bar — skip for grid view since ObjectGrid renders its own BulkActionBar */}
      {nonGridBulkBar.drawn.length > 0 && selectedRows.length > 0 && currentView !== 'grid' && (
        <div
          className="border-t border-primary/30 px-4 py-2 flex items-center gap-2 text-xs bg-primary/10 text-foreground shrink-0 shadow-sm"
          role="region"
          aria-label={t('grid.bulkActions', { defaultValue: 'Bulk actions' })}
          data-testid="bulk-actions-bar"
        >
          <CheckSquare className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="font-medium">
            {t('grid.bulkSelected', { count: selectedRows.length, defaultValue: '{{count}} selected' })}
          </span>
          <div className="flex items-center gap-1.5 ms-3">
            {nonGridBulkBar.drawn.map(({ name: action, label }) => {
              const actionStr = action.toLowerCase();
              const isDestructive = actionStr.includes('delete') || actionStr.includes('remove') || actionStr.includes('destroy');
              const Icon = isDestructive ? Trash2 : null;
              // [objectui#4420] The built-in `delete` runs over the ALLOWED
              // SUBSET — the records `userActions.delete.visibleWhen` admits —
              // never the raw tick list. The button itself is untouched by the
              // predicate (ruled: never hidden, never disabled); what shrinks
              // is what it acts on, and the notice below owns up to it. Only
              // the canonical `delete` is filtered: every other id routes
              // through the action runner with its own gates.
              const rowsForAction = actionStr === 'delete'
                ? (bulkDeleteEligibility.eligible as any[])
                : selectedRows;
              return (
                <Button
                  key={action}
                  variant={isDestructive ? 'destructive' : 'outline'}
                  size="sm"
                  className="h-7 px-2.5 text-xs gap-1.5"
                  onClick={() => props.onBulkAction?.(action, rowsForAction)}
                  data-testid={`bulk-action-${action}`}
                >
                  {Icon && <Icon className="h-3 w-3" />}
                  {label ?? tActionLabel(action)}
                </Button>
              );
            })}
          </div>
          {/* [objectui#4420] The report half of the ruling, on the surface that
              has one. This bar dispatches straight through `onBulkAction` — it
              never opens `BulkActionDialog`, so there is no confirm step to
              carry the grid's `bulk-skipped-notice`; the bar states it up
              front instead, which also makes the all-excluded case a legible
              refusal BEFORE the click rather than a dead press. Same testid as
              the dialog's slot: one name for one fact, whichever surface says
              it. */}
          {bulkDeleteEligibility.skipped > 0
            && nonGridBulkBar.drawn.some(({ name }) => name.toLowerCase() === 'delete') && (
            <span
              className="text-muted-foreground ms-3"
              data-testid="bulk-skipped-notice"
            >
              {/* The grid dialog's own key, deliberately: this is the same
                  sentence about the same fact, already translated in every
                  locale pack. A `list.*` alias would be a second spelling of
                  one string — ten packs to keep in step for no new meaning. */}
              {t('grid.bulk.skippedIneligible', {
                count: bulkDeleteEligibility.skipped,
                defaultValue: `${bulkDeleteEligibility.skipped} selected record(s) are not eligible for this action and will be skipped.`,
              })}
            </span>
          )}
          {/* The records someone else owns, where the caller may delete only their own: the grid dialog's own sentence. */}
          {bulkDeleteEligibility.notOwned > 0
            && nonGridBulkBar.drawn.some(({ name }) => name.toLowerCase() === 'delete') && (
            <span
              className="text-muted-foreground ms-3"
              data-testid="bulk-not-owned-notice"
            >
              {t('grid.bulk.skippedNotOwned', {
                count: bulkDeleteEligibility.notOwned,
                defaultValue: `${bulkDeleteEligibility.notOwned} selected record(s) are not owned by you and will be skipped.`,
              })}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs ms-auto gap-1"
            onClick={() => setSelectedRows([])}
          >
            <X className="h-3 w-3" />
            {t('list.clear')}
          </Button>
        </div>
      )}

      {/* Record count status bar (Airtable-style). One footer row
          (objectui#12528): the count at the left, the grid's column summaries
          at the right of the same row, truncated with the full text as their
          tooltip when they do not fit. */}
      {/* The compact posture prints its count in its header (objectui#12703),
          the capped one in its 「View all N」 link (objectstack#26613). */}
      {listChromeShown && (recordCountTextShown || dataLimitWarningShown || boardRecordCountShown) && (
        <div
          className="border-t px-4 py-2 flex items-center gap-3 text-xs text-muted-foreground bg-background shrink-0"
          data-testid="record-count-bar"
        >
          {boardRecordCountShown && (
          <span className="shrink-0 font-medium text-foreground/80">
            {t('list.recordCount', { count: fetchedTotal })}
          </span>
          )}
          {recordCountTextShown && (
          <span className="shrink-0 font-medium text-foreground/80">
            {/* Under server pagination `data` is only the current page, so the
                honest record count is the server's grand total (#586). When the
                whole result set is in memory, serverTotal is null and data.length
                already IS the total. */}
            {/* One count family (objectui#11445): i18next picks the CLDR slot. */}
            {/* A windowed calendar's rows are the dates it draws, not the view
                (objectstack#27355): its count says so rather than read as the
                view's total. */}
            {calendarWindowed
              ? t('list.calendarRecordCount', { count: data.length })
              : t('list.recordCount', { count: recordCountFigure })}
          </span>
          )}
          {/* The cap warning is about rows the user CANNOT REACH. A paged grid
              with a known total can reach them all through its pager, so the
              warning stays off there — the gate the fetch used to apply when it
              wrote this flag (objectui#7394). */}
          {dataLimitWarningShown && (
            <span className="text-amber-600" data-testid="data-limit-warning">
              {t('list.dataLimitReached', { limit: effectivePageSize })}
            </span>
          )}
          {/* Grid view delegates the rows-per-page selector to the DataTable's
              own server-driven pager (ObjectGrid passes pagination.pageSizeOptions
              straight through). Rendering a second selector here produced a
              duplicate control, so for grid we suppress it and only keep this
              fallback selector for pager-less views (gallery/kanban/calendar).
              It is the shared `Select` (objectui#11865): a size in force that
              is not one of the options shows as itself, not as the first one. */}
          {/* Not on a windowed calendar either (objectui#12081): its fetch walks
              the date window in fetch batches, so a page size changes nothing
              it draws. */}
          {/* Nor on a board that pages its own lanes (objectui#12619): each
              lane asks its own page, so a page size changes nothing it draws. */}
          {currentView !== 'grid' && !calendarWindowed && !kanbanLanesPaged && schema.pagination?.pageSizeOptions && schema.pagination.pageSizeOptions.length > 0 && (
            <div className="ms-auto flex items-center gap-2">
              <span>{t('table.rowsPerPage', { defaultValue: 'Rows per page' })}</span>
              <ListOptionPicker
                className="h-7 w-[72px] px-2 text-xs"
                testId="page-size-selector"
                value={String(effectivePageSize)}
                options={schema.pagination.pageSizeOptions.map((size: any) => ({ value: String(size), label: String(size) }))}
                onPick={(size) => {
                  const newSize = Number(size);
                  setDynamicPageSize(newSize);
                  if (props.onPageSizeChange) props.onPageSizeChange(newSize);
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Navigation Overlay (the drawer) */}
      {navigation.isOverlay && (
        <NavigationOverlay
          {...navigation}
          title={detailTitle}
        >
          {(record) => {
            // objectui#13458 — the same payload the grid, tree, kanban, calendar
            // and gantt overlays mount, in place of a raw key/value dump: declared
            // labels, typed widgets, `hidden` honoured, the object's field order.
            // Read-only, as on the grid and the tree: capability is handler
            // presence, and this view hands the panel no write path.
            const recordId = record.id ?? record._id;
            if (schema.objectName && (typeof recordId === 'string' || typeof recordId === 'number')) {
              return (
                <div className="px-6 pt-6 pb-6">
                  <RecordDetailPanel
                    record={record}
                    objectName={schema.objectName}
                    recordId={recordId}
                    dataSource={dataSource}
                    objectSchema={objectDef}
                    onClose={navigation.close}
                  />
                </div>
              );
            }
            // No addressable record (inline rows with no object name or id): the
            // panel needs both, so the plain reading of the row is the answer.
            return (
              <div className="space-y-3">
                {Object.entries(record).map(([key, value]) => (
                  <div key={key} className="flex flex-col">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {key.replace(/_/g, ' ')}
                    </span>
                    <span className="text-sm">{String(value ?? '—')}</span>
                  </div>
                ))}
              </div>
            );
          }}
        </NavigationOverlay>
      )}
      {editedField !== null && fieldEditing && (
        <FieldEditPopover key={editedField} field={editedField} editing={fieldEditing} onClose={() => setEditedField(null)} />
      )}
    </div>
    </OpenRowEditsContext.Provider>
    </OwnWritesContext.Provider>
  );
});

ListView.displayName = 'ListView';

/** The columns a view declares `hidden: true`, by name (objectstack#48000). */
function authoredHiddenColumnNames(columns: unknown): string[] {
  if (!Array.isArray(columns)) return [];
  return columns
    .filter((c) => !!c && typeof c === 'object' && (c as { hidden?: unknown }).hidden === true)
    .map((c) => columnIdentity(c))
    .filter((name): name is string => !!name);
}

/** `columns` without the `hidden: true` of the named ones, the reader's to draw; `columns` itself when none is named. */
function columnsShownAgain<T>(columns: T, shown: readonly string[]): T {
  if (shown.length === 0 || !Array.isArray(columns)) return columns;
  return columns.map((c) => {
    if (!c || typeof c !== 'object' || !shown.includes(columnIdentity(c) ?? '')) return c;
    const { hidden: _hidden, ...rest } = c as Record<string, unknown>;
    return rest;
  }) as T;
}

/**
 * What each shown record-mode amount column needs on its row for its currency
 * (ADR-0144 D2), through `recordCurrencyReadField`: the sibling code field, or
 * the `master_detail` a parent path starts with (`expand: true`). A column
 * whose field the principal may not read is dropped where its own name is, and
 * the field it pulls passes the projection's own gates.
 */
function shownRecordCurrencyReads(
  columns: unknown,
  fields: Readonly<Record<string, unknown>> | null | undefined,
): { field: string; expand: boolean }[] {
  if (!Array.isArray(columns) || !fields || typeof fields !== 'object') return [];
  const out: { field: string; expand: boolean }[] = [];
  for (const entry of columns) {
    if (entry && typeof entry === 'object' && (entry as { hidden?: unknown }).hidden === true) continue;
    const name = columnIdentity(entry);
    const read = name ? recordCurrencyReadField(fields[name] as Parameters<typeof recordCurrencyReadField>[0]) : undefined;
    if (read) out.push({ field: read.field, expand: read.expand });
  }
  return out;
}
