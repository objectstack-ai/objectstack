---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on a federated SQL Server table, a filter on a `datetime` or `smalldatetime` column finds the row its value was read from

Clause-②: no
Metadata-protocol: none

SQL Server's older instant types are coarser than the millisecond a read presents: `datetime` holds 300 values a second, `smalldatetime` whole minutes. A filter sent both ends of a millisecond, and SQL Server rounded both to the same value. So `$eq` with a value just read found nothing, `$gt` returned the row it was read from, and an integration that pages by "later than the last one I read" stayed on the first row for ever, with no error.

Each end is now the first value the column can hold at or after it. Every filter operator on such a column selects by the instant a read shows you, in either direction. `$ne` and `$nin` exclude the row they name. A comparand between two values the column can hold equals no row. A comparand outside the type's range (before 1753 or 1900, after 2079) is answered instead of refused by SQL Server.

The statement keeps its shape and an index on the column is used as before. `datetime2` and `datetimeoffset` columns keep the statements and parameters they had.

Which columns are of these types is read from the remote catalog, once per table while the server runs, when a filter first compares something with an instant. If a column is changed to another type on the remote system, restart the server.
