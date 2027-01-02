---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a driver that answers raw SQL with something other than rows no longer shows an empty report

Clause-②: no
Metadata-protocol: none

- The raw-SQL bridge of `AnalyticsServicePlugin` reads a row array, `{ rows }` or `[rows, fields]` as rows. Any other answer of a driver was read as no rows. It now raises `RAW_SQL_UNSUPPORTED`, as `null` already did: the report is answered by the aggregate path, or fails where there is none.
- No answer changes on a driver of this repository.
