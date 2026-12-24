---
"@object-ui/core": patch
"@object-ui/data-objectstack": patch
"@object-ui/plugin-dashboard": patch
"@object-ui/plugin-report": patch
---

fix(ui): a report or dashboard cross-tab keeps two customers of the same name apart

Clause-②: yes (widening)
Metadata-protocol: none

When two records have the same name, for example two customers called Acme, a cross-tab in a report or on a dashboard drew one row or column for both and left out one of the two numbers, so the table no longer added up to its own total. A report with two or more grouping levels put both under one heading with one subtotal.

Each record now has its own row, column, heading and subtotal, and the drawn numbers add up to the total. A click on a number opens the records of that customer only. The two still read alike on the page, as they already do in a plain report table. The export writes the same rows and columns.

For developers: `queryDataset` of the data adapter now also returns `drillRawTotals`, the stored values behind each total, when the server sends it. `@object-ui/core` exports `datasetBucketRows`, which gives the rows a grouped layout must build its keys from.
