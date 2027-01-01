---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a period written as instants adds no empty month over a `date` field

Clause-②: no
Metadata-protocol: none

A chart or report by day, week, month, quarter or year over a `date` field fills the
buckets that hold no record. When its period was given as instants
(`2026-04-01T00:00:00.000Z` to `2026-04-30T23:59:59.999Z`), the fill read them in the
workspace's time zone while the query read the days they are written on. East of UTC the
answer had one bucket too many at the end, west of UTC one at the start, with 0 in it, or
with the unchanged balance for a balance measure. The fill now reads the same days as the
query, for a `dateRange` and for a filter.

Nothing changes for a `datetime` field, for a period given as plain days, or for a preset.
