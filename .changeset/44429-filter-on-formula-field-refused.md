---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a dataset, measure, widget, dashboard or report filter on a formula field is refused at build and publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered dataset-filter-on-formula-field-refused -->

**BREAKING** accept-set narrowing of `os validate` / `os build` and of the publish door for datasets, dashboards and reports. No schema changes; stored metadata still loads, and only its next publish is judged. No switch restores the old behaviour.

A `formula` field is computed when a record is read and has no stored column, so the dataset query already answers `400 INVALID_FIELD` when a filter names one. Such a filter still saved, passed `os validate` and published, and every report and widget that carried it showed the error instead of numbers. It is now an error where it is written, under one id per place:

- `dataset-filter-field-virtual`: a dataset's own `filter`, or a measure's `filter`;
- `widget-filter-field-virtual`: a dashboard widget's own `filter`;
- `dashboard-filter-field-virtual`: the effective field of the dashboard `dateRange` or of a `globalFilters` entry on a bound widget, `filterBindings` included, whatever the filter's type. A date filter on a formula was reported as `dashboard-filter-field-unknown` before; it now has this id;
- `report-filter-field-virtual`: a report's `runtimeFilter`, or a joined block's.

A path such as `batch.expires_on` is judged on the related object's field it ends on, so a path to a stored field passes. Not judged: a formula on an object of another package that the stack does not carry, a field that two packages define at the same priority, and the report a page metric tile opens (`drillDown.report`).

Fix: filter on the stored fields the formula reads, or keep the value in a stored field written when its sources change and filter on that. When a formula and a dimension share a name, the bare key means the formula: write the dimension's path as the key. A widget can leave a dashboard filter with `filterBindings: { NAME: false }`. `os explain <id>` prints each rule, and `os migrate meta --from 18` lists the entry `dataset-filter-on-formula-field-refused`.
