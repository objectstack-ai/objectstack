// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { packageResolutionClosure, type PackageClosureRegistry } from '@objectstack/metadata-core';
import { CALENDAR_DATE_TYPES, INSTANT_TYPES, isIncoherentAggregate, STRING_VALUE_TYPES } from '@objectstack/spec/data';
import { ChartTypeSchema } from '@objectstack/spec/ui';

import { walkFilterFieldKeys } from './filter-walk.js';
import { judgeCompareWindowKeys, DASHBOARD_COMPARE_DATE_KEY_UNDECLARED } from './validate-widget-bindings.compare-window.js';
import { judgeFilterFieldType } from './validate-widget-bindings.filter-field-type.js';
import {
  resolvesToVirtualField,
  virtualFilterKeyAccount,
  type VirtualFieldPath,
} from './validate-list-view-field-refs.js';
import {
  describeFieldPathVerdict,
  indexObjectGraph,
  isUnjudgeable,
  joinablePrefixes,
  objectsAsServed,
  objectsWithoutTiedFields,
  packagesOf,
  recordsOf,
  resolveFieldPath,
  suggestName,
  type ObjectGraph,
} from './object-graph.js';
import {
  indexUnprovisionedAnchors,
  unprovisionedAnchorFix,
  unprovisionedAnchorVerdict,
} from './system-fields.js';
import type { UserTextParams } from './finding-user-text.js';

/**
 * Build-time dashboard widget binding diagnostics (issues #1719, #1721).
 *
 * Runs at `objectstack validate`/`compile`/`build` AFTER the stack has been
 * schema-parsed, so every widget's `dataset` reference can be linked to its
 * `defineDataset` and each entry in `dimensions`/`values` resolved to a
 * declared dimension/measure. This is the semantic/cross-reference phase —
 * the rules here cannot run during plain Zod parsing of the raw widget
 * literal (the dataset may even live in another package of the stack).
 *
 * Reference-integrity rules (#1721) — severity `error`, the page is broken:
 *
 * - `widget-dataset-unknown` — `dataset` does not resolve to a declared
 *   `Dataset`.
 * - `widget-dimension-unknown` — a `dimensions[]` entry is not a dimension
 *   name on the bound dataset.
 * - `widget-measure-unknown` — a `values[]` entry is not a measure name on
 *   the bound dataset.
 * - `widget-legacy-analytics-unrenderable` (#1878/#1894) — a widget uses the
 *   removed pre-ADR-0021 inline-analytics shape (`categoryField`/`rowField`/…)
 *   as its ONLY data wiring: no `dataset`, no `object`, no inline `data`. The
 *   renderer reads only the dataset path, so the widget has no data at all and
 *   renders nothing. Errored (not warned) so this class of authoring mistake —
 *   very often an AI emitting a removed shape — fails the build instead of
 *   shipping a blank widget past human review.
 * - `dashboard-filter-field-unknown` (#3365) — a dashboard-level filter
 *   (`dateRange` or a `globalFilters[]` entry) is wired into EVERY widget's
 *   analytics query (#2501), but its EFFECTIVE field (after any `filterBindings`
 *   re-target) does not resolve on a bound widget's dataset object. The widget's
 *   query then references a non-existent column and crashes at render time
 *   (`no such column …`) — a build-decidable invariant that previously escaped
 *   the static gate and failed only when a user opened the dashboard. A widget
 *   opts out with `filterBindings: { <name>: false }` or re-targets to a real
 *   field. This is the same field-existence invariant ADR-0032 enforces for
 *   CEL formula / sharing-rule references, applied to dashboard filter fields.
 *   Resolution is {@link resolveFieldPath}'s (#14275), so a DOTTED effective
 *   field (`account.signed_at`) is walked hop by hop rather than skipped, and a
 *   bare name is judged against the object's OWN injected columns rather than
 *   the object-independent `SYSTEM_FIELDS` union — see "What #14275 closed"
 *   below for why each half was a hole rather than a nicety. The same id
 *   refuses a DATE filter (the built-in `dateRange`, or a `globalFilters` entry
 *   of `type: 'date'`) whose effective field resolves to a column of a declared
 *   type other than date or datetime: the runtime compares it against a window
 *   of ISO dates, so a field holding no date (select, number, relationship, …)
 *   matches no row and the widget reads zero with no error, and a `text` field
 *   holding ISO date text counts right only by its text order, so it is
 *   refused too and re-typed to `date`. Judged only on a declared type; date
 *   and datetime pass. It refuses a `number` filter bound to a non-numeric
 *   field and a `text` filter bound to a field that holds no text the same
 *   way (`validate-widget-bindings.filter-field-type.ts`).
 * - `dashboard-filter-field-not-included` (#14275) — the effective field
 *   RESOLVES, but its relationship prefix is not declared in the bound
 *   dataset's `include`, so ADR-0021 compiles no join for it and the column is
 *   out of the broadcast query's reach. The `include` half of the same two
 *   clauses `widget-filter-field-not-included` applies to the widget's own
 *   `filter`, at the position one level up — a separate id because the fix is a
 *   different edit (declare the join, versus point the filter somewhere real)
 *   and because the family keeps one id per class.
 * - `dashboard-filter-binding-unknown` (#27445) — a widget `filterBindings`
 *   KEY names no filter the dashboard declares. The runtime looks each binding
 *   up BY the declared filter's name (objectui `resolveBoundField`:
 *   `widget.filterBindings?.[def.name]`), so a key no def carries is never read:
 *   a typo'd opt-out (`{ regoin: false }`) leaves the widget scoped by the very
 *   filter the author opted it out of, and a typo'd re-target leaves the filter
 *   on its default field. The key's whole meaning is WHICH rows the widget
 *   counts, which is why this is an error and not the warning tier
 *   `chart-field-unknown` took for its ignored keys (#15463): those re-dress
 *   the same numbers, this one changes them. The declared names are the ones
 *   {@link dashboardFilterDefs} builds: every `globalFilters` entry's name,
 *   and the reserved `dateRange` when the dashboard declares `dateRange` (the
 *   runtime, this file and `@objectstack/verify`'s window proof all build that
 *   built-in def only then). A `globalFilters` entry named `dateRange` is a
 *   declared filter by that name too, so a `dateRange` key binds it on a
 *   dashboard that declares no `dateRange`.
 *
 * Advisory rules — severity `warning`, build stays green:
 *
 * - `chart-field-unknown` (#1721; tier ruled on #15463) — a `chartConfig`
 *   BINDING key names something the widget's selection does not carry:
 *   `xAxis.field` is not one of the widget's dimensions (or a dataset
 *   dimension), or a `yAxis[].field` / `series[].name` is not one of its
 *   selected measures (`values`). Post-cutover (ADR-0021) the result rows are
 *   keyed by measure NAME (e.g. `sum_amount`), not the base column (`amount`),
 *   so a stale base-column reference is the usual way to write one. The pinned
 *   renderer REFUSES all three keys as bindings — see "The three refused
 *   binding keys" below — so the authored key changes nothing that renders: it
 *   is a silent no-op, exactly `widget-legacy-analytics-shape`'s class. Kept as
 *   a finding because the author wrote a binding and believes it is in force.
 * - `chart-config-missing` — a `combo` widget has no `chartConfig`, so no
 *   series carries a mark and the combination chart draws as one uniform
 *   family. Narrowed to `combo` because `chartConfig` carries NO binding:
 *   `DatasetWidget` derives the axis and one series per measure from the
 *   widget's own `dimensions` / `values`, and actively REFUSES an authored
 *   `ChartAxis.field` / `ChartSeries.name`. See "What the renderer actually
 *   derives" below for the pinned contract this now mirrors.
 * - `chart-measures-missing` — a chart-family widget selects NO measures
 *   (`values` empty or absent). The pinned renderer short-circuits to an
 *   authoring placeholder — *"Pick measures (values) for this dataset
 *   widget."* — before any query runs, so no chart is drawn at all. Warning
 *   rather than error because an empty selection is a legitimate
 *   work-in-progress state a build must tolerate; erroring would gate the
 *   `sys_metadata` publish path on a half-authored widget.
 * - `widget-measures-missing` (#15508) — a NON-chart dataset widget — a
 *   single-value family (`metric`/`kpi`/`gauge`/`solid-gauge`/`bullet`) or a
 *   tabular one (`table`/`pivot`) — selects NO measures. The placeholder above
 *   is returned for these families too: the pinned `values.length === 0` return
 *   stands above every family branch, so the KPI number or the table is not
 *   drawn either. Same warning tier and suppression as the chart-family
 *   spelling; a separate id because "chart" does not name this condition and
 *   because the family keeps one id per class.
 * - `chart-dimensions-missing` — a chart-family widget selects at least one
 *   measure but NO dimensions. The pinned renderer's
 *   `isMetric = METRIC_TYPES.has(widgetType) || dimensions.length === 0`
 *   routes it to the single-value branch, so it renders a KPI number and the
 *   family the author declared is silently ignored. Warning because the
 *   number is real and correct — it is the chart that is gone.
 * - `table-count-only` (#1719) — a `table`/`pivot` widget whose selected
 *   measures are ALL `aggregate: 'count'` and which declares no
 *   `dimensions` asks the analytics service for a single summary row. That
 *   is the shape a `metric` widget wants — for a table it almost always
 *   means the author wanted a per-record listing, which is not an
 *   analytics dataset at all (model it as an object-bound ListView,
 *   ADR-0017). Evaluated on the WIDGET's binding, not the dataset.
 * - `measure-aggregate-incoherent` — a dataset measure aggregates its field
 *   in a way that produces a meaningless number: today, SUM (or
 *   `count_distinct`) of a `percent`/rate field, whose total routinely
 *   exceeds 100%. Rates must AVG. Checked once per dataset (independent of
 *   any widget) when the bound object's field types are known.
 * - `widget-legacy-analytics-shape` (#1878/#1894) — a widget sets a
 *   pre-ADR-0021 inline key (`categoryField`/`valueField`/`xAxisField`/
 *   `yAxisFields`/`aggregate`/`aggregation`/`rowField`/`columnField`) that the
 *   single-form cutover removed. The dashboard renderer routes dataset-bound
 *   widgets through `DatasetWidget` and never reads these, so they are a
 *   silent no-op. Steers the author onto `dataset`+`dimensions`+`values`.
 * - `dashboard-filter-field-unprovisioned` (#8340) — the filter's effective
 *   field RESOLVES (it is a registry-injected system column, so
 *   `dashboard-filter-field-unknown` above rightly stays silent) but the bound
 *   object is ADR-0015 `external`, where the platform registers the anchor and
 *   provisions no storage for it. The filter is still ANDed into the query, so
 *   the widget renders empty instead of crashing — the silent-degradation half
 *   of the same invariant, warned rather than errored because this pass cannot
 *   see the remote schema (#8116's severity reasoning).
 *
 * ── The widget's OWN two references (#14148) ─────────────────────────────────
 *
 * - `widget-filter-field-unknown` — a KEY of the widget's own `filter` resolves
 *   to no column on the bound dataset's object graph and names no dimension of
 *   that dataset — or it names one of the dataset's MEASURES, which no filter
 *   can key (#30006; {@link judgeDatasetFilterKeys}).
 * - `widget-filter-field-virtual` (#44429) — that key resolves to a field
 *   computed on read (`formula`). It has no column, so the dataset query
 *   answers `400 INVALID_FIELD` (#44367) and the widget never shows a number.
 *   `dashboard-filter-field-virtual` is the same verdict on the effective field
 *   of a dashboard filter, whatever the filter's type.
 * - `widget-filter-field-not-included` — that key RESOLVES, but its relationship
 *   prefix is not declared in the dataset's `include`, so ADR-0021 compiles no
 *   join for it and the column is out of the query's reach.
 * - `widget-sortby-unselected` — `options.sortBy` names neither a `dimensions[]`
 *   nor a `values[]` entry of this widget, so the ordering the author wrote
 *   cannot be applied to a result that will not contain that column.
 *
 * All three are `error`, and the reason is the reporting card's, quoted because
 * it is the sharpest statement of it in the family: the dashboard it was
 * measured on leads with a "not moving" tile — open work untouched >14 days —
 * and *"an empty tile is indistinguishable from a healthy team: a missing
 * number reads as zero, and zero is the answer the manager is hoping for."*
 * The failure is not merely silent, it is silent in the direction the reader
 * WANTS to believe, which is why it gates rather than advises.
 *
 * ### Why these two were the surviving holes
 *
 * On the very same node, the TOKEN was checked and the COLUMN was not:
 * `filter-token-unknown` (#3574) fires path-precise at
 * `…widgets[4].filter.due_date.$lte`, so the traversal already walked the
 * filter tree and already knew the widget's dataset. And the identical
 * resolution already existed one key over — `dashboard-filter-field-unknown`
 * resolves a DASHBOARD-level filter's field against each widget's dataset base
 * object. `widgets[].filter` is the same field-existence invariant on the
 * filter an author is MORE likely to write by hand, and it was simply never fed
 * through it. `options.sortBy` is the declared-≠-enforced half:
 * `DashboardWidgetOptionsSchema.sortBy` states its own contract in prose —
 * *"must be one this widget actually selects"* — and nothing enforced it.
 *
 * ### The `include` clause, and why a dotted path is RESOLVED here
 *
 * A widget's `filter` is ANDed into the dataset query as `runtimeFilter`
 * (`DashboardWidgetSchema.filter`; `dataset-executor.ts` `combineFilters(
 * compiled.filter, selection.runtimeFilter)`), and that compiled query carries
 * ONLY the joins the dataset's `include` declared (`dataset-compiler.ts`: joins
 * are derived from `include`, and `assertDeclared` refuses an undeclared
 * relationship path). So a dotted key here is judged on the same two clauses
 * `validate-dataset-references.ts` applies one level down — existence, then
 * joinability — rather than skipped. The runtime is NOT a backstop for it
 * either — `assertDeclared` runs over `dimensions` and `measures` only, never
 * over `runtimeFilter` — so nothing between the author and the empty tile asks
 * this question.
 *
 * ### What #14275 closed, one position up
 *
 * `dashboard-filter-field-unknown` (a1) shipped with the two limitations the
 * paragraph above used to record as deliberate, and #14275 closed both by
 * migrating that branch onto this same seam:
 *
 *   1. it SKIPPED every dotted effective field (`if (field.includes('.'))
 *      continue;`), which was accurate when nothing in this package could walk
 *      hops and false once {@link resolveFieldPath} landed. The consequence was
 *      the sharper one: a dashboard filter is broadcast to EVERY widget on the
 *      board, so a single unjudged `filterBindings: { dateRange:
 *      'account.signed_at' }` degraded the whole dashboard rather than one tile
 *      — unjudged whether or not `account` existed, whether or not `signed_at`
 *      existed on it, and whether or not `account` was in the dataset's
 *      `include`;
 *   2. it resolved bare names against the object-independent `SYSTEM_FIELDS`
 *      union, which answers "could this be a system column ANYWHERE". The two
 *      differ exactly where it matters: on `ownership: 'none'` the platform
 *      injects no `owner_id`, so the union answered a real defect as
 *      resolvable. Both positions now take skip 3 per object, through
 *      {@link resolveFieldPath}'s use of `injectedColumnsFor`.
 *
 * The #8340 provenance question rides on the migrated branch unchanged, and is
 * now GATED by the verdict's `injected` marker rather than by union membership:
 * a leaf that resolved because it is injected is the only leaf whose anchor can
 * be unprovisioned (an author-DECLARED column of the same name is the author's,
 * #7859), and the marker states that fact where the flat union could not. It
 * also travels: the anchor is looked up on the object the LEAF landed on, so a
 * dotted filter path ending on an ADR-0015 `external` object is answered too.
 *
 * Resolution is {@link resolveFieldPath}'s and its `unknowable` verdicts are
 * never reported (ADR-0072 D1), so the three skips every field-existence rule
 * in this package takes apply unchanged: an object this stack does not define,
 * an object with no readable field map (ADR-0015 `external`), and a
 * registry-injected system column — the last resolved PER OBJECT rather than
 * through the flat `SYSTEM_FIELDS` union, which is what lets a reference to
 * `owner_id` on an `ownership: 'none'` object stay a real finding.
 *
 * ### What the renderer actually derives (#14436)
 *
 * `chart-config-missing` used to fire on EVERY chart family that was not a
 * single-value or tabular type, on the stated grounds that without
 * `chartConfig` "the renderer cannot determine which measure to plot, so the
 * series renders empty". That consequence was false, and it fired on this
 * platform's OWN shipped metadata: the `system_overview` dashboard draws a pie
 * and a bar, each with one dimension and one measure and no `chartConfig`, and
 * both render correctly. A warning-tier rule that mis-fires on first-party
 * metadata is the ADR-0072 D1 cost the whole family exists to avoid — it
 * teaches every reader, human and agent, that this family is noise.
 *
 * The renderer's contract, read at the `@object-ui` revision this repo PINS
 * (`.objectui-sha`), not at objectui's `origin/main` — the Console ships the
 * pin, so the exemption is written against the behaviour the pin has:
 *
 *  - `DatasetWidget` calls `buildChartSeries(rows, dimensions, values, …)`,
 *    which returns `{ data, xAxisKey, series }` — the x-axis key is
 *    `dimensions[0]` and there is exactly one series per entry of `values`.
 *    `chartConfig` is not an argument to it.
 *  - The authored `chartConfig` reaches the chart only through
 *    `mergeAuthoredPresentation` (per-series/axis PRESENTATION merged ONTO
 *    those derived bindings) and `chartConfigPresentation` (chrome: titles,
 *    height, colours, data labels, annotations, legend).
 *  - The BINDING half of an authored `chartConfig` is refused outright. The
 *    renderer pins this by name in
 *    `packages/plugin-dashboard/src/__tests__/DatasetWidget.chartConfig.test.tsx`:
 *    *"ignores an authored axis `field` and keeps the derived axis binding"*,
 *    *"ignores an authored series and keeps one derived series per measure"*,
 *    *"ignores `chartConfig.type` — the widget type owns the chart family"*,
 *    and *"emits none of the presentation keys when no chartConfig is
 *    declared"*.
 *
 * So for every chart family except one, a missing `chartConfig` costs the
 * widget nothing at all, and ADDING one could not have repaired a widget whose
 * selection is empty either — `chart-field-unknown` above reports a
 * `yAxis[].field` that names anything the widget did not select, so
 * `chartConfig` can never supply a measure the `values` array is missing.
 *
 * **The one surviving arm is `combo`**, and it is a real loss rather than an
 * inferred one. A combination chart's whole identity is a per-series MARK, and
 * that mark is authored as `chartConfig.series[].type` — presentation, so it
 * does merge forward. `mergeAuthoredSeries` states the default it falls back
 * to: *"a derived series with no authored entry keeps the family default"*,
 * and `DatasetWidget.comboPresentation.test.tsx` records what that cost when
 * the merge was missing — *"Without it the line measure drew as the second
 * bar."* A `combo` with no `chartConfig` therefore draws every measure with
 * one mark: the author asked for a combination and got a plain one. Warning
 * rather than error, because the numbers are right and the chart renders — it
 * is the shape that is wrong.
 *
 * ⚠️ Two genuinely un-renderable shapes are NOT this id's, because neither is
 * caused by nor repairable with `chartConfig` and folding them in would leave
 * this id misnaming its own condition: a chart-family widget selecting NO
 * measures, and one selecting NO dimensions. They have their own ids —
 * `chart-measures-missing` and `chart-dimensions-missing` — described next.
 *
 * ### The two empty-selection shapes (#15462)
 *
 * Read at the same PINNED `@object-ui` revision (`.objectui-sha`), in
 * `packages/plugin-dashboard/src/DatasetWidget.tsx`:
 *
 *  - `:683` — `if (values.length === 0)` returns the authoring placeholder
 *    `tt('dashboard.pickMeasures', 'Pick measures (values) for this dataset
 *    widget.')`. It stands ABOVE every family branch, so a widget selecting no
 *    measure never reaches a chart, a table or a KPI number: nothing is drawn.
 *  - `:423` — `const isMetric = METRIC_TYPES.has(widgetType) ||
 *    dimensions.length === 0;`, with `METRIC_TYPES` (`:343`) = `metric`, `kpi`,
 *    `gauge`, `solid-gauge`, `bullet`; `:424` is the tabular test
 *    (`table`/`pivot`); and the render branches (`:702`, `:798`, `:854`) route
 *    `isMetric ? KPI : isTable ? table : chart`. A dimensionless `bar` is
 *    therefore drawn as a single KPI number — the failure direction the family's
 *    own docblock names, except worse: the number is REAL, so the missing chart
 *    reads as a design choice rather than as a defect.
 *
 * So "chart family" here is not a hand list — it is what that routing leaves
 * over: a declared `ChartTypeSchema` option that is neither a `METRIC_TYPES`
 * member nor tabular ({@link CHART_FAMILY_WIDGET_TYPES}). The taxonomy supplies
 * the universe and the renderer decides the exceptions, which is the same
 * division #14436 settled for `MARK_MIXING_CHART_TYPES`: this file's copies of
 * the renderer's two sets are held to `ChartTypeSchema` by the rule's tests, so
 * a member that stops being a declared chart type reds instead of going quiet.
 *
 * The two ids never both fire on one widget, and the reason is the pin's own
 * order: with no measures the placeholder returns at `:683` and the `isMetric`
 * branch is never reached, so `chart-dimensions-missing`'s consequence (a KPI
 * number in place of the chart) is not what that widget does. A widget missing
 * both reports `chart-measures-missing` alone, whose hint names the missing
 * dimension too.
 *
 * Both are warnings, per the tier decision on #15462: an empty selection is a
 * state an author passes THROUGH, and the family's errors are reserved for
 * bindings the analytics service cannot satisfy.
 *
 * **The measures shape is every family's, not the chart family's (#15508).**
 * Re-read at the pinned `.objectui-sha` (`a472b0716`, where the four cited
 * lines still read as quoted above), `:683` is ABOVE `:423`/`:424` and tests
 * nothing but `values.length === 0`. So a `metric`, `kpi`, `gauge`,
 * `solid-gauge`, `bullet`, `table` or `pivot` widget that selects no measures
 * renders that same placeholder: the KPI number or the table the author
 * declared is not drawn either, and a missing tile on a board reads as
 * "nothing to report" rather than as a defect. Nothing else reported it —
 * `table-count-only` requires `values.length > 0` before it looks, and rules
 * (b)/(c) iterate the arrays, so an empty one is silent by construction.
 *
 * The population therefore widens to every DECLARED widget type
 * ({@link NON_CHART_DATASET_WIDGET_TYPES} is the taxonomy minus the chart
 * family), carried by TWO ids rather than one:
 * {@link CHART_MEASURES_MISSING} keeps the chart family, and
 * {@link WIDGET_MEASURES_MISSING} takes the rest. Two, because "chart" stops
 * naming the condition once the population is every family — a `metric` tile
 * is not a chart — while the old id is depended on from OUTSIDE this file (the
 * `packages/lint` barrel re-exports it, which
 * `rule-id-barrel-exports.test.ts` makes a public-surface contract, and a
 * board may already carry `suppressWarnings: ['chart-measures-missing']`).
 * Renaming would have retired a reachable id and falsified those references;
 * splitting keeps every one of them true and lets each message state the
 * consequence its family actually has (no chart drawn / no KPI number drawn /
 * no table rendered), which one id could only do by branching anyway.
 *
 * The DIMENSIONS shape stays chart-family only, and deliberately: a
 * dimensionless `metric` or `table` is what those families are FOR (the
 * shipped `system_overview` KPI tiles are exactly that shape), and a
 * dimensionless `table` already has its own id in `table-count-only`.
 *
 * ### The three refused binding keys (#15463)
 *
 * `chart-field-unknown` shipped at `error` with a message that named a QUERY
 * failure — *"the query result will not contain it"*. Read at the same PINNED
 * `@object-ui` revision (`.objectui-sha`), that consequence never happens,
 * because the renderer never reads these keys as bindings at all. The rule id
 * covers exactly three positions, and all three are refused:
 *
 *  - `chartConfig.xAxis.field` — `axisPresentation`
 *    (`@object-ui/core` `src/utils/chart-presentation.ts`) builds the axis's
 *    presentation MINUS its `field`, and that dropping is structural, not a
 *    guard: the x-axis key is `buildChartSeries`' `xAxisKey`, i.e. the widget's
 *    `dimensions[0]`. An authored `field` re-points nothing.
 *  - `chartConfig.yAxis[].field` — the same `axisPresentation` call, per entry.
 *    The entry keeps its SLOT (the count is what turns on a secondary axis) and
 *    its scale/chrome; only the binding is dropped.
 *  - `chartConfig.series[].name` — `mergeAuthoredSeries` pairs an authored
 *    entry with the derived binding whose `dataKey` it EQUALS, one series per
 *    entry of `values`. A name matching no derived series is *"**ignored** —
 *    membership belongs to the dataset, so an author cannot add, remove or
 *    re-point a series from the chart config"*. So the presentation the author
 *    hung on that entry — the mark, the colour, the stack, the axis side —
 *    lands on nothing.
 *
 * The renderer pins all three by name in
 * `packages/plugin-dashboard/src/__tests__/DatasetWidget.chartConfig.test.tsx`
 * (*"ignores an authored axis `field` and keeps the derived axis binding"*,
 * *"ignores an authored series and keeps one derived series per measure"*).
 *
 * So the failure is not a broken page, it is an ignored key — which is the
 * class `widget-legacy-analytics-shape` above reports at WARNING tier in this
 * same file (*"the dashboard renderer ignores them … a silent no-op"*). All
 * three positions therefore drop from `error` to `warning`, suppressible per
 * widget, and each message states what actually happens instead of a query that
 * never runs. The finding is KEPT rather than deleted: unlike #14436's
 * over-reach the metadata really is wrong — the author wrote a binding and
 * believes it is in force.
 *
 * The tier drop is a behaviour change on the `sys_metadata` publish door: the
 * 2026-08-15 ruling put all SIX of this rule's error ids on that door as one
 * "this board cannot render" class, and this id leaves that set, so a publish
 * carrying only a refused `chartConfig` binding key now SUCCEEDS with the
 * finding on the advisory channel. The remaining five are unchanged; the
 * accept-set is re-pinned in `runtime-gate.test.ts`.
 *
 * Warnings can be deliberately suppressed per widget via
 * `suppressWarnings: ['<rule-id>']`; errors cannot — they describe a
 * binding the analytics service cannot satisfy.
 */

export const WIDGET_DATASET_UNKNOWN = 'widget-dataset-unknown';
export const WIDGET_DIMENSION_UNKNOWN = 'widget-dimension-unknown';
export const WIDGET_MEASURE_UNKNOWN = 'widget-measure-unknown';
export const CHART_FIELD_UNKNOWN = 'chart-field-unknown';
export const CHART_CONFIG_MISSING = 'chart-config-missing';
/**
 * [#15462] A chart-family widget selects no measures, so the pinned renderer
 * draws the "Pick measures (values)" placeholder instead of a chart.
 */
export const CHART_MEASURES_MISSING = 'chart-measures-missing';
/**
 * [#15462] A chart-family widget selects no dimensions, so the pinned
 * renderer's `isMetric` branch draws a KPI number instead of the declared
 * chart family.
 */
export const CHART_DIMENSIONS_MISSING = 'chart-dimensions-missing';
/**
 * [#15508] A NON-chart dataset widget — a `METRIC_WIDGET_TYPES` or a
 * `TABULAR_WIDGET_TYPES` one — selects no measures, so the pinned renderer
 * draws the same "Pick measures (values)" placeholder in place of the KPI
 * number or the table. The chart-family spelling of the same shape keeps its
 * own id ({@link CHART_MEASURES_MISSING}); see "The two empty-selection
 * shapes" in the module docblock for why the population is split across two
 * ids rather than carried by one.
 */
export const WIDGET_MEASURES_MISSING = 'widget-measures-missing';
export const TABLE_COUNT_ONLY = 'table-count-only';
export const MEASURE_AGGREGATE_INCOHERENT = 'measure-aggregate-incoherent';
export const WIDGET_LEGACY_ANALYTICS_SHAPE = 'widget-legacy-analytics-shape';
export const WIDGET_LEGACY_ANALYTICS_UNRENDERABLE = 'widget-legacy-analytics-unrenderable';
/**
 * [#35143] A dashboard that declares no widget: it publishes and opens on its
 * header over an empty canvas (`DashboardRenderer.tsx` in objectui draws no
 * empty state for it). A `warning` at every door: the shape breaks no request,
 * and the platform's own create steps write it and fill it afterwards (the
 * spec's dashboard create seed, Studio's `newItemBody` in
 * `designModeMenuCreate.ts` and the `dashboard` resource's `createDefaults` in
 * `anchors.ts`, and `os generate dashboard`), so a tree still being built
 * meets it as a step, not a defect.
 */
export const DASHBOARD_WITHOUT_WIDGETS = 'dashboard-without-widgets';
export const DASHBOARD_FILTER_FIELD_UNKNOWN = 'dashboard-filter-field-unknown';
/** [#44429] The effective field resolves, but is computed on read (`formula`), so no query can filter by it. */
export const DASHBOARD_FILTER_FIELD_VIRTUAL = 'dashboard-filter-field-virtual';
export const DASHBOARD_FILTER_FIELD_UNPROVISIONED = 'dashboard-filter-field-unprovisioned';
/**
 * [#14275] A dashboard filter's effective field resolves, but its relationship
 * prefix is not declared in the bound dataset's `include`.
 */
export const DASHBOARD_FILTER_FIELD_NOT_INCLUDED = 'dashboard-filter-field-not-included';
/**
 * [#27445] A widget `filterBindings` key that names no filter the dashboard
 * declares (`dateRange` counts when the dashboard declares `dateRange` or a
 * `globalFilters` entry named `dateRange`).
 */
export const DASHBOARD_FILTER_BINDING_UNKNOWN = 'dashboard-filter-binding-unknown';
/** [#14148] A key of the widget's OWN `filter` that resolves to no column. */
export const WIDGET_FILTER_FIELD_UNKNOWN = 'widget-filter-field-unknown';
/** [#44429] A widget filter key that resolves to a field computed on read (`formula`). */
export const WIDGET_FILTER_FIELD_VIRTUAL = 'widget-filter-field-virtual';
/** [#14148] A widget filter key whose relationship prefix is not in `include`. */
export const WIDGET_FILTER_FIELD_NOT_INCLUDED = 'widget-filter-field-not-included';
/** [#14148] `options.sortBy` names nothing this widget selects. */
export const WIDGET_SORTBY_UNSELECTED = 'widget-sortby-unselected';
/** [#34308] A compare widget's date window lands on a key its dataset does not declare. */
export { DASHBOARD_COMPARE_DATE_KEY_UNDECLARED };

/**
 * Pre-ADR-0021 inline-analytics keys. The single-form cutover replaced them
 * with the semantic-layer shape (`dataset` + `dimensions` + `values`); the
 * dashboard renderer routes dataset-bound widgets through `DatasetWidget` and
 * never reads these, so authoring one today is a silent no-op. Warned (not
 * errored) because they still parse and a legacy object-bound widget keeps
 * rendering — the author is just being steered to the governed shape.
 * (liveness audit #1878 / #1894).
 *
 * Interplay with `DashboardWidgetSchema.strict()` (framework#3251, protocol 16):
 * on the schema-parsed CLI paths (`compile`, `validate`) strict rejects these
 * keys as a hard parse error *before* binding validation runs, so these rules
 * are effectively preempted there. They remain the friendly, suppressible
 * bridge on the raw-config paths (`lint`, `doctor`) that hand
 * `validateWidgetBindings` un-parsed config — keeping the actionable
 * "steer to the dataset shape" message rather than a bare unknown-key error.
 */
const LEGACY_ANALYTICS_KEYS = [
  'categoryField', 'valueField', 'xAxisField', 'yAxisFields',
  'aggregate', 'aggregation', 'rowField', 'columnField',
] as const;

export type WidgetBindingSeverity = 'error' | 'warning';

export interface WidgetBindingFinding {
  /** `error` = unresolvable binding (broken page); `warning` = advisory. */
  severity: WidgetBindingSeverity;
  /** Diagnostic rule id (registry entry), e.g. `widget-measure-unknown`. */
  rule: string;
  /** Human-readable location, e.g. `dashboard "x" › widget "y"`. */
  where: string;
  /** Config path, e.g. `dashboards[0].widgets[3]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix (or deliberately suppress) it. */
  hint: string;
  /**
   * The names this finding's user-facing sentence interpolates, set by the
   * advisory push sites whose rule has a sentence in
   * `validate-widget-bindings.user-text.ts` (`AuthoringFinding.userTextParams`).
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

function asStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

/**
 * Chart families whose rendered SHAPE depends on `chartConfig` — today exactly
 * one, `combo`, whose per-series mark is authored as `chartConfig.series[].type`
 * and has no other channel.
 *
 * ⛔ This is NOT "the families that need a measure mapping". No family needs one:
 * `DatasetWidget` derives the axis key and one series per measure from the
 * widget's `dimensions` / `values`, and refuses an authored `ChartAxis.field` /
 * `ChartSeries.name` outright — the rule docblock's "What the renderer actually
 * derives" carries the pinned test names that establish it (#14436). The
 * previous spelling of this set was the taxonomy minus a hand-written exemption
 * list, which reported every bar, line and pie that never wrote a `chartConfig`
 * — including this platform's own `system_overview` tiles.
 *
 * Membership is checked against `ChartTypeSchema` in this rule's tests rather
 * than derived from it: a family belongs here because of what its RENDERER does
 * with `chartConfig`, which a taxonomy cannot know. objectui#2945's lesson —
 * that a hand-written list cannot notice the taxonomy growing — survives as
 * that check: a member that stops being a declared chart type reds.
 */
export const MARK_MIXING_CHART_TYPES = new Set<string>(['combo']);

/**
 * [#15462] Widget types the PINNED renderer draws as a single value rather than
 * as a chart. MUST track objectui `DatasetWidget.tsx`'s own `METRIC_TYPES`
 * (`:343` at `.objectui-sha`), the left half of
 * `isMetric = METRIC_TYPES.has(widgetType) || dimensions.length === 0` (`:423`)
 * — the same "mirror the runtime this check shadows" relationship
 * `DATE_RANGE_DEFAULT_FIELD` carries one position up in this file.
 */
export const METRIC_WIDGET_TYPES = new Set<string>([
  'metric', 'kpi', 'gauge', 'solid-gauge', 'bullet',
]);

/**
 * [#15462] Widget types the pinned renderer draws as a table — `isTable`
 * (`DatasetWidget.tsx:424`), which reads `widgetType === 'table' || widgetType
 * === 'pivot'`. Their dimensionless shape is `table-count-only`'s subject, not
 * a chart-family one.
 */
export const TABULAR_WIDGET_TYPES = new Set<string>(['table', 'pivot']);

/**
 * [#15462] The chart family, derived rather than hand-listed: every declared
 * `ChartTypeSchema` option the pinned renderer routes to its CHART branch —
 * i.e. the taxonomy minus the two sets above, which are the renderer's own
 * (`isMetric ? KPI : isTable ? table : chart`, `DatasetWidget.tsx:702`).
 *
 * The direction matters. #14436 retired a `CHART_TYPES` that was "the taxonomy
 * minus a hand-written exemption list" because its PREDICATE was wrong (no
 * family carries its binding in `chartConfig`), not because deriving a
 * population from the taxonomy is. Here the exemptions are not invented: each
 * one is a set the renderer itself branches on, and a chart type that appears
 * in neither is one the renderer really does draw as a chart — including a
 * family added to the taxonomy after this line was written, which is the case a
 * hand list gets wrong (objectui#2945). Membership of both exception sets is
 * held to `ChartTypeSchema` by this rule's tests.
 */
export const CHART_FAMILY_WIDGET_TYPES: ReadonlySet<string> = new Set(
  (ChartTypeSchema.options as readonly string[]).filter(
    (t) => !METRIC_WIDGET_TYPES.has(t) && !TABULAR_WIDGET_TYPES.has(t),
  ),
);

/** [#15462] Does the pinned renderer draw this widget `type` as a chart? */
export function isChartFamilyWidgetType(type: unknown): boolean {
  return typeof type === 'string' && CHART_FAMILY_WIDGET_TYPES.has(type);
}

/**
 * [#15508] The other side of the same taxonomy split: every declared
 * `ChartTypeSchema` option the pinned renderer does NOT route to its chart
 * branch — i.e. `METRIC_WIDGET_TYPES` ∪ `TABULAR_WIDGET_TYPES`, derived by
 * subtraction rather than re-listed, so the three sets stay a partition of the
 * taxonomy by construction and a family added to either exception set (or to
 * the taxonomy itself) lands on exactly one side without a second edit here.
 *
 * The population that matters for `widget-measures-missing`: the pin's
 * `values.length === 0` return (`DatasetWidget.tsx:683`) is type-independent,
 * so these families degrade to the same placeholder as a chart does. A widget
 * `type` in NEITHER set is not a declared widget type at all, and stays
 * unjudged by both ids — the same silence the taxonomy check already gave it.
 */
export const NON_CHART_DATASET_WIDGET_TYPES: ReadonlySet<string> = new Set(
  (ChartTypeSchema.options as readonly string[]).filter(
    (t) => !CHART_FAMILY_WIDGET_TYPES.has(t),
  ),
);

/**
 * [#15508] Does the pinned renderer draw this DECLARED widget `type` as a
 * single value or a table rather than as a chart?
 */
export function isNonChartDatasetWidgetType(type: unknown): boolean {
  return typeof type === 'string' && NON_CHART_DATASET_WIDGET_TYPES.has(type);
}

function list(names: Iterable<string>): string {
  const arr = [...names];
  return arr.length > 0 ? arr.join(', ') : '(none)';
}

/**
 * [#22161] The bounded form of {@link list} for a one-line `fix:`: at most the
 * first three declared names, so a dataset with forty measures cannot stretch
 * the remedy past one line. An empty selection has no "Did you mean" to point
 * at, so the names stay, bounded, rather than dropped.
 */
function declaredFew(names: Iterable<string>, noun: string): string {
  const arr = [...names];
  if (arr.length === 0) return `it declares no ${noun} yet`;
  return `declared: ${arr.length > 3 ? `${arr.slice(0, 3).join(', ')}, …` : arr.join(', ')}`;
}

// ── dashboard-filter field-existence (#3365) ─────────────────────────────────

/** Reserved filter name for the dashboard's built-in date range (#2501). */
const DATE_RANGE_FILTER_NAME = 'dateRange';
/**
 * Default field of the built-in date range when `dateRange.field` is omitted.
 * MUST track objectui `dashboard-filters.ts` `DATE_RANGE_DEFAULT_FIELD` — the
 * runtime this check shadows. `created_at` is a registry-injected system field,
 * resolved PER OBJECT through `injectedColumnsFor` (#14275), so a bare
 * `dateRange` never false-positives on an object that gets the audit family —
 * and IS reported on one that opts out of it (`systemFields: { audit: false }`),
 * where the broadcast filter really does address a column that is not there.
 */
const DATE_RANGE_DEFAULT_FIELD = 'created_at';

interface DashFilterDef {
  /** Stable filter name — the key widgets bind against in `filterBindings`. */
  name: string;
  /** Default target field when a widget declares no explicit binding. */
  field: string;
  /** Legacy widget-id allow-list; gates the DEFAULT binding only. */
  targetWidgets?: string[];
  /** The filter's user-sentence name: its plain-string `label`, else {@link name} ({@link userTextName}). */
  shown: string;
  /**
   * The filter compares its field against a date window: the built-in
   * `dateRange`, or a `globalFilters` entry of `type: 'date'`. Both lower to
   * `{ $gte, $lte }` over ISO dates at the runtime (objectui
   * `buildFilterCondition`), so the field must hold a date
   * ({@link isDateFilterFieldType}).
   */
  date: boolean;
  /**
   * The `globalFilters` entry's declared `type`, when it declares one; absent
   * on the built-in `dateRange`. A `number` or `text` filter's field is judged
   * by `judgeFilterFieldType` (`validate-widget-bindings.filter-field-type.ts`).
   */
  type?: string;
}

/**
 * The field types a date filter can be bound to: a calendar day or an instant
 * (ADR-0053), read from the spec's own value classes rather than a local list.
 * Any other declared type is compared against ISO dates as whatever it holds:
 * a select, number or relationship column matches no row (the widget answers
 * zero with no error), and a `text` column matches by text order, right only
 * while every value is fixed-width ISO date text. `time` is a wall-clock
 * value, not a date, so it is not one of them.
 */
function isDateFilterFieldType(type: string): boolean {
  return CALENDAR_DATE_TYPES.has(type) || INSTANT_TYPES.has(type);
}

/**
 * The name a USER sentence shows for a dashboard, widget, filter, dataset or
 * object (`validate-widget-bindings.user-text.ts`): `label` (a widget's
 * `title`) when it is a non-blank plain string, else `fallback`, the API name.
 * An inline locale map is not a plain string, so it falls back too. Only
 * `userTextParams` read it; `where`, `message` and `hint` keep the API names
 * (ruling of record on analysis 7397883558, option B).
 */
function userTextName(label: unknown, fallback: string): string {
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/**
 * Normalize a dashboard's declared filters into `{ name, field, targetWidgets }`
 * defs — the built-in `dateRange` (reserved name) first, then every
 * `globalFilters[]` entry named by its `name` (defaulting to `field`). Later
 * duplicates win. Mirrors objectui `resolveDashboardFilterDefs`.
 */
function dashboardFilterDefs(dash: AnyRec): DashFilterDef[] {
  const byName = new Map<string, DashFilterDef>();

  const dateRange = dash.dateRange;
  if (dateRange && typeof dateRange === 'object') {
    const declared = (dateRange as AnyRec).field;
    const field = typeof declared === 'string' && declared ? declared : DATE_RANGE_DEFAULT_FIELD;
    byName.set(DATE_RANGE_FILTER_NAME, { name: DATE_RANGE_FILTER_NAME, field, shown: DATE_RANGE_FILTER_NAME, date: true });
  }

  for (const f of recordsOf(dash.globalFilters)) {
    if (typeof f.field !== 'string' || !f.field) continue;
    const name = typeof f.name === 'string' && f.name ? f.name : f.field;
    const targetWidgets = Array.isArray(f.targetWidgets)
      ? f.targetWidgets.filter((w): w is string => typeof w === 'string')
      : undefined;
    byName.set(name, {
      name,
      field: f.field,
      targetWidgets,
      shown: userTextName(f.label, name),
      date: f.type === 'date',
      ...(typeof f.type === 'string' ? { type: f.type } : {}),
    });
  }

  return [...byName.values()];
}

/**
 * Resolve which field of `widget` a filter binds to, or `undefined` when the
 * widget is not bound (opted out / not targeted). Precedence mirrors objectui
 * `resolveBoundField`: explicit `filterBindings` entry (string re-targets,
 * `false` opts out — both win) → legacy `targetWidgets` allow-list → the
 * filter's own default `field`. `explicit` distinguishes an author-chosen field
 * (a typo they must fix) from the inherited default (which they may opt out of).
 */
function effectiveFilterField(
  widget: AnyRec,
  def: DashFilterDef,
): { field: string; explicit: boolean } | undefined {
  const bindings = widget.filterBindings;
  const binding = bindings && typeof bindings === 'object'
    ? (bindings as AnyRec)[def.name]
    : undefined;
  if (binding === false) return undefined;
  if (typeof binding === 'string' && binding) return { field: binding, explicit: true };
  if (def.targetWidgets && def.targetWidgets.length > 0) {
    const id = typeof widget.id === 'string' ? widget.id : undefined;
    if (!id || !def.targetWidgets.includes(id)) return undefined;
  }
  return { field: def.field, explicit: false };
}

/**
 * [#34308] The dashboard date range `widget` is bound to, as the compare
 * window judgement reads it: the effective field and where it was written.
 * Only the built-in `dateRange` counts; a `globalFilters` entry that takes
 * the name is not the date range (`dashboardFilterDefs`, later wins).
 */
function compareDateRange(
  dash: AnyRec,
  dashIndex: number,
  widget: AnyRec,
  widgetPath: string,
  defs: readonly DashFilterDef[],
): { field: string; path: string } | undefined {
  if (!dash.dateRange || typeof dash.dateRange !== 'object') return undefined;
  const def = defs.find((d) => d.name === DATE_RANGE_FILTER_NAME);
  const claimed = recordsOf(dash.globalFilters).some((f) =>
    (typeof f.name === 'string' && f.name ? f.name : f.field) === DATE_RANGE_FILTER_NAME);
  if (!def || claimed) return undefined;
  const eff = effectiveFilterField(widget, def);
  if (!eff) return undefined;
  const authored = typeof (dash.dateRange as AnyRec).field === 'string';
  const path = eff.explicit
    ? `${widgetPath}.filterBindings.${DATE_RANGE_FILTER_NAME}`
    : `dashboards[${dashIndex}].dateRange${authored ? '.field' : ''}`;
  return { field: eff.field, path };
}

/**
 * [#29900] The datasets a presentation's `dataset` binding resolves against:
 * `stack.datasets`, then the datasets of the `packages[]` bodies this stack's
 * package may reach, as resolution context. One index for every presentation
 * that binds a dataset by name (a dashboard widget, a report and its joined
 * blocks), so the two cannot disagree about which dataset a name reaches.
 * {@link indexArtifactDatasetResolution} carries the rule.
 */
export function indexResolvableDatasets(stack: AnyRec): Map<string, AnyRec> {
  return indexArtifactDatasetResolution(stack).resolvable;
}

/**
 * [#32929, ADR-0150 D3] Why a name the artifact declares does not resolve for
 * the judged package: every holder is outside its declared dependency closure
 * (`outside-closure`), or two or more holders are inside it
 * (`ambiguous-in-closure`). The runtime's two refusals of a package reader's
 * bare dataset name, `409 RESOURCE_CONFLICT` at the dataset doors.
 */
export interface DatasetResolutionRefusal {
  reason: 'outside-closure' | 'ambiguous-in-closure';
  /** The artifact packages holding the name, in `packages[]` order. */
  holders: string[];
}

/**
 * [#48246] Why the reader of a WRITTEN item is refused a dataset the item
 * newly binds, as the deployment's own resolution answers it. Stated by the
 * runtime publish gate (`AuthoringRuleContext.datasetReadRefusals`), whose
 * snapshot carries every live dataset and no `packages[]`.
 */
export interface DatasetReadRefusal extends DatasetResolutionRefusal {
  /** The package the item is served under, which its readers resolve the name from. */
  reader: string;
  /** The holders whose own declared closure reaches {@link reader}: declaring one back is a cycle. */
  dependents: readonly string[];
  /** The customization package the written item is stored in, when it overrides an item of {@link reader}. */
  overrideIn?: string;
}

/**
 * [#32929, ADR-0150 D3] Which datasets a stack's presentations resolve, and
 * which names the artifact declares that the judged package's readers are
 * refused.
 */
export interface ArtifactDatasetResolution {
  /** Name → dataset, for every name this stack's presentations resolve. */
  resolvable: Map<string, AnyRec>;
  /**
   * Name → why it is refused, for a name the artifact's packages declare that
   * does not resolve for the judged package. Empty outside the per-package pass.
   */
  refused: Map<string, DatasetResolutionRefusal & Partial<DatasetReadRefusal>>;
  /** The judged package (the per-package pass), or `undefined` for any other stack. */
  callerPackageId?: string;
  /** Does `holder`'s own declared closure reach the judged package, so declaring `holder` back is a cycle? */
  dependsOnCaller(holder: string): boolean;
  /**
   * [#32967 S1] The judged package's declared dependencies this artifact does
   * not carry, in declaration order. Any one of them may hold a name the
   * artifact holds only outside the closure, and the installed read then
   * resolves there, so an `outside-closure` name is reported, not refused,
   * while this is non-empty (the reading `picklist-references.ts` takes).
   * Empty outside the per-package pass.
   */
  outsideDependencies: string[];
}

/**
 * [#25514, #32929] The resolution {@link indexResolvableDatasets} answers.
 *
 * `stack.datasets` resolves first: on the per-package pass that body IS this
 * package, and the stack's own declaration wins a name it shares with a body
 * (ADR-0150 D3 step 1). The datasets the `packages[]` bodies declare then join
 * as RESOLUTION CONTEXT, the way `validate-object-references.ts` widens rung ①
 * with the artifact's objects. ⛔ It changes what a binding can RESOLVE, never
 * what is JUDGED: the dataset-level checks of `validateWidgetBindings` still
 * walk `stack.datasets` alone, and a name no package declares still resolves
 * nowhere.
 *
 * [#32929] Which bodies join is the runtime's rule (ADR-0150 D3 (c), ruling
 * N1 6729820123; the maintainer's ruling on #32929, option two, 6840360115): a
 * package's reader resolves a bare dataset name in its own package, then to the
 * ONE holder in its DECLARED dependency closure (ADR-0141) plus `sys` —
 * `packageResolutionClosure`, the walk the dataset doors resolve
 * `?callerPackage=` by, read over the artifact's bodies as
 * `picklist-references.ts` reads them. The release artifact is the
 * co-ownership boundary, not a resolution scope. So on the per-package pass
 * (`stack.manifest` IS one of the bodies, as `packageBodyAsStack` hands it) a name held only outside that
 * closure, or by two packages inside it, is {@link ArtifactDatasetResolution.refused}
 * and resolves to nothing, where #25514 accepted every body and the installed
 * dashboard answered `409 RESOURCE_CONFLICT`.
 *
 * Any other stack reads every body, first declaration winning, as before:
 * the union run, whose folded collections carry no package provenance even
 * when its manifest's id names a body (a `manifest: 'preserve'` composition
 * keeps the last input's manifest beside that input's assembled body, a
 * different object), and a stack without `packages[]`. The per-package pass
 * is the one that knows the reader's package.
 *
 * [#32967 S1] A name held only outside the closure is refused only when the
 * judged package declares no dependency the artifact does not carry. When it
 * declares one, that package may hold the name once installed, and the read
 * resolves there: {@link ArtifactDatasetResolution.outsideDependencies} names
 * them, and the binding is reported, never refused. Two holders inside the
 * closure stay refused whatever is installed: an outside package can add a
 * holder, never remove one.
 *
 * [#48246] On a running system the host answers instead: `readRefusals` names
 * the datasets the written item's reader is refused, and each is `refused`
 * here though the snapshot carries it.
 */
export function indexArtifactDatasetResolution(
  stack: AnyRec,
  readRefusals?: ReadonlyMap<string, DatasetReadRefusal>,
): ArtifactDatasetResolution {
  if (readRefusals !== undefined && readRefusals.size > 0) {
    const live = indexArtifactDatasetResolution(stack);
    for (const [name, refusal] of readRefusals) {
      live.resolvable.delete(name);
      live.refused.set(name, refusal);
    }
    return live;
  }
  const resolvable = new Map<string, AnyRec>();
  const refused = new Map<string, DatasetResolutionRefusal>();
  for (const ds of recordsOf(stack.datasets)) {
    if (typeof ds.name === 'string') resolvable.set(ds.name, ds);
  }
  const bodies: Array<{ id: string | undefined; body: AnyRec }> = [];
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    const id = (body as AnyRec).id;
    bodies.push({ id: typeof id === 'string' && id !== '' ? id : undefined, body: body as AnyRec });
  }
  // [#32967 M2] The per-package pass hands the body ITSELF as `manifest`
  // (`packageBodyAsStack`). An id match is not enough: the union run of a
  // `composeStacks(…, { manifest: 'preserve' })` artifact carries the last
  // input's manifest, whose id names a body, and its folded dashboards belong
  // to every package, not to that one.
  const own = bodies.find((b) => b.body === stack.manifest);
  const callerPackageId = own?.id;
  const byId = new Map<string, { manifest: AnyRec }>();
  for (const b of bodies) if (b.id !== undefined && !byId.has(b.id)) byId.set(b.id, { manifest: b.body });
  const registry: PackageClosureRegistry = {
    getPackage: (id) => byId.get(id),
    getAllPackages: () => [...byId.values()],
  };
  const dependsOnCaller = (holder: string): boolean =>
    callerPackageId !== undefined && packageResolutionClosure(registry, holder).has(callerPackageId);

  if (callerPackageId === undefined) {
    for (const { body } of bodies) {
      for (const ds of recordsOf(body.datasets)) {
        if (typeof ds.name === 'string' && !resolvable.has(ds.name)) resolvable.set(ds.name, ds);
      }
    }
    return { resolvable, refused, dependsOnCaller, outsideDependencies: [] };
  }
  const declared = own?.body.dependencies;
  const outsideDependencies = declared && typeof declared === 'object' && !Array.isArray(declared)
    ? Object.keys(declared).filter((id) => id !== callerPackageId && !byId.has(id))
    : [];

  // Every other package's holdings, by name: who holds it inside the
  // caller's reach, who outside. The caller's own body is `stack.datasets`.
  const reach = packageResolutionClosure(registry, callerPackageId);
  const holdings = new Map<string, { inside: Array<{ id: string; ds: AnyRec }>; outside: string[] }>();
  for (const { id, body } of bodies) {
    if (id === undefined || id === callerPackageId || byId.get(id)?.manifest !== body) continue;
    for (const ds of recordsOf(body.datasets)) {
      if (typeof ds.name !== 'string' || resolvable.has(ds.name)) continue;
      const held = holdings.get(ds.name) ?? { inside: [], outside: [] };
      if (reach.has(id)) {
        if (!held.inside.some((h) => h.id === id)) held.inside.push({ id, ds });
      } else if (!held.outside.includes(id)) {
        held.outside.push(id);
      }
      holdings.set(ds.name, held);
    }
  }
  for (const [name, { inside, outside }] of holdings) {
    // ⛔ Never a pick among two: the runtime refuses the name naming both.
    if (inside.length === 1) resolvable.set(name, inside[0].ds);
    else if (inside.length > 1) refused.set(name, { reason: 'ambiguous-in-closure', holders: inside.map((h) => h.id) });
    else refused.set(name, { reason: 'outside-closure', holders: outside });
  }
  return { resolvable, refused, callerPackageId, dependsOnCaller, outsideDependencies };
}

/**
 * [#32929] The finding's two sentences for a binding the runtime refuses for
 * the judged package ({@link DatasetResolutionRefusal}). Unlike the runtime's
 * sentence, which cannot see the holders' manifests, the artifact here says
 * which fix is open: a holder that already depends on the judged package
 * cannot be declared back (the kernel refuses the cycle at boot), so the fix
 * for it is a move; and with two or more candidates, declaring every one
 * would only turn the refusal into an ambiguity.
 */
export function datasetRefusalWording(
  resolution: ArtifactDatasetResolution,
  dsName: string,
  reader: string,
): { message: string; hint: string } {
  const refusal = resolution.refused.get(dsName);
  const holders = refusal?.holders ?? [];
  const caller = refusal?.reader ?? resolution.callerPackageId ?? 'this package';
  const named = holders.map((id) => `"${id}"`).join(', ');
  const moveIn = `move the dataset into "${caller}"`;
  if (refusal?.reason === 'ambiguous-in-closure') {
    return {
      message:
        `dataset "${dsName}" is held by ${holders.length} packages in the declared dependency closure of package ` +
        `"${caller}" (${named}), so the installed ${reader}'s read of it is refused 409: nothing picks one (ADR-0150 D3).`,
      hint: `Make "${dsName}" mean one dataset for "${caller}": ${moveIn}, or depend on only one of the packages that hold it.`,
    };
  }
  const message =
    `dataset "${dsName}" is held by ${holders.length === 1 ? 'package' : 'packages'} ${named}, outside the declared ` +
    `dependency closure of package "${caller}", so the installed ${reader}'s read of it is refused 409 (ADR-0150 D3).`;
  if (refusal?.overrideIn !== undefined) {
    return {
      message,
      hint:
        `This ${reader} overrides one of package "${caller}" and is read as that package's. Bind a dataset "${caller}" ` +
        `can reach, or make a new ${reader} in "${refusal.overrideIn}" for "${dsName}".`,
    };
  }
  const dependsOnCaller = (id: string): boolean => refusal?.dependents?.includes(id) ?? resolution.dependsOnCaller(id);
  const declarable = holders.filter((id) => !dependsOnCaller(id));
  if (declarable.length === 0) {
    return {
      message,
      hint:
        `${holders.length === 1 ? `Package ${named} already depends` : `Packages ${named} already depend`} on ` +
        `"${caller}", so declaring ${holders.length === 1 ? 'it' : 'one'} back would be a dependency cycle: move this ` +
        `${reader} into ${holders.length === 1 ? 'that package' : 'the package whose dataset it means'}, or ${moveIn}.`,
    };
  }
  return {
    message,
    hint:
      (declarable.length === 1
        ? `Declare the dependency: add "${declarable[0]}" to the \`dependencies\` of package "${caller}" (ADR-0141)`
        : `Declare a dependency on the one package whose dataset this ${reader} means (` +
          `${declarable.map((id) => `"${id}"`).join(', ')}); depending on more than one leaves the name ambiguous (ADR-0141)`) +
      `, or ${moveIn}.`,
  };
}

/**
 * [#32967 S1] The report for an `outside-closure` name when the judged
 * package declares dependencies this artifact does not carry
 * ({@link ArtifactDatasetResolution.outsideDependencies}): one of them may
 * hold the name, so nothing here says what the installed read answers. The
 * hint is the refusal's own fix, conditional on none of them holding it.
 */
export function datasetUnverifiedWording(
  resolution: ArtifactDatasetResolution,
  dsName: string,
  reader: string,
): { message: string; hint: string } {
  const refusal = resolution.refused.get(dsName);
  const holders = refusal?.holders ?? [];
  const caller = resolution.callerPackageId ?? 'this package';
  const outside = resolution.outsideDependencies.map((id) => `"${id}"`).join(', ');
  const one = resolution.outsideDependencies.length === 1;
  const fix = datasetRefusalWording(resolution, dsName, reader).hint;
  return {
    message:
      `dataset "${dsName}" is held in this artifact only by ${holders.length === 1 ? 'package' : 'packages'} ` +
      `${holders.map((id) => `"${id}"`).join(', ')}, outside the declared dependency closure of package "${caller}" — ` +
      `not judged: it may come from ${outside}, ${one ? 'a dependency' : 'dependencies'} this artifact does not carry.`,
    hint: `If ${one ? 'that package holds' : 'one of those packages holds'} "${dsName}", nothing is wrong. Otherwise: ${fix}`,
  };
}

/** One filter key of a dataset-bound filter that the dataset query cannot satisfy. */
export type DatasetFilterKeyVerdict =
  /** The key resolves to no column on the dataset's object graph and names no dimension. */
  | { kind: 'unknown'; field: string; path: string; object: string; message: string }
  /**
   * [#30006] The bare key names no column but a MEASURE of the dataset. Not a
   * filterable member: the dataset door would compile it to a row-level
   * predicate on the measure's column, or to no column at all.
   */
  | {
    kind: 'measure';
    field: string;
    path: string;
    object: string;
    /** The column the measure aggregates, when it reads exactly one. */
    column?: string;
    message: string;
  }
  /** [#44429] The key resolves to a field computed on read (`formula`), which has no column to filter on. */
  | {
    kind: 'virtual';
    field: string;
    path: string;
    /** The resolved leaf, for {@link virtualFilterKeyAccount}. */
    resolved: VirtualFieldPath;
    /** {@link dimensionNamesakePath}'s answer for the key. */
    namesake?: string;
  }
  /** The key resolves, but its relationship prefix is not in the dataset's `include`. */
  | {
    kind: 'not-included';
    field: string;
    path: string;
    object: string;
    prefix: string;
    included: ReadonlySet<string>;
  };

/**
 * [#14148, #29900] Judge every field KEY of a filter that is ANDed into a
 * dataset's query as `runtimeFilter` — a dashboard widget's own `filter`, and a
 * report's (or a joined block's) `runtimeFilter` — against that dataset's object
 * graph. The clauses are the dataset rule's, one level down: existence
 * (`unknown`), then storage (`virtual`, a field computed on read, #44429), then
 * joinability (`not-included`, an undeclared relationship prefix the compiler's
 * `assertDeclared` never sees).
 *
 * [#30006] One accept set for both callers' bare keys, so the two positions
 * cannot drift: a field of the object (authored or registry-injected) first —
 * the dataset door binds a key that names a field to that field even where a
 * member shares its name (`dataset-filter-field-binding.ts`) — then a
 * DIMENSION of the dataset, which the door binds through that dimension's
 * field. A bare key naming a MEASURE is answered with its own verdict
 * (`measure`), never accepted: the door reads it as the measure's `sql`, so a
 * `sum` measure filters each row on the raw column (`{ amount_sum: { $gt: 100 } }`
 * compiles to `amount > 100`, not to a filter on the total), a `count` of rows
 * compiles to no column at all, and a derived or duration measure is refused
 * with `400 INVALID_FIELD`.
 *
 * Holds no rule id, severity or wording beyond the verdict's own message: the
 * caller owns those. Returns nothing when the dataset's object cannot be judged
 * (skips 1 and 2: an object this stack does not define, or one with no readable
 * field map), and never a verdict {@link isUnjudgeable} answers (skip 3, a
 * registry-injected system column, among them).
 *
 * `typeGraph` is `graph` with every field two packages tie on left out
 * (`{ tied: 'drop' }`): the storage clause reads a field's type, and which of
 * two tied definitions is served is registration order, so a tied field is not
 * judged there. Existence and joinability hold whichever wins.
 */
export function judgeDatasetFilterKeys(
  graph: ObjectGraph,
  typeGraph: ObjectGraph,
  dataset: AnyRec,
  filter: unknown,
  path: string,
): DatasetFilterKeyVerdict[] {
  const out: DatasetFilterKeyVerdict[] = [];
  if (filter === undefined || filter === null) return out;
  const object = typeof dataset.object === 'string' ? dataset.object : undefined;
  // Skips 1 and 2, taken once for the whole filter: resolving against an
  // unknowable base binding would turn it into a finding per filter key.
  if (!object || !graph.get(object)) return out;
  const included = joinablePrefixes(dataset.include);
  const dimensions = new Set<string>();
  for (const d of recordsOf(dataset.dimensions)) {
    if (typeof d.name === 'string') dimensions.add(d.name);
  }
  const measures = new Map<string, AnyRec>();
  for (const m of recordsOf(dataset.measures)) {
    if (typeof m.name === 'string') measures.set(m.name, m);
  }
  const dsName = typeof dataset.name === 'string' ? dataset.name : '(unnamed)';
  walkFilterFieldKeys(filter, path, ({ field, path: at }) => {
    const verdict = resolveFieldPath(graph, object, field);
    if (isUnjudgeable(verdict) || !verdict) return;

    const account = describeFieldPathVerdict(verdict, field, 'filter key');
    if (account) {
      // A bare key the object lacks may still name a member of the dataset.
      const bare = !field.includes('.');
      if (bare && dimensions.has(field)) return; // the door binds the dimension's field
      const measure = bare ? measures.get(field) : undefined;
      if (measure) {
        const column = measureColumn(measure);
        out.push({
          kind: 'measure',
          field,
          path: at,
          object,
          ...(column ? { column } : {}),
          // [#22161] One line of at most 200 characters; why a measure is no
          // filter key is the `os explain` entry's.
          message:
            `filter key "${field}" names a measure of dataset "${dsName}": a filter compares each row ` +
            `before aggregation, ` +
            (column ? `so it would compare "${column}", never the total` : `and this measure reads no single column`),
        });
        return;
      }
      out.push({ kind: 'unknown', field, path: at, object, message: account.message });
      return;
    }

    // [#44429] The key RESOLVES to a field with no column. Before the `include`
    // clause: declaring the prefix would not make such a field filterable.
    const typed = resolveFieldPath(typeGraph, object, field);
    if (resolvesToVirtualField(typed)) {
      out.push({
        kind: 'virtual',
        field,
        path: at,
        resolved: typed,
        namesake: dimensionNamesakePath(typeGraph, dataset, field),
      });
      return;
    }

    // Third clause: ADR-0021 joins ONLY declared paths, and
    // the compiler's `assertDeclared` never sees a `runtimeFilter` — so an
    // undeclared prefix is a real defect with no runtime door in front of it.
    const cut = field.lastIndexOf('.');
    if (cut < 0) return; // a base column needs no join
    const prefix = field.slice(0, cut);
    if (included.has(prefix)) return;
    out.push({ kind: 'not-included', field, path: at, object, prefix, included });
  });
  return out;
}

/**
 * [#44429] The field path of the dataset dimension named exactly as filter key
 * `key` is, when that path is another, stored field. The dataset door reads a
 * bare key as the object's field first, so a formula `expires_on` beside a
 * dimension `expires_on` over `batch.expires_on` is refused, and the path is
 * what the author meant. The server's refusal offers the same path (#44367).
 * Asks a type, so it takes the graph without tied fields.
 */
export function dimensionNamesakePath(typeGraph: ObjectGraph, dataset: AnyRec, key: string): string | undefined {
  if (typeof dataset.object !== 'string') return undefined;
  const path = recordsOf(dataset.dimensions).find((d) => d.name === key)?.field;
  if (typeof path !== 'string' || path === key) return undefined;
  const verdict = resolveFieldPath(typeGraph, dataset.object, path);
  return verdict?.kind === 'ok' && !resolvesToVirtualField(verdict) ? path : undefined;
}

/**
 * [#30006] The one-line fix for a filter key that names a measure, shared by
 * `widget-filter-field-unknown` and `report-filter-field-unknown` so the two
 * say the same thing about the same key.
 */
export function measureFilterKeyFix(verdict: Extract<DatasetFilterKeyVerdict, { kind: 'measure' }>): string {
  return verdict.column
    ? `To keep only the rows whose "${verdict.column}" matches, key the filter by the field "${verdict.column}"; ` +
        `a filter on the aggregated value is not supported.`
    : `Filter on a field of "${verdict.object}" or a dimension of the dataset; ` +
        `a filter on the aggregated value is not supported.`;
}

/**
 * [#30006] The one column a dataset measure aggregates — its `field` — or
 * `undefined` for a measure that reads none or two: a `count` of rows, a
 * `derived` combination of other measures, a `duration` between two columns.
 */
function measureColumn(measure: AnyRec): string | undefined {
  if (measure.derived || measure.duration) return undefined;
  return typeof measure.field === 'string' && measure.field !== '' ? measure.field : undefined;
}

/**
 * Validate every dashboard widget's dataset binding. Returns the list of
 * findings (empty = clean). Caller decides how to surface them: `error`
 * findings describe bindings the analytics service cannot satisfy and
 * should fail validate/build; `warning` findings are advisory and must
 * never fail the build on their own.
 */
export function validateWidgetBindings(
  stack: AnyRec,
  options: { datasetReadRefusals?: ReadonlyMap<string, DatasetReadRefusal> } = {},
): WidgetBindingFinding[] {
  const findings: WidgetBindingFinding[] = [];

  const resolution = indexArtifactDatasetResolution(stack, options.datasetReadRefusals);
  const datasets = resolution.resolvable;

  // ── (0) dataset measures aggregate their field coherently ──
  // A measure that SUMs a percentage/rate field produces a meaningless total
  // (it can exceed 100%); rates must AVG. This is a dataset-level defect (it
  // does not depend on any widget), so it is checked once over every dataset
  // whose object's field types are known. Advisory — the page still renders.
  // [#30383] Read over the objects as served, every `objectExtensions` field
  // folded in, as the graph below is: the runtime aggregates the served field.
  // A field two packages tie on is left out of this TYPE map: which definition
  // wins is registration order.
  const servedStack = objectsAsServed(stack);
  const served = servedStack.objects;
  // object name → the name a user sentence shows for it (label, else API name).
  const objectShown = new Map<string, string>();
  for (const o of served) {
    if (typeof o.name === 'string' && !objectShown.has(o.name)) objectShown.set(o.name, userTextName(o.label, o.name));
  }
  const objectFieldTypes = new Map<string, Map<string, string>>();
  for (const o of objectsWithoutTiedFields(servedStack)) {
    if (typeof o.name !== 'string') continue;
    const fm = new Map<string, string>();
    for (const f of recordsOf(o.fields)) {
      if (typeof f.name === 'string' && typeof f.type === 'string') fm.set(f.name, f.type);
    }
    objectFieldTypes.set(o.name, fm);
  }
  // [#8340] object name → the injected anchors it registers with NO storage
  // behind them. Built once for the whole stack; empty for every object that is
  // not ADR-0015 `external`, so the filter check below pays one map lookup.
  const unprovisionedAnchors = indexUnprovisionedAnchors(stack);
  // [#14148] The resolution universe for a widget's OWN filter keys. Indexed
  // once for the whole stack and shared by every widget, exactly as
  // `validate-dataset-references.ts` does one level down — the same seam, so
  // the two positions cannot drift into two accounts of one object graph.
  const graph: ObjectGraph = indexObjectGraph({ objects: served });
  // [#44429] The same graph for a question about a field's TYPE: tied fields out.
  const typeGraph: ObjectGraph = indexObjectGraph({ objects: objectsWithoutTiedFields(servedStack) });
  const datasetList = recordsOf(stack.datasets);
  for (let i = 0; i < datasetList.length; i++) {
    const ds = datasetList[i];
    const fieldTypes = typeof ds.object === 'string' ? objectFieldTypes.get(ds.object) : undefined;
    if (!fieldTypes) continue; // cannot judge without the object's field types
    const dsMeasures = recordsOf(ds.measures);
    for (let k = 0; k < dsMeasures.length; k++) {
      const m = dsMeasures[k];
      const field = typeof m.field === 'string' ? m.field : undefined;
      const aggregate = typeof m.aggregate === 'string' ? m.aggregate : undefined;
      if (!field || !aggregate) continue; // count(*) and underivable measures are fine
      const ftype = fieldTypes.get(field);
      if (ftype && isIncoherentAggregate(aggregate, ftype)) {
        findings.push({
          severity: 'warning',
          rule: MEASURE_AGGREGATE_INCOHERENT,
          where: `dataset "${typeof ds.name === 'string' ? ds.name : `(dataset ${i})`}" › measure "${typeof m.name === 'string' ? m.name : `(measure ${k})`}"`,
          path: `datasets[${i}].measures[${k}]`,
          message:
            `measure "${m.name}" applies ${aggregate} to ${ftype} field "${field}" — ` +
            `summed percentages are meaningless (they can exceed 100%).`,
          hint:
            `Use aggregate "avg" for percentage/rate fields (or "count" of records). ` +
            `If a running total is genuinely intended, suppress with: ` +
            `suppressWarnings: ['${MEASURE_AGGREGATE_INCOHERENT}'] on the measure.`,
        });
      }
    }
  }

  const dashboards = recordsOf(stack.dashboards);
  for (let i = 0; i < dashboards.length; i++) {
    const dash = dashboards[i];
    const dashName = typeof dash.name === 'string' ? dash.name : `(dashboard ${i})`;
    const dashShown = userTextName(dash.label, dashName);
    const widgets = Array.isArray(dash.widgets) ? (dash.widgets as AnyRec[]) : [];
    // [#35143] No widget at all — see DASHBOARD_WITHOUT_WIDGETS. Judged on an array only: a missing or malformed `widgets` is
    // the schema's refusal, not this rule's.
    if (Array.isArray(dash.widgets) && dash.widgets.length === 0) {
      findings.push({
        severity: 'warning',
        rule: DASHBOARD_WITHOUT_WIDGETS,
        where: `dashboard "${dashName}"`,
        path: `dashboards[${i}].widgets`,
        message:
          `dashboard "${dashName}" declares no widgets, so it opens on its header over an empty canvas: there is ` +
          'nothing on it to show',
        hint:
          'Add a widget bound to a dataset (`widgets: [{ id, type, dataset, values }]`), or remove the dashboard ' +
          'and any navigation entry that opens it',
      });
    }
    // Dashboard-level filters (`dateRange` + `globalFilters`) are broadcast into
    // every widget's query (#2501) — resolved once here, checked per widget below.
    const dashFilterDefs = dashboardFilterDefs(dash);

    for (let j = 0; j < widgets.length; j++) {
      const w = widgets[j];
      const widgetId = typeof w.id === 'string' ? w.id : `(widget ${j})`;
      const widgetShown = userTextName(w.title, widgetId);
      const where = `dashboard "${dashName}" › widget "${widgetId}"`;
      const path = `dashboards[${i}].widgets[${j}]`;
      const suppressed = (rule: string): boolean =>
        Array.isArray(w.suppressWarnings) && w.suppressWarnings.includes(rule);
      // [#14148] `path` defaults to the WIDGET, and a caller may override it
      // with a position inside the widget. The two #14148 limbs do: a filter
      // key is reported at `…widgets[j].filter.<key>` and `sortBy` at
      // `…widgets[j].options.sortBy`, matching the precision `filter-token-unknown`
      // already offers in this exact subtree (`…widgets[4].filter.due_date.$lte`).
      // Reporting a five-key filter's one bad key at the widget is a location the
      // author still has to search.
      const push = (f: Omit<WidgetBindingFinding, 'where' | 'path'> & { path?: string }): void => {
        if (f.severity === 'warning' && suppressed(f.rule)) return;
        findings.push({ ...f, where, path: f.path ?? path });
      };

      // ── (a0) legacy pre-ADR-0021 analytics shape ──
      // Steer authors (very often an AI) off the removed inline shape and onto
      // the semantic-layer `dataset`+`dimensions`+`values`. The renderer reads
      // ONLY the dataset path, so these keys are dead. Two severities:
      //   • ERROR   — the legacy keys are the widget's only (dead) data wiring
      //               (no dataset / object / inline data): it renders nothing.
      //   • warning — a data source is present, so the widget still renders and
      //               the legacy keys are merely ignored noise (suppressible).
      const legacyUsed = LEGACY_ANALYTICS_KEYS.filter((k) => w[k] !== undefined);
      if (legacyUsed.length > 0) {
        const optionsData =
          typeof w.options === 'object' && w.options !== null &&
          (w.options as AnyRec).data !== undefined;
        const hasDataSource =
          w.dataset !== undefined || w.object !== undefined ||
          w.data !== undefined || optionsData;
        const keyList = legacyUsed.map((k) => `\`${k}\``).join(', ');
        const plural = legacyUsed.length > 1;
        // [#22161] One remedy line per id. How DatasetWidget reads a widget
        // (pivot rows from `dimensions`, cells from `values`), that the legacy
        // keys are ignored, and the suppression are each id's `os explain`.
        if (!hasDataSource) {
          push({
            severity: 'error',
            rule: WIDGET_LEGACY_ANALYTICS_UNRENDERABLE,
            message:
              `sets legacy analytics key${plural ? 's' : ''} ${keyList}, removed by the ADR-0021 ` +
              `cutover, and binds no \`dataset\`, \`object\` or inline \`data\`, so it renders nothing`,
            hint:
              `Bind a semantic dataset and select fields BY NAME: ` +
              `\`dataset: '<name>', dimensions: [...], values: [...]\`.`,
          });
        } else {
          push({
            severity: 'warning',
            rule: WIDGET_LEGACY_ANALYTICS_SHAPE,
            userTextParams: { dashboard: dashShown, widget: widgetShown, keys: legacyUsed.join(', ') },
            message:
              `sets legacy analytics key${plural ? 's' : ''} ${keyList} that the ADR-0021 ` +
              `single-form cutover removed — the dashboard renderer ignores ${plural ? 'them' : 'it'}.`,
            hint:
              `Delete the legacy key${plural ? 's' : ''} and select fields BY NAME through the ` +
              `widget's dataset: \`dataset\`, \`dimensions\`, \`values\`.`,
          });
        }
      }

      // ── (a-1) every filterBindings key names a declared filter (#27445) ──
      // Judged before the dataset, because it needs none: the declared names
      // are the dashboard's alone. The runtime reads a binding BY the def's
      // name, so a key no def carries is never read, and the widget keeps the
      // filter it meant to drop or re-target. Errored, not warned: what the
      // key decides is which rows the widget counts. The fix is the author's
      // own edit (rename or delete the entry), so no suppression is offered.
      const bindings = w.filterBindings;
      if (bindings && typeof bindings === 'object' && !Array.isArray(bindings)) {
        const declared = dashFilterDefs.map((d) => d.name);
        for (const key of Object.keys(bindings)) {
          if (declared.includes(key)) continue;
          push({
            severity: 'error',
            rule: DASHBOARD_FILTER_BINDING_UNKNOWN,
            path: `${path}.filterBindings.${key}`,
            message:
              `widget "${widgetId}" binds \`filterBindings.${key}\`, but dashboard "${dashName}" ` +
              (declared.length > 0
                ? `declares no filter named \`${key}\` (${declaredFew(declared, 'filters')}), `
                : `declares no filters, `) +
              `so the binding is never read`,
            hint:
              key === DATE_RANGE_FILTER_NAME
                ? `Declare \`dateRange\` on the dashboard, or delete the \`dateRange\` entry.`
                : declared.length > 0
                  ? `Rename the key to a declared filter name, or delete the entry.${suggestName(key, declared)}`
                  : `Declare the filter in the dashboard's \`globalFilters\`, or delete the entry.`,
          });
        }
      }

      // ── (a) dataset reference resolves ──
      const dsName = typeof w.dataset === 'string' ? w.dataset : undefined;
      const dataset = dsName ? datasets.get(dsName) : undefined;
      // The bound dataset's user-sentence name: its label, else the name bound.
      const datasetShown = (name: string): string => userTextName(dataset?.label, name);
      const refusal = dsName && !dataset ? resolution.refused.get(dsName) : undefined;
      if (dsName && refusal?.reason === 'outside-closure' && resolution.outsideDependencies.length > 0) {
        // [#32967 S1] A dependency this artifact does not carry may hold the
        // name, and the installed read then resolves there: reported, never
        // refused, as `picklist-references.ts` reports its twin. No user
        // sentence (`validate-widget-bindings.user-text.ts`): the publish
        // door's write snapshot carries no `packages[]`, so this arm runs
        // only at `os validate` / `os build` / `os lint`.
        push({ severity: 'warning', rule: WIDGET_DATASET_UNKNOWN, ...datasetUnverifiedWording(resolution, dsName, 'dashboard') });
      } else if (dsName && refusal) {
        // [#32929] Declared in the artifact, or [#48246] live in the
        // deployment, but the runtime refuses this package's read of it
        // (ADR-0150 D3), so it is refused here.
        push({ severity: 'error', rule: WIDGET_DATASET_UNKNOWN, ...datasetRefusalWording(resolution, dsName, 'dashboard') });
      } else if (dsName && !dataset) {
        push({
          severity: 'error',
          rule: WIDGET_DATASET_UNKNOWN,
          message: `dataset "${dsName}" does not resolve to a declared dataset.`,
          hint:
            `Declared datasets: ${list(datasets.keys())}.${suggestName(dsName, datasets.keys())} ` +
            `Define the dataset with defineDataset() or fix the reference (ADR-0021).`,
        });
      }
      // A widget with NO `dataset` key at all. `DashboardWidgetSchema.dataset`
      // is REQUIRED, so the schema-parsed paths (`compile`, `validate`) reject
      // this before we run — but `lint`/`doctor` hand us raw, un-parsed config,
      // where it previously fell into the `continue` below and silently
      // bypassed EVERY binding and chart check (issue #3583). Report it rather
      // than skip: an unbound widget resolves no data and renders empty.
      if (!dsName) {
        push({
          severity: 'error',
          rule: WIDGET_DATASET_UNKNOWN,
          message:
            `binds no \`dataset\` — the ADR-0021 widget shape requires one, so this ` +
            `widget resolves no data and renders empty.`,
          hint:
            `Set \`dataset: '<name>'\` (plus \`values\`, and \`dimensions\` where the chart ` +
            `family needs them). Declared datasets: ${list(datasets.keys())}.`,
        });
        continue;
      }
      // A named-but-unresolvable dataset was already reported above; either way
      // there is nothing left to check names against.
      if (!dataset) continue;

      // ── (a0b) a compare widget's date windows land on declared dimensions (#34308) ──
      // The judgement lives in `validate-widget-bindings.compare-window.ts`;
      // this site only hands it the date range this widget is bound to.
      for (const v of judgeCompareWindowKeys(w, path, dataset, dsName, compareDateRange(dash, i, w, path, dashFilterDefs))) {
        push({ severity: 'error', rule: DASHBOARD_COMPARE_DATE_KEY_UNDECLARED, ...v });
      }

      // ── (a1) dashboard filter fields exist on the widget's object (#3365) ──
      // Each dashboard-level filter is ANDed into this widget's analytics query
      // (#2501); a filter whose EFFECTIVE field (after `filterBindings`) is not a
      // column on the bound dataset object emits SQL like `WHERE close_date …`
      // against a table without that column and the widget crashes at query time.
      // Errored (not warned): a broken query, not advice. The opt-out is the
      // author's own `filterBindings: { <name>: false }`, so no suppression needed.
      if (dashFilterDefs.length > 0) {
        const datasetObject = typeof dataset.object === 'string' ? dataset.object : undefined;
        // [#14275] Skips 1 and 2, taken once for the whole widget — exactly as
        // the (a2) limb below does, off the SAME index. An object this stack
        // does not define, or one with no readable field map, is unknowable
        // here; resolving against it would turn one unjudgeable base binding
        // into a finding per dashboard filter.
        const base = datasetObject ? graph.get(datasetObject) : undefined;
        if (datasetObject && base) {
          // ADR-0021 joins ONLY what `include` declares, and the dashboard
          // filter lands in the same `runtimeFilter` slot the widget's own
          // filter does — so the second clause is the same clause.
          const included = joinablePrefixes(dataset.include);
          for (const def of dashFilterDefs) {
            const eff = effectiveFilterField(w, def);
            if (!eff) continue; // opted out / not targeted → filter never applies
            const field = eff.field;
            // [#14275] The effective field is resolved on the object graph — a
            // dotted `account.signed_at` hop by hop, a bare name against THIS
            // object's authored + injected columns. Unjudgeable verdicts are
            // never reported (ADR-0072 D1).
            const verdict = resolveFieldPath(graph, datasetObject, field);
            if (isUnjudgeable(verdict) || !verdict) continue;

            // How this widget came to carry the filter — the half an author
            // acts on, and the reason the two message shapes differ: an
            // explicit `filterBindings` target is a typo they must fix, an
            // inherited default is one they may opt out of.
            const provenance = eff.explicit
              ? `binds dashboard filter \`${def.name}\` to field \`${field}\` (via filterBindings), but `
              : `inherits dashboard filter \`${def.name}(${field})\`, but `;

            if (verdict.kind !== 'ok') {
              // A DOTTED miss is reported through the shared account, which
              // names WHICH hop failed — a bare "has no field `a.b`" would send
              // the author looking for a column nobody wrote. A bare name keeps
              // #3365's shipped wording verbatim: it is the whole existing
              // population, and this PR narrows the accept set rather than
              // re-wording what already fires.
              const account = field.includes('.')
                ? describeFieldPathVerdict(verdict, field, 'field')
                : undefined;
              if (account) {
                push({
                  severity: 'error',
                  rule: DASHBOARD_FILTER_FIELD_UNKNOWN,
                  // [#22161] One verdict sentence. The account names the field
                  // path, so the provenance drops it; the #2501 fan-out (the
                  // filter is ANDed into EVERY bound widget's query) is this
                  // id's `os explain` entry, never a tracker id in the string.
                  message:
                    (eff.explicit
                      ? `binds dashboard filter \`${def.name}\` (via filterBindings), but `
                      : `inherits dashboard filter \`${def.name}\`, but `) + account.message,
                  // [#22161] One remedy line: the verdict's "Did you mean" names
                  // the nearest field, so the hop's field list (`account.detail`)
                  // is not echoed; which fields traverse and the `include` rule
                  // for a dotted target are the `os explain` entry's.
                  hint:
                    `Point filterBindings: { ${def.name}: '<field>' } at a path that resolves on ` +
                    `\`${datasetObject}\`, or opt out with filterBindings: { ${def.name}: false }.`,
                });
                continue;
              }
              push({
                severity: 'error',
                rule: DASHBOARD_FILTER_FIELD_UNKNOWN,
                message: eff.explicit
                  ? `binds dashboard filter \`${def.name}\` to field \`${field}\` ` +
                    `(via filterBindings), but object \`${datasetObject}\` (dataset "${dsName}") ` +
                    `has no field \`${field}\`.`
                  : `inherits dashboard filter \`${def.name}(${field})\`, but object ` +
                    `\`${datasetObject}\` (dataset "${dsName}") has no field \`${field}\`.`,
                // [#22161] One remedy line plus the nearest field; the object's
                // field list is not echoed.
                hint: eff.explicit
                  ? `Point filterBindings: { ${def.name}: '<field>' } at a field that exists on ` +
                    `\`${datasetObject}\`, or opt out with filterBindings: { ${def.name}: false }.` +
                    suggestName(field, base.names)
                  : `Set filterBindings: { ${def.name}: false } on this widget to opt out, or ` +
                    `re-target to an existing field with filterBindings: { ${def.name}: '<field>' }.` +
                    suggestName(field, base.names),
              });
              continue;
            }

            // [#44429] The field RESOLVES, but is computed on read: whatever the
            // filter's type, the engine refuses the query. Before the type
            // clauses, whose verdict ("reads zero") is not what happens here.
            const typed = resolveFieldPath(typeGraph, datasetObject, field);
            if (resolvesToVirtualField(typed)) {
              const target = dimensionNamesakePath(typeGraph, dataset, field) ?? '<stored field>';
              push({
                severity: 'error',
                rule: DASHBOARD_FILTER_FIELD_VIRTUAL,
                message:
                  `${provenance}it is a \`${typed.meta.type}\` field with no stored column, so the engine ` +
                  `refuses the widget's query (400 INVALID_FIELD)`,
                hint: eff.explicit
                  ? `Point filterBindings: { ${def.name}: '${target}' }, or opt out with ` +
                    `filterBindings: { ${def.name}: false }.`
                  : `Set filterBindings: { ${def.name}: false } on this widget to opt out, or re-target with ` +
                    `filterBindings: { ${def.name}: '${target}' }.`,
              });
              continue;
            }

            // A date filter (the built-in `dateRange`, or a
            // `globalFilters` entry of `type: 'date'`) compares it against a
            // date window, so a leaf whose declared type holds no date (a select,
            // number or relationship column) matches no row and the widget
            // reads zero with no error; a `text` leaf holding ISO date text
            // counts by text order, and is refused on its declared type all
            // the same (re-type it to `date`). Same rule id: the binding names a field
            // the filter cannot use, and the fix is the same edit (point the
            // binding elsewhere, or opt out). A leaf of no declared type is not
            // judged, nor is a formula that two packages tie on: the clause
            // above is the one that judges formulas, and it leaves a tie alone.
            const leafType = resolvesToVirtualField(verdict) ? undefined : verdict.meta?.type;
            if (def.date && leafType !== undefined && !isDateFilterFieldType(leafType)) {
              // Every string-stored type (`text`, `textarea`, `email`, …) may
              // hold ISO date text the window matches by text order, so none
              // of them is said to read zero.
              const holdsText = STRING_VALUE_TYPES.has(leafType);
              push({
                severity: 'error',
                rule: DASHBOARD_FILTER_FIELD_UNKNOWN,
                message:
                  `${provenance}\`${field}\` is a \`${leafType}\` field: ` +
                  (holdsText
                    ? `a date filter needs a date or datetime field, and matches ISO date text only by text order`
                    : `a date filter matches no row on it, so the widget reads zero`),
                hint:
                  holdsText
                    ? `Re-type \`${field}\` to date if it holds ISO date text, point ` +
                      `filterBindings: { ${def.name}: '<field>' } at a date field, or opt out with ` +
                      `filterBindings: { ${def.name}: false }.`
                    : eff.explicit
                      ? `Point filterBindings: { ${def.name}: '<field>' } at a date or datetime field of ` +
                        `\`${datasetObject}\`, or opt out with filterBindings: { ${def.name}: false }.`
                      : `Set filterBindings: { ${def.name}: false } on this widget to opt out, or re-target ` +
                        `to a date or datetime field with filterBindings: { ${def.name}: '<field>' }.`,
              });
              continue;
            }

            // A `number` or `text` filter bound to a field it cannot compare:
            // same rule id and the same edit as the date half above. The
            // judgement is `validate-widget-bindings.filter-field-type.ts`'s.
            if (leafType !== undefined) {
              const refusal = judgeFilterFieldType({
                filterType: def.type,
                filterName: def.name,
                field,
                leafType,
                explicit: eff.explicit,
                datasetObject,
                provenance,
              });
              if (refusal) {
                push({ severity: 'error', rule: DASHBOARD_FILTER_FIELD_UNKNOWN, ...refusal });
                continue;
              }
            }

            // [#14275] Second clause: a dotted path is only
            // in this query's reach if its relationship prefix is declared —
            // `assertDeclared` never sees a `runtimeFilter`, so there is no
            // runtime door in front of this one either.
            const cut = field.lastIndexOf('.');
            if (cut >= 0) {
              const prefix = field.slice(0, cut);
              if (!included.has(prefix)) {
                push({
                  severity: 'error',
                  rule: DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
                  // Same #2501 fan-out as above — id in the comment, not the
                  // message: `#NNNN` resolves for nobody downstream of here.
                  message:
                    `${provenance}its relationship prefix "${prefix}" is not in dataset ` +
                    `"${dsName}"'s \`include\`, so no join reaches it and the whole board renders empty`,
                  // [#22161] One remedy line; that "a.b" implicitly includes "a"
                  // is the `os explain` entry's, and the declared include paths
                  // are not echoed (the remedy adds the one that is missing).
                  hint:
                    `Add "${prefix}" to dataset "${dsName}"'s include, filter on a field of ` +
                    `"${datasetObject}" itself, or opt out with filterBindings: { ${def.name}: false }.`,
                });
                continue;
              }
            }

            // [#8340] The provenance half, gated by the verdict's `injected`
            // marker (#14275): only a leaf that resolved BECAUSE it is injected
            // can be an anchor with no storage — an author-declared column of
            // the same name is one they vouch for (#7859). Looked up on the
            // object the LEAF landed on, so a dotted path ending on an ADR-0015
            // `external` object is answered too. Warning, not error, on #4330's
            // cost asymmetry: this pass cannot see the remote table, only that
            // the PLATFORM provisions no storage.
            if (!verdict.injected) continue;
            const leafObject = verdict.object;
            const leafField = verdict.field;
            if (!unprovisionedAnchors.get(leafObject)?.has(leafField)) continue;
            push({
              severity: 'warning',
              rule: DASHBOARD_FILTER_FIELD_UNPROVISIONED,
              userTextParams: {
                // The leaf is an injected column with no label of its own: its API name.
                dashboard: dashShown,
                widget: widgetShown,
                filter: def.shown,
                field: leafField,
                object: objectShown.get(leafObject) ?? leafObject,
              },
              message: `${provenance}${unprovisionedAnchorVerdict(leafObject, leafField)}, so the widget renders empty`,
              // [#22161] The shared one-line anchor fix; how to vouch for or
              // opt out of the anchor, the widget's `filterBindings` opt-out
              // and the suppression are `os explain`.
              hint: unprovisionedAnchorFix(leafObject, leafField),
            });
          }
        }
      }

      // ── (a2) the widget's OWN filter keys resolve (#14148) ──
      // `filter-token-unknown` already stands inside this exact subtree and
      // judges the VALUES; this asks the question that was missing about the
      // KEYS. The condition is ANDed into the dataset query as `runtimeFilter`,
      // so a key naming no column either widens the scope (the condition is
      // dropped) or empties it — and the widget renders successfully either way.
      for (const verdict of judgeDatasetFilterKeys(graph, typeGraph, dataset, w.filter, `${path}.filter`)) {
        if (verdict.kind === 'unknown') {
          push({
            severity: 'error',
            rule: WIDGET_FILTER_FIELD_UNKNOWN,
            path: verdict.path,
            message: verdict.message,
            // [#22161] One remedy line: the verdict's "Did you mean" names
            // the nearest field, so the field list (`account.detail`) is
            // not echoed; which fields traverse is the `os explain` entry's.
            hint:
              `Filter on a field of "${verdict.object}" (dataset "${dsName}"), a dimension of that dataset, ` +
              `or a relationship path whose prefix its \`include\` declares.`,
          });
          continue;
        }
        if (verdict.kind === 'measure') {
          push({
            severity: 'error',
            rule: WIDGET_FILTER_FIELD_UNKNOWN,
            path: verdict.path,
            message: verdict.message,
            hint: measureFilterKeyFix(verdict),
          });
          continue;
        }
        if (verdict.kind === 'virtual') {
          push({
            severity: 'error',
            rule: WIDGET_FILTER_FIELD_VIRTUAL,
            path: verdict.path,
            ...virtualFilterKeyAccount(
              verdict.resolved,
              verdict.field,
              'the widget\'s query (400 INVALID_FIELD)',
              verdict.namesake,
            ),
          });
          continue;
        }
        push({
          severity: 'error',
          rule: WIDGET_FILTER_FIELD_NOT_INCLUDED,
          path: verdict.path,
          message:
            `filter key "${verdict.field}" resolves, but its relationship prefix "${verdict.prefix}" is not in ` +
            `dataset "${dsName}"'s \`include\`, so no join reaches it and the widget renders empty`,
          hint:
            `Add "${verdict.prefix}" to dataset "${dsName}"'s include (declaring "a.b" implicitly ` +
            `includes "a"), or filter on a field of "${verdict.object}" itself. Declared ` +
            `include paths: ${verdict.included.size > 0 ? [...verdict.included].sort().join(', ') : '(none)'}.`,
        });
      }

      const dimensionNames = new Set<string>();
      for (const d of recordsOf(dataset.dimensions)) {
        if (typeof d.name === 'string') dimensionNames.add(d.name);
      }
      const measures = new Map<string, AnyRec>();
      for (const m of recordsOf(dataset.measures)) {
        if (typeof m.name === 'string') measures.set(m.name, m);
      }

      // ── (b) every dimensions[] entry is a dataset dimension ──
      const dims = asStrings(w.dimensions);
      for (let k = 0; k < dims.length; k++) {
        if (dimensionNames.has(dims[k])) continue;
        push({
          severity: 'error',
          rule: WIDGET_DIMENSION_UNKNOWN,
          message:
            `dimensions[${k}] "${dims[k]}" is not a dimension of dataset ` +
            `"${dsName}" (declared dimensions: ${list(dimensionNames)}).`,
          hint:
            `Widgets select dataset dimensions BY NAME.${suggestName(dims[k], dimensionNames)} ` +
            `Add the dimension to the dataset or fix the reference.`,
        });
      }

      // ── (c) every values[] entry is a dataset measure ──
      const values = asStrings(w.values);
      for (let k = 0; k < values.length; k++) {
        if (measures.has(values[k])) continue;
        push({
          severity: 'error',
          rule: WIDGET_MEASURE_UNKNOWN,
          message:
            `values[${k}] "${values[k]}" is not a measure of dataset ` +
            `"${dsName}" (declared measures: ${list(measures.keys())}).`,
          hint:
            `Widgets select dataset measures BY NAME, not by base column.` +
            `${suggestName(values[k], measures.keys())} ` +
            `Add the measure to the dataset or fix the reference.`,
        });
      }

      // ── (c1) `options.sortBy` names something this widget selects (#14148) ──
      // `DashboardWidgetOptionsSchema.sortBy` states its own contract in prose
      // — "must be one this widget actually selects (a `dimensions` entry or a
      // `values` entry)" — and nothing enforced it. It is lowered into a
      // `DatasetSelection.order`, whose key must name a selected dimension or
      // measure; a key that does not is either dropped in favour of the
      // implicit ordering or refused by the executor (`resolveOrdering`
      // throws `DATASET_INVALID`). Both outcomes lose the order the author
      // wrote, and the first loses it in silence — which is the whole defect
      // where the authored order IS the product rule (ordering business units
      // by a COUNT turns a workload chart into a league table).
      //
      // Resolved against the AUTHORED `dimensions`/`values` arrays, not the
      // validated subset: an entry that does not resolve is rules (b)/(c)'s
      // finding, and re-reporting it here would double-report one typo. Same
      // call `measureField` below makes for `chartConfig`.
      const widgetOptions = (w.options && typeof w.options === 'object' && !Array.isArray(w.options))
        ? (w.options as AnyRec)
        : undefined;
      const sortBy = typeof widgetOptions?.sortBy === 'string' ? widgetOptions.sortBy : undefined;
      if (sortBy && !dims.includes(sortBy) && !values.includes(sortBy)) {
        // A name the DATASET declares but this widget did not select is the
        // more helpful diagnosis — the fix is a `values`/`dimensions` entry,
        // not a spelling correction — so it is named apart from a name the
        // dataset does not declare at all.
        const declaredButUnselected = dimensionNames.has(sortBy) || measures.has(sortBy);
        const selected = [...dims, ...values];
        push({
          severity: 'error',
          rule: WIDGET_SORTBY_UNSELECTED,
          path: `${path}.options.sortBy`,
          message: declaredButUnselected
            ? `options.sortBy "${sortBy}" is declared by dataset "${dsName}" but is not selected by ` +
              `this widget (selects: ${list(selected)}), so the authored order cannot be applied`
            : `options.sortBy "${sortBy}" is neither a \`dimensions\` nor a \`values\` entry of ` +
              `this widget (selects: ${list(selected)}), so the authored order cannot be applied`,
          hint: declaredButUnselected
            ? `Add "${sortBy}" to this widget's ${dimensionNames.has(sortBy) ? 'dimensions' : 'values'}, ` +
              `or order by something it already selects.` +
              `${suggestName(sortBy, selected)}`
            : `Point options.sortBy at one of this widget's selected names (${list(selected)}).` +
              `${suggestName(sortBy, selected)} Ordering is applied to the query RESULT, so it ` +
              `can only name a column that result carries.`,
        });
      }

      // ── (d) chartConfig bindings resolve against the widget's selection ──
      const chartConfig = (w.chartConfig && typeof w.chartConfig === 'object')
        ? (w.chartConfig as AnyRec)
        : undefined;
      // [#14436] Not "is this a chart" — the renderer derives every chart's
      // binding from `dimensions`/`values`. This asks the only question a
      // MISSING `chartConfig` can still answer badly: does this family carry
      // its shape in `chartConfig`?
      const isMarkMixing = typeof w.type === 'string' && MARK_MIXING_CHART_TYPES.has(w.type);

      if (chartConfig) {
        // The query result carries the widget's selected dimensions and
        // measures; resolve every chartConfig field against that shape.
        const selectedValues = new Set(values.filter((v) => measures.has(v)));

        // [#15463] All three positions below are WARNING tier. The pinned
        // renderer refuses every one of them as a binding (see "The three
        // refused binding keys" in the module docblock), so the authored key
        // is ignored rather than mis-queried — `widget-legacy-analytics-shape`'s
        // class, and it carries that class's tier and suppressibility.
        // [#22161] Each position's hint is one remedy line — delete the
        // refused key — plus the nearest selectable name. How the renderer
        // derives each binding, the `os migrate meta` route for existing
        // sources and the suppression are `os explain chart-field-unknown`.

        const xAxis = (chartConfig.xAxis && typeof chartConfig.xAxis === 'object')
          ? (chartConfig.xAxis as AnyRec)
          : undefined;
        // A field naming an entry of the widget's own (already-validated)
        // selection is not re-reported here — rules (b)/(c) own that error.
        if (xAxis && typeof xAxis.field === 'string'
            && !dimensionNames.has(xAxis.field) && !dims.includes(xAxis.field)) {
          push({
            severity: 'warning',
            rule: CHART_FIELD_UNKNOWN,
            userTextParams: {
              dashboard: dashShown, widget: widgetShown, dataset: datasetShown(dsName), field: xAxis.field, axis: 'x',
            },
            message:
              `chartConfig.xAxis.field "${xAxis.field}" is not a dimension of dataset "${dsName}" ` +
              `and is ignored anyway: the x-axis stays bound to this widget's first dimension (${list(dims)})`,
            hint:
              `Delete the key: \`chartConfig.xAxis\` is refused on a dataset-bound widget, and the ` +
              `x-axis comes from this widget's \`dimensions\`.${suggestName(xAxis.field, dimensionNames)}`,
          });
        }

        // [#15463] The two measure-side positions are refused for DIFFERENT
        // reasons — an axis `field` is stripped and the derived binding stands,
        // while a `series[].name` is the MATCH KEY and an unmatched entry is
        // dropped whole — so the consequence sentence is per position.
        const measureField = (label: string, field: string, kind: 'axis' | 'series'): void => {
          if (values.includes(field)) return; // resolvable, or already errored via rule (c)
          const declaredButUnselected = measures.has(field);
          // [#22161] One verdict sentence: the name clause and a short
          // consequence. How the renderer derives series and strips an axis
          // `field` is this id's `os explain` entry.
          const nameClause = declaredButUnselected
            ? `chartConfig.${label} "${field}" is a measure of dataset "${dsName}" ` +
              `not selected in the widget's values (${list(values)})`
            : `chartConfig.${label} "${field}" is not a measure of dataset "${dsName}"`;
          const consequence = kind === 'series'
            ? `so it pairs with no series and its presentation lands on nothing`
            : `and an authored axis \`field\` re-points nothing`;
          // Both positions are now REFUSED outright on a dataset-bound widget
          // (ADR-0021; ruling 2026-09-12), so the remedy says delete rather
          // than describing what the key used to carry. [#22161] One line:
          // what to do instead, by whether the dataset declares the name.
          const key = kind === 'series' ? 'chartConfig.series' : 'chartConfig.yAxis';
          const instead = declaredButUnselected
            ? `; to plot "${field}", add it to the widget's values.`
            : `; select the measure BY NAME in the widget's values.` +
              suggestName(field, selectedValues.size > 0 ? selectedValues : measures.keys());
          push({
            severity: 'warning',
            rule: CHART_FIELD_UNKNOWN,
            userTextParams: {
              dashboard: dashShown,
              widget: widgetShown,
              dataset: datasetShown(dsName),
              field,
              axis: kind === 'series' ? 'series' : 'y',
            },
            message: `${nameClause}, ${consequence}`,
            hint: `Delete the key: \`${key}\` is refused on a dataset-bound widget${instead}`,
          });
        };

        const yAxes = Array.isArray(chartConfig.yAxis) ? (chartConfig.yAxis as AnyRec[]) : [];
        for (let k = 0; k < yAxes.length; k++) {
          const field = yAxes[k]?.field;
          if (typeof field === 'string') measureField(`yAxis[${k}].field`, field, 'axis');
        }
        const series = Array.isArray(chartConfig.series) ? (chartConfig.series as AnyRec[]) : [];
        for (let k = 0; k < series.length; k++) {
          const name = series[k]?.name;
          if (typeof name === 'string') measureField(`series[${k}].name`, name, 'series');
        }
      }
      // ── `chart-config-missing` NO LONGER FIRES — and the id is kept ──────
      //
      // The rule advised a `combo` widget with no `chartConfig` to declare one:
      // "Give each measure its mark — chartConfig: { series: [{ name, type }] }".
      // `chartConfig.series` is now REFUSED on a dataset-bound widget (ADR-0021;
      // maintainer ruling 2026-09-12, decision batch #121 item 1), so that hint
      // told an author to write metadata the schema rejects — a lint rule and a
      // parse door contradicting each other, which is worse than either alone.
      //
      // The advice cannot be repaired, only withdrawn: after the ruling there is
      // NO authoring channel for a per-series mark on a dataset-bound widget, so
      // there is nothing a `combo` author can do about the finding. A warning
      // nobody can act on is noise that teaches readers to skim.
      //
      // ⛔ The id stays exported and `isMarkMixing` stays computed above. An
      // author's `suppressWarnings: ['chart-config-missing']` must keep parsing
      // (the same compatibility the #14436 narrowing kept), and the next card on
      // this surface needs the set it names. What is withdrawn is the EMISSION.
      void isMarkMixing;

      // ── (d1) a dataset widget with an empty selection (#15462, #15508) ──
      // Neither shape is about `chartConfig` — the renderer degrades before it
      // is ever consulted — so both are their own ids rather than arms of
      // `chart-config-missing` (which would then misname its own condition).
      // Evaluated on the AUTHORED arrays, exactly as (c1) is: an entry that
      // does not resolve is rules (b)/(c)'s finding, and emptiness is a
      // different question from resolvability.
      //
      // Mutually exclusive, in the pin's own order, and the ORDER IS THE
      // CONTROL FLOW below: `values.length === 0` returns the placeholder at
      // `DatasetWidget.tsx:683`, above every family branch, so a measureless
      // widget never reaches the `isMetric` test the dimensions id describes.
      // Reporting both would attribute to one widget two consequences it
      // cannot have at once. Rule (e) below keeps the same discipline for
      // `table`/`pivot` — it `continue`s on `values.length === 0` — so a
      // measureless table reports once, here.
      //
      // [#15508] The measures shape is judged on EVERY declared widget type
      // (the `:683` return is type-independent); the dimensions shape stays
      // chart-family, because a dimensionless single-value or tabular widget is
      // what that family is for. Two ids for the one measures shape, split on
      // the same family line: see the module docblock for why the chart-family
      // id was kept rather than renamed.
      if (values.length === 0) {
        if (isChartFamilyWidgetType(w.type)) {
          push({
            severity: 'warning',
            rule: CHART_MEASURES_MISSING,
            userTextParams: { dashboard: dashShown, widget: widgetShown, dataset: datasetShown(dsName) },
            message:
              `'${w.type}' widget selects no measures (\`values\` is empty), so the renderer ` +
              `shows the "Pick measures (values) for this dataset widget." placeholder and no chart is drawn at all`,
            // [#22161] One remedy line naming at most three declared measures;
            // the placeholder short-circuit and the suppression are `os explain`.
            hint:
              `Select a measure of dataset "${dsName}" BY NAME in \`values\` ` +
              `(${declaredFew(measures.keys(), 'measures')})` +
              (dims.length === 0 ? `, and a dimension to plot it against.` : '.'),
          });
        } else if (isNonChartDatasetWidgetType(w.type)) {
          // The consequence is stated per family, because it differs: the
          // single-value families lose the NUMBER the tile exists to show, the
          // tabular ones lose the grid. The placeholder is the same one, and
          // it is quoted from the pin rather than paraphrased.
          const drawn = METRIC_WIDGET_TYPES.has(w.type as string)
            ? 'its KPI number is not drawn at all'
            : 'no table is rendered at all';
          push({
            severity: 'warning',
            rule: WIDGET_MEASURES_MISSING,
            userTextParams: {
              dashboard: dashShown, widget: widgetShown, dataset: datasetShown(dsName),
              shows: METRIC_WIDGET_TYPES.has(w.type as string) ? 'number' : 'table',
            },
            message:
              `'${w.type}' widget selects no measures (\`values\` is empty), so the renderer ` +
              `shows the "Pick measures (values) for this dataset widget." placeholder and ${drawn}`,
            // [#22161] One remedy line naming at most three declared measures;
            // which families need no dimensions and the suppression are `os explain`.
            hint:
              `Select a measure of dataset "${dsName}" BY NAME in \`values\` ` +
              `(${declaredFew(measures.keys(), 'measures')}); a '${w.type}' widget needs no \`dimensions\`.`,
          });
        }
      } else if (dims.length === 0) {
        if (isChartFamilyWidgetType(w.type)) {
          push({
            severity: 'warning',
            rule: CHART_DIMENSIONS_MISSING,
            userTextParams: { dashboard: dashShown, widget: widgetShown, dataset: datasetShown(dsName) },
            message:
              `'${w.type}' widget selects no dimensions, so the renderer draws a single KPI ` +
              `number instead of a '${w.type}' chart`,
            // [#22161] One remedy line naming at most three declared
            // dimensions; the renderer's `isMetric` test and the suppression
            // are `os explain chart-dimensions-missing`.
            hint:
              `Plot it against a dimension of dataset "${dsName}" ` +
              `(${declaredFew(dimensionNames, 'dimensions')}), or declare it a 'metric' or 'kpi' ` +
              `widget if one value is what it should show.`,
          });
        }
      }

      // ── (e) table/pivot bound to a count-only, dimensionless selection ──
      if (w.type !== 'table' && w.type !== 'pivot') continue;
      // Grouped by at least one dimension → genuinely aggregated rows.
      if (dims.length > 0) continue;
      if (values.length === 0) continue;
      const resolved = values.map((v) => measures.get(v));
      // An unresolvable measure name already errored above — don't guess here.
      if (resolved.some((m) => !m)) continue;

      // Derived measures combine other measures; treat them as non-count even
      // when their (ignored) `aggregate` says otherwise.
      const countOnly = resolved.every((m) => m!.aggregate === 'count' && !m!.derived);
      if (!countOnly) continue;

      push({
        severity: 'warning',
        rule: TABLE_COUNT_ONLY,
        userTextParams: { dashboard: dashShown, widget: widgetShown, dataset: datasetShown(dsName) },
        message:
          `a '${w.type}' widget bound to dataset "${dsName}" selects only count ` +
          `measure(s) (${values.join(', ')}) and no dimensions, so it renders a ` +
          `single summary row — not a per-record list.`,
        // [#22161] One remedy line; why a record listing is not an analytics
        // dataset and the suppression are `os explain table-count-only`.
        hint:
          `List records with an object-bound ListView in app navigation, use a 'metric' widget ` +
          `for the count, or add a dimension to group the rows.`,
      });
    }
  }

  return findings;
}
