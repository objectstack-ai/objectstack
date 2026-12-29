---
'@objectstack/spec': minor
'@objectstack/service-analytics': minor
'@object-ui/core': patch
'@object-ui/data-objectstack': minor
'@object-ui/plugin-charts': patch
'@object-ui/plugin-report': minor
---

feat(spec,service-analytics,ui): a balance measure grouped by its own date answers the balance of each month

A chart of the stock or the bank balance over time was refused. A measure with
`balance` can now be grouped by its own date with a bucket size
(`dateGranularity`), and answers the balance at the start or the end of each
bucket. There is no new metadata key.

Every bucket of the period and every group has its line, also a month without
movement and an item that did not move. Sorting and the row limit apply after
that. A total without the date takes the balance at the same end of the
whole period.

One answer holds at most 250,000 lines (groups times buckets). A larger one, the
date without a bucket size, and the date in two columns at once are refused with
`400 DATASET_INVALID`.

A click on such a number opens the records up to the end of its own bucket:
`balanceDrillRanges` has a range per row. The dataset answer states the ranges of
the totals in a new key, `balanceDrillTotals`, aligned to `totals` as
`drillRawTotals` is. A subtotal of a report opens the records of the total it
shows, and the line of undated records, which has no balance, opens nothing.

Clause-②: yes (widening)
Metadata-protocol: added
