---
'@objectstack/service-analytics': patch
---

fix(analytics): a trend that states its period in its own filter draws the empty buckets at the edges of that period

Clause-②: no
Metadata-protocol: none

A chart grouped by month, week or day already had the empty buckets between its first and last returned bucket filled. The empty ones at the start and the end of its period were filled only when the period was the axis's own `dateRange`. A dashboard widget that states its period in its `filter` lost them: a twelve-month trend with data in three months drew the span between those three.

Each bound the selection's `runtimeFilter` states on the axis's own field is now an edge that is filled, with `0` for a count or a sum. It is read as the query reads it: `$gte`, `$gt`, `$lt`, `$lte` and `$between`, at the top level or under `$and`, placeholders resolved, days in the query's time zone.

- A side the filter does not state is not filled. `close_date: { $gte: '{12_months_ago}' }` now starts at its first month and still ends at the last month that holds a row. Add `$lte: '{today}'` to draw the period to today.
- A bound under `$or` or `$not`, on another field, on a field reached through a reference, or in the dataset's own `filter` adds nothing.
- When the axis also has a `dateRange`, the fill covers the narrower of the two periods.
- A period that no row falls in still answers no rows, and a selection with a `limit`, an `offset` or an order on a measure is not filled, as before.
