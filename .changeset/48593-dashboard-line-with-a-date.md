---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
'@object-ui/core': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/console': patch
---

fix(dashboard): a table line with a date opens the records it counts, and an empty dimension shows its `nullLabel`

Clause-②: yes (widening)
Metadata-protocol: none

- A dataset dimension over a date with no `dateGranularity` was left out of the list behind a line: a line for one person and one day opened that person's records of every day. The dataset answer now states such a line's own range in `drillRanges` (the day on a `date` field, the millisecond on a `datetime` one), and the list keeps to it.
- A line whose date is empty opens the records with no date, for a date bucketed by month or quarter too. It used to open those of every date.
- Where a dimension of the line cannot be stated as a condition, the click says that the records cannot be listed from here. It used to list more records than the line counts.
- A table and a cross-tab show the `nullLabel` of a dataset dimension for its empty value, in the reader's language, as charts and reports do. It was a dash. Sorting does not change.
- `@object-ui/core` exports `datasetDrillEmptyDates` and `datasetDimensionText`, and `buildPivot` takes the result columns as an optional last argument.
