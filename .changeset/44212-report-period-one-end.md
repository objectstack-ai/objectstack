---
'@object-ui/plugin-report': patch
'@object-ui/i18n': patch
---

fix(report): a custom period with only one date filters by that date

Clause-②: no
Metadata-protocol: none

A report whose period chip was set to Custom with only an end date, or only a start date, kept showing the numbers of all dates, and nothing said that the date was not applied. One given end now filters by that end: an end date alone counts everything up to and including that day, a start date alone everything from that day on. The table, its totals, the chart, the export and the drill-down list all read the same dates. "Compare with previous period" still needs both dates. When the dataset cannot be read to apply the date, the report says so instead of drawing unfiltered numbers.
