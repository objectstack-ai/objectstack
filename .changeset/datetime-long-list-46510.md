---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a filter on a datetime field answers a list of any length with `$in` and `$nin`

Clause-②: no
Metadata-protocol: none

A list view, report or API filter that matched a datetime field against a long list of values failed as a server fault: from about 1,000 values on SQLite, above 32,767 on PostgreSQL, and at 70,000 on MySQL too. It now answers the records. Each value still matches the millisecond it names, and a list of at most 500 values sends the statement it sent before.
