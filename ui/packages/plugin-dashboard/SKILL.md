---
name: plugin-dashboard
description: Skill notes for @object-ui/plugin-dashboard, the server-driven dashboard renderer — repo-internal package notes, not part of the published skills catalog.
metadata:
  # Hides this file from `npx skills add` discovery: every SKILL.md outside the
  # published `skills/` catalog carries this marker.
  internal: true
---

# @object-ui/plugin-dashboard — Skill notes

Server-driven dashboard renderer. Consumes `DashboardSchema` (from
`@objectstack/spec`) and renders a grid of widgets (metric, gauge, chart,
table, pivot, etc.) with drag/resize, drill-down, and async data binding.

> **Authoring shape (ADR-0021).** Dashboard widgets bind a semantic-layer
> `dataset` and select its `dimensions` + `values` by name — that is the only
> author-facing analytics shape. The pre-ADR-0021 inline query
> (`object` + `categoryField` + `valueField` + `aggregate`, pivot
> `rowField`/`columnField`) was removed at `@objectstack/spec` 9.0.0 and is a
> hard error under `DashboardWidgetSchema.strict()` (framework#3251). Examples
> below use the dataset shape.

## Period-over-period comparison (`compareTo`)

Any dataset-bound widget (metric / gauge / chart / table / pivot) can opt into a
period-over-period comparison by adding a `compareTo` field. The dataset
executor re-runs the same selection over the shifted window and attaches a
`<measure>__compare` column to each row, which the widget shows as:

- For **metric** & **gauge** widgets, a delta percentage surfaced as a `trend`
  indicator (overrides any static `trend` prop).
- For **chart** widgets (line / area / bar / horizontal-bar / combo), a muted
  second series (dashed line, lower fill opacity). Pie, donut, funnel and
  scatter charts ignore `compareTo`.
- For **table** widgets, a comparison column beside each compared measure.
- For a **pivot** cross-tab (`type: 'pivot'` with ≥2 dimensions), the comparison
  is stacked **inside** the cell — current value on top, comparison value and
  delta beneath in smaller type — because those columns are already
  `bucket × measure` and a comparison column would double the width. Row,
  column and grand subtotals stack it the same way, and one caption names the
  window for the whole table (objectui#3614).

Nothing is opted into per render path: every path detects the comparison from
the `<measure>__compare` column in the returned data, so a selection the
executor sent no comparison for renders exactly as it does without `compareTo`.

**CSV export is data, not a picture of the table.** The export always emits a
flat `<measure>__compare` column per compared measure — including the cross-tab,
whose display stacks them — so exported cells stay bare numbers a spreadsheet
can compute on.

### Accepted value

`compareTo` is an object — the analytics executor's own contract
(`DatasetSelection.compareTo`, objectstack#5011). It is a plain **strict**
object, so an unknown key is rejected rather than ignored:

```ts
{ kind: 'previousPeriod' | 'previousYear', dimension?: string }
```

| Key | Meaning |
|---|---|
| `kind: 'previousPeriod'` | The window just before the current one, by the one rule every surface reads (`previousWindow`, `@objectstack/spec`): a window of **whole calendar months** (a month, a quarter, a year, February to April) steps back by that many months, so March is compared with February; **any other window** (a week, the last 30 days, a hand-picked range) steps back by its number of days. |
| `kind: 'previousYear'` | The same window shifted back one calendar year. Date macros are read one year back, and a hand-picked range moves its own dates: 3 to 20 December 2026 is compared with 3 to 20 December 2025. A window that starts or ends on 29 February starts or ends on 28 February the year before. In a chart by day, 29 February has no point to compare with, in either direction, unless its days go n-th beside n-th (below); a total still counts it. |
| `dimension` | Optional. Names the dataset time dimension whose window is shifted. **Omit it** unless the widget's window covers more than one date field — the executor resolves it, and says so loudly (listing the candidates) when there is not exactly one. |

The earlier spellings are retired: the bare strings `"previousPeriod"` /
`"previousYear"` are now `{ "kind": "previousPeriod" }` / `{ "kind":
"previousYear" }`, and the `{ "offset": "…" }` form is gone. `{ offset: '1y' }`
is `{ kind: 'previousYear' }`; `'7d'` / `'1M'` have no faithful equivalent —
state that window on the widget's own `filter` and ask for
`{ kind: 'previousPeriod' }`.

### The window has to be a bounded date range

A period-over-period comparison is only defined against a **bounded** window,
so the widget's `filter` must date the measure with both ends —
`{ "$gte": …, "$lte": … }` on a date field (a date-macro pair, or the
dashboard's own date-range filter bound to that widget). The renderer lowers
that window into the dataset query's time dimension for the executor to shift.

A half-open `{ "$gte": … }` or an exclusive `$lt` leaves nothing to shift, and
the widget surfaces the executor's error instead of rendering a comparison that
silently isn't one. A filter that dates nothing at all is no error: the widget
asks for no comparison and shows its numbers alone, because a reader brings that
about by picking All time. An `object-metric` tile and an
`object-chart` (the inline path, no dataset) read an exclusive `$lt` as an end
too; with no window closed on both ends they draw their number without a
comparison (`previousYear` still moves a date macro that stands alone, unless the
filter also bounds a date field by a date written by hand, with an open end or
inside `$or`: that date would not move with it).

#### Which days the window is

The days are those of the workspace's time zone, for every widget, on a dataset
or on an object: `windowDays` (`@objectstack/spec`) is the one rule the server
and the Console read.

- A bare day (`2026-03-01`) is a day of the workspace.
- Bounds written with a time cover days of the workspace when the start is the
  first moment of one. In Shanghai, `2026-02-28T16:00:00Z` to
  `2026-03-31T15:59:59.999Z` is March, compared with February. With `$lt` the end is
  `2026-03-31T16:00:00Z`; as an inclusive end that is the first moment of 1 April.
- Bounds that are the ends of days in UTC, and not in the workspace, cover UTC
  days, and are compared with the UTC days before them. London in winter opens a day
  with UTC, so there the end decides.
- **A start partway through a day** (`{24_hours_ago}`, `2026-03-10T10:00:00Z`) has
  no days to step back by, and with `previousPeriod` the two paths part here: an
  `object-metric` tile and an `object-chart` draw no comparison, and a widget on a
  dataset compares with the same length of time just before the window, or with
  whole days when it is cut into days, weeks or longer. With `previousYear` a
  window of date macros is compared with the same hours a year earlier on both.
- On a `date` field a bound with a time is the day it is written on. `$gt` with a
  bare day starts on the next day on a `date` field, and on that day itself on a
  `datetime` field.

### Trend label i18n

The label names the window compared with, read off the window itself and never
off how the filter spells it. A tile, a chart legend, a table column and a report
show the same words for the same window:

| Current window | Translation key | English |
|---|---|---|
| one calendar month | `dashboard.trend.vsPreviousMonth` | vs previous month |
| a calendar quarter | `dashboard.trend.vsPreviousQuarter` | vs previous quarter |
| a calendar year (January to December) | `dashboard.trend.vsPreviousYear` | vs previous year |
| anything else | `dashboard.trend.vsPreviousPeriod` | vs previous period |

`kind: 'previousYear'` always uses `vsPreviousYear`.

### A value the earlier window does not have

March has days February lacks. A bucket with no counterpart in the earlier window
has **no** compared value: a gap in the line, no bar, an empty cell, no delta. It
is never shown as 0.

### Metric example

```json
{
  "id": "revenue",
  "type": "metric",
  "dataset": "order_metrics",
  "values": ["revenue"],
  "filter": {
    "created_at": {
      "$gte": "{current_quarter_start}",
      "$lte": "{current_quarter_end}"
    }
  },
  "compareTo": { "kind": "previousPeriod" }
}
```

Renders a KPI card showing this quarter's revenue with a `↑ 12.5% vs previous quarter`
delta sourced from the same dataset query run against the quarter before. (The `revenue`
measure — its aggregate, field, format, and currency — is declared once on the
`order_metrics` dataset, not inline on the widget.)

### Chart example (year-over-year line)

```json
{
  "id": "orders-trend",
  "type": "line",
  "dataset": "order_metrics",
  "dimensions": ["created_at"],
  "values": ["order_count"],
  "filter": {
    "created_at": {
      "$gte": "{current_year_start}",
      "$lte": "{current_year_end}"
    }
  },
  "compareTo": { "kind": "previousYear" }
}
```

Renders a line of monthly order counts for the current year with a dashed,
50%-opacity overlay of last year's counts on the same axis. Each earlier
date group is drawn beside its counterpart, in a dataset chart and in an
`object-chart` alike: the n-th group of the earlier window beside the n-th of the
current one, and with `previousYear` the group of the same date a year on. A
group with no counterpart (29 to 31 January beside February) is not drawn. An
`object-chart` reads date words one year back, where a window such as this week
can start on another date; its days and weeks then go n-th beside n-th.

### Naming the dimension (only when the window is ambiguous)

```json
{ "compareTo": { "kind": "previousYear", "dimension": "created_at" } }
```

Needed only when the widget's filter dates more than one field, so the executor
cannot tell which window to shift. With a single dated field, omit `dimension`
— hard-coding one that the dataset does not date is how a comparison ends up
running over a window nobody asked for.

### When NOT to use `compareTo`

- Filters whose date condition is not a closed `$gte`/`$lte` window — a
  one-bound YTD `{ $gte: '{current_year_start}' }`, an exclusive `$lt` bound,
  a single day. There is no window to shift, and the widget reports that
  instead of rendering a comparison. Date the widget with a closed pair (a
  date-macro `$gte`/`$lte` pair, or a dashboard date-range filter bound to it)
  or omit `compareTo` entirely. A filter that dates **nothing** on the compared
  field — the reader picked All time on the dashboard date filter — is not an
  error: the widget asks for no comparison and shows its number with no badge.
- Pie / donut / funnel charts — comparison overlays are not visually
  meaningful and are silently ignored.
- Scatter charts, and the `bubble` widget type that renders as one — a scatter
  binds ONE measure to its y axis, so an overlay could only be drawn on the
  primary's own y. `compareTo` is ignored until scatter can project a second
  measure (objectui#7194 option A); ruled in objectui#7402.

## Related

- Date macros: `@object-ui/core` → `resolveDateMacros`
- Comparison utilities: `@object-ui/core` → `shiftFilterByCompareTo`,
  `comparePeriodLabelKey`, `compareToTrendLabelKey`, `CompareToConfig`
- The rule: `@objectstack/spec` → `previousWindow`, `windowDays`
- Spec: `@objectstack/spec` → `DashboardWidgetSchema.compareTo`
