---
"@object-ui/core": patch
"@object-ui/plugin-charts": patch
"@object-ui/plugin-dashboard": patch
---

The list behind a dashboard number holds exactly the records the number counts when the filter says "has no value" as `null`.

Clause-②: no
Metadata-protocol: none

A widget filter such as `{ $or: [{ read_on: null }, { read_on: { $lte: '{30_days_ago}' } }] }` was counted as written, but the list that opened on a press left the whole `$or` out and showed more records. The same happened to a `null` that stood alone or inside `$and`. The drill now hands the list `{ $null: true }` for each of them, on a number, a table row, a chart mark, a pivot cell and a report. "Open in list" carries a lone "has no value"; it is not offered for an `$or`, which a list address cannot say, where it used to open the wider list.

A pivot block, and a chart that plots its own rows, no longer drop such a condition of an object filter from their own read either, so their figures can become smaller and agree with their list.
