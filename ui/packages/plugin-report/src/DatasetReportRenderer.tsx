// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DatasetReportRenderer
 *
 * Renders a spec `Report` that binds to a semantic-layer `dataset` (ADR-0021
 * single-form) instead of an inline `objectName` + `columns` query. The report
 * selects dimensions (`rows`, and for matrix also `columns`) and measures
 * (`values`) BY NAME and runs them through `dataSource.queryDataset` — the
 * same governed path dataset-bound dashboard widgets and the dataset preview
 * use, so the numbers (and the server-resolved dimension display labels)
 * match everywhere.
 *
 * - `tabular` → the selection as a simple list (`rows` + `values`), no totals.
 * - `summary` → the same table plus a SERVER-computed grand-total footer
 *   (`totals: { groupings: [[]] }`) — the declared type picks the branch
 *   (#2941), the data shape never does. With two or more `rows` levels it
 *   also asks for every proper prefix of `rows` (`[[a], []]` for `[a, b]`)
 *   and draws each outer group as a header row, its inner rows (the outer
 *   value not repeated) and a SERVER-computed subtotal row
 *   (objectstack-ai/objectstack#27975). `hideSubtotals` asks for the grand
 *   total alone and draws the flat table above it (objectstack#46774).
 * - `matrix` → a true cross-tab (ADR-0021 D2): `rows` down × `columns`
 *   across, measures in the cells. One dataset query over all dimensions,
 *   pivoted client-side. Totals (per-row subtotals, per-column subtotals,
 *   grand total) are SERVER-supplied: the selection asks for
 *   `totals: { groupings: [rows, columns, []] }` and the renderer only
 *   places the returned pre-aggregated rows. It never re-aggregates bucketed
 *   values client-side — measures like `avg` cannot be recombined without
 *   drifting from the semantic layer (the ADR-0021 governance red line) —
 *   so an older server that returns no `totals` renders the plain cross-tab
 *   with no totals row/column. A matrix without `columns` degrades to the
 *   flat grouped table.
 * - `chart` (any non-joined type) → the embedded chart, its own
 *   `chart.xAxis` × `chart.yAxis` dataset query (`[xAxis, seriesBy]` when a
 *   `seriesBy` split is authored): above the grouped / flat table, below the
 *   matrix cross-tab (objectui#10964).
 * - `joined` → a vertical stack of blocks, each its own dataset-bound table,
 *   with the report-level `runtimeFilter` merged into every block.
 *
 * Headers and measure cells mirror the dashboard `DatasetWidget` (PR #1825):
 * column headers use the dataset's server-supplied display `label` (run
 * through the i18n field-label convention), and measure values format with
 * the field's declared `currency` (`Intl` symbol) + numeral `format`, never
 * the raw field name or a misleading "$".
 *
 * On a phone (below 768px) the same cells are drawn by `reportPhoneLines.tsx`:
 * the flat and grouped table as lines whose measures are never cut, the matrix
 * with its names kept in place. The tables here are then what is printed
 * (objectstack#44687).
 *
 * Ordering (framework#3916): a report's `order` — a list of `{ by, direction }`
 * keys, most significant first — is lowered onto the dataset selection, so the
 * SERVER orders the whole grid (after measure-scoped filters merge and derived
 * measures evaluate) and this renderer only places the rows it is handed. It is
 * never a client-side re-sort of the ROWS: sorting them here would order the
 * truncated page rather than the query, and could not sort by a derived measure
 * at all.
 *
 * Declaring NO `order` leaves the grid in the dataset's `GROUP BY` order — the
 * stored values' alphabetical order — which for a select dimension is not the
 * domain order. So, and only then, this renderer lays a select dimension's
 * groups out in its field's DECLARED option order (objectui#12243, the reading
 * objectui#11809 set for grid groups and dashboard charts): the table rows, the
 * matrix headers on both axes and the embedded chart's categories. Declared
 * options first, undeclared values next in the dataset's order, the empty
 * bucket last; a dimension without options keeps its arrival order. It moves
 * nothing the server ordered on the author's behalf (see
 * `arrangeByDeclaredOptions`).
 *
 * A matrix decides its two axes PER DIMENSION, not per report (objectstack#34364).
 * Its headers are collected in row-arrival order, and the arrival order of one
 * axis's buckets says nothing reliable once the rows are ordered by anything
 * else: the server's empty-bucket fill and its default ascending time order do
 * not run under limit/offset, a measure order, `compareTo` or a large grid, and
 * then a date axis arrives in first-seen order (one ascending run per row
 * bucket, end to end). So each header dimension is laid out on its own:
 *
 * - a dimension the report's scoped `order` NAMES keeps the server's order — an
 *   author's explicit order on it (`desc` included) is the author's;
 * - a select dimension it does not name takes its declared option order (the
 *   rule above);
 * - a date dimension it does not name (its answer column types `time`, at any
 *   `dateGranularity`) takes its bucket KEYS ascending — the raw values, minted
 *   sort-stable by the server, never the localized label — the empty bucket
 *   last;
 * - any other dimension keeps its arrival order.
 *
 * Sorting the HEADERS is not the client-side re-sort ruled out above: the pivot
 * places every cell by its bucket ids, so no row moves, no page is re-sorted and
 * no measure is re-ordered — only the two header lists are permuted.
 *
 * Drill-down (ADR-0021 D2): when the report's `drilldown` flag is not `false`
 * and the host supplies `onDrill`, every aggregated row / matrix cell is
 * clickable and emits `{ dataset, groupKey, runtimeFilter }`. The HOST owns
 * navigation — it resolves the dataset's `object` and dimension→field mapping
 * (this renderer only knows dimension NAMES) and routes to the underlying
 * records.
 */

import * as React from 'react';
import { flushSync } from 'react-dom';
import { Loader2, AlertTriangle, Table2, ShieldAlert, ChevronDown, ChevronRight } from 'lucide-react';
import {
  ComponentRegistry,
  formatMeasure,
  measureCellCurrency,
  formatDimensionValue,
  buildDatasetFieldHelpers,
  balanceDrillPeriod,
  buildDatasetDrillFilter,
  datasetDrillHasRelationshipPath,
  resolveDatasetDrillFilter,
  measuredFieldsOf,
  sharedBalanceRanges,
  totalNotAdded,
  nestWidgetFilterPaths,
  FilterOperatorError,
  relabelDimensions,
  // The dataset→chart derivation the dashboard and the chart view have always
  // used, adopted here by objectui#4878: it is where the whole null-category
  // family lives (#4466 / #4497 / #4673 / #4500 / #4508), so routing through it
  // INHERITS those fixes instead of re-deriving them on a third surface.
  buildChartSeries,
  findChartSeriesRow,
  type ChartSegmentClickEvent,
  // The authored half of objectui#4229's data/presentation split (objectui#4877):
  // the chrome and the per-series presentation. No axis is lowered, and none
  // needs to be: a report's `chart.xAxis`/`chart.yAxis` are bare
  // dimension/measure NAME strings, i.e. pure data on this surface; see the
  // call site.
  chartConfigPresentation,
  mergeAuthoredSeries,
  pivotBucketId,
  pivotDimensionValue,
  pivotCellKey,
  chartBucketId,
  datasetBucketRows,
  // objectui#4906 — the report chart's per-category derivation, reusing the
  // exact chain `DatasetWidget` already runs (see the call site below): the
  // category dimension's own option COLOURS (`buildOptionColorMap`) and its
  // declared picklist ORDER (`buildCategoryOrder`, framework#3588), fed
  // LOCALIZED options (`localizeFieldOptions` + `dimensionOptionTranslator`) so
  // they key by the same string the relabeled rows carry.
  buildOptionColorMap,
  buildCategoryOrder,
  localizeFieldOptions,
  dimensionOptionTranslator,
  deriveDimensionLabelMaps,
  // objectui#12243 — the rank reading of that same declared order, the one
  // the funnel and objectui#11809's grid and dashboard chart already use. The
  // report's TABLE rows, its matrix headers and its chart's categories are put
  // in it (see `arrangeByDeclaredOptions`).
  buildCategoryRank,
  // The report's served package, sent as the reader's package (`callerPackage`,
  // ADR-0150 D3) on its dataset queries and its dataset definition read.
  servedPackageId,
  comparePeriodLabelKey,
  COMPARE_PERIOD_LABELS,
  type DatasetResultField,
  type DatasetBalanceRange,
  type DatasetBalanceRanges,
  type DatasetDrillRange,
} from '@object-ui/core';
import { builtinAggregateLabels, useSafeFieldLabel, useSafeTranslate, useDisplayLocale, useObjectTranslation, pickLocalized } from '@object-ui/i18n';
import { useIsViewportBelow } from '@object-ui/components';
import { useDataInvalidation, classifyLoadError, declaredUserMessage } from '@object-ui/react';
import { mergeFilters } from './mergeFilters';
import { chartDrawsEmptyGroups, chartJoinsGroups, fillEmptyOptionGroups } from './emptyOptionGroups';
import { measureDrillScope, sharedMeasureDrillScope, scopeDrillFilter, type MeasureDrillScope } from './measureDrillScope';
import { useDatasetDimensionMeta, type DatasetDimensionMeta } from './useDatasetDimensionLabels';
import { useSourceFieldHeaders, withSourceFieldHeaders } from './sourceFieldHeaders';
import {
  REPORT_PHONE_WIDTH,
  ReportPhoneFrame,
  ReportPhoneLines,
  ReportPhoneMatrix,
  type ReportPhoneCell,
  type ReportPhoneSnapshot,
} from './reportPhoneLines';
import {
  ReportExportControl,
  ReportTableSnapshotContext,
  PublishReportTableSnapshot,
  exportDimensionCell,
  exportMeasureCell,
  type ReportTableSnapshot,
} from './ReportExport';
import {
  ReportCompareToggle,
  ReportDateRangeControl,
  isOpenEndedPeriod,
  initialReportPeriod,
  readDateRangeDeclaration,
  reportChartComparable,
  reportCompareTo,
  reportOpenEndedFilter,
  reportTimeWindow,
  useReportDateDimension,
  type ReportCompareTo,
  type ReportPeriod,
  type ReportTimeWindow,
} from './ReportDateRange';
import { ReportUserFilterControls, useReportUserFilters } from './ReportUserFilters';

type Row = Record<string, unknown>;

/**
 * One server-computed totals grouping: `dimensions: []` is the grand total.
 *
 * The RESULT side (the response's `totals[]`), named apart from
 * `@objectstack/spec/api`'s `DatasetTotals`, which since 17.5.0 is the REQUEST
 * side (`{ groupings }`, what to compute) — objectui#11073.
 */
interface DatasetResultTotals {
  dimensions: string[];
  rows: Row[];
  /** The measures this total has no number for, and why (objectstack#46447). */
  notAdded?: Record<string, 'unit' | 'currency'>;
}

interface DatasetCapableSource {
  queryDataset?: (
    dataset: string,
    selection: unknown,
    options?: { callerPackage?: string },
  ) => Promise<{
    rows: Row[];
    fields?: DatasetResultField[];
    object?: string;
    dimensionFields?: Record<string, string>;
    drillRawRows?: Row[];
    /** The totals' stored dimension values: `[i][j]` aligns to `totals[i].rows[j]`. */
    drillRawTotals?: Row[][];
    drillRanges?: Array<Record<string, DatasetDrillRange>>;
    /** The ranges behind each balance measure's numbers (objectstack#46444). */
    balanceDrillRanges?: Array<Record<string, DatasetBalanceRanges>>;
    /** The same for the totals: `[i][j]` aligns to `totals[i].rows[j]` (objectstack#46472). */
    balanceDrillTotals?: Array<Array<Record<string, DatasetBalanceRanges>>>;
    /** Per measure, the list filter that selects its records (see `measureDrillScope.ts`). */
    drillScopes?: Record<string, Record<string, unknown>>;
    totals?: DatasetResultTotals[];
  }>;
}

/** What a drill click means — the host resolves names to a navigation target. */
export interface DatasetDrillArgs {
  /** Dataset the clicked aggregate was computed over. */
  dataset: string;
  /** Dimension NAME → clicked bucket value (row dims, plus across dims for a matrix cell). */
  groupKey: Record<string, unknown>;
  /** The effective render-time scope filter, if any. */
  runtimeFilter?: Record<string, unknown>;
  /** The dataset's base object (records to drill into), when the server supplied it. */
  object?: string;
  /**
   * Exact record-list filter (object FIELD name → RAW stored value) for the
   * clicked bucket, ANDed with `runtimeFilter`. Present only when the server
   * returned the dimension→field mapping + raw grouped values, so the host can
   * filter precisely — including select/lookup dims a display-label `groupKey`
   * would mis-filter — without re-fetching the dataset definition.
   */
  objectFilter?: Record<string, unknown>;
  /**
   * The object fields the clicked number stands for — the bucket's grouped
   * fields and the measure's aggregated ones — which the drill list shows
   * after the record's name (objectstack-ai/objectstack#36256).
   */
  fields?: string[];
  /**
   * `'unavailable'`: the clicked records cannot be listed from here — the
   * report filter names a relationship path the record list cannot be scoped
   * by, or a relationship dimension cannot be resolved. Such a drill carries
   * no `objectFilter`, and the host shows the notice rather than build a list
   * of its own: a list from the bucket alone would drop the report's scope.
   */
  notice?: 'unavailable';
}

/** A report (or joined block) bound to a dataset. Field access is permissive — */
/** the bundled spec types lag the runtime schema across the repo boundary.     */
interface DatasetReportLike {
  name?: string;
  type?: string;
  dataset?: string;
  rows?: string[];
  /** Dimension names across — matrix pivots `rows` × `columns` (ADR-0021 D2). */
  columns?: string[];
  values?: string[];
  runtimeFilter?: Record<string, unknown>;
  /**
   * ⛔ NOT an authorable key, and NEVER applied as a filter (objectui#5137).
   *
   * `ReportSchema` (`@objectstack/spec`) is `z.core.$strict` and rejects
   * `filter` outright, naming the replacement itself
   * (`Did you mean … → runtimeFilter?`) — so a document carrying it did not
   * arrive through the validated path. It stays declared for exactly one reason:
   * so {@link warnOnRejectedFilterAlias} can SEE it on a stored document and
   * say out loud that no filter was applied. Reading it AS a scope filter is
   * the consumer tolerance this card removed. Author `runtimeFilter`.
   */
  filter?: Record<string, unknown>;
  /**
   * Result ordering, most significant key first (framework#3916). Each `by`
   * names a dimension the report groups by (`rows` / `columns`) or a measure it
   * displays (`values`). A `joined` report carries this per BLOCK, never on the
   * container.
   */
  order?: Array<{ by?: unknown; direction?: unknown }>;
  /**
   * A `summary` draws no heading and no subtotal for its outer levels
   * (`ReportSchema.hideSubtotals`), and asks the server for none. Per block on a
   * `joined` report.
   */
  hideSubtotals?: boolean;
  /**
   * Leave out the rows whose every number is 0 (`ReportSchema.hideZeroRows`).
   * Per block on a `joined` report. Judged by the server, which leaves the rows
   * out of the answer: nothing here looks at a number.
   */
  hideZeroRows?: boolean;
  /** Click-through to underlying records (default true). */
  drilldown?: boolean;
  /** Embedded chart visualization (ADR-0021): type + xAxis/yAxis over the dataset. */
  chart?: Record<string, unknown>;
  /**
   * The report's period (`ReportSchema.dateRange`): a date window over one
   * dataset date dimension, drawn as a chip and lowered onto every query as a
   * `timeDimensions` entry — see `ReportDateRange.tsx`. Refused on a `joined`
   * container by the spec, and not read there.
   */
  dateRange?: unknown;
  /**
   * The filters the report gives its reader (`ReportSchema.userFilters`): one
   * record picker per named dataset dimension, joined to every query — see
   * `ReportUserFilters.tsx`. Refused on a `joined` container by the spec, and
   * not read there.
   */
  userFilters?: unknown;
  label?: unknown;
  description?: unknown;
  blocks?: DatasetReportLike[];
  /**
   * The report's export control (`ReportSchema.exportOptions`): the formats
   * offered and how the file is written — see `ReportExport.tsx`. Refused on a
   * `joined` container by the spec, and not read there.
   */
  exportOptions?: unknown;
}

export interface DatasetReportRendererProps {
  report: DatasetReportLike;
  dataSource?: unknown;
  /** Filter merged into the report (and every joined block) as `runtimeFilter`. */
  runtimeFilter?: Record<string, unknown>;
  /**
   * Drill-down sink. Rows/cells become clickable when provided (and the
   * report doesn't set `drilldown: false`).
   */
  onDrill?: (args: DatasetDrillArgs) => void;
  className?: string;
  /**
   * objectstack#36374 — fold the report's table under a 「Computed values」
   * disclosure while a chart is drawn above it, as the report builder's
   * preview shows it: the chart is the picture, the numbers are one click
   * away. The table stays mounted while folded, so the export control (which
   * writes the drawn table) keeps working. A report whose chart IS its table
   * (`table` / `pivot`, or no chart), a cross-tab, and a joined report draw
   * their table as always. Off by default: the report page is unchanged.
   */
  foldTableUnderChart?: boolean;
}

/** `true` when this report should render through the dataset path. */
export function isDatasetReport(value: unknown): value is DatasetReportLike {
  if (!value || typeof value !== 'object') return false;
  const v = value as DatasetReportLike;
  if (typeof v.dataset === 'string' && v.dataset.length > 0) return true;
  // A joined report whose blocks are dataset-bound.
  return v.type === 'joined' && Array.isArray(v.blocks) && v.blocks.some((b) => typeof b?.dataset === 'string');
}

// Warn-once memo for the rejected `filter` key. Keyed by SITE (which already
// carries the report / block name) plus the offending value's key set, so two
// different stale filters on one page both report — the author has to fix every
// producer, not just the first one seen, and a bare site key would mute the
// second. The key set rather than a full serialization because this reads
// stored JSON that crosses the repo boundary: a warning must not be able to
// throw on its way out.
const warnedFilterAliases = new Set<string>();

/** Reset the warn-once memo. Exported for tests. */
export function resetReportFilterAliasWarnings(): void {
  warnedFilterAliases.clear();
}

const isDev = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NODE_ENV !==
  'production';

/**
 * Dev-mode only: say out loud that a stored document's `filter` was NOT applied.
 *
 * objectui#5137 removed the `report.runtimeFilter ?? report.filter` alias read
 * (and its per-block twin). `filter` is not an authorable key — `ReportSchema`
 * (`@objectstack/spec`) is `z.core.$strict` and refuses it, naming the
 * replacement itself — so honouring it here made the runtime looser than the
 * contract the spec publishes, and which message an author met was a function
 * of which path their document travelled.
 *
 * Deleting the read ALONE would have been a silent narrowing: a stored document
 * still carrying `filter` renders **unfiltered**, which for a scoped report is
 * worse than an error. (Server-side permissions still apply, so this is not an
 * access-control hole — it is rows the AUTHOR meant to exclude, shown without
 * anyone being told.) So the key does not go quiet: it is said out loud, once
 * per offending document.
 *
 * The rename hint is copied verbatim from the spec's own `unrecognized_keys`
 * message (`@objectstack/spec` 17.0.0) so an author meets one message rather
 * than two dialects of one message.
 *
 * Non-breaking by construction: changes no types, rejects nothing, renders
 * everything it rendered before, and is a no-op under `NODE_ENV=production`.
 */
function warnOnRejectedFilterAlias(node: DatasetReportLike, site: string): void {
  if (!isDev()) return;
  const rejected = node.filter;
  if (rejected === undefined) return;
  const shape =
    rejected && typeof rejected === 'object'
      ? Object.keys(rejected as Record<string, unknown>).sort().join(',')
      : String(rejected);
  const memo = `${site}:${shape}`;
  if (warnedFilterAliases.has(memo)) return;
  warnedFilterAliases.add(memo);
  console.warn(
    `[ObjectUI] ${site} carries \`filter\`, which is not an authorable key. ` +
      'Did you mean `filter` → `runtimeFilter`? ' +
      'NO filter was applied — it renders UNFILTERED, showing rows the report ' +
      'was scoped to exclude. `ReportSchema` (`@objectstack/spec`) is strict and ' +
      'rejects `filter`, so this document did not come through the validated ' +
      'path; the renderer no longer reads it either. Fix the producer: rename ' +
      '`filter` to `runtimeFilter`. (objectui#5137)',
  );
}

/** How a report / block names itself in the warning above. */
function describeReportSite(report: DatasetReportLike): string {
  return `Report \`${report.name ?? '(unnamed)'}\``;
}

function resolveText(label: unknown, fallback: string): string {
  if (!label) return fallback;
  if (typeof label === 'string') return label;
  if (typeof label === 'object' && typeof (label as { default?: unknown }).default === 'string') {
    return (label as { default: string }).default;
  }
  return fallback;
}

function readNames(value: unknown): string[] {
  return Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === 'string' && !!v) : [];
}

/** A lowered ordering, keyed in significance order (first key = primary sort). */
type SelectionOrder = Record<string, 'asc' | 'desc'>;

/**
 * Lower a report's authored `order` list into the `DatasetSelection.order` the
 * dataset query takes (framework#3916).
 *
 * The array's element order becomes the object's key insertion order, which is
 * how `DatasetSelection.order` expresses sort significance. Returns `undefined`
 * for an absent / empty / entirely-unusable list, so the caller OMITS the field
 * and the server's own defaults still apply — a selected time dimension comes
 * back chronological without the author declaring anything.
 *
 * Deliberately permissive about the input, like `readNames` above: this reads
 * stored report JSON, which crosses the repo boundary and may predate (or lag)
 * the schema. An entry with no usable `by` is dropped rather than throwing —
 * the authoring-time schema is where a malformed `order` is meant to be caught.
 *
 * Mirrors `reportSelectionOrder` in `@objectstack/spec/ui`; kept local because
 * the pinned spec (`^17.0.0-rc.0`) predates that export. Swap this for the
 * import once the dependency bump lands.
 */
function readOrder(value: unknown): SelectionOrder | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: SelectionOrder = {};
  for (const entry of value as Array<{ by?: unknown; direction?: unknown }>) {
    const by = entry && typeof entry === 'object' ? entry.by : undefined;
    if (typeof by !== 'string' || !by) continue;
    out[by] = entry.direction === 'desc' ? 'desc' : 'asc';
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Narrow an ordering to the keys a given selection actually projects.
 *
 * The server REJECTS an order key that names nothing the selection selected
 * (a deliberate 400 — a mistyped sort key that silently returns arbitrary rows
 * is worse than a loud failure). But one report's `order` is validated against
 * its WHOLE selection, while this renderer issues narrower sub-selections from
 * it: the embedded chart queries only `chart.xAxis` (with `chart.seriesBy`) ×
 * `chart.yAxis`, and the flat table path drops the matrix across-dimensions. Forwarding the full list
 * to those would turn a perfectly valid report into a failed query.
 *
 * So keys outside a sub-selection are dropped HERE rather than sent and
 * rejected. This cannot mask an authoring mistake: the report's own schema
 * already validated every key against `rows` ∪ `columns` ∪ `values`, so the
 * only keys that can be lost are ones the narrower query genuinely has no
 * column for.
 */
function scopeOrder(
  order: SelectionOrder | undefined,
  dimensions: string[],
  measures: string[],
): SelectionOrder | undefined {
  if (!order) return undefined;
  const selectable = new Set<string>([...dimensions, ...measures]);
  const out: SelectionOrder = {};
  for (const [key, direction] of Object.entries(order)) {
    if (selectable.has(key)) out[key] = direction;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Per dimension, the rank of each value in its field's DECLARED option order
 * (objectui#12243), or `null` for a dimension whose field declares no options.
 */
type DimensionRanks = Record<string, ReadonlyMap<string, number> | null>;

/**
 * The display-label maps AND the declared-order ranks of one selection's
 * dimensions, both derived from the ONE metadata read (`useDatasetDimensionMeta`).
 *
 * The labels are exactly what `useDatasetDimensionLabels` derives from that read
 * (`deriveDimensionLabelMaps`, same arguments). The ranks run the chain the
 * report chart already runs for its own `categoryOrder` (objectui#4906):
 * `localizeFieldOptions` → `buildCategoryOrder` → `buildCategoryRank`, so they
 * key the stored value AND the localized label — the spelling the RELABELED
 * rows carry — and rank them identically.
 */
function deriveDimensionDisplay(
  meta: DatasetDimensionMeta | null,
  fieldOptionLabel: Parameters<typeof dimensionOptionTranslator>[1],
): { dimensionLabels: Record<string, Record<string, string>> | null; dimensionRanks: DimensionRanks | null } {
  const dimensionLabels = deriveDimensionLabelMaps(meta?.metaByPath, meta?.relabel, fieldOptionLabel);
  if (!meta) return { dimensionLabels, dimensionRanks: null };
  const dimensionRanks: DimensionRanks = {};
  let any = false;
  for (const { dim, path } of meta.relabel) {
    const fieldMeta = meta.metaByPath[path];
    const options = localizeFieldOptions(fieldMeta?.options, dimensionOptionTranslator(fieldMeta, fieldOptionLabel));
    const rank = buildCategoryRank(buildCategoryOrder(options));
    dimensionRanks[dim] = rank;
    if (rank) any = true;
  }
  return { dimensionLabels, dimensionRanks: any ? dimensionRanks : null };
}

/**
 * Where one value of a select dimension sits in its field's declared option
 * order (objectui#12243, the reading objectui#11809 set for grid groups and
 * dashboard charts): a declared option at its declared position, then any value
 * the options do not declare, then the empty bucket last.
 */
function declaredOptionPosition(value: unknown, rank: ReadonlyMap<string, number>): number {
  if (value == null || value === '') return Number.MAX_SAFE_INTEGER;
  return rank.get(String(value)) ?? Number.MAX_SAFE_INTEGER - 1;
}

/**
 * The order to LAY OUT a report's grouped items in, as a list of indices into
 * `items` — or `null` to keep them exactly as the dataset answered them
 * (objectui#12243).
 *
 * The dataset answers its groups in `GROUP BY` order, which is the STORED
 * values' alphabetical order, so a stage dimension read Closed Won, Needs
 * Analysis, Negotiation, Proposal, Prospecting, Qualification. A select field's
 * declared option order is the domain order (the Kanban lanes, the grid's
 * groups and the dashboard's charts already follow it), so the items are put in
 * it here, one dimension level at a time, outermost first:
 *
 * - the items are bucketed by the level's `bucketOf` value (the value read for
 *   the position, unless the caller keys its groups by the stored one), the
 *   buckets kept in the order they first arrive (so each outer group's inner
 *   rows stay together);
 * - a dimension with declared options orders its buckets by
 *   {@link declaredOptionPosition} (a STABLE sort, so undeclared values keep the
 *   dataset's order among themselves); a dimension without keeps arrival order;
 * - each bucket is then laid out by the next level.
 *
 * `null` — nothing moves — when no dimension declares options. The table and
 * the chart pass `null` ranks when the report declares its own `order`: an
 * author's explicit order is the author's, and the server already applied it.
 * The matrix passes, per dimension, no rank for a dimension that order names
 * (see `matrixAxisComparators`).
 *
 * Indices, never a reordered copy of the rows: the drill payload is read off
 * `state.rows[i]` / `drillRawRows[i]` / `drillRanges[i]`, which stay aligned
 * with the dataset's own order.
 */
function arrangeByDeclaredOptions<T>(
  items: readonly T[],
  dims: readonly string[],
  valueOf: (item: T, dim: string) => unknown,
  ranks: DimensionRanks | null,
  bucketOf: (item: T, dim: string) => unknown = valueOf,
): number[] | null {
  if (!ranks) return null;
  return arrangeGroups(items, dims, bucketOf, (dim) => {
    const rank = ranks[dim];
    return rank
      ? (a, b) => declaredOptionPosition(valueOf(a, dim), rank) - declaredOptionPosition(valueOf(b, dim), rank)
      : null;
  });
}

/**
 * Where one date bucket sits on its axis (objectstack#34364): by its KEY — the
 * raw value the server minted sort-stable (`2026-03`, `2026-Q1`, `2026-W03`,
 * `2026-03-07`, or an ISO instant), compared as a string by code unit, never the
 * localized label — ascending, the empty bucket last as in
 * {@link declaredOptionPosition}. Two numbers compare as numbers.
 */
function compareDateBucketKeys(a: unknown, b: unknown): number {
  const aEmpty = a == null || a === '';
  const bEmpty = b == null || b === '';
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/**
 * The level-by-level layout {@link arrangeByDeclaredOptions} describes, with
 * the ORDER of each level's buckets supplied per dimension: `compareFor(dim)`
 * compares two items' buckets at that level, or is `null` to keep the buckets in
 * arrival order. Items are bucketed by `bucketOf`, the sort is STABLE, and the
 * answer is `null` — nothing moves — when no level has a comparator.
 */
function arrangeGroups<T>(
  items: readonly T[],
  dims: readonly string[],
  bucketOf: (item: T, dim: string) => unknown,
  compareFor: (dim: string) => ((a: T, b: T) => number) | null,
): number[] | null {
  const comparators = dims.map((d) => compareFor(d));
  if (!comparators.some(Boolean)) return null;
  const arrange = (indices: number[], level: number): number[] => {
    if (level >= dims.length || indices.length < 2) return indices;
    const dim = dims[level];
    const buckets = new Map<string, number[]>();
    for (const i of indices) {
      const id = pivotBucketId([pivotDimensionValue(bucketOf(items[i], dim))]);
      const bucket = buckets.get(id);
      if (bucket) bucket.push(i);
      else buckets.set(id, [i]);
    }
    const groups = [...buckets.values()];
    const compare = comparators[level];
    if (compare) groups.sort((a, b) => compare(items[a[0]], items[b[0]]));
    return groups.flatMap((group) => arrange(group, level + 1));
  };
  return arrange(items.map((_, i) => i), 0);
}

/**
 * The totals groupings a summary table asks for besides the grand total: every
 * proper, non-empty prefix of its `rows`, outermost first — `[[a]]` for
 * `[a, b]`, `[[a], [a, b]]` for `[a, b, c]` (objectstack-ai/objectstack#27975).
 * Empty for one level, whose only total is the grand total.
 */
function summarySubtotalPrefixes(rows: readonly string[]): string[][] {
  return rows.slice(0, -1).map((_, k) => rows.slice(0, k + 1));
}

/**
 * One drawn line of a multi-level summary table. `index` addresses the dataset
 * row (`state.rows[index]`) the line reads: a detail line's own row, or the
 * FIRST row of a group, which carries the group's prefix values for the header
 * label, the subtotal lookup and the drill payload. A subtotal's `members` are
 * all of its group's rows.
 */
type SummaryLine =
  | { kind: 'header'; level: number; index: number }
  | { kind: 'detail'; index: number }
  | { kind: 'subtotal'; level: number; index: number; members: readonly number[] };

/**
 * Nest the laid-out rows into outer groups, one `rows` level at a time down to
 * the innermost: each group is a header line, its nested lines, and a subtotal
 * line. Groups keep the order their first row arrives in `order`, so the
 * declared-option layout and an authored `order` both survive; rows of one
 * group that arrive apart are drawn together under it. `bucketRows` are the
 * rows to key groups by (`datasetBucketRows`), so two records of one name are
 * two groups.
 */
function nestSummaryLines(order: readonly number[], bucketRows: readonly Row[], dims: readonly string[]): SummaryLine[] {
  const nest = (indices: readonly number[], level: number): SummaryLine[] => {
    if (level >= dims.length - 1) return indices.map((index) => ({ kind: 'detail' as const, index }));
    const groups = new Map<string, number[]>();
    for (const i of indices) {
      const id = pivotBucketId([pivotDimensionValue(bucketRows[i][dims[level]])]);
      const group = groups.get(id);
      if (group) group.push(i);
      else groups.set(id, [i]);
    }
    return [...groups.values()].flatMap((group): SummaryLine[] => [
      { kind: 'header', level, index: group[0] },
      ...nest(group, level + 1),
      { kind: 'subtotal', level, index: group[0], members: group },
    ]);
  };
  return nest(order, 0);
}

/**
 * The drill ranges of a subtotal row: per range key, the span `[min gte, max lt)`
 * of its group's rows, kept only when EVERY row carries that key on one field.
 * A prefix dimension's range is the same on every row, so it passes through; an
 * inner time bucket widens to cover the group's buckets, which stay inside a
 * report period the server already narrowed them to; a key some row lacks (the
 * empty bucket) is dropped, so the drill is the whole group. Bounds compare as
 * text, the form the server sends them in.
 */
function spanDrillRanges(
  ranges: ReadonlyArray<Record<string, DatasetDrillRange> | undefined>,
): Record<string, DatasetDrillRange> | undefined {
  const [first, ...rest] = ranges;
  if (!first) return undefined;
  const out: Record<string, DatasetDrillRange> = {};
  for (const [key, range] of Object.entries(first)) {
    let gte = range.gte;
    let lt = range.lt;
    let everyRow = true;
    for (const other of rest) {
      const r = other?.[key];
      if (!r || r.field !== range.field) {
        everyRow = false;
        break;
      }
      if (String(r.gte) < String(gte)) gte = r.gte;
      if (String(r.lt) > String(lt)) lt = r.lt;
    }
    if (everyRow) out[key] = { field: range.field, gte, lt };
  }
  return out;
}

/**
 * The package the rendered report is served from, which every dataset
 * selection under it names as the reader's package, `callerPackage`
 * (ADR-0150 D3): its datasets, the joined blocks' included, were authored
 * against it, so the server reads the report's own dataset, else the unique
 * holder in its dependency closure plus `sys`, else refuses `409` naming the
 * candidates. `undefined` for a report authored in the environment, whose
 * selections send the bare name. Provided
 * once by {@link DatasetReportRenderer} from the report's own `_packageId`, so
 * the table, matrix, chart and joined-block readers below need no parameter.
 */
const ReportPackageContext = React.createContext<string | undefined>(undefined);

/**
 * Shared fetch for one dataset selection.
 *
 * `order` (framework#3916) is scoped to what THIS selection projects before it
 * is sent — see {@link scopeOrder}. Every report path funnels through here, so
 * scoping once is what keeps the chart's narrow x/y sub-selection from posting
 * an order key it never selected.
 */
function useDatasetRows(
  dataset: string,
  dimensions: string[],
  measures: string[],
  runtimeFilter: Record<string, unknown> | undefined,
  dataSource: unknown,
  totalsGroupings?: string[][],
  order?: SelectionOrder,
  timeWindow?: ReportTimeWindow,
  compareTo?: ReportCompareTo,
  /** The dimensions that make one drawn row, when the report leaves its zero rows out. */
  hideZeroRowsBy?: readonly string[],
) {
  const [state, setState] = React.useState<{
    status: 'idle' | 'loading' | 'ok' | 'error';
    rows: Row[];
    fields?: DatasetResultField[];
    object?: string;
    dimensionFields?: Record<string, string>;
    drillRawRows?: Row[];
    /** The totals' stored dimension values: `[i][j]` aligns to `totals[i].rows[j]`. */
    drillRawTotals?: Row[][];
    drillRanges?: Array<Record<string, DatasetDrillRange>>;
    /** The ranges behind each balance measure's numbers (objectstack#46444). */
    balanceDrillRanges?: Array<Record<string, DatasetBalanceRanges>>;
    /** The same for the totals: `[i][j]` aligns to `totals[i].rows[j]` (objectstack#46472). */
    balanceDrillTotals?: Array<Array<Record<string, DatasetBalanceRanges>>>;
    drillScopes?: unknown;
    totals?: DatasetResultTotals[];
    error?: string;
    /** The data source has no `queryDataset`: the sentence is chosen at render, in the reader's language. */
    unsupported?: boolean;
    /** The query was refused because this viewer may not read the data (objectui#12330). */
    forbidden?: boolean;
    /** The sentence the server marked for the person, beside `forbidden`. */
    refusal?: string;
    /**
     * The selection signature this outcome answers (objectstack#38008). Unset
     * only on the first mount's `idle`, which carries no rows.
     */
    signature?: string;
  }>({
    status: 'idle',
    rows: [],
  });

  const tt = useSafeTranslate();
  const scopedOrder = scopeOrder(order, dimensions, measures);
  const rfKey = JSON.stringify(runtimeFilter ?? null);
  const totalsKey = JSON.stringify(totalsGroupings ?? null);
  // The ordering is part of the signature: it changes the ROWS the server
  // returns (and, for a matrix, the arrival order the pivot builds its column
  // headers from), so a report edited from asc to desc must refetch, not
  // re-render the previous grid. `JSON.stringify` preserves key order, which is
  // exactly the sort significance that must invalidate the cache.
  const orderKey = JSON.stringify(scopedOrder ?? null);
  // The report's period (`dateRange`) is part of the signature too: picking
  // another window on the chip is another selection, so it re-queries.
  const windowKey = JSON.stringify(timeWindow ?? null);
  // Turning the comparison on or off is another selection too.
  const compareKey = JSON.stringify(compareTo ?? null);
  // So does leaving the zero rows out. A selection with no dimension is one
  // number, which has no row to leave out.
  const zeroRowsBy = hideZeroRowsBy && hideZeroRowsBy.length > 0 ? [...hideZeroRowsBy] : undefined;
  const zeroRowsKey = JSON.stringify(zeroRowsBy ?? null);
  const packageId = React.useContext(ReportPackageContext);
  const signature = `${packageId ?? ''}|${dataset}|${dimensions.join(',')}|${measures.join(',')}|${rfKey}|${totalsKey}|${orderKey}|${windowKey}|${compareKey}|${zeroRowsKey}`;

  // objectui#10814 — the data-invalidation bus (`notifyDataChanged` from
  // `@object-ui/react`), read the objectui#10623 way: the nonce moves when a
  // write to the object this selection QUERIES is declared, and the fetch effect
  // below names it, so the report re-reads in place. Without it a page action
  // over raw HTTP left the report stale unless its host remounted it, and
  // `PageView` is to stop doing that (objectui#10519).
  //
  // A dataset selection names no object of its own: the object is the dataset's
  // base object, which only the query's ANSWER names, the key `ObjectChart`'s
  // dataset arm reads (objectui#10035). It is held apart from `state`, as
  // `ObjectChart` holds its `datasetObject`, because the two outlive different
  // things: `state` is replaced by every outcome, while the subscription must
  // survive a FAILED re-read of the same selection. Otherwise one failed bus
  // re-read would unsubscribe the block, and nothing would ever re-read it again
  // (not even `'*'`) until its selection changed. So: set by an answer; kept by
  // a failure of the same selection (the next bus event re-reads it); cleared by
  // a new selection (it never subscribes on the previous dataset's object), and
  // by a selection that queries nothing (idle, or no `queryDataset`). A first
  // load that fails therefore subscribes to nothing. Every presentation (the
  // table, the matrix, the embedded chart, each joined block) funnels through
  // this hook, and so does a `drillDown.report` a drill-down drawer renders.
  const [datasetObject, setDatasetObject] = React.useState<string | undefined>(undefined);
  const invalidationNonce = useDataInvalidation(datasetObject);
  // The signature whose query last ran. A run for the SAME signature is a
  // re-read of the rows already on screen (the nonce moved), so it keeps them
  // and swaps them for the answer when it lands; it does not blank the block
  // back to its loading state. A new signature is another selection, whose
  // previous rows would be wrong under it, so it still starts from loading.
  const lastQueriedSignatureRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const src = dataSource as DatasetCapableSource | undefined;
    if (!src || typeof src.queryDataset !== 'function') {
      lastQueriedSignatureRef.current = null;
      setDatasetObject(undefined);
      setState({ status: 'error', rows: [], unsupported: true, signature });
      return;
    }
    if (!dataset || measures.length === 0) {
      lastQueriedSignatureRef.current = null;
      setDatasetObject(undefined);
      setState({ status: 'idle', rows: [], signature });
      return;
    }
    let cancelled = false;
    const inPlace = lastQueriedSignatureRef.current === signature;
    lastQueriedSignatureRef.current = signature;
    if (!inPlace) {
      setDatasetObject(undefined);
      setState({ status: 'loading', rows: [], signature });
    }
    src
      .queryDataset(dataset, {
        dimensions,
        measures,
        ...(runtimeFilter && Object.keys(runtimeFilter).length > 0 ? { runtimeFilter } : {}),
        ...(totalsGroupings ? { totals: { groupings: totalsGroupings } } : {}),
        ...(scopedOrder ? { order: scopedOrder } : {}),
        // `ReportSchema.dateRange`'s lowering: ONE `timeDimensions` entry with
        // no `granularity` — a filter window the server ANDs with
        // `runtimeFilter`, never a bucket. Absent, the selection is exactly
        // what a report without a period has always posted.
        ...(timeWindow ? { timeDimensions: [timeWindow] } : {}),
        // "Compare with previous period" (objectstack#36645): the executor
        // runs the same selection over the window just before this one and
        // answers each measure's earlier value as `<measure>__compare`. Only
        // ever sent beside the window it shifts.
        ...(timeWindow && compareTo ? { compareTo } : {}),
        // `ReportSchema.hideZeroRows`: the server leaves the rows out before
        // it orders them, and answers the totals as if it had not.
        ...(zeroRowsBy ? { hideZeroRowsBy: zeroRowsBy } : {}),
      }, ...(packageId ? [{ callerPackage: packageId }] : []))
      .then((res) => {
        if (!cancelled) {
          setDatasetObject(typeof res?.object === 'string' && res.object ? res.object : undefined);
          setState({
            status: 'ok',
            rows: Array.isArray(res?.rows) ? res.rows : [],
            fields: Array.isArray(res?.fields) ? res.fields : [],
            object: res?.object,
            dimensionFields: res?.dimensionFields,
            drillRawRows: Array.isArray(res?.drillRawRows) ? res.drillRawRows : undefined,
            drillRawTotals: Array.isArray(res?.drillRawTotals) ? res.drillRawTotals : undefined,
            drillRanges: Array.isArray(res?.drillRanges) ? res.drillRanges : undefined,
            balanceDrillRanges: Array.isArray(res?.balanceDrillRanges) ? res.balanceDrillRanges : undefined,
            balanceDrillTotals: Array.isArray(res?.balanceDrillTotals) ? res.balanceDrillTotals : undefined,
            drillScopes: res?.drillScopes,
            totals: Array.isArray(res?.totals) ? res.totals : undefined,
            signature,
          });
        }
      })
      .catch((e) => {
        // The error replaces the rows, on a first load and on a failed re-read
        // alike: the table's error branch draws the error INSTEAD of a table, so
        // no rows are kept under it. `datasetObject` is deliberately left as it
        // is, so a failed re-read stays subscribed (see above).
        if (cancelled) return;
        // objectui#12330 — a READ refusal (403 / `PERMISSION_DENIED`, the
        // analytics read admission) is not a failure to explain: the viewer may
        // not see this data. It is classified by the shared, adapter-agnostic
        // `classifyLoadError`, the branch `DatasetWidget` takes for the same
        // refusal, never by matching the message text. It keeps no `error`
        // text, so the adapter's message (which quotes the server and names
        // the object) cannot reach the page, only the sentence the server
        // marked for the person (objectstack#42846). Every other failure keeps it.
        if (classifyLoadError(e) === 'forbidden') {
          setState({ status: 'error', rows: [], forbidden: true, refusal: declaredUserMessage(e) ?? undefined, signature });
          return;
        }
        setState({ status: 'error', rows: [], error: String((e as Error)?.message ?? e), signature });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, invalidationNonce]);

  // objectstack#38008 — the render that carries a NEW selection runs before the
  // effect above can mark it loading, so `state` still holds the previous
  // selection's outcome. Handed out as is, the caller draws the new selection
  // over rows that answer the old one: switching 「Compare with previous
  // period」 on painted, for a frame, a comparison series with no comparison
  // values. An outcome answers only the signature it was queried for; under
  // any other it reads as loading.
  if (state.signature !== undefined && state.signature !== signature) {
    const stale: typeof state = STALE_SELECTION_STATE;
    return stale;
  }
  if (state.unsupported) {
    return { ...state, error: tt('report.sourceUnsupported', 'This data source does not support reports.') };
  }
  return state;
}

/** What {@link useDatasetRows} answers while its outcome belongs to a previous selection. */
const STALE_SELECTION_STATE: { status: 'loading'; rows: Row[] } = Object.freeze({
  status: 'loading' as const,
  rows: Object.freeze([]) as unknown as Row[],
});

/**
 * `buildDatasetDrillFilter`, with a refused filter REPORTED instead of thrown —
 * objectui#10789. `null` means refused, and the caller then emits no drill.
 *
 * Composing the report's `runtimeFilter` with the clicked bucket lowers both
 * through the throwing converter form. A `runtimeFilter` the dataset query
 * carried to the server can still be one this layer refuses (a spec `$not`),
 * and the click then threw out of its handler uncaught.
 *
 * ⛔ Not answered with `objectFilter: undefined`. The host reads an absent
 * `objectFilter` as "older server" and rebuilds the filter from the clicked
 * group ALONE (`ReportView`'s fallback), which would drop the `runtimeFilter`
 * and drill into records the report is scoped to exclude. So the drill does
 * not happen, and the refusal is logged, naming the operator — the channel the
 * host's own drill failure reports on. Only a `FilterOperatorError` is caught,
 * the rule `toFilterNodeSafely` states.
 */
function drillFilterOrRefusal(
  scope: MeasureDrillScope,
  rawRow: Record<string, unknown> | undefined,
  drillDims: string[],
  dimensionFields: Record<string, string>,
  runtimeFilter: unknown,
  rawRanges: Record<string, DatasetDrillRange | DatasetBalanceRange> | undefined,
): Record<string, unknown> | null {
  try {
    // objectstack-ai/objectstack#30615 — the clicked measure's scope joins the
    // report scope BEFORE the bucket: bucket AND runtimeFilter AND scope. A
    // `{}` scope leaves `runtimeFilter` untouched (`scopeDrillFilter`).
    return buildDatasetDrillFilter(rawRow, drillDims, dimensionFields, scopeDrillFilter(runtimeFilter, scope), rawRanges);
  } catch (error) {
    if (!(error instanceof FilterOperatorError)) throw error;
    console.warn(`[DatasetReportRenderer] drill-down refused — the drilled list cannot be scoped: ${error.message}`);
    return null;
  }
}

/**
 * The drill filter of a bucket whose dimensions cross a relationship
 * (`relationship.field` paths in `dimensionFields`), handed to `emit` once each
 * hop's schema is read — `resolveDatasetDrillFilter` in `@object-ui/core`.
 * The data API refuses the dotted path itself, so the filter is one
 * nested-relation condition (`{ account: { owner: VALUE } }`), which the server
 * matches in the database; no related id is read here.
 *
 * A bucket it cannot resolve (a path past ADR-0071's hop limit, an unknown
 * relationship, the empty bucket) calls `unavailable` and logs why (the
 * `too-many` branch below is no longer produced); the host shows its
 * 'unavailable' notice, never a list of its own, which would drop the scope.
 * A read that fails emits no drill and logs why — the posture
 * {@link drillFilterOrRefusal} takes for a refused filter.
 */
function resolveRelationshipDrill(
  object: string,
  scope: MeasureDrillScope,
  rawRow: Record<string, unknown> | undefined,
  drillDims: string[],
  dimensionFields: Record<string, string>,
  runtimeFilter: unknown,
  rawRanges: Record<string, DatasetDrillRange | DatasetBalanceRange> | undefined,
  dataSource: unknown,
  emit: (objectFilter: Record<string, unknown>) => void,
  unavailable: () => void,
): void {
  resolveDatasetDrillFilter({
    object,
    rawRow,
    drillDims,
    dimensionFields,
    runtimeFilter: scopeDrillFilter(runtimeFilter, scope),
    rawRanges,
    dataSource,
  }).then(
    (resolution) => {
      if (resolution.status === 'resolved') {
        emit(resolution.filter);
        return;
      }
      console.warn(
        `[DatasetReportRenderer] drill-down not opened — the relationship dimension cannot be listed (${
          resolution.status === 'too-many'
            ? `more than ${resolution.cap} related '${resolution.object}' records`
            : `${resolution.reason}: ${resolution.field}`
        }).`,
      );
      unavailable();
    },
    (error: unknown) => {
      console.warn('[DatasetReportRenderer] drill-down not opened — its relationship dimension could not be resolved:', error);
    },
  );
}

/**
 * Drill one clicked bucket — a table line or a chart mark — to its records:
 * the exact field-to-stored-value filter when the answer names its `object`
 * (a relationship path resolved first), else the host's `groupKey` fallback.
 * One function for both, so a bar and the table line it stands for open the
 * same list (objectstack-ai/objectstack#36256). `fields` names the grouped
 * and measured fields the drill list shows by default.
 */
function emitBucketDrill({
  state,
  dataset,
  groupKey,
  drillDims,
  rawRow,
  rowRanges: periodRanges,
  scope,
  runtimeFilter: reportFilter,
  balance,
  dataSource,
  onDrill,
}: {
  state: { object?: string; dimensionFields?: Record<string, string> };
  dataset: string;
  groupKey: Record<string, unknown>;
  drillDims: string[];
  rawRow: Record<string, unknown> | undefined;
  rowRanges: Record<string, DatasetDrillRange> | undefined;
  scope: MeasureDrillScope;
  runtimeFilter: Record<string, unknown> | undefined;
  /** What {@link sharedBalanceRanges} answers for the clicked measures on the clicked line. */
  balance: DatasetBalanceRanges | null | undefined;
  dataSource: unknown;
  onDrill: (args: DatasetDrillArgs) => void;
}): void {
  // objectstack#46444 — a balance reads past the start of the report's period,
  // so it lists by its own range in place of the period, wherever that is stated.
  if (balance === undefined) return;
  const period = balanceDrillPeriod(balance, periodRanges, reportFilter);
  const rowRanges = period.ranges;
  const runtimeFilter = period.runtimeFilter as Record<string, unknown> | undefined;
  const hasRange = !!rowRanges && Object.keys(rowRanges).length > 0;
  const fields = Array.from(new Set([
    // A relationship path shows its lookup field: the list draws no dotted column.
    ...drillDims.map((d) => state.dimensionFields?.[d]).filter((f): f is string => !!f).map((f) => f.split('.')[0]),
    ...Object.values(rowRanges ?? {}).map((range) => range.field.split('.')[0]),
    ...measuredFieldsOf(scope),
  ]));
  // A drill whose records cannot be listed says so: the 'unavailable' notice,
  // with no `objectFilter` — never a refused list, nor a wider one.
  const drillUnavailable = () =>
    onDrill({ dataset, groupKey, runtimeFilter, object: state.object, notice: 'unavailable', ...(fields.length ? { fields } : {}) });
  // The list refuses a `relationship.field` key, so the report filter a bucket
  // filter carries is written nested first (`nestWidgetFilterPaths`, the
  // dashboard drill's rewrite). A path the nested form cannot say exactly is
  // the notice; the console names the path, which the notice does not.
  let listScope: unknown = runtimeFilter;
  if (state.object && (drillDims.length > 0 || hasRange)) {
    const nested = nestWidgetFilterPaths(runtimeFilter);
    if (nested.status === 'unavailable') {
      console.warn(
        `[DatasetReportRenderer] drill-down list not opened — the report filter names a relationship path the record list cannot be scoped by (${nested.reason}: ${nested.field}).`,
      );
      drillUnavailable();
      return;
    }
    listScope = nested.filter;
  }
  if (state.object && datasetDrillHasRelationshipPath(drillDims, state.dimensionFields)) {
    const object = state.object;
    resolveRelationshipDrill(object, scope, rawRow, drillDims, state.dimensionFields ?? {}, listScope, rowRanges, dataSource, (resolved) =>
      onDrill({ dataset, groupKey, runtimeFilter, object, objectFilter: resolved, ...(fields.length ? { fields } : {}) }), drillUnavailable);
    return;
  }
  let objectFilter: Record<string, unknown> | undefined;
  if (state.object && (drillDims.length > 0 || hasRange)) {
    const built = drillFilterOrRefusal(scope, rawRow, drillDims, state.dimensionFields ?? {}, listScope, rowRanges);
    // Refused: no drill at all — see `drillFilterOrRefusal`.
    if (built === null) return;
    objectFilter = built;
  } else if (Object.keys(scope).length > 0) {
    // No exact bucket filter to carry the scope, and the host's groupKey
    // fallback rebuilds the list from the bucket ALONE: no drill.
    return;
  }
  onDrill({ dataset, groupKey, runtimeFilter, object: state.object, objectFilter, ...(fields.length ? { fields } : {}) });
}

function EmptyMeasures() {
  const tt = useSafeTranslate();
  return (
    <div className="flex items-center justify-center rounded-md border border-dashed bg-muted/20 p-4 text-xs text-muted-foreground">
      {tt('report.noMeasures', 'This report has no measures yet. Choose at least one measure to show it.')}
    </div>
  );
}

/**
 * The report's no-access state (objectui#12330): the same title a dataset
 * widget shows for the same refusal (`dashboard.widgetForbiddenTitle`), and a
 * message that names the report. A refusal the server marked with a sentence
 * for the person (`refusal`) shows that sentence instead, since it says what to
 * do (objectstack#42846). No other server text, no object name.
 */
function NoAccess({ message }: { message?: string }) {
  const tt = useSafeTranslate();
  return (
    <div
      role="alert"
      data-testid="dataset-report-forbidden"
      className="flex flex-col items-center justify-center gap-1 rounded-md border border-dashed bg-muted/20 p-6 text-center text-xs text-muted-foreground"
    >
      <ShieldAlert className="h-5 w-5 text-muted-foreground/70" aria-hidden="true" />
      <span className="font-medium text-foreground/80">
        {tt('dashboard.widgetForbiddenTitle', 'You don’t have access')}
      </span>
      <span>{message ?? tt('report.forbiddenMessage', 'You don’t have permission to view the data behind this report.')}</span>
    </div>
  );
}

function FetchStates({
  status,
  error,
  forbidden,
  refusal,
}: {
  status: 'idle' | 'loading' | 'error';
  error?: string;
  forbidden?: boolean;
  refusal?: string;
}) {
  if (status === 'error' && forbidden) return <NoAccess message={refusal} />;
  if (status === 'error') {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <span className="break-words">{error}</span>
      </div>
    );
  }
  return <ReportLoading />;
}

function ReportLoading() {
  const tt = useSafeTranslate();
  return (
    <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" /> {tt('report.loading', 'Loading…')}
    </div>
  );
}

type SafeTranslate = ReturnType<typeof useSafeTranslate>;

/** Why a total has no number, in words. */
function notAddedText(tt: SafeTranslate, reason: 'unit' | 'currency'): string {
  return reason === 'unit'
    ? tt('dashboard.notAddedUnit', 'Not added up: different units')
    : tt('dashboard.notAddedCurrency', 'Not added up: different currencies');
}

/** A total's cell as the export and the phone draw it: neither has a hint to hover, so the reason stands in it. */
function exportTotalCell(tt: SafeTranslate, text: string, raw: unknown, reason: 'unit' | 'currency' | undefined): ReportPhoneCell {
  if (!reason || typeof raw === 'number') return exportMeasureCell(text, raw);
  const words = notAddedText(tt, reason);
  return { text: `${text} (${words})`, notAdded: { text, reason: words } };
}

/** A total's text; where the total has no number because its records differ in unit or currency, the reason is on it. */
function TotalText({ reason, children }: { reason: 'unit' | 'currency' | undefined; children: React.ReactNode }) {
  const tt = useSafeTranslate();
  if (!reason) return <>{children}</>;
  const text = notAddedText(tt, reason);
  return (
    <span title={text} className="cursor-help" data-testid="total-not-added">
      <span aria-hidden="true">{children}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** The query answered and there is nothing in it: not a failure, so two plain words (objectstack#42555). */
function NoRows() {
  const tt = useSafeTranslate();
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed bg-muted/20 p-6 text-xs text-muted-foreground">
      <Table2 className="h-6 w-6" /> {tt('common.noData', 'No data')}
    </div>
  );
}

const DRILL_CLASS = 'cursor-pointer hover:bg-accent/40';

/** The lines a long table draws first: more than a tall screen shows of it. */
const FIRST_LINES = 100;

/**
 * Whether every line of an answer is to be drawn (objectstack#46776). A table
 * of 10,000 lines takes the browser more than a second to lay out, and until
 * then the page shows none of them. So a long answer is first drawn up to
 * {@link FIRST_LINES}, and the other lines follow once those are on the screen.
 * All of them end up in the page: scrolling, the browser's own search and the
 * printed page need nothing of their own. A print asked for in between draws
 * the rest first. A table once drawn whole stays so, also when its rows are
 * read again in place after a record changed: whoever stands at line 5,000
 * keeps the place. Another selection has no rows while it loads, and starts
 * with its first lines again.
 */
function useFirstLinesThenRest(answer: readonly Row[]): boolean {
  const long = answer.length > FIRST_LINES;
  const [whole, setWhole] = React.useState(false);
  React.useEffect(() => {
    if (!long) {
      setWhole(false);
      return undefined;
    }
    if (whole) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The frame that shows the first lines, then a turn of its own.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => React.startTransition(() => setWhole(true)));
    });
    const print = () => flushSync(() => setWhole(true));
    window.addEventListener('beforeprint', print);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      window.removeEventListener('beforeprint', print);
    };
  }, [long, whole]);
  return !long || whole;
}

/**
 * One dataset-bound table: fetch via `queryDataset`, render `rows` + `values`.
 *
 * `withTotals` is what tells a `summary` report ("grouped by row") apart from
 * a `tabular` one ("simple list") at the same selection (#2941): a summary
 * additionally asks the SAME query for its grand total
 * (`totals: { groupings: [[]] }`) and renders it as a footer row. The total is
 * server-aggregated — never recombined from the bucket rows here, which the
 * ADR-0021 governance red line forbids (an `avg` cannot be recombined) — so an
 * older server that returns no `totals` renders the plain table, exactly like
 * the matrix path.
 *
 * `withSubtotals` (a `summary` without `hideSubtotals`, never a `tabular` or a `matrix` degraded to
 * this table) also asks for every prefix grouping of a two-or-more-level
 * `rows` ({@link summarySubtotalPrefixes}) and draws the grouped face
 * ({@link nestSummaryLines}) — the subtotals server-aggregated by the same
 * rule. When any prefix grouping is missing from the answer (an older server)
 * the table is the plain one, with no subtotal rows.
 */
function DatasetReportTable({
  dataset,
  rows,
  values,
  runtimeFilter,
  dataSource,
  onDrill,
  order,
  withTotals,
  withSubtotals,
  timeWindow,
  hideZeroRows,
}: {
  dataset: string;
  rows: string[];
  values: string[];
  runtimeFilter?: Record<string, unknown>;
  dataSource?: unknown;
  onDrill?: (args: DatasetDrillArgs) => void;
  order?: SelectionOrder;
  withTotals?: boolean;
  withSubtotals?: boolean;
  timeWindow?: ReportTimeWindow;
  hideZeroRows?: boolean;
}) {
  const subtotalPrefixes = withTotals && withSubtotals ? summarySubtotalPrefixes(rows) : [];
  // With no grouping dimensions the single result row already IS the grand
  // total — requesting totals would only duplicate it.
  const state = useDatasetRows(
    dataset,
    rows,
    values,
    runtimeFilter,
    dataSource,
    withTotals && rows.length > 0 ? [...subtotalPrefixes, []] : undefined,
    order,
    timeWindow,
    undefined,
    hideZeroRows ? rows : undefined,
  );
  const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
  const tt = useSafeTranslate();
  // The display locale every measure and dimension value below is formatted in
  // (objectui#4575, completing objectui#4566's channel). `formatMeasure` /
  // `formatDimensionValue` are pure functions in `@object-ui/core`, which is
  // React-free, so the tag has to arrive as an argument. Nothing in this
  // component formats inside a `useMemo` — every site is in the render body —
  // so there is no dependency array to add it to here (the matrix below is the
  // one place in this file where there is).
  const displayLocale = useDisplayLocale();
  // objectui#4330 — the option list this report's select dimensions are
  // localized against. Null (and free) for a report whose dimensions own no
  // options, or before the read lands. objectui#12243 reads the SAME list for
  // its declared ORDER too, so the read is the locale-free metadata itself and
  // the labels are derived from it here, exactly as `useDatasetDimensionLabels`
  // derived them — one read, as before.
  const dimensionMeta = useDatasetDimensionMeta(state.object, state.dimensionFields, rows);
  const { dimensionLabels, dimensionRanks } = React.useMemo(
    () => deriveDimensionDisplay(dimensionMeta, fieldOptionLabel),
    [dimensionMeta, fieldOptionLabel],
  );
  // objectstack#39427 — an unlabelled member's column reads as its source field.
  const sourceHeaders = useSourceFieldHeaders(dataset, state.fields, [...rows, ...values], React.useContext(ReportPackageContext));
  // objectstack#44687 — on a phone the same rows are drawn as lines.
  const phone = useIsViewportBelow(REPORT_PHONE_WIDTH);
  // objectstack#46776 — a long table draws its first lines, then the others.
  const complete = useFirstLinesThenRest(state.rows);

  if (values.length === 0) return <EmptyMeasures />;
  if (state.status === 'loading' || state.status === 'idle') return <FetchStates status={state.status} />;
  if (state.status === 'error') return <FetchStates status="error" error={state.error} forbidden={state.forbidden} refusal={state.refusal} />;
  if (state.rows.length === 0) return <NoRows />;

  // Drilling needs at least one dimension to scope by.
  const canDrill = !!onDrill && rows.length > 0;
  // objectstack-ai/objectstack#30615 — which measures a click can stand for.
  // An answer that names its `object` (an ADR-0021 D2 server) states each
  // measure's record list in `drillScopes`; a measure it gives no entry for
  // offers no drill, and an answer with no `drillScopes` at all gives none.
  // A line holds every measure, so the LINE drills only when they all share
  // one scope; otherwise each measure CELL that has an entry drills on its own
  // and the line itself does not. One list also takes one period: an opening
  // beside a closing balance has two (objectstack#46444). Judged per line: in a
  // balance by month each line has a range of its own, a subtotal that of the
  // total it shows (objectstack#46472). An answer with no `object` (an older server)
  // keeps the host's own fallback drill, unchanged.
  const scopeFor = (measures: readonly string[]): MeasureDrillScope | undefined =>
    state.object ? sharedMeasureDrillScope(state.drillScopes, measures) : {};
  const balanceOf = (line: SummaryLine, measures: readonly string[]): DatasetBalanceRanges | null | undefined => {
    const total = line.kind === 'subtotal' ? subtotalOf(line.level, line.index) : undefined;
    const own = sharedBalanceRanges(state.balanceDrillRanges, line.index, measures);
    // A balance of the rows that the total states no range for opens nothing.
    return total && totalRanges && own !== null
      ? sharedBalanceRanges([totalRanges.get(total) ?? {}], 0, measures) ?? undefined
      : own;
  };
  const lineDrills = (line: SummaryLine) =>
    canDrill && scopeFor(values) !== undefined && balanceOf(line, values) !== undefined;
  const cellDrills = (line: SummaryLine, measure: string) =>
    canDrill && !lineDrills(line) && !!state.object && measureDrillScope(state.drillScopes, measure) !== undefined
    && balanceOf(line, [measure]) !== undefined;
  // Dims the server can map to object fields → raw-value (drill-correct) filter.
  const drillDimsAll = state.dimensionFields ? rows.filter((d) => d in state.dimensionFields!) : [];
  // `dims` is the grouping the clicked line stands for: every `rows` dimension
  // for a data row, the prefix for a subtotal row, whose drill scopes by the
  // prefix values alone (read off the group's first row, which carries them)
  // and by the span of its `members`' ranges (`spanDrillRanges`).
  const drill = (line: SummaryLine, measures: readonly string[] = values) => {
    const { index } = line;
    const row = state.rows[index];
    const [dims, members] = line.kind === 'subtotal' ? [subtotalPrefixes[line.level], line.members] : [rows, undefined];
    const scope = scopeFor(measures);
    if (scope === undefined) return;
    const groupKey: Record<string, unknown> = {};
    for (const dim of dims) groupKey[dim] = row[dim];
    const drillDims = drillDimsAll.filter((d) => dims.includes(d));
    // ADR-0021 D2: when the server returned the object + raw grouped values,
    // emit an exact field→raw filter (correct for select/lookup dims, which a
    // display-label groupKey would mis-filter); the host then filters with no
    // extra metadata round-trip. Older server → groupKey-only fallback.
    // objectstack-ai/objectstack#1752: a time-bucketed date dim contributes a RANGE (not an equality dim),
    // so the fast path also fires when the server sent a range for this row —
    // covering a date-ONLY report that has no equality drill dim at all.
    const rowRanges = members
      ? spanDrillRanges(members.map((i) => state.drillRanges?.[i]))
      : state.drillRanges?.[index];
    emitBucketDrill({ state, dataset, groupKey, drillDims, rawRow: state.drillRawRows?.[index], rowRanges, scope, runtimeFilter, balance: balanceOf(line, measures), dataSource, onDrill: onDrill! });
  };

  // objectui#7534 — resolve a BUILT-IN default measure's caption through the
  // same seam the report chart already uses for its legend (#7258), so the
  // summary header / metric caption / pivot header cannot say `Count` while the
  // chart beside them says `计数`.
  const { measureField, headerLabel } = withSourceFieldHeaders(
    buildDatasetFieldHelpers(state.fields, state.object, fieldLabel, builtinAggregateLabels(tt)),
    sourceHeaders,
    state.object,
    fieldLabel,
  );
  const columns = [...rows, ...values];
  // The rows as DISPLAYED (objectui#4330). Order and count are preserved, so
  // `state.rows[i]` / `drillRawRows[i]` stay index-aligned — which is what
  // keeps the drill payload below on the untranslated values. With no label
  // map this is `state.rows` ITSELF, the same array identity as before.
  const displayRows = relabelDimensions(state.rows, dimensionLabels);
  const displayTotals = state.totals?.map((t) => ({ ...t, rows: relabelDimensions(t.rows, dimensionLabels) }));
  // The rows every group, subtotal lookup and layout level below is keyed by:
  // the stored values where the answer states them, never the drawn labels, so
  // two records of one name stay two groups.
  const buckets = datasetBucketRows({
    rows: displayRows,
    drillRawRows: state.drillRawRows,
    totals: displayTotals,
    drillRawTotals: state.drillRawTotals,
  });
  // objectui#12243 — the order the rows are LAID OUT in: each select dimension
  // in its field's declared option order, outermost dimension first (see
  // `arrangeByDeclaredOptions`). A report that declares its own `order` for
  // this selection keeps the server's answer untouched. Indices into the
  // dataset's own order, so `state.rows[i]` / `drillRawRows[i]` still address
  // the row that was drawn.
  const authoredOrder = scopeOrder(order, rows, values);
  const layout =
    arrangeByDeclaredOptions(
      displayRows.map((_, i) => i),
      rows,
      (i, dim) => displayRows[i][dim],
      authoredOrder ? null : dimensionRanks,
      (i, dim) => buckets.rows[i][dim],
    ) ?? displayRows.map((_, i) => i);
  // Server-supplied grand total (`dimensions: []`); absent → no totals row.
  // It comes with the last lines, so it never stands under some of them.
  const grandTotal = withTotals && complete
    ? state.totals?.find((t) => Array.isArray(t.dimensions) && t.dimensions.length === 0)?.rows?.[0]
    : undefined;
  const totalText = tt('report.total', 'Total');
  // `row` is the RAW row a body cell belongs to: a record-mode column takes
  // each row's own currency from it (`measureCellCurrency`, ADR-0144 D9). The
  // grand total passes none and so draws no symbol on such a column.
  const fmt = (measure: string, value: unknown, row?: Readonly<Record<string, unknown>>) =>
    formatMeasure(value, measureField(measure)?.format, measureCellCurrency(measureField(measure), row), measureField(measure)?.percentScale, displayLocale);
  // objectstack-ai/objectstack#27975 — the server's subtotals, one map per
  // prefix grouping, keyed by the prefix's bucket id over the same bucket rows
  // the groups are keyed by, so both sides of the lookup speak one vocabulary
  // (the matrix's rule). `null` for a grouping the answer lacks.
  const subtotalMaps = subtotalPrefixes.map((prefix) => totalsByBucket(displayTotals, buckets.totals, prefix));
  // The grouped face only when EVERY prefix grouping was answered; otherwise
  // (an older server) the plain table, the matrix's degrade rule.
  const grouped = subtotalPrefixes.length > 0 && subtotalMaps.every((m) => m !== null);
  const allLines: SummaryLine[] = grouped
    ? nestSummaryLines(layout, buckets.rows, rows)
    : layout.map((index) => ({ kind: 'detail' as const, index }));
  const lines = complete ? allLines : allLines.slice(0, FIRST_LINES);
  const subtotalOf = (level: number, index: number): Row | undefined =>
    subtotalMaps[level]?.get(bucketId(subtotalPrefixes[level], buckets.rows[index]));
  // [objectstack#46472] The balance ranges of each total, by the row `subtotalOf`
  // gives; none when the answer states none for totals (an older server).
  const totalRanges = state.balanceDrillTotals && new Map(
    displayTotals?.flatMap((t, at) => t.rows.map((row, j) => [row, state.balanceDrillTotals![at]?.[j] ?? {}] as const)),
  );
  const subtotalText = tt('report.subtotal', 'Subtotal');
  // A grouped detail row leaves its outer dimensions blank: the group header
  // above it names them once.
  const detailDimension = (c: string, i: number) =>
    grouped && rows.indexOf(c) < rows.length - 1 ? '' : dimensionText(state.fields, c, displayRows[i][c], displayLocale);
  // The cells below, as the export writes them (`ReportExport.tsx`).
  const snapshot: ReportPhoneSnapshot = {
    object: state.object,
    header: columns.map((c) => headerLabel(c)),
    rows: [
      ...lines.map((line) => {
        const i = line.index;
        if (line.kind === 'header') {
          return columns.map((_, p) =>
            p === line.level
              ? exportDimensionCell(dimensionText(state.fields, rows[line.level], displayRows[i][rows[line.level]], displayLocale))
              : { text: '' },
          );
        }
        if (line.kind === 'subtotal') {
          const total = subtotalOf(line.level, i);
          return [
            ...rows.map((_, p) => ({ text: p === line.level ? subtotalText : '' })),
            ...values.map((m) => exportTotalCell(tt, fmt(m, total?.[m]), total?.[m], totalNotAdded(state.totals, subtotalPrefixes[line.level], m))),
          ];
        }
        return columns.map((c) =>
          values.includes(c)
            ? exportMeasureCell(fmt(c, displayRows[i][c], state.rows[i]), displayRows[i][c])
            : exportDimensionCell(detailDimension(c, i)),
        );
      }),
      ...(grandTotal
        ? [[...rows.map((_, k) => ({ text: k === 0 ? totalText : '' })), ...values.map((m) => exportTotalCell(tt, fmt(m, grandTotal[m]), grandTotal[m], totalNotAdded(state.totals, [], m)))]]
        : []),
    ],
  };
  const table = (
    <div className="overflow-auto max-h-[70vh] rounded-md border">
      {complete && <PublishReportTableSnapshot snapshot={snapshot} />}
      <table className="w-full text-xs" aria-busy={!complete || undefined}>
        <thead className="bg-muted/40">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-2 py-1.5 text-start font-medium whitespace-nowrap">
                {headerLabel(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const i = line.index;
            if (line.kind === 'header') {
              return (
                <tr key={`h-${line.level}-${i}`} className="border-t bg-muted/10 font-medium" data-testid="dataset-report-group-header">
                  {line.level > 0 && <td colSpan={line.level} />}
                  <td colSpan={columns.length - line.level} className="px-2 py-1 whitespace-nowrap">
                    {dimensionText(state.fields, rows[line.level], displayRows[i][rows[line.level]], displayLocale)}
                  </td>
                </tr>
              );
            }
            if (line.kind === 'subtotal') {
              const total = subtotalOf(line.level, i);
              const prefix = subtotalPrefixes[line.level];
              return (
                <tr
                  key={`s-${line.level}-${i}`}
                  className={`border-t bg-muted/20 font-medium${lineDrills(line) ? ` ${DRILL_CLASS}` : ''}`}
                  data-testid="dataset-report-subtotal-row"
                  // The subtotal stands for its prefix grouping, so its drill
                  // scopes by the prefix alone, over the whole group.
                  onClick={lineDrills(line) ? () => drill(line) : undefined}
                >
                  {line.level > 0 && <td colSpan={line.level} />}
                  <td colSpan={rows.length - line.level} className="px-2 py-1 whitespace-nowrap">
                    {subtotalText}
                  </td>
                  {values.map((measure) => (
                    <td
                      key={measure}
                      className={`px-2 py-1 tabular-nums whitespace-nowrap${cellDrills(line, measure) ? ` ${DRILL_CLASS}` : ''}`}
                      data-testid={cellDrills(line, measure) ? 'dataset-drill-cell' : undefined}
                      onClick={cellDrills(line, measure) ? () => drill(line, [measure]) : undefined}
                    >
                      <TotalText reason={totalNotAdded(state.totals, prefix, measure)}>{fmt(measure, total?.[measure])}</TotalText>
                    </td>
                  ))}
                </tr>
              );
            }
            return (
              <tr
                key={i}
                className={`border-t${lineDrills(line) ? ` ${DRILL_CLASS}` : ''}`}
                data-testid={lineDrills(line) ? 'dataset-drill-row' : undefined}
                // The drill payload is built from the row AS THE SERVER SENT IT
                // (`state.rows[i]`), never from the displayed one: `groupKey` and
                // `objectFilter` are identity keys the host filters records with,
                // and translating those would address nothing (objectui#4263 /
                // #4273's convention, restated for #4330).
                onClick={lineDrills(line) ? () => drill(line) : undefined}
              >
                {columns.map((c) => {
                  const cellDrill = values.includes(c) && cellDrills(line, c);
                  return (
                    <td
                      key={c}
                      className={`px-2 py-1 tabular-nums whitespace-nowrap${cellDrill ? ` ${DRILL_CLASS}` : ''}`}
                      data-testid={cellDrill ? 'dataset-drill-cell' : undefined}
                      // objectstack-ai/objectstack#30615 — the cell stands for
                      // ITS measure, so its list is that measure's records.
                      onClick={cellDrill ? () => drill(line, [c]) : undefined}
                    >
                      {values.includes(c) ? fmt(c, displayRows[i][c], state.rows[i]) : detailDimension(c, i)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {grandTotal && (
            <tr className="border-t bg-muted/30 font-medium" data-testid="dataset-report-total-row">
              {rows.length > 0 && (
                <td colSpan={rows.length} className="px-2 py-1 whitespace-nowrap">
                  {totalText}
                </td>
              )}
              {values.map((measure) => (
                <td key={measure} className="px-2 py-1 tabular-nums whitespace-nowrap">
                  <TotalText reason={totalNotAdded(state.totals, [], measure)}>
                    {formatMeasure(grandTotal[measure], measureField(measure)?.format, measureField(measure)?.currency, measureField(measure)?.percentScale, displayLocale)}
                  </TotalText>
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
  if (!phone) return table;
  // The drills the table's rows and cells offer, by the line they stand on.
  const phoneDrill = (at: number, m?: number) => {
    const line = lines[at];
    const measure = m === undefined ? undefined : values[m];
    if (line.kind === 'header' || !(measure === undefined ? lineDrills(line) : cellDrills(line, measure))) return undefined;
    return () => drill(line, measure === undefined ? values : [measure]);
  };
  return (
    <ReportPhoneFrame table={complete ? table : null}>
      <ReportPhoneLines snapshot={snapshot} dimensions={rows.length} lines={lines} drillOf={phoneDrill} />
    </ReportPhoneFrame>
  );
}

/**
 * Resolve a report's declared `type` — the spec's `ReportType`
 * (`ui/report.zod.ts`: `tabular | summary | matrix | joined`) — to the
 * presentation it renders. The DECLARED type picks the branch; it is never
 * inferred from the data shape. Before this, `tabular` and `summary` shared
 * one branch and the visual difference was read off whether `rows` happened
 * to be non-empty — a `tabular` report that declared `rows` silently rendered
 * exactly like a `summary` (#2941). An absent/out-of-spec value falls back to
 * `tabular`, the spec's own declared default.
 *
 * Exported for the spec-parity test, which fails the moment `ReportType` and
 * this dispatch drift in either direction.
 */
export function resolveReportPresentation(type: unknown): 'tabular' | 'summary' | 'matrix' | 'joined' {
  switch (type) {
    case 'summary':
      return 'summary';
    case 'matrix':
      return 'matrix';
    case 'joined':
      return 'joined';
    case 'tabular':
    default:
      return 'tabular';
  }
}

/** How a report renders its embedded chart for one spec `ChartTypeSchema` value. */
export type ReportChartPlan =
  /** A categorical series the generic chart component draws distinctly. */
  | { kind: 'series'; chartType: string }
  /** Single-value family — one dimensionless dataset query, shown as a number. */
  | { kind: 'single_value' }
  /** Tabular family — the report's own table beside it IS the rendering; no duplicate chart. */
  | { kind: 'tabular' }
  /** Out-of-spec value (stored dialect / typo) — surfaced, never a silent bar. */
  | { kind: 'unsupported'; type: string };

/**
 * Classify a report chart type into its rendering plan — every value of the
 * spec's `ChartTypeSchema` (`ui/chart.zod.ts`, 19 names), each on the branch
 * its family demands. The old mapping collapsed 10 of the 19 to a BAR — a
 * plausible wrong picture with no warning (#2941). Now:
 *
 * - the 12 series families reach the generic chart component verbatim
 *   (`column` is its documented vertical-bar alias; `horizontal-bar` stays
 *   horizontal instead of silently flipping vertical);
 * - the single-value families (`gauge` / `solid-gauge` / `metric` / `kpi` /
 *   `bullet`) render the measure as a number — the spec's own comment calls
 *   them "honest single-value variants pending a real dial/target renderer";
 * - `table` / `pivot` add no duplicate chart: the table that always renders
 *   beside the chart slot is exactly the tabular presentation;
 * - anything else is out-of-spec and gets a visible notice.
 *
 * `combo` joined `ChartTypeSchema` in spec 17.0.0-rc.1 and routes as a series
 * chart. It was renderer-local until then — the chart renderer derives the base
 * family from the series — so nothing here classified it, and a spec-valid combo
 * report hit the out-of-spec notice the moment the spec started accepting one.
 *
 * Exported for the spec-parity test, which fails the moment `ChartTypeSchema`
 * and this classification drift in either direction.
 */
export function planReportChart(t: unknown): ReportChartPlan {
  switch (t) {
    case 'bar':
    case 'column':
    case 'horizontal-bar':
    case 'line':
    case 'area':
    case 'pie':
    case 'donut':
    case 'funnel':
    case 'scatter':
    case 'treemap':
    case 'sankey':
    case 'radar':
    case 'combo':
      return { kind: 'series', chartType: t };
    case 'gauge':
    case 'solid-gauge':
    case 'metric':
    case 'kpi':
    case 'bullet':
      return { kind: 'single_value' };
    case 'table':
    case 'pivot':
      return { kind: 'tabular' };
    default:
      return { kind: 'unsupported', type: String(t) };
  }
}

/**
 * Resolve a registered component by type, triggering its LAZY loader and
 * re-rendering once it registers. The generic `chart` component is registered
 * via `registerLazy`, so a plain `ComponentRegistry.get` returns undefined
 * until the plugin-charts chunk loads — this hook kicks off `loadLazy` and
 * subscribes so the chart appears as soon as the chunk resolves. Kept decoupled
 * (no static import of plugin-charts, and no `SchemaRenderer` dispatch through
 * @object-ui/react) so plugin-report stays dependency-light and its test module
 * graph doesn't duplicate React.
 */
function useRegistryComponent(
  type: string,
): React.ComponentType<{ schema: Record<string, unknown>; onChartClick?: (event: ChartSegmentClickEvent) => void }> | undefined {
  const [, bump] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    if (ComponentRegistry.get(type)) return;
    const unsub =
      typeof ComponentRegistry.subscribe === 'function'
        ? ComponentRegistry.subscribe(() => {
            if (ComponentRegistry.get(type)) bump();
          })
        : undefined;
    const pending = ComponentRegistry.loadLazy?.(type);
    if (pending && typeof pending.then === 'function') {
      pending.then(() => bump()).catch(() => {});
    }
    return unsub;
  }, [type]);
  return ComponentRegistry.get(type) as
    | React.ComponentType<{ schema: Record<string, unknown>; onChartClick?: (event: ChartSegmentClickEvent) => void }>
    | undefined;
}

/**
 * The author's per-chart override for ONE measure's display name — the entry of
 * `chart.series[]` whose `name` IS that measure (objectui#4020, level ①).
 *
 * `ReportChartSchema.series[]` has declared `{ name, label? }` since rc.1, but
 * the renderer never read it: the chart was handed `series: [{ dataKey }]` with
 * no label at all, so an authored `label` was inert metadata and the measure
 * printed as its raw `name`. Declared is now enforced.
 *
 * The FIRST entry naming the measure wins, the same ruling `mergeAuthoredSeries`
 * (`@object-ui/core`) makes over this same `chart.series` — a later duplicate
 * cannot silently re-label a series the author already described.
 *
 * `label` is the spec's `I18nLabel` (`string | { en, 'zh-CN', … }`), so it goes
 * through `pickLocalized`, the repo's one resolver for that shape — a
 * first-string-wins pick would put the English limb of a translated label on a
 * zh-CN console, which is the very defect class this card closes. An entry that
 * names the measure but carries no usable `label` returns `undefined` and falls
 * through to the dataset's own measure label, exactly as an absent entry does.
 */
/** The column the dataset executor answers a measure's earlier window under (`compareTo`). */
const COMPARE_SUFFIX = '__compare';

/**
 * The signed change from the previous period to the current one, as a percent
 * of the previous value (`+25%`, `−10%`). `undefined` when either side is not
 * a number or the previous value is 0, where a percent says nothing.
 */
export function formatPeriodChange(current: unknown, previous: unknown, locale?: string): string | undefined {
  const cur = typeof current === 'number' ? current : typeof current === 'string' && current.trim() !== '' ? Number(current) : NaN;
  const prev = typeof previous === 'number' ? previous : typeof previous === 'string' && previous.trim() !== '' ? Number(previous) : NaN;
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) return undefined;
  const ratio = (cur - prev) / Math.abs(prev);
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(ratio);
}

function authoredSeriesLabel(series: unknown, measure: string, language: string | undefined): string | undefined {
  if (!Array.isArray(series) || !measure) return undefined;
  for (const entry of series as unknown[]) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, label } = entry as { name?: unknown; label?: unknown };
    if (name !== measure) continue;
    return pickLocalized(label, language) || undefined;
  }
  return undefined;
}

/**
 * Render a report's embedded `chart` (ADR-0021) by running its OWN dataset
 * query — the `xAxis` dimension grouped (and the `seriesBy` split with it,
 * when authored), the `yAxis` measure aggregated — and feeding the rows to the
 * registered generic chart component (plugin-charts).
 *
 * Decoupled via {@link ComponentRegistry} (same approach as the legacy
 * renderer) so plugin-report keeps no hard dependency on plugin-charts: if the
 * chart plugin isn't loaded, or the chart is incomplete, we render nothing and
 * let the grouped table stand alone. Before this, a dataset-bound report's
 * `chart` config was authorable in Studio but never rendered anywhere.
 *
 * ## What reaches the chart component (objectui#4877 / objectui#4878)
 *
 * This slot forwarded exactly six keys — `chartType`, `data`, `height`,
 * `isAnimationActive`, `series`, `xAxisKey` — which made it the one dataset
 * chart surface that shared neither half of the ruled split:
 *
 *  - the DATA half now routes through `buildChartSeries` (objectui#4878), so the
 *    null-category family it owns is inherited rather than re-derived; the rows
 *    used to reach the renderer with a raw null category, which draws no mark;
 *  - the PRESENTATION half now routes through `chartConfigPresentation` +
 *    `mergeAuthoredSeries` (objectui#4877), so the chrome and per-series keys
 *    `ReportChartSchema` declares stop being inert metadata. `showLegend: false`
 *    was the sharpest of those: dropped, it read as absent, and absent means the
 *    legend is ON — the author's explicit value inverted in effect.
 *
 * Both helpers live in `@object-ui/core` beside each other, which is what keeps
 * this surface and the dashboard widget lowering ONE vocabulary once.
 *
 * ## The category dimension's own colours + declared order (objectui#4906)
 *
 * `chartConfigPresentation` takes a SECOND argument — the category dimension's
 * own option colours, resolved from its select/lookup field metadata — and
 * merges it UNDER an explicit author `colors` map, never over it (the
 * precedence `chartConfigPresentation`'s own doc comment states). Until this
 * card the report chart called it with no second argument at all, so a
 * dimension like `health` never painted its own green/amber/red the way the
 * SAME dimension does on a dashboard chart — only an authored `colors` record
 * ever reached the renderer, and with none authored the chart fell to the
 * positional palette.
 *
 * `categoryOrder` (framework#3588 — a picklist's declared option order IS the
 * domain order) is the same story: derived below from the SAME field metadata
 * and spread onto the chart schema, so a funnel's stages render in the
 * declared pipeline order instead of sorting by value.
 *
 * Both are derived through `useDatasetDimensionMeta` — the exact hook and the
 * exact `localizeFieldOptions` → `buildOptionColorMap` / `buildCategoryOrder`
 * chain `DatasetWidget` (plugin-dashboard) already runs for its own chart —
 * reused here rather than re-derived, which is the whole point: a second,
 * independently-written copy of the same rule is the defect shape this repo
 * keeps paying for (objectui#5301's four-copy resolver, one of them inverted).
 */
function DatasetReportChart({
  dataset,
  chart,
  runtimeFilter,
  dataSource,
  order,
  timeWindow,
  compareTo,
  hideZeroRows,
  onDrill,
}: {
  dataset: string;
  chart: Record<string, unknown>;
  runtimeFilter?: Record<string, unknown>;
  dataSource?: unknown;
  order?: SelectionOrder;
  timeWindow?: ReportTimeWindow;
  /**
   * The viewer's 「Compare with previous period」 (objectstack#36645). Set only
   * for a chart {@link reportChartComparable} accepts; the chart then draws the
   * earlier window beside the current one.
   */
  compareTo?: ReportCompareTo;
  /** The report's `hideZeroRows`: a category whose every drawn number is 0 is left out (see `chartJoinsGroups`). */
  hideZeroRows?: boolean;
  /** The report's drill sink: a clicked mark drills like its table line (objectstack-ai/objectstack#36256). */
  onDrill?: (args: DatasetDrillArgs) => void;
}) {
  const xAxis = typeof chart.xAxis === 'string' ? chart.xAxis : '';
  const yAxis = typeof chart.yAxis === 'string' ? chart.yAxis : '';
  // `ReportChartSchema.seriesBy` — a SECOND dataset dimension that splits the
  // one `yAxis` measure into a series per value of it (a bar per owner, split
  // by stage). It is the report's spelling of a dashboard widget's two-entry
  // `dimensions` selection, so it is queried and pivoted the way that one is:
  // `[xAxis, seriesBy]` × `[yAxis]`, through `buildChartSeries`' pivot branch.
  const seriesBy = typeof chart.seriesBy === 'string' ? chart.seriesBy : '';
  const plan = planReportChart(chart.type);
  // The chart plots a NARROWER selection than the table beside it (its x
  // dimension, plus the `seriesBy` split when one is authored, × one measure),
  // so `useDatasetRows` scopes the report's order to those columns — a
  // "biggest first" on the plotted measure still sorts the bars; a key naming
  // some other row dimension is simply not applicable here and is dropped
  // rather than posted and rejected.
  //
  // A single-value chart (metric / kpi / gauge…) instead queries the measure
  // with NO dimension: the server hands back its one pre-aggregated grand
  // total, so the number shown is governed by the semantic layer, never a
  // client-side recombination (the ADR-0021 red line). Plans that render no
  // chart at all select no measures, which parks the hook in `idle`.
  const wantsQuery = plan.kind === 'series' || plan.kind === 'single_value';
  const queryDimensions = plan.kind === 'series' && xAxis ? (seriesBy ? [xAxis, seriesBy] : [xAxis]) : [];
  const queryMeasures = wantsQuery && yAxis ? [yAxis] : [];
  const state = useDatasetRows(
    dataset,
    queryDimensions,
    queryMeasures,
    runtimeFilter,
    dataSource,
    undefined,
    order,
    timeWindow,
    compareTo,
    hideZeroRows && plan.kind === 'series' && xAxis && !chartJoinsGroups(chart.type) ? [xAxis] : undefined,
  );
  const ChartComponent = useRegistryComponent('chart');
  const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
  // objectui#4878 — the null-category bucket's LABEL. `@object-ui/core` is
  // React-free and cannot read the locale bundle, so `buildChartSeries` falls
  // back to the English `NULL_CATEGORY_LABEL`; the resolved string has to come
  // from HERE, the layer that holds the provider (objectui#4500 made exactly
  // this division on the dashboard, and ObjectChart makes it too). Without it a
  // zh console would draw the bar — and label it `(None)`.
  const tt = useSafeTranslate();
  // objectui#4575 — the single-value metric below is a MEASURE like any other
  // and follows the display locale. (The series charts render their own labels
  // through the chart component, not through `formatMeasure`; a percent
  // measure's pattern reaches that component as its value-axis `format`,
  // objectstack#36988 — see `percentAxisFormat`.)
  const displayLocale = useDisplayLocale();
  // objectui#4020 — the UI LANGUAGE an authored `series[].label` is picked in.
  // Deliberately not `displayLocale`: that one prefers the tenant's REGIONAL
  // locale (ADR-0053) because it feeds `Intl` number formatting, and a workspace
  // formatting numbers as `de-DE` while its console runs zh must still read the
  // zh limb of a translated label.
  const { language, t } = useObjectTranslation();
  // objectui#4330 — the embedded chart plots the SAME dimension the table
  // beside it groups by, so it takes the same label map. Leaving it out would
  // put the two spellings of one value on one screen, which is the defect this
  // family exists to close. The `seriesBy` split is a dimension the chart
  // queries too, so its values (the series the legend lists) take theirs.
  const chartDimensions = React.useMemo(
    () => (xAxis ? (seriesBy ? [xAxis, seriesBy] : [xAxis]) : []),
    [xAxis, seriesBy],
  );
  // objectui#4906 — `useDatasetDimensionMeta`, NOT the label-only
  // `useDatasetDimensionLabels`: this chart derives more from the resolved
  // field metadata than label maps (see the file-level doc comment above this
  // component). Mirrors `DatasetWidget`'s own call exactly. (Since
  // objectui#12243 the tables above read the same hook, for the declared order.)
  const dimensionMeta = useDatasetDimensionMeta(state.object, state.dimensionFields, chartDimensions);
  // objectstack#39427 — an unlabelled member's axis and legend read as its source field.
  const sourceHeaders = useSourceFieldHeaders(dataset, state.fields, [...queryDimensions, ...queryMeasures], React.useContext(ReportPackageContext));
  const { categoryColors, dimensionLabels, categoryOrder, seriesOrder, xOptions, xLocalizedOptions } = React.useMemo(() => {
    if (!dimensionMeta) {
      return {
        categoryColors: null,
        dimensionLabels: null,
        categoryOrder: null,
        seriesOrder: null,
        xOptions: undefined,
        xLocalizedOptions: undefined,
      };
    }
    const { metaByPath, relabel } = dimensionMeta;
    // Colours and declared order read `option.label`, so they are fed the
    // LOCALIZED options — the same "translate the options, then render them"
    // shape `DatasetWidget` uses — which is what keeps them keyed by the
    // string the relabeled rows below actually carry. `relabel` follows
    // `chartDimensions` in order, so `relabel[0]` is the x-axis dimension and
    // `relabel[1]`, present only with a `seriesBy` split, is that split.
    const firstDimPath = relabel[0]?.path;
    const firstDimMeta = firstDimPath ? metaByPath[firstDimPath] : undefined;
    const firstDimOptions = firstDimPath
      ? localizeFieldOptions(firstDimMeta?.options, dimensionOptionTranslator(firstDimMeta, fieldOptionLabel))
      : undefined;
    // The split's declared order: its values are the pivoted series the legend
    // lists, and a select there reads in its declared order as the axis does
    // (`DatasetWidget` derives the same `seriesOrder` for its second dimension).
    const secondDimPath = relabel[1]?.path;
    const secondDimMeta = secondDimPath ? metaByPath[secondDimPath] : undefined;
    const secondDimOptions = secondDimPath
      ? localizeFieldOptions(secondDimMeta?.options, dimensionOptionTranslator(secondDimMeta, fieldOptionLabel))
      : undefined;
    return {
      categoryColors: buildOptionColorMap(firstDimOptions),
      dimensionLabels: deriveDimensionLabelMaps(metaByPath, relabel, fieldOptionLabel),
      categoryOrder: buildCategoryOrder(firstDimOptions),
      seriesOrder: buildCategoryOrder(secondDimOptions),
      // The x-axis field's declared options, authored and translated, for the
      // `showEmptyGroups` fill (objectstack#36722).
      xOptions: firstDimMeta?.options as unknown,
      xLocalizedOptions: firstDimOptions,
    };
  }, [dimensionMeta, fieldOptionLabel]);

  // objectui#9150 — the heading BOTH branches below paint, resolved through
  // `pickLocalized`, this repo's one resolver for the `I18nLabel` union.
  //
  // `ReportChartSchema.title` is that union — a plain string OR an inline
  // locale map — and the plain-string narrowing this replaced dropped the map
  // arm silently: a title authored `{ en: 'Pricing', 'zh-CN': <the zh limb> }`
  // is metadata the contract ACCEPTS, and the `h3` simply did not render, in
  // every language, with no diagnostic. Not the wrong language — NO heading at
  // all, which is why no "does the heading match the locale" check could see
  // it. `subtitle` and `description` on this same surface were fixed by
  // objectui#9038; `title` was not, because it is read HERE and not through
  // that lowering.
  //
  // `language` is the UI language (`useObjectTranslation` above), deliberately
  // not `displayLocale` — the same division `authoredSeriesLabel` makes, for
  // the same reason. The `|| undefined` keeps the `{title ? … : null}` guards
  // below meaningful: `pickLocalized` spells a miss `''`, and an empty heading
  // element is not the absence those guards encode. The resolution order
  // (exact tag -> base -> region-qualified sibling -> `default` -> `en` ->
  // first entry) is the RESOLVER's and is not re-decided here, so a map with no
  // limb for the active language falls back to another limb rather than
  // vanishing, and only a map with no usable string at all draws nothing.
  //
  // ⚠️ `chart.title` is still DROPPED from the lowered chrome (see
  // `_chartOwnTitle` below): the chart must not draw a SECOND heading inside
  // its own frame.
  const title = pickLocalized(chart.title, language) || undefined;

  // `table` / `pivot`: the report's own table rendered beside this slot IS the
  // tabular presentation — a duplicate chart would say nothing new.
  if (plan.kind === 'tabular') return null;
  if (plan.kind === 'unsupported') {
    // Out-of-spec chart type in stored metadata: say so instead of drawing a
    // silently wrong bar (#2941). The report's table still carries the numbers.
    // The notice names no position: this slot sits ABOVE a grouped table and
    // BELOW a matrix cross-tab (objectui#10964).
    return (
      <div
        className="rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
        data-testid="dataset-report-chart-unsupported"
      >
        {t('report.chartTypeUnsupported', {
          type: plan.type,
          defaultValue: 'This report can’t draw the chart type “{{type}}”. Its table has the numbers.',
        })}
      </div>
    );
  }

  // A series chart needs both an x (dimension) and y (measure); a
  // single-value chart needs only the measure. Without them, skip.
  if (plan.kind === 'series' ? !xAxis || !yAxis : !yAxis) return null;
  if (state.status === 'loading' || state.status === 'idle') {
    return (
      <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {tt('chart.loading', 'Loading chart…')}
      </div>
    );
  }
  // On error or empty, fall back silently to the report's table. A read
  // refusal is an error here too: the table beside this slot reads the same
  // dataset and draws the one no-access state, so the chart draws no second
  // one (objectui#12330).
  //
  // Except a refused COMPARISON (objectstack#36645): the table beside the
  // chart never asks for one, so a silent fallback would leave the viewer's
  // switch on over a chart that vanished with no reason given.
  if (state.status === 'error' && compareTo && !state.forbidden) {
    return <FetchStates status="error" error={state.error} />;
  }
  if (state.status === 'error' || state.rows.length === 0) return null;

  // objectui#7534 — resolve a BUILT-IN default measure's caption through the
  // same seam the report chart already uses for its legend (#7258), so the
  // summary header / metric caption / pivot header cannot say `Count` while the
  // chart beside them says `计数`.
  const { measureField, headerLabel } = withSourceFieldHeaders(
    buildDatasetFieldHelpers(state.fields, state.object, fieldLabel, builtinAggregateLabels(tt)),
    sourceHeaders,
    state.object,
    fieldLabel,
  );
  // The measure's display name, resolved ONCE for every branch below
  // (objectui#4020). Three levels, highest first:
  //
  //  1. `chart.series[]`'s entry naming this measure — the spec's own per-chart
  //     override (see `authoredSeriesLabel`);
  //  2. the bound dataset's `measures[].label`, which reaches the client as the
  //     result field's `label` — `headerLabel` reads exactly that (then the i18n
  //     field-label convention), so the chart and the summary table BENEATH IT
  //     print one string for one measure instead of two;
  //  3. the measure NAME, `headerLabel`'s own last resort.
  //
  // Level ② is what the dashboard's `buildChartSeries` already did for its own
  // chart series (`fields[].label`), and what the table here has always done;
  // the report chart was the one surface that consulted neither and shipped the
  // raw `name` to a fully-translated console.
  const measureLabel = authoredSeriesLabel(chart.series, yAxis, language) ?? headerLabel(yAxis);

  // The earlier window's caption: the dashboard's own words for the same
  // comparison over the same window, so a report and a dashboard tile read alike.
  const compareLabelKey = comparePeriodLabelKey(compareTo ?? { kind: 'previousPeriod' }, timeWindow?.dateRange);
  const compareLabel = tt(`dashboard.trend.${compareLabelKey}`, COMPARE_PERIOD_LABELS[compareLabelKey]);
  const compareKey = `${yAxis}${COMPARE_SUFFIX}`;

  if (plan.kind === 'single_value') {
    const mf = measureField(yAxis);
    const current = state.rows[0]?.[yAxis];
    const previous = compareTo ? state.rows[0]?.[compareKey] : undefined;
    const change = compareTo ? formatPeriodChange(current, previous, displayLocale) : undefined;
    return (
      <div className="rounded-md border bg-card p-3" data-testid="dataset-report-metric">
        {title ? <h3 className="mb-2 text-sm font-semibold">{title}</h3> : null}
        <div className="flex flex-col gap-0.5 py-2">
          <span className="text-2xl font-semibold tabular-nums">
            {formatMeasure(current, mf?.format, mf?.currency, mf?.percentScale, displayLocale)}
          </span>
          <span className="text-xs text-muted-foreground">{measureLabel}</span>
          {compareTo ? (
            <span className="pt-1 text-xs text-muted-foreground tabular-nums" data-testid="dataset-report-metric-previous">
              {compareLabel}{' '}
              <span className="font-medium text-foreground">
                {formatMeasure(previous, mf?.format, mf?.currency, mf?.percentScale, displayLocale)}
              </span>
              {change ? <span data-testid="dataset-report-metric-change">{` (${change})`}</span> : null}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // The chart component is registered lazily; until it resolves render nothing
  // (the report's table beside it still shows the exact numbers).
  if (!ChartComponent) return null;

  // ── The DATA half: derived from the selection, never authored (#4229) ─────
  //
  // objectui#4878 — the rows and the series binding come from the SHARED
  // derivation every other dataset chart surface uses. This path used to hand
  // `relabelDimensions(state.rows, …)` straight to the renderer, which is the
  // pre-#4466 answer: a null dimension value reached the chart raw and drew NO
  // MARK, so the report silently understated its own data (#4466 measured the
  // dominant group vanishing while the y-axis still accommodated it). Every
  // property of that family — the bucket itself (#4466), its localized label
  // (#4500), and the identity that keeps a stored `'(None)'` apart from the
  // null group (#4508) — is a property of `buildChartSeries`, so it arrives
  // here by inheritance rather than by a third re-derivation.
  //
  // Without `seriesBy` the selection is one dimension × one measure, so this
  // takes the helper's single-dimension branch and returns ONE series. With it,
  // the selection is `[xAxis, seriesBy]` × `[yAxis]` and the helper's PIVOT
  // branch runs — one row per x bucket, one series per `seriesBy` value — the
  // branch the dashboard's two-dimension widget already takes, null groups and
  // all, so the split inherits that family rather than re-deriving it.
  //
  // `builtinAggregateLabels` (objectui#7258): a measure the server minted as a
  // built-in default (`builtinAggregate: 'count'`, objectstack#14492) reads its
  // series label from the locale bundle; an author-declared measure carries no
  // discriminator and keeps its wire `label` verbatim (objectui#4106).
  //
  // objectui#12243 — the categories in the dimension's DECLARED option order.
  // The dataset answers in `GROUP BY` order, the stored values' alphabetical
  // order, and a bar, line or pie draws its categories in the order of its
  // rows: `categoryOrder` below reorders a FUNNEL only, and widening that
  // published prop would override an explicit report `order` on every chart
  // (objectui#11809 measured this). So the rows are put in the declared order
  // here, by the same rule the table beside it follows: declared options first,
  // undeclared values next in the dataset's order, the empty bucket last. A
  // report whose `order` reaches this chart's selection keeps the server's
  // order. No drill reads these rows by index, so the reordered copy is safe.
  //
  // objectstack#36722 — `chart.showEmptyGroups`: the declared options of the
  // x-axis field that no row carries are added BEFORE the relabelling, carrying
  // their stored value as an unresolved server row would, so they take the
  // label, the declared position and the option colour every real group takes.
  // Their measure cells read the executor's empty-group value for the column's
  // aggregate (`fillEmptyOptionGroups`). Not filled under an order that reaches
  // this selection: the server placed every row, and an added group has no
  // position in an order it was never part of. A field with no declared options
  // has no known set of values and is never filled; a date axis needs no fill
  // here, the executor already answers every bucket of the report's period.
  // Only a chart type with a category axis is filled (`chartDrawsEmptyGroups`):
  // a value-sized chart (pie, donut, funnel, treemap, sankey) draws a zero
  // group as nothing, or worse, and scatter refuses a select axis outright.
  const chartOrder = scopeOrder(order, queryDimensions, queryMeasures);
  // The groups are counted on the rows the chart keys by (`datasetBucketRows`),
  // so two customers of one name are two series and each reads the empty value
  // at an added option. An added row then draws the label the answer gives its
  // series; its stored value goes to the key rows below.
  const answerKeys = datasetBucketRows({ rows: state.rows, drillRawRows: state.drillRawRows }).rows;
  const filledKeys = chart.showEmptyGroups === true && !chartOrder && chartDrawsEmptyGroups(chart.type)
    ? fillEmptyOptionGroups(answerKeys, {
      xAxis,
      ...(seriesBy ? { seriesBy } : {}),
      measures: compareTo && !seriesBy ? [yAxis, compareKey] : [yAxis],
      aggregate: measureField(yAxis)?.aggregate,
      options: xOptions,
      localizedOptions: xLocalizedOptions,
      ...(state.drillRawRows ? { rawRows: state.drillRawRows } : {}),
    })
    : answerKeys;
  const addedRows = filledKeys.slice(state.rows.length);
  const seriesLabelOf = (stored: unknown): unknown => {
    const at = answerKeys.findIndex((row) => chartBucketId(row[seriesBy]) === chartBucketId(stored));
    return at < 0 ? stored : state.rows[at][seriesBy];
  };
  const chartRows = [
    ...state.rows,
    ...addedRows.map((row) => (seriesBy in row ? { ...row, [seriesBy]: seriesLabelOf(row[seriesBy]) } : row)),
  ];
  const displayRows = relabelDimensions(chartRows, dimensionLabels);
  // Index-aligned with `displayRows`, the added groups included.
  const { rows: bucketRows } = datasetBucketRows({
    rows: displayRows,
    drillRawRows: state.drillRawRows && [
      ...state.rows.map((_, i) => state.drillRawRows?.[i] ?? {}),
      ...addedRows.map((row) => Object.fromEntries(queryDimensions.filter((dim) => dim in row).map((dim) => [dim, row[dim]]))),
    ],
  });
  const categoryRank = chartOrder ? null : buildCategoryRank(categoryOrder);
  const plotLayout = arrangeByDeclaredOptions(
    displayRows,
    [xAxis],
    (row, dim) => row[dim],
    categoryRank ? { [xAxis]: categoryRank } : null,
  );
  const plotRows = plotLayout ? plotLayout.map((i) => displayRows[i]) : displayRows;
  const plotBucketRows = plotLayout ? plotLayout.map((i) => bucketRows[i]) : bucketRows;
  // The null bucket's name: the dataset's declared `nullLabel` when the answer
  // carries one the chart can use (`declaredNullCategoryLabel`), else the
  // chart's own default — as the dashboard widget names it.
  const nullCategoryLabel =
    declaredNullCategoryLabel(state.fields, queryDimensions, [yAxis]) ?? tt('chart.nullCategory', '(None)');
  const { data: chartData, xAxisKey, series: pivotOrDerivedSeries } = buildChartSeries(
    plotRows,
    queryDimensions,
    [yAxis],
    state.fields,
    {
      nullCategoryLabel,
      builtinAggregateLabels: builtinAggregateLabels(tt),
      bucketRows: plotBucketRows,
    },
  );
  // The split's series in its DECLARED option order, the empty group last —
  // the pivot lists them in arrival order, which is the dataset's `GROUP BY`
  // order. The same rank, and the same opt-out, as the categories above: a
  // report whose `order` reaches this selection keeps the server's order.
  const seriesRank = seriesBy && !scopeOrder(order, queryDimensions, queryMeasures)
    ? buildCategoryRank(seriesOrder)
    : null;
  const seriesPosition = (label: string, rank: ReadonlyMap<string, number>): number =>
    !rank.has(label) && label === nullCategoryLabel ? Number.MAX_SAFE_INTEGER : declaredOptionPosition(label, rank);
  const derivedSeries = seriesRank
    ? [...pivotOrDerivedSeries].sort(
        (a, b) => seriesPosition(a.label, seriesRank) - seriesPosition(b.label, seriesRank),
      )
    : pivotOrDerivedSeries;

  // ── The PRESENTATION half: authored, merged forward (#4229) ──────────────
  //
  // objectui#4877 — `ReportChartSchema` declares per-series `color`/`stack`/
  // `type`/`yAxis`/`dashArray`/`opacity`/`variant`, and this path forwarded
  // none of them. `mergeAuthoredSeries` merges them, matched by
  // `series[].name` → derived `dataKey`, so membership stays with the dataset:
  // an entry naming a measure this chart does not plot is ignored. (The
  // dashboard made the same series merge until `@objectstack/spec` 17.5.0
  // refused `chartConfig.series` on a dashboard widget, objectui#11315.)
  //
  // No axis is lowered here, and none needs to be: on THIS surface
  // `xAxis`/`yAxis` are bare dimension/measure name strings — the selection
  // itself — not spec `ChartAxis` objects, so there is no axis presentation to
  // merge. (`@object-ui/core`'s object-axis lowering, `mergeAuthoredPresentation`,
  // was deliberately not used here and was removed by objectui#11372.)
  // objectstack-ai/objectstack#36256 — a mark drills to the records its
  // bucket counted, through the table's own `emitBucketDrill`, so a bar and
  // its summary line open the same list. A measure the answer gives no record
  // list (`drillScopes`) offers no click.
  const markScope: MeasureDrillScope | undefined = state.object ? measureDrillScope(state.drillScopes, yAxis) : {};
  const handleMarkClick = onDrill && markScope !== undefined
    ? (ev: ChartSegmentClickEvent) => {
      // A mark of the earlier window stands for records the current query did
      // not count, so it opens no list (the dashboard's rule for the same
      // `<measure>__compare` series).
      if (ev?.series === compareKey) return;
      const at = findChartSeriesRow(plotRows, queryDimensions, [yAxis], ev?.category, ev?.series, {
        nullCategoryLabel,
        bucketRows: plotBucketRows,
        bucketId: ev?.categoryId,
      });
      if (at < 0) return;
      const index = plotLayout ? plotLayout[at] : at;
      // A group `showEmptyGroups` added counted no record: it opens no list.
      if (index >= state.rows.length) return;
      const groupKey: Record<string, unknown> = {};
      for (const dim of queryDimensions) groupKey[dim] = displayRows[index]?.[dim];
      emitBucketDrill({
        state,
        dataset,
        groupKey,
        drillDims: state.dimensionFields ? queryDimensions.filter((d) => d in state.dimensionFields!) : [],
        rawRow: state.drillRawRows?.[index],
        rowRanges: state.drillRanges?.[index],
        scope: markScope,
        runtimeFilter,
        balance: sharedBalanceRanges(state.balanceDrillRanges, index, [yAxis]),
        dataSource,
        onDrill,
      });
    }
    : undefined;

  // With a `seriesBy` split an authored entry names a VALUE of that dimension,
  // which is the text a series reads. Its key is that text only while no other
  // series reads alike, so the entry is matched on the label and the key is put
  // back: an entry that names two customers of one name styles both.
  const authoredSeries = seriesBy
    ? mergeAuthoredSeries(derivedSeries.map((s) => ({ ...s, dataKey: s.label })), chart.series)
      .map((s, i) => ({ ...s, dataKey: derivedSeries[i].dataKey }))
    : mergeAuthoredSeries(derivedSeries, chart.series);
  // #4020's three-level display name OUTRANKS both of the labels above: the
  // derivation's `fields[].label` (level ② without the i18n field-label
  // convention `headerLabel` applies) and `mergeAuthoredSeries`' own pick,
  // which resolves an `{ en, 'zh-CN' }` label first-string-wins because core
  // holds no provider — the very thing that would paint English on a zh
  // console. `measureLabel` already resolved ① through `pickLocalized` and ②
  // through `headerLabel`, so it wins outright.
  //
  // With a `seriesBy` split every series is a VALUE of that dimension, not the
  // measure, so `measureLabel` names none of them: a series keeps the value it
  // plots (already relabeled to its option label above), unless an authored
  // `series[]` entry names that value — the spec's reading of `series[].name`
  // when `seriesBy` is set — and then that entry's label resolves through
  // `pickLocalized`, for the same reason as the measure's.
  const chartSeries = authoredSeries.map((s, i) =>
    seriesBy
      ? { ...s, label: authoredSeriesLabel(chart.series, derivedSeries[i].label, language) ?? derivedSeries[i].label }
      : s.dataKey === yAxis ? { ...s, label: measureLabel } : s,
  );
  // 「Compare with previous period」 (objectstack#36645): the measure's
  // earlier window as one more series, drawn muted / dashed by the chart's
  // `variant: 'comparison'` styling. The rows already carry it: the executor
  // restates the earlier window's buckets in the current window's keys, so a
  // month axis pairs each month with the month one period before it.
  const comparisonAggregate = measureField(yAxis)?.aggregate;
  const comparedSeries = compareTo && !seriesBy
    ? [
      ...chartSeries,
      {
        dataKey: compareKey,
        label: `${measureLabel} · ${compareLabel}`,
        variant: 'comparison' as const,
        ...(typeof comparisonAggregate === 'string' ? { aggregate: comparisonAggregate } : {}),
      },
    ]
    : chartSeries;
  // objectstack#37053 — every series plots the one measure (its `seriesBy`
  // split and its earlier window included), so each carries that measure's
  // format facts, and the chart's value axis prints the measure's units: a
  // `percentScale: 'whole'` measure's ticks read `33.3%` beside the table's
  // `33.3%`, a `CNY` amount's carry `¥`. Renderer-internal, beside
  // `aggregate`; nothing authored reaches it (`mergeAuthoredSeries` lowers
  // presentation keys only).
  const seriesMeasureFormat = measureFormatCarrier(measureField(yAxis));
  const drawnSeries = seriesMeasureFormat
    ? comparedSeries.map((s) => ({ ...s, measureFormat: seriesMeasureFormat }))
    : comparedSeries;

  // The authored CHROME — `showLegend`, `showDataLabels`, `colors`, `subtitle`,
  // `description`, `annotations`, `interaction`, `height` — lowered by the same
  // whitelist the dashboard uses (objectui#4877). `showLegend: false` was not
  // merely dropped before but INVERTED in effect: `AdvancedChartImpl` computes
  // `legendVisible = showLegend !== false`, so an absent value means the legend
  // is on and the author's explicit `false` drew one anyway.
  //
  // `title` is dropped from the result on purpose: this renderer paints the
  // report chart's title itself, as the `h3` below, and forwarding it as well
  // would draw a SECOND one inside the chart's own frame. `aria` is not lowered
  // by the whitelist at all — nothing on this path reads it (see that helper's
  // header for the ruling and where it is tracked).
  //
  // objectui#4906 — `categoryColors` (derived above) is the SECOND argument,
  // exactly as `DatasetWidget` passes its own. `chartConfigPresentation` merges
  // it UNDER any explicit author `colors` map found on `chart`, so an authored
  // colour still wins per category (objectui#4877's precedence, preserved).
  const { title: _chartOwnTitle, ...chrome } = chartConfigPresentation(chart, categoryColors);
  // objectstack#36988 — the value axis reads in the measure's units: a
  // `'0.0%'` measure's ticks print `0.0%` … `34.0%` beside the table's `33.3%`,
  // not the raw fractions `0` … `0.34`. Carried on the chart's own value-axis
  // `format` key, and only where that key's reading of the pattern is the
  // table's (see `percentAxisFormat`).
  const valueAxisFormat = percentAxisFormat(measureField(yAxis));

  return (
    <div className="rounded-md border bg-card p-3" data-testid="dataset-report-chart">
      {title ? <h3 className="mb-2 text-sm font-semibold">{title}</h3> : null}
      {/* eslint-disable-next-line react-hooks/static-components -- ChartComponent is a stable registry lookup (useRegistryComponent), not a component created during render */}
      <ChartComponent
        schema={{
          chartType: plan.chartType,
          data: chartData,
          xAxisKey,
          // One series (one per split value with `seriesBy`), each carrying
          // its display name. `ChartRenderer` turns a
          // series `label` into `config[dataKey].label`, which is the single
          // input the legend, the mark's tooltip name and the single-value
          // caption all read — so legend and tooltip follow this by
          // construction rather than by a second resolution.
          series: drawnSeries,
          // The default plot height, kept beneath the spread so an authored
          // `height` wins. A non-positive one never reaches here (the whitelist
          // drops it), which leaves this default rather than an invisible plot.
          height: 280,
          // Render deterministically (no rAF entrance animation): reports are
          // often viewed in a background tab or exported, where an animated
          // chart freezes at frame 0 (pie/donut would show no ring).
          isAnimationActive: false,
          // The spec `ChartAxis` shape the chart already reads (`yAxis[0]` is
          // the primary value axis); presentation only, so no `field` — the
          // series above stay the plotted columns, `seriesBy` split included.
          ...(valueAxisFormat ? { yAxis: [{ format: valueAxisFormat }] } : {}),
          ...chrome,
          // objectui#4906 — the category dimension's DECLARED picklist order
          // (framework#3588), derived above. Omitted (rather than `undefined`)
          // when the dimension carries no options, so an ordered-sequence
          // chart's own default (value-descending) still applies.
          ...(categoryOrder ? { categoryOrder } : {}),
        }}
        onChartClick={handleMarkClick}
      />
    </div>
  );
}

/**
 * The value-format facts a report chart's series carry for the measure they
 * plot (objectstack#37053) — the chart renderer's internal
 * `series[].measureFormat`: the measure's `format` pattern, its
 * `percentScale`, and the currency the table prints the column in when a cell
 * has no row of its own (`measureCellCurrency` with no row). That is the one
 * currency a value axis can print: a per-row currency column
 * (`currencyField`, ADR-0144 D9) has none, so its axis keeps plain numbers.
 * `undefined` when the measure states none of them.
 *
 * ⚠️ A second copy of this function lives in `plugin-dashboard`'s `DatasetWidget`, because
 * the shared home (`@object-ui/core`) sits outside the change that wrote it;
 * `DatasetReportRenderer.measureFormatCarrierParity-37053.test.ts`
 * (plugin-report) holds the two byte-identical. Edit both, or move them to
 * core together.
 */
export function measureFormatCarrier(
  field: DatasetResultField | undefined,
): { format?: string; currency?: string; percentScale?: 'fraction' | 'whole' } | undefined {
  if (!field) return undefined;
  const currency = measureCellCurrency(field);
  const carrier = {
    ...(typeof field.format === 'string' && field.format !== '' ? { format: field.format } : {}),
    ...(currency ? { currency } : {}),
    ...(field.percentScale ? { percentScale: field.percentScale } : {}),
  };
  return Object.keys(carrier).length > 0 ? carrier : undefined;
}

/**
 * The value-axis `format` a report chart hands its chart for the measure it
 * plots, or `undefined` to leave the axis on the chart's own default
 * (objectstack#36988).
 *
 * Only a PERCENT pattern travels, and only where the chart's reading of it is
 * the table's: the chart's axis `format` (`formatterFor`, plugin-charts) reads
 * a `%` pattern as a 0–1 fraction printed ×100 — `formatMeasure`'s reading at
 * the `fraction` scale, which is also its reading of a column the server
 * leaves unannotated. Three measures are handed no `format`, because that
 * key cannot carry what the table prints for them; their axis reads the
 * series' `measureFormat` carrier instead (objectstack#37053, see
 * `measureFormatCarrier`), which a declared axis `format` would outrank:
 *
 *  - `percentScale: 'whole'` — already percentage points; the axis would
 *    multiply them by 100 a second time;
 *  - a declared `currency`, or a per-row `currencyField` (ADR-0144 D9) — the
 *    table prints the currency, and the axis pattern names no ISO code;
 *  - a pattern carrying a currency symbol, which the two readers place
 *    differently.
 *
 * A plain numeral pattern does not travel either: the compact default reads
 * the same number on the axis, where a fixed-width pattern
 * (`'0,0.00'` → `1,200,000.00`) would outgrow the axis band.
 */
function percentAxisFormat(field: DatasetResultField | undefined): string | undefined {
  const format = field?.format;
  if (typeof format !== 'string' || !format.includes('%') || /[$£€¥₹]/.test(format)) return undefined;
  if (field?.percentScale === 'whole') return undefined;
  const currencyField = (field as { currencyField?: unknown }).currencyField;
  if (field?.currency || (typeof currencyField === 'string' && currencyField !== '')) return undefined;
  return format;
}

/**
 * The text a report draws for one dimension value: on screen, in a group
 * header, in a cross-tab header and in the export cell beside it.
 *
 * A null value reads as the dimension's declared `nullLabel` when the query
 * answer carries one on that column's descriptor (`fields[].nullLabel`, already
 * resolved to the request locale by the server, objectstack#25391); the spec
 * says "a renderer draws the column's null values under it instead of its own
 * default". It is read off the answer the way the dashboard widget reads it
 * (`DatasetWidget.tsx`, `nullLabelOf`), never resolved from metadata a second
 * time. A column that declares none keeps `formatDimensionValue`'s default, and
 * every non-null value (an empty string included) formats exactly as before.
 * Display copy only: bucket ids, drill keys and grouping read the raw value.
 */
function dimensionText(
  fields: readonly DatasetResultField[] | undefined,
  dimension: string,
  value: unknown,
  locale?: string,
): string {
  if (value == null) {
    const declared = fields?.find((f) => f.name === dimension)?.nullLabel;
    if (typeof declared === 'string') return declared;
  }
  return formatDimensionValue(value, locale);
}

/**
 * The name the dataset DECLARES for a report chart's null bucket, or
 * `undefined` when it declares none — the dashboard widget's rule
 * (`DatasetWidget.tsx`, `declaredNullCategoryLabel`), read off the same
 * answer as {@link dimensionText}.
 *
 * `buildChartSeries` draws every null bucket of one chart under ONE label: the
 * x-axis dimension's, and on a `seriesBy` pivot (two dimensions, one measure)
 * the series dimension's too. So a pivot takes a declared name only when both
 * of its dimensions declare the same one; any other pivot keeps the default
 * rather than naming one dimension's null group with the other's label.
 */
function declaredNullCategoryLabel(
  fields: readonly DatasetResultField[] | undefined,
  dimensions: readonly string[],
  measures: readonly string[],
): string | undefined {
  const nullLabelOf = (dimension: string | undefined) =>
    dimension === undefined ? undefined : fields?.find((f) => f.name === dimension)?.nullLabel;
  const xLabel = nullLabelOf(dimensions[0]);
  if (dimensions.length >= 2 && measures.length === 1) {
    return xLabel !== undefined && xLabel === nullLabelOf(dimensions[1]) ? xLabel : undefined;
  }
  return xLabel;
}

/**
 * Stable bucket id for a dimension-value tuple — the id every lookup in the
 * cross-tab below is keyed by (row headers, column headers, and both subtotal
 * maps), so they all agree by construction.
 *
 * The values go through `pivotBucketId` (shared with the dashboard's pivot)
 * rather than being concatenated: this used to `join('')`, which left NO
 * boundary at all between adjacent values, so `'x'` + `'yz'` and `'xy'` + `'z'`
 * were one bucket and the later row overwrote the earlier one
 * (objectstack#5665; objectstack#5473 is the same defect in the dashboard).
 *
 * Each value is normalized by `pivotDimensionValue`, so an absent one encodes
 * as JSON `null`. It used to be spelled `String(row[d] ?? '∅')`, which put an
 * ordinary string in the tuple and merged a null value with a value that
 * literally IS that character — the encoder's own assumption ("no value spells
 * this") reintroduced by its caller (objectui#4056).
 */
function bucketId(dims: string[], row: Row): string {
  return pivotBucketId(dims.map((d) => pivotDimensionValue(row[d])));
}

/**
 * The answer's totals for one grouping, keyed by bucket id, or `null` when the
 * answer carries no such grouping (an older server). `bucketTotals` are the
 * totals' `datasetBucketRows`, aligned to `totals`: the ids come from there and
 * the values drawn from `totals`.
 */
function totalsByBucket(
  totals: readonly DatasetResultTotals[] | undefined,
  bucketTotals: ReadonlyArray<readonly Row[]>,
  dims: string[],
): Map<string, Row> | null {
  const at = totals?.findIndex((t) => Array.isArray(t.dimensions) && t.dimensions.join(',') === dims.join(',')) ?? -1;
  if (!totals || at < 0) return null;
  return new Map(totals[at].rows.map((row, j) => [bucketId(dims, bucketTotals[at][j]), row]));
}

/**
 * `locale` is the display-locale tag the bucket's numeric values are formatted
 * in (objectui#4575) — this is a plain function, not a component, so it cannot
 * read `useDisplayLocale()` itself and the caller threads it. It affects the
 * human-readable LABEL only; the matching bucket `id` comes from
 * {@link bucketId} over the answer's bucket rows and is deliberately
 * untouched by the locale, so a locale change can never re-key a cell (which
 * would break the `cells` lookup and drill-through with it).
 *
 * `fields` is the query answer's column descriptors: a null value reads as its
 * dimension's declared `nullLabel` ({@link dimensionText}).
 */
function bucketLabel(
  dims: string[],
  row: Row,
  fields: readonly DatasetResultField[] | undefined,
  locale?: string,
): string {
  return dims.map((d) => dimensionText(fields, d, row[d], locale)).join(' / ');
}

/**
 * One matrix axis header: the server's row values (`key`), how they read
 * (`display`), and the values its `id` is built from (`bucket`).
 */
type MatrixHeader = { id: string; label: string; key: Row; display: Row; bucket: Row };

/**
 * How a matrix lays out each header dimension (objectstack#34364), decided per
 * DIMENSION rather than per report — the comparator `arrangeGroups` sorts that
 * level's buckets by, or `null` to keep the server's arrival order:
 *
 * - named by the report's scoped `order` → `null`: the author's order, which
 *   the server applied (an explicit `desc` on a date axis stays descending);
 * - a select (it has declared-option `ranks`) → its declared option order,
 *   read off the DISPLAY value (objectui#12243);
 * - a date → its bucket KEY ascending ({@link compareDateBucketKeys}). Date-ness
 *   is read off the answer's own column descriptor — a date dimension's column
 *   is typed `time` (`AnalyticsResult.fields[].type`) at every
 *   `dateGranularity` — never sniffed from the values;
 * - anything else → `null`.
 */
function matrixAxisComparators(
  fields: readonly DatasetResultField[] | undefined,
  ranks: DimensionRanks | null,
  ordered: ReadonlySet<string>,
): (dim: string) => ((a: MatrixHeader, b: MatrixHeader) => number) | null {
  return (dim) => {
    if (ordered.has(dim)) return null;
    const rank = ranks?.[dim];
    if (rank) {
      return (a, b) => declaredOptionPosition(a.display[dim], rank) - declaredOptionPosition(b.display[dim], rank);
    }
    if (fields?.find((f) => f.name === dim)?.type === 'time') {
      return (a, b) => compareDateBucketKeys(a.key[dim], b.key[dim]);
    }
    return null;
  };
}

/**
 * True cross-tab for `type: 'matrix'` — one dataset query over
 * `[...rows, ...columns]`, pivoted client-side. Cells show every measure
 * (single measure → one column per across-bucket; multiple → one column per
 * across-bucket × measure). Totals come from the SAME query via
 * `totals: { groupings: [rows, columns, []] }` — pre-aggregated server-side,
 * never recombined here; a response without `totals` renders no totals UI.
 */
function DatasetMatrixTable({
  dataset,
  rows,
  columnsAcross,
  values,
  runtimeFilter,
  dataSource,
  onDrill,
  order,
  timeWindow,
  hideZeroRows,
}: {
  dataset: string;
  rows: string[];
  columnsAcross: string[];
  values: string[];
  runtimeFilter?: Record<string, unknown>;
  dataSource?: unknown;
  onDrill?: (args: DatasetDrillArgs) => void;
  order?: SelectionOrder;
  timeWindow?: ReportTimeWindow;
  hideZeroRows?: boolean;
}) {
  // Row subtotals, column subtotals, and the grand total ([]), in that order.
  //
  // objectstack-ai/objectstack#3916: the ordering rides on the PRIMARY query only — the server drops it
  // for the totals sub-queries by design (a total covers the whole selection,
  // and an order key may name a dimension the totals grouping doesn't have).
  // `pivot` below collects both header lists in row-ARRIVAL order, so a header
  // dimension the order NAMES reads in the order the server applied; every
  // other header dimension is laid out per `matrixAxisComparators`.
  const state = useDatasetRows(
    dataset,
    [...rows, ...columnsAcross],
    values,
    runtimeFilter,
    dataSource,
    [rows, columnsAcross, []],
    order,
    timeWindow,
    undefined,
    // The down axis alone: a cross-tab row is left out whole, and a listed row
    // keeps its zero cells, which would draw blank if the answer dropped them.
    hideZeroRows ? rows : undefined,
  );
  const tt = useSafeTranslate();
  const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
  // objectui#4575 — the display locale every measure and dimension value here
  // is formatted in. Unlike the flat table above, this component formats inside
  // a `useMemo` (the header labels `bucketLabel` builds), so the locale also
  // joins that memo's dependency array — threading it into the call alone would
  // leave the headers frozen in the locale they were first built with.
  const displayLocale = useDisplayLocale();
  // objectui#4330 — both axes' dimensions, one read (see the flat table above),
  // which objectui#12243 also reads for each select dimension's declared order.
  const dimensionMeta = useDatasetDimensionMeta(state.object, state.dimensionFields, [
    ...rows,
    ...columnsAcross,
  ]);
  const { dimensionLabels, dimensionRanks } = React.useMemo(
    () => deriveDimensionDisplay(dimensionMeta, fieldOptionLabel),
    [dimensionMeta, fieldOptionLabel],
  );
  // objectstack#34364 — the keys of the report's `order` this selection
  // carries, read PER DIMENSION: a header dimension it names keeps the server's
  // order; every other one is laid out by the renderer (see
  // `matrixAxisComparators`). Serialized so the pivot memo keys on the names,
  // not on an object rebuilt every render.
  const orderedDimensionsKey = JSON.stringify(Object.keys(scopeOrder(order, [...rows, ...columnsAcross], values) ?? {}));

  const pivot = React.useMemo(() => {
    if (state.status !== 'ok') return null;
    // `key` is the RAW bucket (drill identity); `display` is the same bucket as
    // it reads on screen, per dimension — the two are deliberately separate
    // (objectui#4330).
    const rowHeaders: MatrixHeader[] = [];
    const colHeaders: MatrixHeader[] = [];
    const seenRow = new Set<string>();
    const seenCol = new Set<string>();
    const cells = new Map<string, { row: Row; index: number }>();
    // Header labels come from the DISPLAY rows so both axes read the localized
    // label; bucket ids come from the stored values where the answer states
    // them, so two records of one name keep a row or column each; the `key` a
    // drill click carries comes from the RAW row beside them, because that one
    // addresses records (objectui#4263/#4273). Index alignment across the three
    // arrays is guaranteed: each step preserves order and count.
    const displayRows = relabelDimensions(state.rows, dimensionLabels);
    const displayTotals = state.totals?.map((t) => ({ ...t, rows: relabelDimensions(t.rows, dimensionLabels) }));
    const buckets = datasetBucketRows({
      rows: displayRows,
      drillRawRows: state.drillRawRows,
      totals: displayTotals,
      drillRawTotals: state.drillRawTotals,
    });
    displayRows.forEach((r, index) => {
      const raw = state.rows[index];
      const bucket = buckets.rows[index];
      const rid = bucketId(rows, bucket);
      const cid = bucketId(columnsAcross, bucket);
      if (!seenRow.has(rid)) {
        seenRow.add(rid);
        const key: Row = {};
        const display: Row = {};
        for (const d of rows) { key[d] = raw[d]; display[d] = r[d]; }
        rowHeaders.push({ id: rid, label: bucketLabel(rows, r, state.fields, displayLocale), key, display, bucket });
      }
      if (!seenCol.has(cid)) {
        seenCol.add(cid);
        const key: Row = {};
        const display: Row = {};
        for (const d of columnsAcross) { key[d] = raw[d]; display[d] = r[d]; }
        colHeaders.push({ id: cid, label: bucketLabel(columnsAcross, r, state.fields, displayLocale), key, display, bucket });
      }
      // Keyed by pivotCellKey, not `${rid} ${cid}`: a plain space is a boundary
      // only while no dimension value contains one, and they do constantly
      // ("New York", "In Progress"). `index` is also what drill-through reads
      // `drillRawRows` by, so a merged key drilled to the wrong records too.
      // The cell holds MEASURES, which no relabel touches — so it keeps the
      // server's own row.
      cells.set(pivotCellKey(rid, cid), { row: raw, index });
    });
    // The headers were collected in row-ARRIVAL order, which says nothing
    // reliable about either axis once the rows are ordered by anything else.
    // Each header dimension is laid out on its own (objectstack#34364): one the
    // report's `order` names keeps that arrival order, an unnamed select takes
    // its declared option order read off the DISPLAY values (objectui#12243),
    // an unnamed date takes its bucket KEYS ascending, anything else stays put.
    // This permutes only the two header lists, never a row: every cell is still
    // looked up by bucket id, and each header carries its own drill `key`.
    const comparatorsFor = matrixAxisComparators(
      state.fields,
      dimensionRanks,
      new Set<string>(JSON.parse(orderedDimensionsKey) as string[]),
    );
    const rowLayout = arrangeGroups(rowHeaders, rows, (h, d) => h.bucket[d], comparatorsFor);
    const colLayout = arrangeGroups(colHeaders, columnsAcross, (h, d) => h.bucket[d], comparatorsFor);
    return {
      rowHeaders: rowLayout ? rowLayout.map((i) => rowHeaders[i]) : rowHeaders,
      colHeaders: colLayout ? colLayout.map((i) => colHeaders[i]) : colHeaders,
      cells,
      // The server's totals, keyed by the ids the headers above carry. Absent
      // (an older server) → empty, and no totals UI renders.
      rowTotalById: totalsByBucket(displayTotals, buckets.totals, rows) ?? new Map<string, Row>(),
      colTotalById: totalsByBucket(displayTotals, buckets.totals, columnsAcross) ?? new Map<string, Row>(),
      grandTotal: displayTotals?.find((t) => Array.isArray(t.dimensions) && t.dimensions.length === 0)?.rows[0],
    };
    // `displayLocale` is load-bearing here, not decorative: the header labels
    // above are built inside this memo (objectui#4575). Measured — with the
    // locale threaded into `bucketLabel` but absent from these deps, a session
    // that switches locale without refetching keeps the previous locale's
    // headers, and the pin for that is the "re-labels the across header when
    // only the locale changes" case in DatasetReportRenderer.measureLocale.test.tsx.
  }, [state, rows, columnsAcross, dimensionLabels, dimensionRanks, orderedDimensionsKey, displayLocale]);
  // objectstack#39427 — an unlabelled member's header reads as its source field.
  const sourceHeaders = useSourceFieldHeaders(dataset, state.fields, [...rows, ...columnsAcross, ...values], React.useContext(ReportPackageContext));
  // objectstack#44687 — on a phone the cross-tab keeps its names in place.
  const phone = useIsViewportBelow(REPORT_PHONE_WIDTH);

  if (values.length === 0) return <EmptyMeasures />;
  if (state.status === 'loading' || state.status === 'idle') return <FetchStates status={state.status} />;
  if (state.status === 'error') return <FetchStates status="error" error={state.error} forbidden={state.forbidden} refusal={state.refusal} />;
  if (!pivot || pivot.rowHeaders.length === 0) return <NoRows />;

  // objectui#7534 — resolve a BUILT-IN default measure's caption through the
  // same seam the report chart already uses for its legend (#7258), so the
  // summary header / metric caption / pivot header cannot say `Count` while the
  // chart beside them says `计数`.
  const { measureField, headerLabel } = withSourceFieldHeaders(
    buildDatasetFieldHelpers(state.fields, state.object, fieldLabel, builtinAggregateLabels(tt)),
    sourceHeaders,
    state.object,
    fieldLabel,
  );
  const totalText = tt('report.total', 'Total');
  const canDrill = !!onDrill;
  // Down + across dims the server can map to object fields → raw-value filter.
  const drillDims = state.dimensionFields
    ? [...rows, ...columnsAcross].filter((d) => d in state.dimensionFields!)
    : [];
  // objectstack-ai/objectstack#30615 — a cell stands for ONE measure, and
  // drills only when the answer states that measure's record list (an answer
  // with no `object`, an older server, keeps the host's fallback drill).
  const cellScope = (measure: string): MeasureDrillScope | undefined =>
    state.object ? measureDrillScope(state.drillScopes, measure) : {};
  const drillCell = (rowKey: Row, colKey: Row, index: number, measure: string) => {
    const scope = cellScope(measure);
    if (scope === undefined) return;
    // objectstack-ai/objectstack#1752: include the date-bucket range sidecar so an "X by time" cell scopes
    // to the clicked time bucket, not every bucket in that row/column.
    // The same builder as a summary line, so a cell's drill list also shows
    // its down + across fields and the measured one by default (#37033).
    emitBucketDrill({
      state,
      dataset,
      groupKey: { ...rowKey, ...colKey },
      drillDims,
      rawRow: state.drillRawRows?.[index],
      rowRanges: state.drillRanges?.[index],
      scope,
      runtimeFilter,
      balance: sharedBalanceRanges(state.balanceDrillRanges, index, [measure]),
      dataSource,
      onDrill: onDrill!,
    });
  };

  // Single measure → one column per across-bucket; multiple → bucket × measure.
  const cellCols = pivot.colHeaders.flatMap((col) =>
    values.map((measure) => ({
      col,
      measure,
      header: values.length === 1 ? col.label : `${col.label} · ${headerLabel(measure)}`,
    })),
  );

  const { rowTotalById, colTotalById, grandTotal } = pivot;
  const showTotalCol = rowTotalById.size > 0;
  const showTotalRow = colTotalById.size > 0;
  const fmt = (measure: string, value: unknown) =>
    formatMeasure(value, measureField(measure)?.format, measureField(measure)?.currency, measureField(measure)?.percentScale, displayLocale);
  const totalHeader = (measure: string) => (values.length === 1 ? totalText : `${totalText} · ${headerLabel(measure)}`);
  // The cross-tab below, as the export writes it (`ReportExport.tsx`).
  const snapshot: ReportPhoneSnapshot = {
    object: state.object,
    header: [
      ...rows.map((d) => headerLabel(d)),
      ...cellCols.map((cc) => cc.header),
      ...(showTotalCol ? values.map(totalHeader) : []),
    ],
    rows: [
      ...pivot.rowHeaders.map((rh) => [
        ...rows.map((d) => exportDimensionCell(dimensionText(state.fields, d, rh.display[d], displayLocale))),
        ...cellCols.map((cc) => {
          const value = pivot.cells.get(pivotCellKey(rh.id, cc.col.id))?.row[cc.measure];
          return exportMeasureCell(fmt(cc.measure, value), value);
        }),
        ...(showTotalCol
          ? values.map((m) => exportTotalCell(tt, fmt(m, rowTotalById.get(rh.id)?.[m]), rowTotalById.get(rh.id)?.[m], totalNotAdded(state.totals, rows, m)))
          : []),
      ]),
      ...(showTotalRow
        ? [[
            ...rows.map((_, k) => ({ text: k === 0 ? totalText : '' })),
            ...cellCols.map((cc) =>
              exportTotalCell(
                tt,
                fmt(cc.measure, colTotalById.get(cc.col.id)?.[cc.measure]),
                colTotalById.get(cc.col.id)?.[cc.measure],
                totalNotAdded(state.totals, columnsAcross, cc.measure),
              ),
            ),
            ...(showTotalCol ? values.map((m) => exportTotalCell(tt, fmt(m, grandTotal?.[m]), grandTotal?.[m], totalNotAdded(state.totals, [], m))) : []),
          ]]
        : []),
    ],
  };

  const table = (
    <div className="overflow-auto max-h-[70vh] rounded-md border" data-testid="dataset-matrix">
      <PublishReportTableSnapshot snapshot={snapshot} />
      <table className="w-full text-xs">
        <thead className="bg-muted/40">
          <tr>
            {rows.map((d) => (
              <th key={d} className="px-2 py-1.5 text-start font-medium whitespace-nowrap">
                {headerLabel(d)}
              </th>
            ))}
            {cellCols.map((cc) => (
              <th key={`${cc.col.id}-${cc.measure}`} className="px-2 py-1.5 text-right font-medium whitespace-nowrap">
                {cc.header}
              </th>
            ))}
            {showTotalCol &&
              values.map((measure) => (
                <th
                  key={`total-${measure}`}
                  className="px-2 py-1.5 text-right font-medium whitespace-nowrap"
                  data-testid="matrix-total-col-header"
                >
                  {values.length === 1 ? totalText : `${totalText} · ${headerLabel(measure)}`}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {pivot.rowHeaders.map((rh) => (
            <tr key={rh.id} className="border-t">
              {rows.map((d) => (
                <td key={d} className="px-2 py-1 whitespace-nowrap font-medium">
                  {dimensionText(state.fields, d, rh.display[d], displayLocale)}
                </td>
              ))}
              {cellCols.map((cc) => {
                const entry = pivot.cells.get(pivotCellKey(rh.id, cc.col.id));
                const value = entry?.row[cc.measure];
                const clickable = canDrill && entry != null && cellScope(cc.measure) !== undefined;
                return (
                  <td
                    key={`${cc.col.id}-${cc.measure}`}
                    className={`px-2 py-1 text-right tabular-nums whitespace-nowrap${clickable ? ` ${DRILL_CLASS}` : ''}`}
                    data-testid={clickable ? 'dataset-drill-cell' : undefined}
                    onClick={clickable ? () => drillCell(rh.key, cc.col.key, entry!.index, cc.measure) : undefined}
                  >
                    {formatMeasure(value, measureField(cc.measure)?.format, measureField(cc.measure)?.currency, measureField(cc.measure)?.percentScale, displayLocale)}
                  </td>
                );
              })}
              {showTotalCol &&
                values.map((measure) => (
                  <td
                    key={`total-${measure}`}
                    className="px-2 py-1 text-right tabular-nums whitespace-nowrap font-medium"
                    data-testid="matrix-row-total"
                  >
                    <TotalText reason={totalNotAdded(state.totals, rows, measure)}>
                      {formatMeasure(rowTotalById.get(rh.id)?.[measure], measureField(measure)?.format, measureField(measure)?.currency, measureField(measure)?.percentScale, displayLocale)}
                    </TotalText>
                  </td>
                ))}
            </tr>
          ))}
          {showTotalRow && (
            <tr className="border-t bg-muted/30 font-medium" data-testid="matrix-total-row">
              {rows.length > 0 && (
                <td colSpan={rows.length} className="px-2 py-1 whitespace-nowrap">
                  {totalText}
                </td>
              )}
              {cellCols.map((cc) => (
                <td key={`${cc.col.id}-${cc.measure}`} className="px-2 py-1 text-right tabular-nums whitespace-nowrap">
                  <TotalText reason={totalNotAdded(state.totals, columnsAcross, cc.measure)}>
                    {formatMeasure(colTotalById.get(cc.col.id)?.[cc.measure], measureField(cc.measure)?.format, measureField(cc.measure)?.currency, measureField(cc.measure)?.percentScale, displayLocale)}
                  </TotalText>
                </td>
              ))}
              {showTotalCol &&
                values.map((measure) => (
                  <td
                    key={`grand-${measure}`}
                    className="px-2 py-1 text-right tabular-nums whitespace-nowrap"
                    data-testid="matrix-grand-total"
                  >
                    <TotalText reason={totalNotAdded(state.totals, [], measure)}>
                      {formatMeasure(grandTotal?.[measure], measureField(measure)?.format, measureField(measure)?.currency, measureField(measure)?.percentScale, displayLocale)}
                    </TotalText>
                  </td>
                ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
  if (!phone) return table;
  const phoneDrill = (r: number, c: number) => {
    const rh = pivot.rowHeaders[r];
    const cc = cellCols[c];
    const entry = rh && cc ? pivot.cells.get(pivotCellKey(rh.id, cc.col.id)) : undefined;
    if (!canDrill || !entry || cellScope(cc.measure) === undefined) return undefined;
    return () => drillCell(rh.key, cc.col.key, entry.index, cc.measure);
  };
  return (
    <ReportPhoneFrame table={table}>
      <ReportPhoneMatrix
        snapshot={snapshot}
        dimensions={rows.length}
        totalRow={showTotalRow}
        totalColumns={showTotalCol ? values.length : 0}
        drillOf={phoneDrill}
      />
    </ReportPhoneFrame>
  );
}

/**
 * Renders a dataset-bound report. The report's own served package
 * (`servedPackageId`) is provided to every selection under it.
 */
export const DatasetReportRenderer: React.FC<DatasetReportRendererProps> = (props) => (
  <ReportPackageContext.Provider value={servedPackageId(props.report)}>
    <DatasetReportRendererBody {...props} />
  </ReportPackageContext.Provider>
);

const DatasetReportRendererBody: React.FC<DatasetReportRendererProps> = ({
  report,
  dataSource,
  runtimeFilter,
  onDrill,
  className,
  foldTableUnderChart,
}) => {
  const tt = useSafeTranslate();
  const [tableOpen, setTableOpen] = React.useState(false);
  // objectui#5137 — `runtimeFilter` ONLY. `filter` is rejected by the strict
  // spec, so it is not read here either; it is reported instead of applied.
  const reportSite = describeReportSite(report);
  warnOnRejectedFilterAlias(report, reportSite);
  const outerFilter = mergeFilters(report.runtimeFilter, runtimeFilter);
  // ADR-0021 D2: `drilldown` defaults on; the host must still supply a sink.
  const drillSink = report.drilldown === false ? undefined : onDrill;
  // The DECLARED type drives the branch (#2941) — never the data shape.
  const presentation = resolveReportPresentation(report.type);
  // The drawn table's cells, for the export control (not read on `joined`).
  const [tableSnapshot, setTableSnapshot] = React.useState<ReportTableSnapshot | null>(null);

  // The report's period (`dateRange`, objectstack-ai/objectstack#25873). A
  // `joined` container has none — the spec refuses it there — so it is not
  // read on that branch. The pick is keyed on the declaration it was made
  // against: a report edited to another declaration reopens on its own
  // `defaultRange` instead of keeping a window the author no longer offers.
  const dateRangeDecl = presentation === 'joined' ? undefined : readDateRangeDeclaration(report.dateRange);
  const dateRangeKey = JSON.stringify(dateRangeDecl ?? null);
  const [picked, setPicked] = React.useState<{ key: string; period: ReportPeriod } | null>(null);
  const period = dateRangeDecl
    ? picked && picked.key === dateRangeKey
      ? picked.period
      : initialReportPeriod(dateRangeDecl)
    : undefined;
  const reportPackageId = React.useContext(ReportPackageContext);
  const dateDimension = useReportDateDimension(
    String(report.dataset ?? ''), dateRangeDecl, reportPackageId, isOpenEndedPeriod(period),
  );
  const timeWindow =
    period && dateDimension.status === 'ready' ? reportTimeWindow(dateDimension.dimension, period) : undefined;
  // A custom pick naming one end is a filter, not a window. It joins the
  // report's own filter here, once, so every query (the rows, their totals, the
  // chart) and every drill, which composes that same filter, stays inside it.
  const periodFilter =
    period && dateDimension.status === 'ready' && dateDimension.field
      ? reportOpenEndedFilter(dateDimension.field, period)
      : undefined;
  // The filters the report gives its reader (`userFilters`, objectstack#46446)
  // join in the same place, for the same reason. A `joined` container has none.
  const userFilters = useReportUserFilters({
    name: String(report.name ?? ''),
    dataset: String(report.dataset ?? ''),
    declared: presentation === 'joined' ? undefined : report.userFilters,
    callerPackage: reportPackageId,
  });
  const scopeFilter = mergeFilters(
    mergeFilters(outerFilter, periodFilter),
    userFilters.scope.status === 'ready' ? userFilters.scope.filter : undefined,
  );
  // 「Compare with previous period」 (objectstack#36645) — the viewer's, like
  // the period itself, and keyed on the same declaration.
  const [comparePicked, setComparePicked] = React.useState<{ key: string; on: boolean } | null>(null);
  const compareOn = !!comparePicked && comparePicked.key === dateRangeKey && comparePicked.on;

  // Joined → a vertical stack of dataset-bound blocks.
  if (presentation === 'joined' && Array.isArray(report.blocks)) {
    return (
      <div
        className={className}
        data-testid="dataset-joined-report"
        data-report-name={report.name}
        style={{ display: 'flex', flexDirection: 'column', gap: 24 }}
      >
        {report.blocks.map((block, index) => {
          // objectui#5137 — same rule per block: `runtimeFilter` only.
          warnOnRejectedFilterAlias(block, `${reportSite} block \`${block.name ?? index}\``);
          const blockFilter = mergeFilters(outerFilter, block.runtimeFilter);
          const blockAcross = readNames(block.columns);
          // objectstack-ai/objectstack#3916 — each block orders ITSELF. A joined container selects nothing
          // of its own (the schema rejects `order` on it), and every block is an
          // independent query over its own dataset, so there is no report-level
          // ordering to inherit here.
          const blockOrder = readOrder(block.order);
          // Same type-driven dispatch as the top level: a block's declared
          // type picks its presentation (`JoinedReportBlockSchema.type`
          // defaults to `tabular`). A grouped block (summary, or a matrix
          // without across-dimensions) carries the totals footer.
          const blockPresentation = resolveReportPresentation(block.type);
          const blockTable = blockPresentation === 'matrix' && blockAcross.length > 0 ? (
            <DatasetMatrixTable
              dataset={String(block.dataset ?? '')}
              rows={readNames(block.rows)}
              columnsAcross={blockAcross}
              values={readNames(block.values)}
              runtimeFilter={blockFilter}
              dataSource={dataSource}
              onDrill={drillSink}
              order={blockOrder}
              hideZeroRows={block.hideZeroRows === true}
            />
          ) : (
            <DatasetReportTable
              dataset={String(block.dataset ?? '')}
              rows={readNames(block.rows)}
              values={readNames(block.values)}
              runtimeFilter={blockFilter}
              dataSource={dataSource}
              onDrill={drillSink}
              order={blockOrder}
              withTotals={blockPresentation === 'summary' || blockPresentation === 'matrix'}
              withSubtotals={blockPresentation === 'summary' && block.hideSubtotals !== true}
              hideZeroRows={block.hideZeroRows === true}
            />
          );
          return (
            <section
              key={block.name ?? `block-${index}`}
              data-testid="dataset-report-block"
              data-block-id={block.name ?? `block-${index}`}
              className="flex flex-col gap-2 rounded-lg border bg-card p-4"
            >
              <header className="flex flex-col gap-0.5">
                <h3 className="text-sm font-semibold">{resolveText(block.label, block.name ?? `Block ${index + 1}`)}</h3>
                {block.description ? (
                  <p className="text-xs text-muted-foreground">{resolveText(block.description, '')}</p>
                ) : null}
              </header>
              {blockTable}
            </section>
          );
        })}
      </div>
    );
  }

  const across = readNames(report.columns);
  const reportOrder = readOrder(report.order);
  const hideZeroRows = report.hideZeroRows === true;
  // Matrix with an across dimension → true cross-tab; without one it
  // degrades to the grouped (summary) table (pre-`columns` stored JSON).
  const crossTab = presentation === 'matrix' && across.length > 0;

  // The embedded chart visualization, when the report declares one (ADR-0021:
  // the chart plots the dataset's yAxis measure across the xAxis dimension;
  // the table always carries the exact numbers). ONE slot for every non-joined
  // presentation, the cross-tab included: `DatasetReportChart` runs its OWN
  // `chart.xAxis` (+ `chart.seriesBy`) × `chart.yAxis` dataset query, so it binds the same way
  // whichever table sits next to it — a matrix's rows and columns are dataset
  // dimensions like a summary's rows, and the chart's axes name them.
  //
  // objectui#10964 — the cross-tab used to RETURN before this read, so a matrix
  // report with `columns` parsed its `chart` and drew nothing. The spec accepts
  // that shape, so the renderer now draws it (ENFORCE, objectstack-ai/objectstack#20293).
  const chartCfg =
    report.chart && typeof report.chart === 'object' && (report.chart as { type?: unknown }).type
      ? (report.chart as Record<string, unknown>)
      : null;
  // Offered beside the period chip only when the chart can draw it over the
  // window's dimension; sent only while the period names a window to step
  // back from.
  const compareOffered =
    !!dateRangeDecl &&
    reportChartComparable(chartCfg, 'dimension' in dateDimension ? dateDimension.dimension : undefined);
  const compareTo = compareOffered ? reportCompareTo(compareOn, timeWindow) : undefined;
  const chart = chartCfg ? (
    <DatasetReportChart
      dataset={String(report.dataset ?? '')}
      chart={chartCfg}
      runtimeFilter={scopeFilter}
      dataSource={dataSource}
      order={reportOrder}
      timeWindow={timeWindow}
      compareTo={compareTo}
      hideZeroRows={hideZeroRows}
      onDrill={drillSink}
    />
  ) : null;

  // summary → grouped table with the server-computed totals footer;
  // tabular → the same selection as a simple list, no totals (the declared
  // type is what separates them, #2941). A matrix without `columns` degrades
  // to the summary presentation — it is a grouped type.
  const table = crossTab ? (
    <DatasetMatrixTable
      dataset={String(report.dataset ?? '')}
      rows={readNames(report.rows)}
      columnsAcross={across}
      values={readNames(report.values)}
      runtimeFilter={scopeFilter}
      dataSource={dataSource}
      onDrill={drillSink}
      order={reportOrder}
      timeWindow={timeWindow}
      hideZeroRows={hideZeroRows}
    />
  ) : (
    <DatasetReportTable
      dataset={String(report.dataset ?? '')}
      rows={readNames(report.rows)}
      values={readNames(report.values)}
      runtimeFilter={scopeFilter}
      dataSource={dataSource}
      onDrill={drillSink}
      order={reportOrder}
      withTotals={presentation === 'summary' || presentation === 'matrix'}
      withSubtotals={presentation === 'summary' && report.hideSubtotals !== true}
      timeWindow={timeWindow}
      hideZeroRows={hideZeroRows}
    />
  );

  // objectstack#36374 — fold the table only under a chart that is drawn
  // separately from it: a series or a single number.
  const chartPlan = chartCfg ? planReportChart(chartCfg.type).kind : undefined;
  const foldTable = !!foldTableUnderChart && !crossTab && (chartPlan === 'series' || chartPlan === 'single_value');

  // A declared period whose dimension is still being resolved, or cannot be,
  // draws that state INSTEAD of the body: a table queried before the window
  // is known would show every period under a chip naming one.
  const periodPending = !!dateRangeDecl && dateDimension.status === 'loading';
  const periodError = dateDimension.status === 'error' ? dateDimension.message : undefined;
  // The same for a choice in a tree whose records are still being read, are too
  // many, or cannot be read: numbers under it would be the wrong ones.
  const scopePending = periodPending || userFilters.scope.status === 'loading';
  const scopeError: { message?: string; forbidden?: boolean; refusal?: string } | undefined = periodError
    ? { message: periodError }
    : userFilters.scope.status === 'error' ? userFilters.scope : undefined;

  // The chart precedes the grouped / flat table, and follows the cross-tab:
  // the ruling on objectstack-ai/objectstack#20293 draws a matrix's chart
  // "beside or below the cross-tab", and below is the one placement that needs
  // no new layout option.
  //
  // The export control (`exportOptions`, objectstack-ai/objectstack#25873)
  // writes the table the report draws, which the table hands up through the
  // snapshot context; it draws nothing until the table has rows.
  return (
    <ReportTableSnapshotContext.Provider value={setTableSnapshot}>
    <div
      className={`${className ?? ''} flex flex-col gap-3`}
      data-testid="dataset-report"
      data-report-name={report.name}
      data-report-presentation={presentation}
    >
      {/* One header row: the period chip (and 「Compare with previous
          period」 beside it) on the left, Export on the right; hidden when
          neither draws. */}
      <div className="flex flex-wrap items-center justify-between gap-2 empty:hidden" data-testid="dataset-report-header">
        {dateRangeDecl && period ? (
          <div className="flex flex-wrap items-center gap-3">
            <ReportDateRangeControl
              decl={dateRangeDecl}
              value={period}
              onChange={(next) => setPicked({ key: dateRangeKey, period: next })}
            />
            {compareOffered ? (
              <ReportCompareToggle
                checked={compareOn}
                available={!!timeWindow}
                onChange={(on) => setComparePicked({ key: dateRangeKey, on })}
              />
            ) : null}
          </div>
        ) : null}
        <ReportExportControl exportOptions={report.exportOptions} label={report.label} name={report.name} snapshot={tableSnapshot} dataSource={dataSource} />
      </div>
      <ReportUserFilterControls controls={userFilters.controls} choose={userFilters.choose} />
      {scopeError ? (
        <FetchStates status="error" error={scopeError.message} forbidden={scopeError.forbidden} refusal={scopeError.refusal} />
      ) : scopePending ? (
        <FetchStates status="loading" />
      ) : (
        <>
          {crossTab ? table : chart}
          {crossTab ? chart : foldTable ? (
            <div className="flex flex-col gap-2" data-testid="dataset-report-computed-values">
              <button
                type="button"
                className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                aria-expanded={tableOpen}
                onClick={() => setTableOpen((open) => !open)}
                data-testid="dataset-report-computed-values-toggle"
              >
                {tableOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                {tt('report.computedValues', 'Computed values')}
              </button>
              <div hidden={!tableOpen}>{table}</div>
            </div>
          ) : table}
        </>
      )}
    </div>
    </ReportTableSnapshotContext.Provider>
  );
};
