---
"@object-ui/core": patch
"@object-ui/plugin-charts": patch
"@object-ui/plugin-dashboard": patch
"@object-ui/plugin-report": patch
---

fix(ui): a chart keeps two customers of the same name apart

Clause-②: yes (widening)
Metadata-protocol: none

When two records have the same name, for example two customers called Acme, a chart split by customer drew one series for both and left one of the two numbers out, on a dashboard and in a report. In a pie, bar or funnel by customer both were drawn, but a click on the second one opened the records of the first.

Each record now has its own series, legend entry, bar or slice, and a click opens the records of that customer only. The two still read alike.

For developers: `buildChartSeries` and `findChartSeriesRow` take an optional `bucketRows`: the rows to key groups by, from `datasetBucketRows`. The dashboard chart, the report chart and the dataset-bound `object-chart` pass it. The label is still what the chart draws. An answer without the stored values draws what it drew before, and the console now says when a second value for one mark is left out.
