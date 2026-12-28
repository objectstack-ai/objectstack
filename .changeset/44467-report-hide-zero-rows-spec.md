---
'@objectstack/spec': minor
---

feat(report): `hideZeroRows` leaves out the rows whose every number is 0

Clause-②: yes
Metadata-protocol: added

A report over sums listed every group that holds records, so an item whose receipts and issues cancel out stood in a stock report as a row of zeros.

- **`ReportSchema.hideZeroRows`** and **`blocks[].hideZeroRows`** (optional boolean, off unless set): a row is left out when every number in it is 0 or empty, comparison columns and the cells of a `matrix` row included. Totals and subtotals do not change.
- It is refused together with `chart.showEmptyGroups`, which adds the groups this switch leaves out, and on the container of a `joined` report, which sets it per block. Each refusal names the key to move or delete.
- **`DatasetSelectionSchema.hideZeroRowsBy`** (a non-empty list of selected dimensions) is what the report posts to `POST /analytics/dataset/query`: the dimensions that make one drawn row. A server that does not know the member refuses the selection, so upgrade the server with the Console.
- The description of `ReportSchema.dateRange` says what a custom period with one date counts.

A report or a selection without the new key parses and answers as before.
