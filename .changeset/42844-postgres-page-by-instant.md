---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on PostgreSQL, paging by `updated_at` returns every row once

Clause-②: no
Metadata-protocol: none

A read that pages with a cursor on a `datetime` field ("later than the last `updated_at`, or equal to it with a greater id") skipped rows and repeated others on PostgreSQL, with no error. The filter compares an instant at the millisecond a read presents, but the sort used the microsecond PostgreSQL stores, so rows of one millisecond were sorted by digits the caller never sees.

`find` now sorts a `datetime` field at the millisecond on PostgreSQL, then by the remaining sort keys and the id. Rows stamped within the same millisecond therefore come back in id order (or in the order of your next sort key), no longer in the order of their hidden microseconds. This holds for every sorted read, with or without a filter.

An index on the sorted field is still used for a page. A page read on a field with no usable index evaluates the filter up to three times and can take two to three times as long as before; a very deep `offset` costs more too, so prefer a cursor there.

SQLite and MySQL store the millisecond itself: their answers and their SQL do not change. A federated SQL Server or Oracle table whose column is finer than the millisecond still has the old behaviour.
