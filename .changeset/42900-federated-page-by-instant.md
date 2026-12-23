---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on SQL Server and Oracle, paging a federated table by a date-time column returns every row once

Clause-②: no
Metadata-protocol: none

A read that pages with a cursor on a `datetime` field ("later than the last `updated_at`, or equal to it with a greater id") skipped rows and repeated others on a federated SQL Server or Oracle table whose column stores finer than the millisecond (`datetime2(7)`, `TIMESTAMP(6)` and the like), with no error. PostgreSQL had the same defect and was fixed first.

`find` now sorts such a column at the millisecond a read presents, then by the remaining sort keys and the id. Rows stamped within the same millisecond therefore come back in id order (or in the order of your next sort key), no longer in the order of the digits your application never sees. This holds for every sorted read, with or without a filter.

An index on the sorted column is still used for a page, and on Oracle an index on a `TIMESTAMP WITH TIME ZONE` column now serves the page where it did not before. A page that no index can serve evaluates the filter up to three times and can take up to about four times as long as before; a very deep `offset` costs more too, so prefer a cursor there.

On PostgreSQL, a page sorted by a `datetime` field whose filter carries more than about 21,800 values is served again; the earlier fix there sent more parameters than PostgreSQL accepts.

Which columns are finer than the millisecond is read from the remote catalog, once per table while the server runs. If a column that kept the millisecond or less is widened on the remote system, restart the server to have it sorted this way. Columns that store the millisecond or less keep the statement they had.

Not covered: a SQL Server column of the older `datetime` type, whose steps are 3.33 ms. A filter on such a column still misses or repeats rows at its own bound, whatever the sort.
