// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── Dashboard widget bindings (`validate-widget-bindings.ts`) ──────────────
// A widget is bound to a semantic dataset (ADR-0021) and selects its
// dimensions and measures by name; these entries hold what each verdict about
// that binding no longer says.

export const WIDGET_LEGACY_ANALYTICS_UNRENDERABLE_EXPLANATION: RuleExplanation = {
  rule: 'widget-legacy-analytics-unrenderable',
  covers: 'why the legacy analytics keys render nothing',
  paragraphs: [
    'The ADR-0021 single-form cutover removed the inline analytics shape — `categoryField`, ' +
      '`valueField`, `xAxisField`, `yAxisFields`, `aggregate`, `aggregation`, `rowField` and ' +
      '`columnField`. The dashboard renderer reads a widget\'s data only through its semantic dataset ' +
      '(`dataset`, `dimensions`, `values`, rendered by DatasetWidget), so a legacy key is dead ' +
      'wherever it appears.',
    'This id is the error case: the legacy keys are the widget\'s only data wiring — no `dataset`, ' +
      'no `object`, no inline `data` (top-level or under `options`) — so the widget has no data at all ' +
      'and renders nothing. When a data source is present the widget still renders and the legacy ' +
      'keys are only ignored noise; that is the suppressible warning `widget-legacy-analytics-shape`.',
    'To fix it, bind a semantic dataset and select fields by name: `dataset`, `dimensions` and ' +
      '`values` (pivot rows and columns come from `dimensions`, cell values from `values`).',
  ],
};

export const WIDGET_LEGACY_ANALYTICS_SHAPE_EXPLANATION: RuleExplanation = {
  rule: 'widget-legacy-analytics-shape',
  covers: 'why the legacy analytics keys are ignored',
  paragraphs: [
    'The ADR-0021 single-form cutover removed the inline analytics shape — `categoryField`, ' +
      '`valueField`, `xAxisField`, `yAxisFields`, `aggregate`, `aggregation`, `rowField` and ' +
      '`columnField`. Dataset-bound widgets render through DatasetWidget, which reads only the ' +
      'semantic dataset: pivot rows and columns come from `dimensions`, cell values from `values`. ' +
      'These inline keys are a no-op.',
    'This id is the warning case: the widget also has a data source (`dataset`, `object`, or inline ' +
      '`data`, top-level or under `options`), so it still renders and the legacy keys are only ignored ' +
      'noise. With no data source the widget renders nothing, and that is the error ' +
      '`widget-legacy-analytics-unrenderable`.',
    'On the schema-parsed paths (`compile`, `validate`) the strict widget schema refuses these keys as ' +
      'a parse error before this rule runs; the rule is the steer on the raw-config paths (`lint`, ' +
      '`doctor`).',
    'To fix it, delete the legacy keys and select fields by name through the widget\'s dataset. ' +
      'Suppress with `suppressWarnings: [\'widget-legacy-analytics-shape\']` if the keys are ' +
      'intentional.',
  ],
};

export const DASHBOARD_COMPARE_DATE_KEY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-compare-date-key-undeclared',
  covers: 'which date key a compare widget sends to its dataset',
  paragraphs: [
    'A widget with `compareTo` moves every closed date window of its filter into the query\'s ' +
      '`timeDimensions`, each under the filtered field\'s name, whatever `compareTo.dimension` says once ' +
      'the comparison runs. A named `compareTo.dimension` runs it only when the filter can date that key ' +
      '(the date range is bound to it, or the widget\'s own filter carries a date under it); otherwise no ' +
      'window is sent and nothing is judged. ' +
      'Two windows get there: the dashboard date range (`dateRange.field`, `created_at` by default, or ' +
      'the widget\'s `filterBindings.dateRange` re-target), judged whatever `defaultRange` says because ' +
      'the reader can pick a window at any time, and each `{ $gte, $lte }` date window in the widget\'s ' +
      'own `filter`. The dataset query answers only declared dimensions, so a window on a key the dataset ' +
      'does not declare is refused when the dashboard renders. This rule refuses it at save and publish.',
    'The dashboard names its date range against the object, not the dataset, so the field passing ' +
      '`dashboard-filter-field-unknown` does not make it a dimension. The remedy is to declare a date ' +
      'dimension named after the key (`{ name: KEY, field: KEY, type: \'date\' }`). Pointing ' +
      '`compareTo.dimension` at another declared dimension is not one: the window is still sent on the ' +
      'undeclared key.',
    'A key that cannot be a dimension name (a related record\'s `account.founded_at`) is sent under the ' +
      'one `type: \'date\'` dimension declared over it, under any snake_case name. It is refused when the ' +
      'dataset declares none, two or more, or the declared name is another window\'s. Not judged: a widget ' +
      'without `compareTo`, a chart of a family that ignores it (pie, donut, funnel, pyramid, scatter, ' +
      'bubble, unless it has no `dimensions` and draws as a number), and `globalFilters` entries.',
  ],
};

export const DASHBOARD_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-unknown',
  covers: 'how a dashboard filter reaches every widget',
  paragraphs: [
    'A dashboard-level filter — the built-in `dateRange` (on `created_at` unless `dateRange.field` ' +
      'says otherwise) or a `globalFilters` entry — is ANDed into EVERY bound widget\'s analytics ' +
      'query. The field it lands on in one widget is the effective field: the filter\'s own field, ' +
      'unless the widget re-targets it with `filterBindings` or opts out with ' +
      '`filterBindings: { NAME: false }`.',
    'When the effective field is not a column of the widget\'s dataset object, the query addresses a ' +
      'column that does not exist and the widget fails at query time. That is a broken query, not ' +
      'advice, so the rule is an error. A dotted field (`account.signed_at`) is resolved hop by hop on ' +
      'the object graph and the verdict names the hop that failed; a bare name is judged against the ' +
      'object\'s authored and registry-injected columns.',
    'How the widget came to carry the filter decides the fix: an explicit `filterBindings` target is ' +
      'a typo to correct, an inherited default is one the widget may opt out of. Not reported: a ' +
      'widget that opts out, an object this stack does not define, and an object with no readable ' +
      'field map (an ADR-0015 external object, an introspected datasource).',
    'A re-target may be a field of the dataset\'s object or a `relationship[.relationship].field` ' +
      'path. Every hop of such a path must be a relationship field (lookup, master_detail, user or ' +
      'tree; ADR-0021 derives every join from the object graph, so there is no ON clause to write), ' +
      'and its prefix must be declared in the dataset\'s `include` ' +
      '(`dashboard-filter-field-not-included` otherwise). The verdict\'s "Did you mean" names the ' +
      'nearest field of the object the miss landed on.',
    'A date filter — the built-in `dateRange`, or a `globalFilters` entry of `type: \'date\'` — ' +
      'compares its effective field against a window of ISO dates. A field that exists but holds no ' +
      'date (select, number, a relationship) matches no row, so the widget reads zero with no error. A ' +
      '`text` field that holds fixed-width ISO date text (`2026-09-19`) counts the right rows today, ' +
      'because that text orders like the calendar; the rule reads the declared type, not the stored ' +
      'values, so it is refused from this release as well. The same rule refuses every declared type ' +
      'other than `date` or `datetime`, except a `formula`, which is `dashboard-filter-field-virtual`: publish answers `422 INVALID_METADATA`, while a draft still ' +
      'saves and its `_diagnostics` report the same verdict. The fix: point the binding (or ' +
      '`dateRange.field`) at a `date` or `datetime` field; or, for a `text` field holding ISO date ' +
      'text, re-type it to `date` (or `datetime`; saving the object answers 409 `destructive_change` until the ' +
      'save is forced, and `os migrate plan` lists no column change for it); or ' +
      'opt the widget out. A field with no declared type is not judged.',
    'A `number` or `text` filter is judged the same way, on the type it sends. A `number` filter ' +
      'compares its field for equality with the number typed, so its field must be numeric (`number`, ' +
      '`currency`, `percent`, `rating`, `slider`, `progress` or `summary`): over a text or option field ' +
      'the number is compared as text and matches only a value spelled exactly as that number, over a ' +
      'boolean field the query is refused, and over any other field it compares a value the field never ' +
      'holds. A `text` filter searches its field for the text typed, which the query refuses with ' +
      '`INVALID_FILTER` on a field that holds no text (numeric, boolean, date, datetime, time, ' +
      'structured JSON), so the widget fails to load whenever the filter holds a value; a text, option, ' +
      'reference, autonumber or file field passes. The fix: point the binding at a field of the right ' +
      'type, give the filter the type that compares its field, or opt the widget out. A `formula` field ' +
      'is `dashboard-filter-field-virtual`. A field with no declared type, a `select` or `lookup` filter and a filter with no `type` are not ' +
      'judged.',
  ],
};

export const DASHBOARD_FILTER_BINDING_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-binding-unknown',
  covers: 'which keys a widget\'s filterBindings may name',
  paragraphs: [
    'A widget\'s `filterBindings` maps a dashboard filter\'s NAME to one of the widget\'s own fields ' +
      '(re-target) or to `false` (opt out). The names a widget may bind are the ones its dashboard ' +
      'declares: each `globalFilters` entry under its `name` (its `field` when `name` is omitted), and ' +
      'the reserved name `dateRange` when the dashboard declares `dateRange`.',
    'The runtime reads a binding by looking up each declared filter\'s name, so a key that names no ' +
      'declared filter is never read. A misspelled opt-out leaves the widget scoped by the filter it ' +
      'was meant to ignore, and a misspelled re-target leaves the filter on its default field. Either ' +
      'way the widget counts different rows than the author wrote, with nothing on the page to say so, ' +
      'which is why the rule is an error and is not suppressible.',
    'To fix it, rename the key to a declared filter name (the finding names the nearest one), declare ' +
      'the filter on the dashboard, or delete the entry. A `dateRange` key is reported the same way ' +
      'only when the dashboard declares neither `dateRange` nor a `globalFilters` entry named `dateRange`: ' +
      'either one is a declared filter under that name, and with neither there is nothing for it to bind.',
  ],
};

export const DASHBOARD_FILTER_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-not-included',
  covers: 'why a filter\'s relationship prefix must be included',
  paragraphs: [
    'ADR-0021 joins ONLY the relationship paths a dataset declares in `include`. A dashboard filter ' +
      'lands in the same `runtimeFilter` slot as a widget\'s own filter, and the compiler\'s ' +
      '`assertDeclared` never sees a `runtimeFilter`, so there is no runtime door in front of this ' +
      'check: an effective field that resolves on the object graph but whose prefix is not declared ' +
      'compiles to no join, and the column is out of the query\'s reach.',
    'The filter is ANDed into EVERY bound widget\'s analytics query, so the whole board renders ' +
      'empty, not one tile.',
    'To fix it, add the prefix to the dataset\'s `include` (declaring `a.b` implicitly includes `a`), ' +
      'filter on a field of the dataset\'s own object, or opt the widget out with ' +
      '`filterBindings: { NAME: false }`.',
  ],
};

export const DASHBOARD_FILTER_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-unprovisioned',
  covers: 'why a filter on an unprovisioned anchor matches nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A dashboard filter whose effective field lands on such an anchor is ANDed into the widget\'s ' +
      'analytics query and can never match a real value: on SQLite it silently degrades to ' +
      'constant-false and the widget renders empty (HTTP 200, zero rows, no error).',
    'Only a leaf that resolved BECAUSE it is injected is judged — an author-declared column of the ' +
      'same name is one the author vouches for — and a dotted path ending on an external object is ' +
      'judged too. The rule is a warning, not an error, because it cannot see the remote table, only ' +
      'that the platform provisions no storage. Opt the widget out with ' +
      '`filterBindings: { NAME: false }`, or suppress with ' +
      '`suppressWarnings: [\'dashboard-filter-field-unprovisioned\']` if the remote schema resolves ' +
      'the column some other way.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const WIDGET_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'widget-filter-field-unknown',
  covers: 'what an unresolved widget filter key does',
  paragraphs: [
    'A widget\'s own `filter` is ANDed into its dataset query as `runtimeFilter`. A key that names no ' +
      'column either widens the scope (the condition is dropped) or empties it, and the widget ' +
      'renders successfully either way: nothing reports the miss.',
    'Each key is resolved on the object graph against the dataset\'s object — a dotted ' +
      '`relationship.field` path hop by hop, a bare name against the authored and registry-injected ' +
      'columns, then against the dataset\'s dimensions, which the dataset query binds through each ' +
      'dimension\'s field — and the verdict names the hop that failed. A bare key naming one of the ' +
      'dataset\'s measures is refused with its own message: a filter compares each row before ' +
      'aggregation, so the dataset query would compare the measure\'s raw column (or no column at ' +
      'all, for a count, derived or duration measure), never the aggregated value. ' +
      'This rule judges the KEYS; `filter-token-unknown` judges the values in the same subtree. ' +
      'Not reported: an object this stack does not define, or one with no readable field map.',
    'To fix it, filter on a field of the dataset\'s object, on a dimension of the dataset, or on a ' +
      '`relationship[.relationship].field` path: every hop must be a relationship field ' +
      '(lookup, master_detail, user or tree; ADR-0021 ' +
      'derives every join from the object graph), and the prefix must be declared in the dataset\'s ' +
      '`include` (`widget-filter-field-not-included` otherwise). The verdict\'s "Did you mean" names ' +
      'the nearest field of the object the miss landed on.',
  ],
};

export const WIDGET_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'widget-filter-field-virtual',
  covers: 'why a widget cannot filter on a formula field',
  paragraphs: [
    'A `formula` field is computed when a record is read and has no stored column, so the dataset query ' +
      'refuses a filter that names one (`400 INVALID_FIELD`). A widget\'s own `filter` is part of that query ' +
      'every time the dashboard opens, so the widget shows the error and no number.',
    'An error at `os validate`, `os build` and the runtime publish door. Judged on a key that resolves: a ' +
      'bare key, and a dotted path ending on a related object\'s formula. A bare key names the object\'s ' +
      'field first, so a dimension of the same name does not make it filterable. An object of another ' +
      'package that this stack does not carry is not judged.',
    'To fix it, filter on the stored fields the formula reads, or keep the value in a stored field written ' +
      'when its sources change and filter on that. When a dimension of the same name reads a stored field, ' +
      'write that field\'s path as the key (`batch.expires_on`).',
  ],
};

export const DASHBOARD_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-filter-field-virtual',
  covers: 'why a dashboard filter cannot use a formula field',
  paragraphs: [
    'A dashboard-level filter, the built-in `dateRange` or a `globalFilters` entry, is added to the query ' +
      'of every widget bound to it, on that widget\'s effective field: the filter\'s own field, or the one ' +
      '`filterBindings` names. A `formula` field is computed when a record is read and has no stored column, ' +
      'so the dataset query refuses such a filter (`400 INVALID_FIELD`) and the widget fails to load ' +
      'whenever the filter holds a value.',
    'An error at `os validate`, `os build` and the runtime publish door, whatever the filter\'s type and the ' +
      'formula\'s return type. An object of another package that this stack does not carry is not judged.',
    'To fix it, bind the widget to a stored field with `filterBindings: { NAME: \'FIELD\' }` (a dotted path ' +
      'such as `batch.expires_on` works when the dataset includes `batch`), keep the value in a stored field ' +
      'written when its sources change, or opt the widget out with `filterBindings: { NAME: false }`.',
  ],
};

export const WIDGET_FILTER_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'widget-filter-field-not-included',
  covers: 'why a filter key\'s relationship prefix must be included',
  paragraphs: [
    'ADR-0021 joins ONLY the paths a dataset declares in `include`, and the compiler\'s ' +
      '`assertDeclared` never sees a `runtimeFilter`, so an undeclared prefix has no runtime door in ' +
      'front of it: no join is compiled, the column is out of the query\'s reach, and the widget ' +
      'renders empty.',
    'To fix it, add the prefix to the dataset\'s `include` (declaring `a.b` implicitly includes `a`), ' +
      'or filter on a field of the dataset\'s own object.',
  ],
};

export const WIDGET_SORTBY_UNSELECTED_EXPLANATION: RuleExplanation = {
  rule: 'widget-sortby-unselected',
  covers: 'why sortBy must name a column the widget selects',
  paragraphs: [
    '`options.sortBy` is lowered into the dataset selection\'s `order`, whose key must name a ' +
      'dimension or measure this widget selects — the contract `DashboardWidgetOptionsSchema.sortBy` ' +
      'states. A key that does not is either dropped in favour of the implicit ordering, silently, or ' +
      'refused by the executor (`resolveOrdering` throws `DATASET_INVALID`). Both lose the order the ' +
      'author wrote, and the first loses it in silence.',
    'Ordering is applied to the query RESULT, so it can only name a column that result carries: a ' +
      'name the dataset declares but this widget does not select is not in the result. The fix for ' +
      'that case is a `values` or `dimensions` entry, not a spelling correction.',
    'Judged against the AUTHORED `dimensions` and `values` arrays. An entry there that does not ' +
      'resolve is `widget-dimension-unknown` or `widget-measure-unknown`\'s finding and is not ' +
      'reported twice.',
  ],
};

export const CHART_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'chart-field-unknown',
  covers: 'why chartConfig binding keys are ignored',
  paragraphs: [
    'On a dataset-bound widget the dashboard renderer derives every chart binding from the widget\'s ' +
      '`dimensions` and `values`. An authored axis `field` — `chartConfig.xAxis.field` or ' +
      '`chartConfig.yAxis[].field` — is stripped by `axisPresentation`, so the x-axis stays bound to ' +
      'the widget\'s first dimension and the y-axis bindings stay derived from its values.',
    'For `chartConfig.series` the renderer derives one series per selected measure and matches an ' +
      'authored entry BY NAME, so an entry naming no selected measure pairs with no series and the ' +
      'presentation on it (mark, colour, stack, axis side) lands on nothing.',
    'Each is a silent no-op, not a query that fails, so the rule is a warning. A field that already ' +
      'names an entry of the widget\'s selection is not reported, and a selection entry that does not ' +
      'resolve is `widget-dimension-unknown` or `widget-measure-unknown`\'s error.',
    'To fix it, delete the key: `chartConfig.xAxis`, `chartConfig.yAxis` and `chartConfig.series` are ' +
      'refused on a dataset-bound widget (ADR-0021). Post-cutover data is keyed by the dataset\'s ' +
      'measure NAME, not the base column. Suppress with `suppressWarnings: [\'chart-field-unknown\']` ' +
      'if the inert key is intentional.',
    'What replaces each key: the x-axis is the widget\'s first `dimensions` entry; the y-axis ' +
      'bindings come from `values`, one entry per mark; series membership follows `values` (and a ' +
      'second `dimensions` entry to split). A measure named by a refused key that the dataset declares ' +
      'but the widget does not select is plotted by adding it to `values`. ' +
      'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ],
};

export const CHART_MEASURES_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'chart-measures-missing',
  covers: 'what a chart with no measures renders',
  paragraphs: [
    'A dataset widget whose `values` list is empty never runs a query: the renderer returns its ' +
      'authoring placeholder, "Pick measures (values) for this dataset widget." (`DatasetWidget.tsx`), ' +
      'before any widget-family branch, so no chart is drawn at all.',
    'This id is the chart family\'s; `widget-measures-missing` is the same shape on a single-value or ' +
      'tabular widget. A chart with no measures is reported once, here, even when it also selects no ' +
      'dimensions: the placeholder returns before the renderer ever tests for dimensions. A chart ' +
      'family still needs a dimension to plot against (`chart-dimensions-missing`).',
    'To fix it, select at least one measure of the dataset by name in `values` (the `fix:` line ' +
      'names up to three the dataset declares). Suppress with ' +
      '`suppressWarnings: [\'chart-measures-missing\']` while the widget is still being authored.',
  ],
};

export const WIDGET_MEASURES_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'widget-measures-missing',
  covers: 'what a KPI or table widget with no measures renders',
  paragraphs: [
    'The same short-circuit as `chart-measures-missing`, on every declared widget type outside the ' +
      'chart family: with `values` empty the renderer returns the authoring placeholder "Pick measures ' +
      '(values) for this dataset widget." before any query runs. A single-value widget (`metric`, ' +
      '`kpi`, `gauge`, `solid-gauge`, `bullet`) loses the one KPI number the tile exists to show; a ' +
      'tabular one (`table`, `pivot`) loses its grid.',
    'Such a widget needs no `dimensions`, so measures are the whole fix: select at least one measure ' +
      'of the dataset by name in `values` (the `fix:` line names up to three the dataset declares). ' +
      'Suppress with `suppressWarnings: [\'widget-measures-missing\']` while the widget is still being ' +
      'authored.',
  ],
};

export const CHART_DIMENSIONS_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'chart-dimensions-missing',
  covers: 'why a chart with no dimensions draws one number',
  paragraphs: [
    'The renderer\'s `isMetric` test is `METRIC_TYPES.has(widgetType) || dimensions.length === 0`, so ' +
      'a chart-family widget that selects measures but no dimensions draws a single KPI number instead ' +
      'of its declared chart. The number is real, so nothing looks broken — the declared chart family ' +
      'is simply gone.',
    'To fix it, plot the chart against a dataset dimension (`dimensions`; the `fix:` line names up to ' +
      'three the dataset declares), or, if a single value IS what the tile should show, declare it as ' +
      'a `metric` or `kpi` widget so the type matches what renders. Suppress with ' +
      '`suppressWarnings: [\'chart-dimensions-missing\']`.',
  ],
};

export const TABLE_COUNT_ONLY_EXPLANATION: RuleExplanation = {
  rule: 'table-count-only',
  covers: 'why a count-only table renders one summary row',
  paragraphs: [
    'A `table` or `pivot` widget bound to a dataset runs an analytics query: rows are the groups of ' +
      'its `dimensions`, cells the aggregates of its `values`. With no dimensions and only count ' +
      'measures (a derived measure is never counted as one), there is nothing to group by, so the ' +
      'widget renders a single summary row — not a per-record list.',
    'A flat record listing is not an analytics dataset. Model it as an object-bound ListView ' +
      '(ADR-0017) surfaced through app navigation, and use a `metric` widget on the dashboard if only ' +
      'the count is needed. If a single-row table is intentional, add an explicit dimension or ' +
      'suppress with `suppressWarnings: [\'table-count-only\']`.',
    'Not reported: a widget that selects a dimension, selects no measures (`widget-measures-missing`), ' +
      'or names a measure the dataset does not declare (`widget-measure-unknown`).',
  ],
};
