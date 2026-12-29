// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { analyticsCarrierFilter } from './analytics-carrier-filter';
import { ChartConfigSchema } from './chart.zod';
import { DATE_RANGE_DEFAULT_RANGES, SINGLE_SERIES_CHART_TYPES } from './dashboard.zod';
import { ReportExportOptionsSchema } from './list-view-export-options';
import { ReportUserFiltersSchema, checkReportUserFilters } from './report-user-filters';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { I18nLabelSchema } from './i18n.zod';

/**
 * Report Type Enum
 */
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
export const ReportType = z.enum([
  'tabular',   // Simple list
  'summary',   // Grouped by row
  'matrix',    // Grouped by row and column
  'joined'     // Joined multiple blocks
]);

/**
 * Report Chart Schema
 *
 * A dataset-bound report chart (ADR-0021): `xAxis`/`yAxis` name the report's
 * bound-dataset **dimension** and **measure** (NOT raw object fields) — the
 * Studio inspector picks them from the dataset's dimension/measure catalogs
 * and objectui's `DatasetReportRenderer` plots them via `useDatasetRows`.
 *
 * `seriesBy` names a SECOND dataset dimension that splits the one `yAxis`
 * measure into a series per value of that dimension — a bar per owner, split
 * by stage. It is the report's spelling of the dashboard's two-entry
 * `dimensions` selection (`[xAxis, seriesBy]` × `[yAxis]`), which the
 * dataset path already pivots into grouped series. It is its own key, not
 * the inherited `series`: `series` is the per-series presentation override
 * array, and with `seriesBy` set an entry's `name` names a VALUE of this
 * dimension, since that is what each derived series is.
 */
export const ReportChartSchema = lazySchema(() => ChartConfigSchema.extend({
  /** Dataset **dimension** name for the X-axis (from the report's bound dataset). */
  xAxis: z.string().describe('Dataset dimension name for the X-axis (bound-dataset dimension, not a raw field)'),
  /** Dataset **measure** name for the Y-axis (from the report's bound dataset). */
  yAxis: z.string().describe('Dataset measure name for the Y-axis (bound-dataset measure, not a raw field)'),
  /**
   * Dataset **dimension** name whose values split the `yAxis` measure into one
   * series each (from the report's bound dataset). Omitted = one series.
   * `ReportSchema` refuses it on a single-series `type` and when it names the
   * `xAxis` dimension (`checkReportChartSeriesSplit`).
   */
  seriesBy: z.string().optional().describe(
    'Dataset dimension name that splits the yAxis measure into one series per value of it '
    + '(bound-dataset dimension, not a raw field); with it set, `series[].name` names a value of this dimension. '
    + 'Refused on a single-series type (' + SINGLE_SERIES_CHART_TYPES.join('/') + ') and when it names the xAxis dimension',
  ),
  /**
   * Show the groups that hold no records. A grouped query answers one row per
   * value that HOLDS rows, so a stage with no deals is absent from a
   * "deals by stage" chart rather than reading as zero. With this on, the
   * report renderer adds every DECLARED option of the `xAxis` dimension's
   * field that the answer left out, valued the way the analytics
   * executor values any empty group (`emptyGroupValueFor`: `0` for count and
   * sum, empty for avg/min/max). A derived measure states no aggregate, so an
   * added group carries no value for it.
   *
   * Acts only on a chart type that lays its groups out on a category axis
   * (`bar`, `column`, `horizontal-bar`, `line`, `area`, `radar`, `combo`), where
   * an added group is a category at zero. A chart that sizes its marks by value
   * (`pie`, `donut`, `funnel`, `treemap`, `sankey`) would draw a zero group as
   * nothing, and `scatter` takes no select axis, so nothing is added there; on a
   * single-value or table type the key is accepted and has no effect, as
   * `showLegend` is.
   *
   * Only a dimension whose field declares its options is filled (a select or
   * similar); a free-text or lookup dimension has no known set of values. Not
   * filled when the report's `order` reaches the chart: an added group has no
   * place in an authored order, and under a measure order it would compete for
   * a place it did not earn. An answer with no rows at all still draws no
   * chart: the options are filled around the groups an answer holds. An option
   * the report's own filter excludes reads as empty like any other. A date axis
   * needs no switch: the executor already fills every bucket of the report's
   * period. Omitted = off, and the chart draws exactly the groups the query
   * returned.
   */
  showEmptyGroups: z.boolean().optional().describe(
    'Show the declared options of the xAxis dimension field that have no records, valued 0 for a count or sum '
    + '(left empty for avg/min/max), on a chart with a category axis (bar, column, horizontal-bar, line, area, '
    + 'radar, combo); nothing is added on any other chart type. Only a field that declares its options is filled; '
    + "nothing is added when the report's order reaches the chart, and an answer with no rows still draws no chart; "
    + 'omitted = off',
  ),
}));

/**
 * Report Sort Schema (framework#3916)
 *
 * One ordering key of a report's `order` list. `by` names something the report
 * actually SELECTS — a `rows`/`columns` dimension or a `values` measure — which
 * is validated at authoring time rather than at render time, because a mistyped
 * sort key that quietly returns arbitrarily-ordered rows is the exact failure
 * this exists to remove.
 *
 * An ARRAY (not a `Record<string, direction>`) because a report's ordering is
 * multi-key and its key order is significant, and JSON object key order is not
 * a contract an author should have to rely on. The renderer lowers the list to
 * `DatasetSelection.order` in list order — see {@link reportSelectionOrder}.
 */
export const ReportSortSchema = lazySchema(() => strictObject({
  surface: 'this report order key',
  history:
    'Until this shape was closed these were dropped silently — the key still parsed, '
    + '`direction` fell back to `asc`, and the report rendered in an order nobody asked for '
    + '(the same `SortNodeSchema` failure, one layer up).',
  // Anchored on the two named sibling ordering contracts, not on edit distance.
  // A report's `order` is the THIRD spelling of "sort" an author meets, and the
  // other two are both correct where they live:
  //   • `data/query.zod.ts` `SortNodeSchema` — `{ field, order }` (closed by
  //     #4721, whose own alias table maps `direction` → `order`; the mapping
  //     runs the OTHER way here, which is exactly why neither can be inferred).
  //   • `dashboard.zod.ts` `DashboardWidget` — flat `sortBy` / `sortOrder`.
  // `asc` / `desc` as a bare boolean-ish key is the Mongo/objectql habit.
  aliases: {
    field: 'by',
    key: 'by',
    column: 'by',
    dimension: 'by',
    measure: 'by',
    name: 'by',
    sortBy: 'by',
    order: 'direction',
    sortOrder: 'direction',
    dir: 'direction',
    sort: 'direction',
    desc: 'direction',
    descending: 'direction',
    ascending: 'direction',
  },
}, {
  /** A dimension (`rows`/`columns`) or measure (`values`) name this report selects. */
  by: z.string().describe('Dimension or measure name to order by (must be selected by this report)').meta({ title: 'Sort By' }),
  /** Sort direction. Null/empty cells sort LAST in both directions. */
  direction: z.enum(['asc', 'desc']).default('asc').describe('Sort direction (default ascending)').meta({ title: 'Direction' }),
}));

/**
 * Validate a report/block's `order` against what it selects, in place.
 *
 * Shared by `ReportSchema` and `JoinedReportBlockSchema` so a block's ordering
 * is held to the same contract as a top-level report's.
 */
function checkReportOrder(
  r: { order?: Array<{ by: string }>; rows?: string[]; columns?: string[]; values?: string[] },
  ctx: z.RefinementCtx,
): void {
  if (!r.order?.length) return;
  const selectable = new Set<string>([...(r.rows ?? []), ...(r.columns ?? []), ...(r.values ?? [])]);
  const seen = new Set<string>();
  for (const key of r.order) {
    if (seen.has(key.by)) {
      ctx.addIssue({
        code: 'custom',
        message: `duplicate order key "${key.by}" — each dimension/measure may be ordered once.`,
        path: ['order'],
      });
    }
    seen.add(key.by);
    if (!selectable.has(key.by)) {
      ctx.addIssue({
        code: 'custom',
        message:
          `order key "${key.by}" is not selected by this report — ` +
          `name a \`rows\`/\`columns\` dimension or a \`values\` measure. ` +
          `Selectable here: ${[...selectable].join(', ') || '(none)'}.`,
        path: ['order'],
      });
    }
  }
}

/**
 * Refuse a `chart.seriesBy` split that cannot split — on a non-`joined`
 * report (a joined report's `chart` is refused whole, so this never reaches
 * one). Two arms, both refusals with no valid reading, at `chart.seriesBy`:
 *
 *  1. **Single-series arm** — `chart.type` is in `SINGLE_SERIES_CHART_TYPES`
 *     (imported from `dashboard.zod.ts`, never restated). The split derives one
 *     series per value of the `seriesBy` dimension and these types draw one
 *     series, so the renderer draws its one-series refusal panel where the
 *     chart should be. The dashboard's spelling of the same split (a widget
 *     with a dimension and several measures on these types) is refused by
 *     `checkDashboardWidgetChartMeasureArity` — objectui#8894 ruling D; this
 *     is the report's spelling of it.
 *  2. **Same-dimension arm** — `seriesBy` names the `xAxis` dimension. The
 *     selection `[xAxis, seriesBy]` then groups by one dimension twice, so
 *     every derived series holds exactly one point, and the chart reads as
 *     broken with nothing saying why.
 *
 * The arms are exclusive: on a single-series type the first one answers,
 * since dropping `seriesBy` is the fix for both. Whether `seriesBy` names a
 * dimension the bound dataset DECLARES is not reachable from this schema; that
 * is `@objectstack/lint`'s `validateChartBindings`.
 */
function checkReportChartSeriesSplit(
  r: { name?: unknown; chart?: { type?: unknown; xAxis?: unknown; seriesBy?: unknown } },
  ctx: z.RefinementCtx,
): void {
  const chart = r.chart;
  if (!chart || typeof chart.seriesBy !== 'string') return;
  const { type, xAxis, seriesBy } = chart;
  const report = typeof r.name === 'string' && r.name.length > 0 ? `Report \`${r.name}\`` : 'This report';

  if (typeof type === 'string' && (SINGLE_SERIES_CHART_TYPES as readonly string[]).includes(type)) {
    const singleSeriesTypes = SINGLE_SERIES_CHART_TYPES.map((t) => '`' + t + '`').join(' / ');
    ctx.addIssue({
      code: 'custom',
      path: ['chart', 'seriesBy'],
      message:
        `${report} splits its \`type: '${type}'\` chart by \`seriesBy: '${seriesBy}'\`, but \`${type}\` is a `
        + `single-series type (${singleSeriesTypes}) that draws ONE series, so the split into one series `
        + `per \`${seriesBy}\` value has nowhere to go and the page shows a refusal instead of the chart. `
        + `Write a bar-family type (\`bar\` / \`column\` / \`horizontal-bar\`) for one bar per \`${seriesBy}\` `
        + `value in each \`xAxis\` category, or drop \`seriesBy\` to keep the \`${type}\`.`,
    });
    return;
  }

  if (seriesBy === xAxis) {
    ctx.addIssue({
      code: 'custom',
      path: ['chart', 'seriesBy'],
      message:
        `${report} splits its chart by \`seriesBy: '${seriesBy}'\`, the same dimension as its \`xAxis\`, so `
        + 'every series holds exactly one point. `seriesBy` must name a different dimension than `xAxis` '
        + '— the one each `xAxis` category is split by — or be dropped for one series.',
    });
  }
}

/**
 * Refuse `hideZeroRows` beside `chart.showEmptyGroups`: the first leaves out
 * what the second adds, a group at zero, so a report that sets both has no
 * reading. At `hideZeroRows`, once. A joined report's block has no `chart`, so
 * only the non-`joined` arm of `ReportSchema` asks this.
 */
function checkReportHideZeroRows(
  r: { hideZeroRows?: boolean; chart?: { showEmptyGroups?: boolean } },
  ctx: z.RefinementCtx,
): void {
  if (r.hideZeroRows !== true || r.chart?.showEmptyGroups !== true) return;
  ctx.addIssue({
    code: 'custom',
    path: ['hideZeroRows'],
    message:
      '`hideZeroRows` leaves out the groups whose every number is 0, and `chart.showEmptyGroups` adds the '
      + 'groups that hold no records, at 0, so this report asks for both. Keep one: delete '
      + '`chart.showEmptyGroups` to list only the rows that hold a number, or delete `hideZeroRows` to show '
      + 'the empty groups.',
  });
}

/**
 * Lower a report's authored `order` into the `DatasetSelection.order` a
 * preview/query request posts (framework#3916).
 *
 * The array's element order becomes the object's key insertion order, which is
 * how `DatasetSelection.order` expresses sort significance (first key = primary
 * sort). Returns `undefined` for an absent or empty list so the caller omits
 * the field entirely and the runtime's own defaults apply — a selected time
 * dimension still comes back chronological without the author asking.
 *
 * Duplicate keys are rejected by the schema, so the last-write-wins collapse an
 * object build would otherwise hide cannot reach here from validated metadata.
 */
export function reportSelectionOrder(
  order?: Array<{ by: string; direction?: 'asc' | 'desc' }>,
): Record<string, 'asc' | 'desc'> | undefined {
  if (!order?.length) return undefined;
  const out: Record<string, 'asc' | 'desc'> = {};
  for (const key of order) out[key.by] = key.direction ?? 'asc';
  return out;
}

/**
 * The prescription a `joined` report's `chart` carries, at both of its
 * coordinates (#20161, ADR-0049 enforce-or-remove). Measured on the renderer
 * (recorded in `packages/spec/liveness/report.json`, row `chart`): the report
 * renderer's joined branch draws each block as a
 * `DatasetMatrixTable` / `DatasetReportTable` and returns before the one
 * `report.chart` read below it, and no renderer reads a block's `chart` at all
 * — so a chart on a joined report, container or block, parsed and plotted
 * nothing, while `validate-chart-bindings` checked its axes as if it would.
 *
 * - On a BLOCK the key is removed from the closed shape; `strictObject`'s
 *   `guidance` slot answers it with the prescription below.
 * - On the CONTAINER the key stays declared — it is the live embedded chart of
 *   every non-joined report — and the joined arm of `ReportSchema`'s
 *   refinement refuses it, beside the selection keys it already refuses.
 *
 * The ADR-0087 conversion `report-joined-chart-removed` strips both from old
 * sources and stored rows; it is retired from the load path, so a live author
 * is refused here rather than rewritten.
 *
 * ⚠️ The version sentence names the npm release this ships in, never the
 * protocol major the migration entries are numbered at (ADR-0087, the level
 * half of its 2026-09-13 amendment).
 */
const JOINED_BLOCK_CHART_RETIRED =
  '`report.blocks[].chart` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) '
  + '— no renderer ever drew it: a joined report draws each block as a table and never reads a '
  + 'block `chart`, so the chart parsed and nothing was plotted. Delete the key. A chart is drawn '
  + 'from a non-joined report\'s own top-level `chart`: to plot one of these slices, give it a '
  + 'report of its own with that `chart`. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const JOINED_CONTAINER_CHART_REFUSED =
  'a `joined` report draws no chart — it draws each block as a table and never reads `chart`, '
  + 'on the container or on a block. Delete `chart`; to plot one of these slices, give it a '
  + 'non-joined report of its own with that `chart`. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The refusals a `joined` report's `dateRange` and `exportOptions` carry, on
 * the container (ruling 6408567749 on #25873, letter B; #26548). Both are
 * keys of ONE table over ONE dataset, and a joined report is neither: its
 * blocks may bind different datasets, so a single `dateRange.dimension`
 * cannot name a date column in every one of them, and it draws one table per
 * block where a report exports the table it draws. A block declares neither
 * key — its `guidance` entries below say so — so, like the container `chart`,
 * the refusal carries no pointer onto `blocks[]`. A per-block or
 * conformed-dimension date range (ADR-0021 Q3) and a multi-table export are
 * later widenings, not this shape.
 */
const JOINED_CONTAINER_DATE_RANGE_REFUSED =
  'a `joined` report takes no `dateRange`: its blocks may bind different datasets, so one '
  + '`dimension` cannot name a date column in every block, and a block has no `dateRange` of its '
  + 'own. Delete `dateRange`; to window one of these slices by period, give it a non-joined report '
  + 'of its own with that `dateRange`.';

const JOINED_CONTAINER_EXPORT_OPTIONS_REFUSED =
  'a `joined` report offers no export: it draws one table per block, and a report exports the one '
  + 'table it draws. Delete `exportOptions`; to export one of these slices, give it a non-joined '
  + 'report of its own.';

/** The same refusal for `userFilters` (#46446): a choice is applied to one dataset's query. */
const JOINED_CONTAINER_USER_FILTERS_REFUSED =
  'a `joined` report takes no `userFilters`: its blocks may bind different datasets, so one choice cannot '
  + 'name a dimension in every block, and a block has no `userFilters` of its own. Delete `userFilters`; to '
  + 'let the reader narrow one of these slices, give it a non-joined report of its own with that '
  + '`userFilters`.';

/**
 * The answer to `subscription` / `schedule` on a report (#26548). A scheduled
 * delivery of a report was weighed beside its date range and export and not
 * adopted (ruling 6408567749 on #25873: letter C waits for a customer who asks
 * for it), so nothing in the platform delivers a report on a timetable — and a
 * key that parsed would promise exactly that.
 */
const REPORT_SUBSCRIPTION_NOT_OFFERED =
  'a report declares no subscription or scheduled delivery: the platform does not send reports on a '
  + 'schedule, so there is no key for it. Delete the key. The period a report covers is its '
  + '`dateRange`, and the download of its table is `exportOptions`.';

/** A block's answer to `dateRange` / `exportOptions` / `userFilters`: the container's keys, refused there too. */
const BLOCK_NON_JOINED_REPORT_KEY = (key: 'dateRange' | 'exportOptions' | 'userFilters'): string =>
  `\`${key}\` is a key of a non-joined report, not of a block, and a \`joined\` container refuses it `
  + 'as well. Give the slice a non-joined report of its own and declare it there.';

/**
 * The refusal a `joined` report's block with no `dataset` earns, at
 * `blocks[i].dataset` (#21702; ADR-0021 single-form, ADR-0049 enforce-or-remove,
 * the enforce arm). A block is an independent dataset query, and nothing else
 * feeds it: the container selects nothing (its `dataset` is refused below).
 * Measured on the renderer (recorded in `packages/spec/liveness/report.json`,
 * row `blocks`): the report renderer's joined branch hands each block's `dataset` to its table as
 * `String(block.dataset ?? '')`, and the table's query hook goes idle on an
 * empty name, so an unbound block draws an empty table and queries nothing; a
 * report whose blocks ALL lack one fails `isDatasetReport` and falls through to
 * the pre-9.0 presentation bridge, which queries nothing either.
 *
 * The key stays `.optional()` on `JoinedReportBlockSchema` itself: `blocks` is
 * read only on a `joined` report, so the requirement lives on the arm of
 * `ReportSchema`'s refinement that reads it. `block` is how the refusal names
 * the block — by its `name`, or by its `blocks[i]` position when the name is
 * empty (an empty name is its own issue, and does not stop this one).
 */
function joinedBlockDatasetRequired(block: string): string {
  return `a \`joined\` report draws each block from that block's own \`dataset\`, and ${block} binds none, `
    + 'so nothing queries it and it draws no rows. Bind the block to a dataset: set its `dataset` to the '
    + 'dataset whose measures (`values`) and dimensions (`rows`) it shows.';
}

/**
 * Joined Report Block Schema
 *
 * Represents a single sub-report inside a `type: 'joined'` report. Each block
 * is a self-contained, independently-queried report stacked vertically (or
 * arranged in a grid) inside the joined container. Blocks are used for
 * comparative dashboards where each panel is a different slice of the same
 * domain — e.g. "new customers / churned / silent" in a customer-churn
 * report, or "new / qualified / closed" in a lead-funnel report.
 *
 * Blocks may declare their own `runtimeFilter` (ANDed with the container's
 * `runtimeFilter` at query time) and their own `rows` / `columns` / `values`
 * selection and `order`.
 *
 * Notes for implementers:
 * - `type` defaults to `tabular` — leave a block's type implicit if the
 *   sub-report is just a list. Set explicitly to `summary` or `matrix` for
 *   aggregated blocks.
 * - Blocks are not allowed to be themselves `joined` (no recursion).
 * - A block is drawn as a table and has no `chart` key: #20161 removed it,
 *   because nothing ever drew it. Writing it is refused with the upgrade
 *   prescription (the `guidance` entry below).
 *
 * [#19920] Carries its inferred type, not a `z.ZodTypeAny` annotation. That
 * annotation erased the block's shape, so {@link JoinedReportBlock} and every
 * `blocks[]` element of {@link Report} / {@link ReportParsed} were `unknown`
 * and any value type-checked against them. It dodged no TS7056 (measured: none
 * without it); what it bought was declaration size, the block's shape being
 * emitted once here and once inside `ReportSchema`'s `blocks`.
 */
export const JoinedReportBlockSchema = lazySchema(() => strictObject({
  surface: 'this joined report block',
  history:
    'Until this shape was closed these were dropped silently — the block still rendered, '
    + 'minus whatever the key was meant to select, scope or order.',
  // A block is a sub-report, so the vocabulary an author brings is the CONTAINER's
  // (`ReportSchema`, thirty lines below) — and the two shapes deliberately differ:
  // a block has no `drilldown`, no `protection`, no nested `blocks`, and its type
  // enum excludes `joined` (no recursion). Those are the entries below: each one
  // is a key that is correct one level up and wrong here, which edit distance
  // reads as a near-match to something unrelated rather than as a layer mistake.
  aliases: {
    // ADR-0021 single-form: the legacy inline query was removed in the cutover.
    // These are the spellings that cutover retired, aimed at their successors.
    objectName: 'dataset',
    object: 'dataset',
    dataSet: 'dataset',
    source: 'dataset',
    // A block selects measures by name; `columns` is a real key here (the matrix
    // across-axis), so the value list cannot borrow it — hence the explicit map.
    fields: 'values',
    measures: 'values',
    metrics: 'values',
    groupings: 'rows',
    groupBy: 'rows',
    dimensions: 'rows',
    // Scope filter. `runtimeFilter` is camelCase, so the fallback under-reaches
    // every one of these (#4990).
    filter: 'runtimeFilter',
    filters: 'runtimeFilter',
    where: 'runtimeFilter',
    criteria: 'runtimeFilter',
    // Ordering, spelled as the container/objectql/dashboard surfaces spell it.
    sort: 'order',
    orderBy: 'order',
    sortBy: 'order',
  },
  guidance: {
    // Wrong-layer pointers, all three verified against this schema's own shape
    // and the container's: writing them here is not a typo, it is a level
    // mistake, and a rename suggestion would send the author somewhere worse.
    blocks:
      'a block cannot contain blocks — `type: \'joined\'` is excluded from a block\'s type enum on purpose (no recursion). Declare sibling blocks on the CONTAINER report\'s `blocks` list instead.',
    drilldown:
      '`drilldown` is a container-level key on the report, not per block — move it to the top-level report. A joined report drills through from the container.',
    protection:
      '`protection` is the ADR-0010 package-author lock policy, declared once on the REPORT — a block is not separately lockable. Move it to the top-level report.',
    // #20161 — a retired key, not a wrong-layer pointer: removed from this
    // closed shape, so the prescription is what an author who keeps writing it
    // is answered with (build-schemas check (c) proof 4 reads it from here).
    chart: JOINED_BLOCK_CHART_RETIRED,
    // #26548, #46446 — three keys of a NON-joined report: one dataset's date
    // window, the export of the one table it draws, and the filters its reader
    // is given. A joined container refuses all three (see
    // `JOINED_CONTAINER_DATE_RANGE_REFUSED`), so there is no layer above to
    // point at either.
    dateRange: BLOCK_NON_JOINED_REPORT_KEY('dateRange'),
    exportOptions: BLOCK_NON_JOINED_REPORT_KEY('exportOptions'),
    userFilters: BLOCK_NON_JOINED_REPORT_KEY('userFilters'),
  },
}, {
  /** Stable id for the block (used as react key, telemetry, deeplinks). */
  name: SnakeCaseIdentifierSchema.meta({ title: 'Name' }),
  /** Human label shown above the block. Falls back to `name`. */
  label: I18nLabelSchema.optional().meta({ title: 'Label' }),
  /** Optional description rendered below the label. */
  description: I18nLabelSchema.optional().meta({ title: 'Description' }),
  /** Block report type — `joined` is intentionally excluded (no recursion). */
  type: z.enum(['tabular', 'summary', 'matrix']).default('tabular').meta({ title: 'Block Type' }),
  // `chart` was declared here until #20161 and nothing ever drew it; it is
  // answered by the `guidance` entry above (ADR-0087 `report-joined-chart-removed`).

  /**
   * ADR-0021 — the dataset this block binds to (single-form). The block selects
   * the dataset's measures by name; the legacy inline `objectName` + `columns` +
   * `groupings` query was removed in the cutover.
   *
   * Every block of a `joined` report binds one: `ReportSchema`'s refinement
   * refuses a block without it at `blocks[i].dataset` (#21702), because nothing
   * else would feed the block's query. It stays optional on this shape only
   * because `blocks` is read on a `joined` report alone.
   */
  dataset: SnakeCaseIdentifierSchema.optional().describe('Dataset name to bind (ADR-0021); a joined report refuses a block without one').meta({ title: 'Data Source' }),
  /** Dimension names (from the dataset) to group rows by. Dataset-bound only. */
  rows: z.array(z.string()).optional().describe('Dimension names down (dataset-bound)').meta({ title: 'Group By' }),
  /** Dimension names across — matrix blocks pivot rows × columns (ADR-0021 D2). */
  columns: z.array(z.string()).optional().describe('Dimension names across (matrix, dataset-bound)').meta({ title: 'Group Columns By' }),
  /** Measure names (from the dataset) to display. Dataset-bound only. */
  values: z.array(z.string()).optional().describe('Measure names to show (dataset-bound)').meta({ title: 'Metrics' }),
  /**
   * Render-time scope filter, ANDed at query time. Dataset-bound only.
   * [#20116] Charted through the analytics `where` door, so it is an analytics
   * carrier: a comparand that door refuses INSIDE a nested relation is refused
   * on save too — see {@link analyticsCarrierFilter}
   * (`./analytics-carrier-filter.ts`).
   */
  runtimeFilter: analyticsCarrierFilter().describe('Render-time scope filter (dataset-bound)').meta({ title: 'Runtime Filter' }),
  /** Result ordering for this block, most significant key first (framework#3916). */
  order: z.array(ReportSortSchema).optional().describe('Result ordering, most significant key first').meta({ title: 'Sort Order' }),
  /** Leave out this block's headings and subtotals — a report's `hideSubtotals`, per block. */
  hideSubtotals: z.boolean().optional().describe(
    'Leave out the heading and the subtotal that a `summary` block with two or more `rows` draws for each outer level: '
    + 'one line per group, and the grand total; omitted = off',
  ).meta({ title: 'Hide Subtotals' }),
  /** Leave out this block's rows whose every number is 0 — a report's `hideZeroRows`, per block. */
  hideZeroRows: z.boolean().optional().describe(
    'Leave out the rows of this block whose every number is 0 or empty; totals are unchanged; omitted = off',
  ).meta({ title: 'Hide Zero Rows' }),
}).superRefine(checkReportOrder));

/**
 * The top-level keys a `type: 'joined'` report refuses, each with a pointer
 * onto `blocks[]`: every one of them SELECTS data, and a joined container
 * selects nothing itself — each block binds its own `dataset` and picks its own
 * `rows` / `columns` / `values`. `order` is refused beside them, by its own
 * message, for the same reason, and so is `chart` (#20161) — with no pointer
 * onto `blocks[]`, because a block draws no chart either. Not exported: the
 * refinement below is the only reader, and `report.test.ts` pins the list by
 * parse.
 */
const JOINED_CONTAINER_SELECTION_KEYS = ['dataset', 'rows', 'columns', 'values'] as const;

/**
 * Report Schema
 * Deep data analysis definition.
 */
export const ReportSchema = lazySchema(() => strictObject({
  surface: 'this report',
  history:
    'Until this shape was closed these were dropped silently — the item still registered, minus whatever the key was meant to configure.',
  // Kept deliberately parallel to `JoinedReportBlockSchema` above: a block is a
  // sub-report, so an author who learns one vocabulary must not be corrected
  // differently on the other. Every block entry whose target this schema also
  // declares is carried here, to the same target — today, every one of them —
  // and `report.test.ts` derives that parity from the two tables at runtime. A
  // key that must NOT route here gets a `guidance` line saying why, never
  // silence. The `guidance` tables do differ, on purpose: the block's three are
  // wrong-layer pointers to keys this schema declares, and `drillDown` below
  // disambiguates this schema's own `drilldown` boolean, which a block lacks.
  //
  // #5013 — `filter` used to point at `filters`, a key `ReportSchema` does not
  // declare either, so taking the advice earned a SECOND rejection and that one
  // carried no suggestion at all. Three entries are gone with it: `columns` and
  // `chart` are both declared here (the matrix across-axis and the embedded
  // chart), so an alias filed under them could never run — an alias is consulted
  // only from the `unrecognized_keys` path — and `chartConfig` was not a key
  // either. `alias-integrity.test.ts` now proves both halves for every table in
  // the package.
  //
  // The parallel claim above was not true when it was first written: the ten
  // selection and ordering spellings below existed only on the block, so
  // `measures:` on a plain report was refused with no suggestion while the
  // same key one level down was told `values`. Of the ten, only `orderBy`
  // reached its target by edit distance alone.
  aliases: {
    // ADR-0021 single-form: the legacy inline query was removed in the cutover.
    // These are the spellings that cutover retired, aimed at their successors.
    objectName: 'dataset',
    object: 'dataset',
    dataSet: 'dataset',
    source: 'dataset',
    // A report selects measures by name; `columns` is a real key here (the
    // matrix across-axis), so the value list cannot borrow it — hence the
    // explicit map.
    fields: 'values',
    measures: 'values',
    metrics: 'values',
    groupings: 'rows',
    groupBy: 'rows',
    dimensions: 'rows',
    // Scope filter. `runtimeFilter` is camelCase, so the edit-distance fallback
    // under-reaches every one of these (#4990) — same as on a block.
    filter: 'runtimeFilter',
    filters: 'runtimeFilter',
    where: 'runtimeFilter',
    criteria: 'runtimeFilter',
    // Ordering, spelled as the objectql/dashboard surfaces spell it. On a
    // `joined` report the prescribed `order` is itself refused, with the
    // pointer onto `blocks[]` — the same answer the author would get for
    // writing `order` directly.
    sort: 'order',
    orderBy: 'order',
    sortBy: 'order',
    // #26548 — the dashboard's own top-level spellings for its date range
    // (`DashboardSchema`), aimed at the same key here. A block declares no
    // `dateRange`, so these have no block twin to keep in parity with.
    dateFilter: 'dateRange',
    timeRange: 'dateRange',
  },
  guidance: {
    // #26548 — the export PERMISSION is not report metadata. Writing it here
    // reads as "allow exporting this report", which is the question the
    // permission-set axis answers for the dataset's base object; edit distance
    // would offer nothing, and silence would leave the author guessing.
    allowExport:
      '`allowExport` is a permission, not a report key: it is `ObjectPermission.allowExport` on a permission set, granted per object. A report offers its export control to a viewer whose permissions allow export of the report\'s dataset base object, and declares only what is exported, in `exportOptions` (`formats`, `includeHeaders`, `fileNamePrefix`). To turn the control off for everyone, write `exportOptions: { formats: [] }`.',
    // #26548 — a subscription / scheduled delivery was not adopted with the
    // date range and export (ruling 6408567749 on #25873 deferred letter C).
    subscription: REPORT_SUBSCRIPTION_NOT_OFFERED,
    schedule: REPORT_SUBSCRIPTION_NOT_OFFERED,
    // #5022 — the reverse half of a two-way disambiguation. The forward half
    // lives on `ChartDrillDownSchema` in `ui/chart.zod.ts`, which tells an
    // author who writes `drilldown` on a CHART that they want the report's
    // boolean. This one catches the opposite mistake, and it is the one edit
    // distance cannot help with: `drillDown` → `drilldown` is a distance of 1,
    // so the suggester would cheerfully propose the rename and the author would
    // write `drilldown: { target: 'dialog' }` — a config object into a boolean
    // slot, rejected a second time. Naming the TYPE difference is what makes
    // the difference actionable (批 10's lesson, applied to a case-only twin).
    drillDown:
      '`drillDown` (camelCase) is a different capability on a different surface: it is the react-tier `<ObjectChart drillDown={…}>` prop, a configuration OBJECT (`ChartDrillDownSchema` — `enabled`/`filter`/`title`/`target`/`columns`/`maxRows`) that configures a CHART segment drill. A report\'s drill switch is `drilldown` — all lowercase, and a plain BOOLEAN (ADR-0021 D2, on by default), which turns row/cell drill on a `summary`/`matrix` report on or off. If you meant this report, write `drilldown: true` or `drilldown: false`; if you meant a chart, the prop belongs on a react page, not in report metadata.',
  },
}, {
  /** Identity */
  name: SnakeCaseIdentifierSchema.describe('Report unique name'),
  label: I18nLabelSchema.describe('Report label'),
  description: I18nLabelSchema.optional(),

  /** Report Configuration */
  type: ReportType.default('tabular').describe('Report format type'),

  /**
   * ADR-0021 — the semantic-layer `dataset` this report binds to. The report
   * renders the dataset's named measures grouped by the chosen `rows`
   * dimensions — numbers stay consistent with every other surface using the
   * same dataset. This is the single author-facing analytics shape (the legacy
   * inline `objectName` + `columns` + `groupings` query was removed in the
   * single-form cutover). For a `joined` report, the data lives on `blocks`:
   * a top-level `dataset` on one is refused — each block binds its own.
   */
  dataset: SnakeCaseIdentifierSchema.optional().describe('Dataset name to bind (ADR-0021)'),
  /**
   * Dimension names (from the dataset) to group rows by (down axis). A
   * non-empty list on a `joined` report is refused — see `blocks[].rows`.
   */
  rows: z.array(z.string()).optional().describe('Dimension names down'),
  /**
   * Dimension names across (ADR-0021 D2) — a `matrix` report pivots
   * `rows` × `columns` with `values` in the cells. Ignored for the other
   * non-joined types; a non-empty list on a `joined` report is refused — see
   * `blocks[].columns`.
   */
  columns: z.array(z.string()).optional().describe('Dimension names across (matrix)'),
  /**
   * Measure names (from the dataset) to display. A non-empty list on a
   * `joined` report is refused — see `blocks[].values`.
   */
  values: z.array(z.string()).optional().describe('Measure names to show'),
  /**
   * Render-time scope filter, ANDed at query time. [#20116] An analytics
   * carrier, like a block's — see {@link analyticsCarrierFilter}
   * (`./analytics-carrier-filter.ts`).
   */
  runtimeFilter: analyticsCarrierFilter().describe('Render-time scope filter'),
  /**
   * Result ordering — most significant key first (framework#3916).
   *
   * Each key names a dimension this report groups by (`rows` or `columns`) or a
   * measure it displays (`values`); anything else is an authoring-time error.
   * The renderer lowers this to `DatasetSelection.order` via
   * {@link reportSelectionOrder}, so the ordering is applied SERVER-SIDE over
   * the whole grid — after measure-scoped filters merge and derived measures
   * evaluate — not by the pivot over whatever rows happened to arrive.
   *
   * For a `matrix` report the ordering drives BOTH axes: a key naming a
   * `columns` dimension orders the across-axis headers, a key naming a `rows`
   * dimension orders the down-axis groups. List the columns key first when the
   * across-axis order is the one that matters (the header sequence then follows
   * the primary sort exactly).
   *
   * Ordering is OPTIONAL, not required for a sane result: a selected date/time
   * dimension already defaults to ascending (chronological) server-side, so a
   * month-bucketed matrix reads left-to-right in time without this field.
   * Declare `order` to sort by a measure ("biggest region first"), to reverse a
   * time axis (newest first), or to order a non-time dimension.
   *
   * A `joined` report orders per block — see `blocks[].order`.
   */
  order: z.array(ReportSortSchema).optional().describe('Result ordering, most significant key first'),
  /**
   * Leave out the heading and the subtotal that a `summary` report with two or
   * more `rows` draws for each outer level.
   *
   * It is for further `rows` that only say more about the first one: the
   * code of an item, and the unit its quantity is counted in. Each group is
   * then one line with every dimension on it, and the grand total stands under
   * them. The renderer asks for no subtotal, so the server computes none.
   *
   * Read on a `summary` with two or more `rows` alone: no other report draws a
   * subtotal of this kind (a `matrix` keeps its row and column totals). A
   * `joined` report sets it per block — see `blocks[].hideSubtotals`.
   */
  hideSubtotals: z.boolean().optional().describe(
    'Leave out the heading and the subtotal that a `summary` report with two or more `rows` draws for each outer level: '
    + 'one line per group, every dimension on it, and the grand total; for further `rows` that only describe the first '
    + 'one; not read by the other types; refused on a joined report, which sets it per block; omitted = off',
  ),
  /**
   * Leave out the rows whose every number is 0: an item whose receipts and
   * issues cancel out is not listed in a stock report.
   *
   * A row is left out only when EVERY number in it is 0 or empty: each measure
   * of `values`, each cell of a `matrix` row, and each comparison column. A row
   * at quantity 0 and value 0.01 stays. A sum is judged at the decimal places
   * its field declares, so the noise of a decimal sum (2.8e-17) is 0. The rows
   * are left out where the answer is assembled, before `order`, so the table,
   * its export and its page agree.
   *
   * Totals and subtotals are unchanged: they are read from the records, not
   * added up from the listed rows. The report's period decides like any other
   * filter: the numbers judged are the numbers of that period.
   *
   * The embedded chart leaves out a category whose every drawn number is 0.
   * `line`, `area`, `radar` and `combo` keep every category, because their
   * marks are joined and a missing point would join its two neighbours.
   *
   * Refused beside `chart.showEmptyGroups` (`checkReportHideZeroRows`). A
   * `joined` report sets it per block — see `blocks[].hideZeroRows`.
   */
  hideZeroRows: z.boolean().optional().describe(
    'Leave out the rows whose every number is 0 or empty (all measures, matrix cells and comparison columns of the '
    + 'row); a sum is judged at the decimal places its field declares; totals and subtotals are unchanged; the '
    + 'embedded chart follows, except line, area, radar and combo; refused with `chart.showEmptyGroups`, and on a '
    + 'joined report, which sets it per block; omitted = off',
  ),
  /**
   * ADR-0021 D2 — click an aggregated row/cell to open the underlying
   * records (dataset-backed; the host resolves the dataset's object and
   * dimension→field mapping). Default on; set `false` to disable.
   */
  drilldown: z.boolean().default(true).describe('Click-through to underlying records'),

  /**
   * Visualization — an embedded chart plotted from the bound dataset
   * (`xAxis` names a dimension, `yAxis` a measure) above the report's table,
   * or below it for a `matrix` report with `columns`.
   *
   * Refused on a `joined` report (#20161), which draws each block as a table
   * and never reads `chart`; a block has no `chart` key.
   */
  chart: ReportChartSchema.optional().describe('Embedded chart configuration (refused on a joined report, which draws tables only)'),

  /**
   * The report's period: a date window over ONE dataset date dimension, with
   * a default preset and an optional custom pick (ruling 6408567749 on
   * #25873, letter B; #26548).
   *
   * `defaultRange` and `allowCustomRange` are the dashboard's
   * (`DashboardSchema.dateRange`) verbatim: the same preset table
   * (`DATE_RANGE_DEFAULT_RANGES` — every `DATE_RANGE_PRESETS` member plus the
   * `custom` "open the picker, no window" sentinel), the same defaults and the
   * same rename hints. `report-date-range-export.test.ts` holds the two declarations
   * equal, so the vocabulary cannot drift into a second preset table.
   *
   * `dimension` is where the two differ, on purpose. The dashboard's `field`
   * names a raw object FIELD; a report names a dataset DIMENSION (ADR-0021 —
   * a report selects by name, and a dimension carries its own relationship
   * path, so `account.created_at` needs no new grammar). The dimension must
   * declare `type: 'date'`: the analytics compiler types any other dimension
   * as a string axis, not a time one. Omitted, the dataset's ONE `type: 'date'`
   * dimension is used; zero or several is an authoring error naming what it
   * found — the rule the dashboard executor applies to an omitted
   * `compareTo.dimension`. `ReportSchema` parses without the dataset, so this
   * shape checks only itself; the dataset-aware half is the `@objectstack/lint`
   * rule `validate-report-date-range.ts` (`os validate`, `os build`, and the
   * report publish door).
   *
   * Lowering (the renderer's contract): the active window rides the dataset
   * query as `selection.timeDimensions: [{ dimension, dateRange }]` with NO
   * `granularity` — a filter window, not a bucket, ANDed with `runtimeFilter`
   * and the dataset's own filter. A preset goes on the wire by name; a custom
   * pick as `[start, end]`. Bucketing stays on the dimension's
   * `dateGranularity` and the report's `rows` / `columns`.
   *
   * Refused on a `joined` report — see {@link JOINED_CONTAINER_DATE_RANGE_REFUSED}.
   *
   * Absent = no window, every period — exactly as a report has always
   * rendered. The window selects which rows the table shows and grants
   * nothing: what a viewer may read stays with the dataset object's access.
   */
  dateRange: strictObject({
    surface: 'this report date range',
    history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
    aliases: {
      // The dashboard's own rename hints for these two members, verbatim.
      preset: 'defaultRange',
      range: 'defaultRange',
      default: 'defaultRange',
      allowCustom: 'allowCustomRange',
      custom: 'allowCustomRange',
      // "Which date column": the dashboard's `field` and its two spellings,
      // and the wire's `timeDimensions[].dimension` — the same words the
      // dashboard's `compareTo` routes onto its own `dimension`.
      field: 'dimension',
      dateField: 'dimension',
      fieldName: 'dimension',
      timeDimension: 'dimension',
    },
  }, {
    dimension: z.string().optional()
      .describe('Dataset dimension (declared `type: \'date\'`) the window applies to; omitted = the dataset\'s one date dimension'),
    defaultRange: z.enum(DATE_RANGE_DEFAULT_RANGES).default('this_month').describe('Default date range preset'),
    allowCustomRange: z.boolean().default(true).describe('Allow users to pick a custom date range'),
  }).optional().describe(
    'Report date range: a window over one dataset date dimension; a custom period may name one date — an end date '
    + 'alone counts everything up to and including that day, a start date alone everything from that day on '
    + '(refused on a joined report)',
  ),

  /**
   * The filters the reader is given (#46446): one record picker per named
   * dimension of the dataset, above the report, in this order.
   *
   * A list view's and a page's `userFilters` under a report's own word:
   * `{ dimensions: [...] }` where they write `{ fields: [...] }`. A named
   * dimension need not be in `rows` or `columns`, so a report by item can be
   * narrowed to an item group it does not show. Its field must point to
   * records (`lookup`, `master_detail`, `tree` or `user`); a name the dataset
   * does not declare, or one that points to no records, is refused by the
   * `@objectstack/lint` rule `validate-report-user-filters.ts` (`os validate`,
   * `os build`, and the report publish door), because this schema parses
   * without the dataset.
   *
   * Lowering (the renderer's contract): a choice becomes one filter on the
   * object field the dimension reads — any of the chosen records within one
   * control, every control together — ANDed with `runtimeFilter`, `dateRange`
   * and the dataset's own filter. So the numbers, the totals, the chart, the
   * comparison, the export and the records behind a number all follow it.
   *
   * When the records it points to form a tree (their object has a `tree`
   * field), a choice covers the chosen record and every record below it. For a
   * reader who may not read that `tree` field it covers the chosen record only.
   * Every control says which of the two it counts. An object with more than one
   * `tree` field is followed by the first of them the reader may read, so two
   * readers may get different records below one choice.
   *
   * The choice is the reader's: it is never saved into the report, it only
   * narrows, and it grants nothing. A picker offers the records the reader may
   * open, and a dimension whose field or object the reader may not read has no
   * control.
   *
   * Refused on a `joined` report — see {@link JOINED_CONTAINER_USER_FILTERS_REFUSED}.
   */
  userFilters: ReportUserFiltersSchema.optional().describe(
    'Filters the reader is given: `{ dimensions: [...] }`, dataset dimensions that point to records, one record '
    + 'picker each; a choice in a tree covers the records below it (refused on a joined report)',
  ),

  /**
   * What the report's export control offers (ruling 6408567749 on #25873,
   * letter B; #26548). The members are the list export block's
   * (`view.exportOptions`), narrowed to what a report table needs — see
   * {@link ReportExportOptionsSchema} for what is and is not carried over.
   *
   * Default ON: absent, a report offers `['csv', 'xlsx']`, as a list offers
   * its default formats unasked; `formats: []` turns the control off.
   *
   * Who may export is NOT declared here — there is no report permission key.
   * The control is offered to a viewer whose effective API operations on the
   * dataset's base object include `export`: the `ObjectPermission.allowExport`
   * axis, through the same predicate the list toolbar uses.
   *
   * What is exported (the renderer's contract): the report table as drawn,
   * within the active `dateRange` and `runtimeFilter` — the selected rows ×
   * values, the matrix pivot and the server totals — with headers from the
   * dimension and measure labels. The file is named for the report label and
   * the period; `fileNamePrefix` replaces the label.
   *
   * Refused on a `joined` report — see {@link JOINED_CONTAINER_EXPORT_OPTIONS_REFUSED}.
   */
  exportOptions: ReportExportOptionsSchema.optional().describe(
    'Report export control: `{ formats?, includeHeaders?, fileNamePrefix? }`, csv / xlsx, on by default; who may export is the base object\'s export permission (refused on a joined report)',
  ),

  /**
   * Joined report blocks — only meaningful when `type: 'joined'`.
   *
   * A joined report renders multiple independent sub-reports stacked
   * vertically in the same view, each drawn as a table. Each block binds its
   * own `dataset` and selects its own `rows` / `columns` / `values`, with its
   * own `runtimeFilter` and `order`. The container-level `runtimeFilter` is
   * ANDed into every block at query time so a top-level scope (e.g. "this
   * quarter") flows down without per-block duplication. Neither the container
   * nor a block carries a `chart`.
   *
   * Renderers must ignore `blocks` when `type !== 'joined'`.
   */
  blocks: z.array(JoinedReportBlockSchema).optional().describe('Sub-reports for type=joined'),
  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this report.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,

}).superRefine((r, ctx) => {
  // ADR-0021 single-form: a report is dataset-bound. A `joined` report carries
  // its data on `blocks` (each block dataset-bound); every other type needs a
  // top-level `dataset` + `values`.
  if (r.type === 'joined') {
    if (!r.blocks || r.blocks.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'a `joined` report needs `blocks`.', path: ['blocks'] });
    }
    // #21702 — "each block dataset-bound" is enforced here, not only stated: a
    // block with no `dataset` is refused at its own `dataset` path, by name
    // (see `joinedBlockDatasetRequired`). Until this arm it parsed, passed
    // `objectstack validate` and every save door, and drew nothing.
    r.blocks?.forEach((block, i) => {
      if (!block || typeof block !== 'object' || block.dataset !== undefined) return;
      const name = typeof block.name === 'string' && block.name.length > 0 ? `block \`${block.name}\`` : `\`blocks[${i}]\``;
      ctx.addIssue({ code: 'custom', message: joinedBlockDatasetRequired(name), path: ['blocks', i, 'dataset'] });
    });
  } else if (!r.dataset || !r.values || r.values.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'a report needs `dataset` + `values` (measure names).',
      path: ['dataset'],
    });
  }
  // A `joined` report selects nothing itself — its selection and its ordering
  // live per block. The renderer's joined branch reads `blocks` (plus the
  // container's `runtimeFilter` and `drilldown`) and returns before it reads
  // any top-level selection key, so a container `dataset` / `rows` / `columns`
  // / `values` was accepted here and then dropped without a word — the exact
  // experience the `order` refusal below already existed to prevent, one key
  // over. The threshold is `order`'s: a present `dataset`, a NON-EMPTY list.
  // An empty list selects nothing, which is what a joined container selects.
  if (r.type === 'joined') {
    for (const key of JOINED_CONTAINER_SELECTION_KEYS) {
      const value = r[key];
      if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
      ctx.addIssue({
        code: 'custom',
        message: `a \`joined\` report selects per block — move \`${key}\` onto \`blocks[]\`, or delete it; on the container it selects nothing.`,
        path: [key],
      });
    }
    if (r.order?.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'a `joined` report orders per block — move `order` onto `blocks[]`.',
        path: ['order'],
      });
    }
    // `false` is what the container does anyway, so only `true` is refused.
    if (r.hideSubtotals === true) {
      ctx.addIssue({
        code: 'custom',
        message: 'a `joined` report leaves out subtotals per block — move `hideSubtotals` onto `blocks[]`.',
        path: ['hideSubtotals'],
      });
    }
    if (r.hideZeroRows === true) {
      ctx.addIssue({
        code: 'custom',
        message: 'a `joined` report leaves out zero rows per block — move `hideZeroRows` onto `blocks[]`.',
        path: ['hideZeroRows'],
      });
    }
    // #20161 — the one container key refused WITHOUT a pointer onto `blocks[]`:
    // the joined branch never reads `chart`, and a block has no `chart` key to
    // move it to. Any present value is refused (it is an object, so there is no
    // "empty" reading the selection threshold above could apply to).
    if (r.chart !== undefined) {
      ctx.addIssue({ code: 'custom', message: JOINED_CONTAINER_CHART_REFUSED, path: ['chart'] });
    }
    // #26548 — the same arm, the same no-pointer style: one dataset's date
    // window and the export of one drawn table, neither of which a joined
    // container has. Any present value is refused, `{}` included.
    if (r.dateRange !== undefined) {
      ctx.addIssue({ code: 'custom', message: JOINED_CONTAINER_DATE_RANGE_REFUSED, path: ['dateRange'] });
    }
    if (r.exportOptions !== undefined) {
      ctx.addIssue({ code: 'custom', message: JOINED_CONTAINER_EXPORT_OPTIONS_REFUSED, path: ['exportOptions'] });
    }
    if (r.userFilters !== undefined) {
      ctx.addIssue({ code: 'custom', message: JOINED_CONTAINER_USER_FILTERS_REFUSED, path: ['userFilters'] });
    }
  } else {
    checkReportOrder(r, ctx);
    checkReportChartSeriesSplit(r, ctx);
    checkReportHideZeroRows(r, ctx);
    checkReportUserFilters(r, ctx);
  }
}));

/**
 * One sub-report of a `type: 'joined'` report (input shape): the input type of
 * {@link JoinedReportBlockSchema}.
 *
 * [#19920] Was `unknown` while that schema was annotated `z.ZodTypeAny`.
 * `joined-report-block-type.test.ts` pins that `unknown`, an undeclared key and
 * the retired `chart` are refused here. A static type, not the schema's
 * verdict: the `order` check against the selected dimensions and measures is a
 * refinement, not a type, so `JoinedReportBlockSchema` remains the only judge.
 */
export type JoinedReportBlock = z.input<typeof JoinedReportBlockSchema>;
/** Post-parse shape of {@link JoinedReportBlock} — defaults applied, transforms run (ADR-0122). */
export type JoinedReportBlockParsed = z.infer<typeof JoinedReportBlockSchema>;

/**
 * Report Types
 * 
 * Note: For configuration/definition contexts, use the Input types (e.g., ReportInput)
 * which allow optional fields with defaults to be omitted.
 */
export type Report = z.input<typeof ReportSchema>;
/** Post-parse shape of {@link Report} — defaults applied, transforms run (ADR-0122). */
export type ReportParsed = z.infer<typeof ReportSchema>;
export type ReportChart = z.input<typeof ReportChartSchema>;
/** Post-parse shape of {@link ReportChart} — defaults applied, transforms run (ADR-0122). */
export type ReportChartParsed = z.infer<typeof ReportChartSchema>;
export type ReportSort = z.input<typeof ReportSortSchema>;
/** Post-parse shape of {@link ReportSort} — defaults applied, transforms run (ADR-0122). */
export type ReportSortParsed = z.infer<typeof ReportSortSchema>;
export type ReportType = z.input<typeof ReportType>;

/**
 * Report Factory Helper
 */
export const Report = {
  create: (config: Report): ReportParsed => ReportSchema.parse(config),
} as const;

/**
 * Type-safe factory for an analytics report. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Report` literal.
 */
export function defineReport(config: z.input<typeof ReportSchema>): ReportParsed {
  return ReportSchema.parse(config);
}
