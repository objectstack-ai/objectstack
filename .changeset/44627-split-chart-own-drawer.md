---
"@object-ui/plugin-charts": minor
"@objectstack/spec": minor
"@object-ui/core": patch
"@object-ui/types": patch
---

Clause-②: no
Metadata-protocol: semantic

fix(ui): a split chart on a page opens the records of the clicked segment

A chart on a page that opens its own drawer and is split by a second dimension listed the records of the whole category, or of the whole chart when it named no `xAxisKey`, under the name of the one segment that was clicked. The drawer now lists that category and that series by their stored values, so two customers of one name open their own records, and the segment without a value opens the records without one.

**What changes for a `drillDown.filter` you wrote.** It is still used as it is, but on such a chart `${event.category}` and `${event.series}` now give it the stored values, which is what the records are compared with. Before, they gave the labels, which match no lookup and no option whose label differs from its value. If your filter compares a field with the label, write `${event.categoryLabel}` and `${event.seriesLabel}` instead. A title still shows the labels under either name.

**A click that names no series** (beside the bars, or on a funnel stage) opens nothing when that filter reads `${event.series}` or `${event.seriesLabel}`. Before, the condition was dropped and the drawer listed records of every series. A filter that reads the category alone opens as before.

The descriptions of `drillDown` and `drillDown.filter` in `@objectstack/spec`, `@object-ui/types`, `@object-ui/core` and the component manifest now say this. No key is added or removed, and a chart with one grouping is unchanged.
