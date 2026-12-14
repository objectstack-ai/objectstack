---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a dashboard compare widget whose date window lands on an undeclared dimension is refused at save and publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered dashboard-compare-date-key-undeclared-refused -->

**BREAKING** accept-set narrowing of the dashboard save and publish doors and of `os validate` / `os build`. `DashboardSchema` is unchanged; a stored dashboard still loads, and only its next save or publish is judged. No switch restores the old behaviour.

Once a widget with `compareTo` runs its comparison, it sends every closed date window of its filter to the dataset query as a time dimension, under the filtered field's name. Since the dataset query door refuses a dimension the dataset does not declare, such a dashboard saved and published clean and its comparison was refused when it rendered. A comparison runs when the filter can date the compared key: with no `compareTo.dimension`, whenever the filter dates anything; with one, only when the date range is bound to that key or the widget's own filter carries a date under it. A widget whose filter cannot date its named `compareTo.dimension` runs no comparison and is not judged. The rule `validateWidgetBindings` now reports the new error id `dashboard-compare-date-key-undeclared` for each such key, at the key:

- the dashboard date range (`dateRange.field`, `created_at` by default, or the widget's `filterBindings.dateRange` re-target), whatever `defaultRange` says, because the reader can pick a window at any time;
- each `{ $gte, $lte }` date window (ISO dates or date macros) at a conjunctive position of the widget's own `filter`.

A key that can be a dimension name must be a declared dimension's name. A related record's field (`account.founded_at`) is answered by exactly one `type: 'date'` dimension declared over it, as the dashboard renderer maps it. Not judged: a widget without `compareTo`, a chart of a family that ignores it (pie, donut, funnel, pyramid, scatter, bubble) unless it has no `dimensions` and draws as a number, and `globalFilters` entries.

Fix: declare a date dimension on the dataset named after the key, `{ name: KEY, field: KEY, type: 'date' }`, or for a related record's field one date dimension over it under any snake_case name. Pointing `compareTo.dimension` at another dimension is not a fix. `os explain dashboard-compare-date-key-undeclared` prints the rule, and `os migrate meta --from 18` lists the entry `dashboard-compare-date-key-undeclared-refused`.
