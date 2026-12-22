---
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
---

fix(driver-sql): a federated read that names its columns works on Oracle and SQL Server

Clause-②: no
Metadata-protocol: none

A read with `fields` (or `?select=`) on an imported table now selects the remote columns `external.columnMap` names. It sent the field names, so on Oracle and SQL Server the statement failed with 500: the Console list of such a table, an edit or delete of a row, and a lookup to one were refused.

A read that names a column the remote table does not have now behaves on Oracle and SQL Server as on the other databases. An unknown field in the projection or the sort no longer costs the rows, and an unknown filter, `groupBy` or distinct field is refused with 400 instead of 500. `explain` on a mapped object plans the statement the read runs.

When the database fails while a write checks the record a lookup, user or master-detail field names, the write is now refused with that fault. It used to answer `reference_not_found`, as if the record did not exist. A record the caller may not read still answers `reference_not_found`.
