---
'@objectstack/service-analytics': minor
---

feat(analytics): a dataset selection can leave out the groups whose every number is 0

Clause-②: yes
Metadata-protocol: none

`hideZeroRowsBy` names the selected dimensions that make one row. The executor leaves out a row when every selected measure and every comparison column in it is 0 or empty, before `order`, `limit` and `offset`, so a page is full. `totals` are aggregated without it. A name that the selection does not group by is refused (`DATASET_INVALID`).

A sum counts as 0 when it rounds to 0 at the decimal places its field declares, else at its currency's fraction digits, so `0.1 + 0.2 - 0.3` is 0 on every database. An average, a derived measure and a sum over a field that declares no decimals are judged at six places; a count, a minimum and a maximum only at 0 itself.

A selection with the member reads every group before the page is cut. A selection without it runs the statement it ran before.
