# Dashboards, Reports & Cubes

- [Dashboards](#dashboards) · [Widget Types](#widget-types) · [Dataset-Bound Widgets](#dataset-bound-widgets) · [KPI Widgets, Filters, Drilldown](#kpi-widgets-filters-drilldown)
- [Dashboard filters](#dashboard-filters--globalfilters--per-widget-filterbindings) · [Period-over-period](#period-over-period--compareto)
- [Server-side date bucketing](#server-side-date-bucketing--dategranularity-adr-0021) · [Widget `options`](#widget-options--the-five-declared-keys) · [Drilldown](#drilldown)
- [Report Configuration](#report-configuration)
- [Analytics Cubes — Semantic Layer](#analytics-cubes--semantic-layer) · [Cube Rules](#cube-rules)

## Dashboards

Dashboards are a grid of widgets (`columns` wide) sharing a
`dateRange` scrubber and `globalFilters`. Each widget binds a `dataset`
(below), picks a chart `type`, and sets a `layout: {x,y,w,h}` (omitted, the
widget auto-flows; `position` is not a widget key).

### Widget Types

A widget's `type` is its **chart type** (`ChartTypeSchema`; defaults to
`metric`) — there are no separate `list` / `calendar` / `custom` widget kinds:

| Family | `type` values |
|:--|:--|
| Single value | `metric` or `kpi`. Not `gauge`, `solid-gauge`, `bullet`: accepted for stored dashboards, but each draws the same plain number, no dial |
| Comparison | `bar`, `horizontal-bar`, `column` |
| Trend | `line`, `area` |
| Mixed | `combo` (bar/line/area on shared dual axes) |
| Distribution | `pie`, `donut`, `funnel` |
| Relationship | `scatter` |
| Composition | `treemap`, `sankey` |
| Advanced | `radar` |
| Tabular | `table`, `pivot` |

A list or chart with no rows says "Nothing to show". Where empty has a meaning (a list of
exceptions: all is well), declare `emptyState: { title, message, icon, link }`, a list
view's shape, each part optional. Refused where one number is drawn (no records is 0): a
single-value type, or no `dimensions`, unless a `table`, a `pivot` or a bar, line, area or
combo chart draws two or more `values`.

### Dataset-Bound Widgets

Every persisted chart is **dataset-backed**: a
dashboard widget, a report, and a list `type:'chart'` view all **bind a `dataset`
and select named `dimensions` + `values`**; the dataset owns the base object,
allowed joins, intrinsic filter, dimensions, and certified measures. A widget
**requires `dataset` + `values`**; one lacking `dataset`,
or naming a `dataset` / `dimensions` / `values` that resolves to nothing
declared (an empty chart), fails `os validate`.

A named business number ("total pipeline") is a **measure** with its rule
(`open_pipeline`: `sum` of `amount`, `filter: { stage: { $nin: ['closed_won',
'closed_lost'] } }`); the tile binds it. A widget `filter` scopes the view: a
period, a user.

<!-- os:check -->
```typescript
import type { DashboardWidget } from '@objectstack/spec/ui';

const widget: DashboardWidget = {
  id: 'revenue_by_region',
  type: 'bar',
  title: 'Revenue by Region',
  dataset: 'crm_sales',
  dimensions: ['region'],
  values: ['revenue'],
  layout: { x: 0, y: 0, w: 6, h: 4 },
};
```

`layout.h` counts rows of 5rem and is a minimum: a taller chart grows. A `table` or
`pivot` keeps it and scrolls its rows inside: `h: 2` shows two or three, `h: 4` about
ten, `h: 8` about 25. For more rows raise `h` (a `limit` drops them). On a phone `h`
is the most it takes; print shows every row.

**Level A — the dataset envelope:**

| Fits a dataset → author one | Beyond the envelope → escalate |
|:--|:--|
| one base object + **to-one** joins (`include`, ≤3 hops) | a join that **changes grain** / a **to-many** rollup onto the parent |
| 0..N dimensions; date-bucket `day/week/month/quarter/year` | a **computed dimension** / CASE bucket / numeric bin |
| measures `count/sum/avg/min/max/count_distinct`, `duration` | list aggregation (collect-into-array / concatenate — retired in protocol 17, no spelling exists) |
| **derived measures** — `ratio/sum/difference/product` of other measures | scalar math on raw fields (`amount*0.8`), aggregate-of-aggregate |
| WHERE (`$and/$or/$not` on the base object) + measure-scoped filters | **HAVING** (filtering the aggregate result) |
| `compareTo` (previous period/year), `totals` (matrix subtotals), `balance` (opening, closing; one per date bucket) | **window** (rank, moving average, running total that restarts, lag/lead, %-of-total); **union**; reshaping params |

> **The iron rule:** if the need is in the right column, a dataset **cannot** express
> it — escalate to a **stored field** on the object (a `summary` rollup, or a field
> holding the computed value or bucket) or app code, not to a **Cube**: a cube
> member's `sql` is a column reference.

Standard answers to recurring cases:

- **Count of child tasks per project.** Base the dataset on the **child** (`task`)
  and group by the `project` lookup — grain = child. A rollup onto the **parent**
  grain is to-many: **not** a dataset — a **stored rollup field** on `project`.
- **To-one enrichment** ("revenue by `account.industry`") keeps grain — `account`
  in `include`, `account.industry` as a dimension.
- **Computed column.** Format/currency → the measure's `format`/`currency`;
  arithmetic over measures → a **derived measure**; time between two
  `datetime` fields of a record → a **`duration` measure**
  (`{ name: 'avg_days_to_close', aggregate: 'avg', duration: { from:
  'created_at', to: 'closed_at', unit: 'days' } }`).
- **Total over a computed value.** `sum`/`avg`/`min`/`max` need a STORED numeric
  or boolean field (`percent` not under `sum`; `min`/`max` also dates); a `formula`
  has no column: refused whatever its `returnType` says. Make it a field of its
  return type with the same `expression` (computed and stored on write, from its own
  row only: objectstack-data → Relationships → Computed column; rows a publish did
  not fill: `os migrate stored-expressions --apply`) or title the widget the `count` it is.
  Leave days (`date` fields: no `duration`): the `formula` `days_requested` ⇒ a
  `readonly` `number` `days_count` with its `expression`, then `{ name: 'days_sum', aggregate: 'sum', field: 'days_count' }`.
- **Opening, movement, closing** (stock summary, account statement) → three
  measures of one field: `{ name: 'opening_qty', aggregate: 'sum', field:
  'quantity', balance: { at: 'start' } }`, the bare `sum`, and `balance: { at:
  'end' }`; start + movement = end. `sum` or `count` only (a `derived` may
  name balances in `of`). The period is the reader's, on the dataset's
  `type: 'date'` dimension (`balance.dimension` when it has several): ⛔ always
  give one (report `dateRange`, a dashboard or widget date condition); with no
  start, `at: 'start'` is `0`.
- **Balance over time** (stock at each month's end) → the same measure, `at:
  'end'` or `'start'`, grouped by its own date with a `dateGranularity`: one
  balance per bucket, a month without movement included. Refused
  (`DATASET_INVALID`): that date with no bucket size, or in two dimensions
  at once (month beside year); a condition on it that is no plain bound
  (`$or`, `$not`, one day).
- **An outflow shown above zero** (*Sold* from negative quantities) →
  `reverseSign: true` on a `sum` (no other aggregate, `derived` or
  `duration`). Totals, order, `compareTo` and derived measures go by the
  number shown; a click lists the stored values.
- **Total of a quantity beside an amount.** Grouped by its unit, a
  `unitMode: 'record'` quantity has no total over the units (by its code, a
  `currencyMode: 'record'` amount): that cell is empty (`null`; `totals` says
  `notAdded: { quantity: 'unit' }`, or `'currency'`), a derived measure over
  it too; the other measures keep theirs. Say so; never add the rows up.
- **Breakdown by a multi-value field.** `multiselect`/`checkboxes`/`tags` and
  any `multiple: true` field is refused as a dataset or cube dimension and as
  `groupBy` (`INVALID_FIELD`; no per-member buckets); so is a `formula` (at a
  dataset's compile, `DATASET_INVALID`). One widget per member, filtered
  `{ tags: { $contains: 'urgent' } }`, or a single-value axis.
- **Filter by a parent's attribute** → the parent in `include`, then a `filter` on
  the dataset, a widget or one measure: nested, `{ movement: { type: 'issue' } }`,
  or dotted, `{ 'movement.type': 'issue' }`. A row with no parent, or one the
  reader may not read, is left out, under `$ne` too. Negate with `$ne`: an outer
  `$not` counts such rows (nested) or may be refused (dotted). A dotted dataset or
  measure filter ends that number's drilldown. A direct `/analytics/query` may
  refuse either in a measure.
- **Filter on a `formula` field** → refused at validate, build and publish in a
  dataset's, measure's or widget's `filter`, a dashboard filter's effective field and
  a report's `runtimeFilter` (`…-filter-field-virtual`): no stored column. Filter
  on the stored fields it reads.
- **A dashboard filter driving several charts** → **not** a dataset: `globalFilters`
  + per-widget `filterBindings` (below).

**Level B — naming is governance, not expressibility.** Name a dataset
(`defineDataset`) for reuse: a canonical/shared metric, RLS, shared labels/formats.
An inline draft (Studio Live Canvas) expresses the same. Level B only surfaces
in Studio previews and hand-coded react-page `<ObjectChart>` blocks (a
single-object inline `aggregate`, or a named `dataset`).

- **The two paths key their result rows differently: mix them up and
  the chart is blank.** A DATASET returns rows keyed by the declared measure
  NAME (`sum_amount`), because a measure has an author-chosen `name`. An
  OBJECT-bound inline `aggregate` has no such name, so its rows are keyed by
  the RAW FIELD NAMES it was given: `groupBy` for the category column, `field`
  for the value column (the literal `count` for a fieldless `count`). Bind
  `<ObjectChart>`'s `xAxis.field` / `yAxis[].field` / `series[].name` to *those*
  names — never to a `sum_`-style measure name, and never to a field the
  aggregate did not select. `os validate` checks both halves
  (`react-chart-field-unknown`, `react-chart-axis-unknown`).
- **Charts speak the spec `ChartConfig` shape on every surface** — the same
  `type` / `xAxis` / `yAxis` / `series` you write on a dashboard widget or a
  report. Axis presentation rides on the axis (`format`, `min`/`max`,
  `logarithmic`, `title`); a second `yAxis` entry plus `series[].yAxis: 'right'`
  gives a dual axis; `series[].stack` groups a stacked bar; `annotations` draw
  reference lines/bands.
- Datasets stay RLS-aware: the runtime applies each reader's read scope.

### KPI Widgets, Filters, Drilldown

<!-- os:check -->
```typescript
import type { Dashboard } from '@objectstack/spec/ui';

export const SalesDashboard: Dashboard = {
  name: 'crm_sales_dashboard',
  label: 'Sales Performance',
  columns: 12,
  gap: 4,
  refreshIntervalSeconds: 180,

  header: {
    showTitle: true,
    actions: [
      { label: 'New Opportunity', icon: 'Plus', actionType: 'modal', actionUrl: 'crm_create_opportunity' }, // or `url`, `script`
    ],
  },

  dateRange: { field: 'close_date', defaultRange: 'this_quarter', allowCustomRange: true },

  globalFilters: [
    { field: 'owner', label: 'Sales Rep', type: 'lookup', scope: 'dashboard',
      optionsFrom: { object: 'user', valueField: 'id', labelField: 'name' } },
  ],

  widgets: [
    {
      id: 'total_pipeline_value', type: 'metric',
      title: 'Total Pipeline',
      dataset: 'crm_opportunity_metrics', values: ['open_pipeline'],
      layout: { x: 0, y: 0, w: 3, h: 2 },
      colorVariant: 'success', // the accent only
      compareTo: { kind: 'previousPeriod' },
    },

    {
      id: 'revenue_vs_last_year', type: 'line',
      title: 'Revenue — This Year vs Last',
      dataset: 'crm_order_metrics', dimensions: ['closed_at'], values: ['total_sum'],
      filter: { closed_at: { $gte: '{current_year_start}', $lte: '{current_year_end}' } },
      compareTo: { kind: 'previousYear' },
      layout: { x: 3, y: 0, w: 9, h: 4 },
    },
  ],
};
```

### Dashboard filters — `globalFilters` + per-widget `filterBindings`

A dashboard filter is **broadcast into every widget's query**. A widget with no
`filterBindings` inherits it on its own object's like-named field: two objects
sharing a column name under different vocabularies leave the tiles reading `0`.

| Declare | On | Meaning |
|:--|:--|:--|
| `name` | a `globalFilters` entry | The stable key `filterBindings` references. Defaults to `field`; name it for the **vocabulary it carries**, not the column it sits on. |
| `scope: 'widget'` + `targetWidgets` | a `globalFilters` entry | Apply to those widget ids only. `scope` defaults to `'dashboard'`. |
| `filterBindings: { filterName: 'field' }` | a widget | Re-target onto THIS widget's field. |
| `filterBindings: { filterName: false }` | a widget | Opt out: no field here carries the filter's vocabulary. |
| absent | a widget | Default binding: the filter's own `field`; for the reserved `dateRange`, `dateRange.field ?? 'created_at'`. |

A filter's type limits the field it lands on, by `field` or a re-target:
`dateRange` and `type: 'date'` take a `date`/`datetime` field; `'number'` a
numeric one (`number`, `currency`, `percent`, `rating`, `slider`, `progress`,
`summary`); `'text'` any but a numeric, boolean, date, time or structured
(`json`, `address`, `location`, …) field. Else publish and `os validate` refuse
it (`dashboard-filter-field-unknown`): re-target to a field of that type, or opt out.

<!-- os:check -->
```typescript
import type { DashboardWidget } from '@objectstack/spec/ui';

const widgets: DashboardWidget[] = [
{ id: 'revenue_by_region', dataset: 'crm_order_metrics', values: ['total_sum'],
  filterBindings: { region: 'sales_region' } },
{ id: 'projects_at_risk', dataset: 'crm_project_metrics', values: ['project_count'],
  filterBindings: { task_status: false } },
];
```

### Period-over-period — `compareTo`

`compareTo: { kind, dimension? }` on any data-bound widget adds a second
query against a shifted time window.

| Key | Value | Behaviour |
|:--|:--|:--|
| `kind` | `'previousPeriod'` | The window just before the resolved one. Whole calendar months (a month, a quarter, a year) compare with as many months before: March with all of February. Any other window, with as many days before. A day the earlier window lacks shows no comparison. |
| `kind` | `'previousYear'` | The same window shifted back one calendar year. |
| `dimension` | dimension name, **optional** | Which time dimension's window to shift. Omit it when the selection dates exactly one. With zero or several it errors, naming the candidates: `{ kind: 'previousYear', dimension: 'close_date' }`. |

* **Metric widgets** — a delta arrow plus a trend label naming the unit
  (`vs previous month` / `quarter` / `year`, else `vs previous period`). Its
  colour follows `polarity` (the measure's; an inline `object-metric` declares
  its own): `'lower'` (turnaround, cost) draws a rise red, `'neutral'`
  uncoloured; undeclared = rise green. `compareTo` is the trend.
* **Cartesian charts** (`line` / `area` / `bar` / `horizontal-bar` /
  `scatter`) — the comparison series follows the primary, drawn muted.
* **Pie / donut / funnel** — `compareTo` is silently ignored.
* **Requirements** — a comparison needs a **dated window** to shift. With none
  (no resolvable date macro in the widget `filter`, no dashboard `dateRange`),
  the executor says so. Only the date clauses of `filter` shift.
* **Date key** — the window travels to the dataset query as a time dimension
  named after the date-range field (`dateRange.field`, default `created_at`),
  so the dataset must declare a date dimension with that name; else the query
  is refused `400 INVALID_FIELD`. For a related-record date path, declare a
  date dimension over it (`field: 'account.signed_at'`) under any name.

### Server-side date bucketing — `dateGranularity` (ADR-0021)

The **dataset dimension carries the default; a widget's
`options.dateGranularity` overrides it.** Give a date dimension a
`dateGranularity` and any presentation that selects it groups by that
bucket server-side — without it every distinct timestamp becomes its own
category.

<!-- os:check -->
```typescript
import { defineDataset } from '@objectstack/spec/ui';

// In the dataset (Guides → Analytics Datasets):
defineDataset({
  name: 'crm_contract_metrics', label: 'Contract Metrics', object: 'contract',
  dimensions: [{ name: 'signed_date', field: 'signed_date', type: 'date', dateGranularity: 'month',
    synonyms: ['签约月'] }],
  measures: [{ name: 'signed_count', aggregate: 'count', synonyms: ['签约数', 'deals signed'],
    description: 'Contracts signed in the period, drafts excluded.' }],
});
// Every member: `synonyms`, the words a person types, in the brief's
// language (matched, never translated; one word names one member), and a
// one-sentence business `description`, never a prompt. Neither warns:
// `dataset-member-no-vocabulary`.
// A word with two readings (`overdue`) the AI must ask about, not pick:
// make it a synonym of a measure in EACH of two datasets (asked whenever
// the asker can read both). In one dataset a repeated synonym is refused:
// put the word inside each reading's label or synonym (`overdue invoices`,
// `overdue tasks`); it then equals neither and the platform MAY offer both
// as candidates to ask about. Not guaranteed: an exact match on a
// readable member suppresses them.
// A money measure may set `currency` (ISO 4217, e.g. `'USD'`). Chain:
// measure `currency` → the field's `defaultCurrency` (`fixed` only) →
// tenant `localization.currency`; omit it for counts. A
// `currencyMode: 'record'` amount refuses `currency`. Its sum/avg/min/max,
// or a `unitMode: 'record'` quantity's, with no dimension over its code or
// unit field is refused by `os validate` and at save or publish (422,
// `measure-record-mode-ungrouped-refused`), and the whole dataset stops
// answering. Fix: add that dimension and select it with the measure, or
// measure the amount's `homeAmount` field (a parent-path `currencyField`,
// objectstack-data → Field Types → Currency, admits only that or the
// parent's `summary`). Along an `include` path both fixes carry the path:
// `order.amount` takes `order.currency_code` (not the base object's
// `currency_code`) or `order.amount_home`. A derived sum/difference of a
// record-unit quantity and a measure outside its unit field (another one,
// a `fixed` unit, none) is refused
// (`measure-derived-unit-mixed-refused`; ratio/product and a count operand
// are not judged): derive it from one unit field. An object or object
// extension save that newly leaves a stored dataset's total ungrouped (its
// field made `record`-mode, or the code or unit field re-pointed) is
// refused 422, naming the dataset: add that dimension first. A package's
// "Publish all" and a draft's verdict refuse it; a "Publish all" carrying
// that dimension with the edit publishes both. A `fixed`
// field, or a derived sum/difference over one `fixed` code, refuses another
// `currency` (delete it, the column takes that code; restating is fine); a
// derived measure refuses operands in two `fixed` codes (derive from one
// currency or drop one).
```

Bucket labels: `YYYY-MM-DD`, ISO week `YYYY-Www`, `YYYY-MM`, `YYYY-Qn`, `YYYY`.

* **Human labels are automatic** — the server formats buckets as above and
  resolves `select`/`lookup` dimension values to their option label /
  related-record name. Measures carry their `label` + `format`
  (e.g. `$0,0`) into KPIs and legends; decimals in brackets show only where the
  number has them (`0,0.[00000]`: 12 reads `12`, 10.785 `10.785`).

### Widget `options` — the five declared keys

`options` is an open bag, but a dataset-bound widget reads no other key: `icon`,
`trend`, `format`, `color` style nothing, and `os validate` warns on each (`unconsumed-widget-option`).
Presentation lives on the measure (`format` / `currency` / `polarity`), `colorVariant` and `chartConfig`.
These five change the dataset SQL; a typo (`sortDirection`) parses too, and draws that warning.

| Key | Value | Effect |
|:--|:--|:--|
| `dateGranularity` | `day` / `week` / `month` / `quarter` / `year` | Buckets this widget's DATE dimensions. |
| `sortBy` | one of this widget's own `dimensions` / `values` entries | Order by that dimension or measure. |
| `sortOrder` | `'asc'` \| `'desc'` | Direction for `sortBy` (default ascending). |
| `limit` | positive integer | Max rows, applied **after** ordering — so "top 10 accounts" is `limit` **plus** `sortBy`. Without `sortBy` the runtime orders by the selected dimensions: deterministic, but not the top of anything. |
| `stageOrder` | array of **stored** values | Explicit stage order for `funnel`; no other type reads it. Stored values, not display labels; omit to inherit the field's picklist order. |

### Drilldown

Automatic, no config: a click on a number opens the records behind it in a
dialog; a record's name opens its page. Clickable: a `metric` tile, a
`table` row, a `pivot` cell, a chart's bar, point, slice or flow (not `radar`).
Not clickable: a derived measure, or one whose own `filter` or its dataset's
is dotted.

**Reports drill the same way**: a `summary` / `matrix` report (`drilldown`
defaults `true`), on a row or cell.

---

## Report Configuration

<!-- os:check -->
```typescript
import { defineReport } from '@objectstack/spec/ui';

export const PipelineCoverageReport = defineReport({
  name: 'crm_pipeline_coverage_by_quarter',
  label: 'Pipeline Coverage (Quarter)',
  type: 'matrix',
  dataset: 'crm_opportunity_metrics',
  rows: ['forecast_category'],
  columns: ['close_date'],
  values: ['amount_sum'],
  runtimeFilter: { stage: { $ne: 'closed_lost' } },
  // Period: ONE `type: 'date'` dataset dimension, not a dashboard-style raw `field`.
  dateRange: { dimension: 'close_date', defaultRange: 'this_year' },
  exportOptions: { formats: ['csv', 'xlsx'] }, // the download; optional `includeHeaders`, `fileNamePrefix`
  order: [{ by: 'amount_sum', direction: 'desc' }],
  chart: { type: 'bar', xAxis: 'forecast_category', yAxis: 'amount_sum', seriesBy: 'close_date' },
});
```

> **`rows`** are the report's grouping dimensions, dataset names. A `summary`
> groups *down* by `rows`. A `matrix` pivots `rows` (down) × **`columns`**
> (across) with `values` in the cells — do **not** put both axes in `rows`.
> Multi-level grouping on an axis = several names in its array.
> **`order`** sorts the result server-side — a list of `{ by, direction }`, most
> significant key first. `by` must be a `rows`/`columns` dimension or a `values`
> measure the report selects (anything else is an authoring error). A selected
> date dimension already sorts ASCENDING, so a month-bucketed matrix reads
> left-to-right with no `order`; list the `columns` key first when the
> across-axis sequence matters.
> **`hideSubtotals: true`** draws a `summary` with two or more `rows` as one line per
> group and the grand total, with no heading and subtotal per outer level. Set it
> when the further `rows` only describe the first, one value each, such as an item's
> code and unit: `rows: ['item', 'item_code', 'unit'], hideSubtotals: true`.
> **`hideZeroRows: true`** leaves out the rows whose every number is 0, on the page and
> in the export, never by a filter of your own; totals and subtotals do not change.
> Refused beside `chart.showEmptyGroups`.
> A `joined` report sets `order`, `hideSubtotals` and `hideZeroRows` per block
> (`blocks[].order`), never on the container.
> **`exportOptions`** declares the download, never who may download — that is the
> base object's permission-set `allowExport`.
> **`userFilters: { dimensions: ['warehouse', 'item_group'] }`** gives the reader a
> record picker per dimension above the report, so one report serves every
> warehouse. Each names a dataset dimension (not an object field; a list view's
> `fields` key is refused) whose field is a `lookup`, `master_detail`, `tree` or
> `user`, in `rows` / `columns` or not; a period is `dateRange`. Where the
> object pointed to has a `tree` field, a choice covers the records below it
> too, up to 1,000; past that the report shows a message, not numbers. A
> `joined` report and its blocks refuse `dateRange`, `exportOptions` and
> `userFilters`.
> **`seriesBy`** splits the one `yAxis` measure into a series per value of a second
> dataset dimension: the chart's own split, where a second `columns` dimension
> only pivots the table. It names a declared dimension (publish refuses an unknown
> name) other than `xAxis`, and is refused on the single-series types
> `pie` / `donut` / `funnel` / `treemap` / `sankey`; with it,
> `series[].name` names one of its values.

---

## Analytics Cubes — Semantic Layer

A `Cube` exposes named **measures** (aggregates) and **dimensions**
(groupings). Register under `defineStack({ analyticsCubes: [...] })`.

<!-- os:check -->
```typescript
import { defineCube } from '@objectstack/spec/data';

export const opportunityCube = defineCube({
  name: 'crm_opportunity',
  title: 'Opportunities',
  sql: 'opportunity',
  public: true,
  measures: {
    count: { label: 'Count', type: 'count', sql: '*' },
    amount: { label: 'Total Amount', type: 'sum', sql: 'amount', format: 'currency' },
  },
  dimensions: {
    stage: { label: 'Stage', type: 'string', sql: 'stage' },
    close_date: { label: 'Close', type: 'time', sql: 'close_date',
                        granularities: ['day', 'week', 'month', 'quarter', 'year'] },
    account_industry: { label: 'Industry', type: 'string', sql: 'account.industry' },
    owner: { label: 'Owner', type: 'string', sql: 'owner' },
  },
});
```

### Cube Rules

1. **`sql` = object name** (e.g. `'opportunity'`), never raw SQL.
2. **Always declare `granularities`** on `time` dimensions so dashboards can
   bucket by day / month / quarter without ad-hoc queries.
