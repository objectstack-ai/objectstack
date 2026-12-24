---
'@objectstack/driver-sql': patch
---

fix(driver-sql): creating a record in an external table answers the stored record when `external.columnMap` spells the key column in another case

Clause-②: no
Metadata-protocol: none

On MySQL and MariaDB, when the column map of an external object spelled the key column in another case than the table does (`ID` for `id`), a create stored the record and then answered `500 DATABASE_ERROR`, so a retry stored it a second time. It now answers the stored record, for one record and for a list. On SQLite, the distinct values of a field mapped that way were all empty; they are now the stored values. On SQLite, MySQL, SQL Server and Redshift a map no longer has to spell a column as the table does. PostgreSQL and Oracle compare column names exactly, as before.

A field whose column `external.columnMap` gives to another field has no column of its own, and is refused with `400`. An update or a delete by such an `id`, an upsert whose conflict key is such a field, and a filter that names one are now refused before the statement is sent. PostgreSQL used to refuse the statement itself, which ended the caller's transaction, so every later step in it failed too. The refusal names the field as the object declares it and no longer shows an internal column name. A filter answers `INVALID_FILTER` at every door, `updateMany` and `deleteMany` included.
