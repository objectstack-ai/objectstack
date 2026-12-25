---
'@objectstack/spec': minor
'@objectstack/core': patch
'@object-ui/core': minor
'@object-ui/plugin-charts': patch
'@object-ui/plugin-dashboard': patch
---

fix(ui): a click on a chart over an object lists the records the bar counts (#45268, #45269, #45270)

Clause-②: yes (widening)
Metadata-protocol: none

- **The group without a value lists the records without a value.** A click on it, on an `object-chart` or an `object-pivot`, listed every record: its condition was a bare `null`, which a list request drops. It is now `{ $null: true }`, with `drillDown.filter` left out, with one that reads `${event.category}` (or a pivot's `${event.rowKey}` / `${event.colKey}`), and beside the chart's own filter.
- **A day, week, month, quarter or year lists the records of that range.** The clicked bar's key (`2026-11`) was compared with the date and the server refused it. The list is now asked for the range the bar was counted over: days on a `date` field, the bucket's UTC instants on a `datetime` field. A group with an `alias` filters by the field it groups, not by the alias.
- **The drawer's heading says the clicked group.** With several measures it adds the clicked one by its label; a measure without a label of its own is left out, so a column name such as `count` is not read out. A month reads as on the axis (`Nov 2026`). An authored `drillDown.title` reads the same values as before.
- **The group without a value has a name on the chart, `(None)`.** On a chart grouped by a date the axis left that group out but still drew its bar, so every bar stood under the next group's date.
- A click beside every bar opens nothing. It listed every record.

New exports: `bucketKeyToCalendarRange` and the type `BucketGranularity` on `@objectstack/spec/browser-safe`, and with `BUCKET_GRANULARITIES`, `isBucketGranularity` and `bucketDateKey` on `@objectstack/spec/data`. They moved there from `@objectstack/core`, which still exports all five. `DrillDefaults` in `@object-ui/core` takes an optional `categoryCondition`, the list condition a clicked category stands for.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key changes; every stored chart and pivot keeps its meaning -->
