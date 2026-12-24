---
"@object-ui/plugin-charts": patch
---

Clause-②: no
Metadata-protocol: none

fix(ui): a split chart on a page opens the records of the clicked segment

A chart on a page that opens its own drawer and is split by a second dimension listed the records of the whole category, or of the whole chart when it named no `xAxisKey`, under the name of the one segment that was clicked. The drawer now lists that category and that series by their stored values, so two customers of one name open their own records, and the segment without a value opens the records without one.

A `drillDown.filter` you wrote is still used as it is. On such a chart `${event.category}` and `${event.series}` now give it the stored values, which is what the records are compared with; before, they gave the labels, which match no lookup and no option whose label differs from its value. The labels are in `${event.categoryLabel}` and `${event.seriesLabel}`. A title still shows the labels under either name.
