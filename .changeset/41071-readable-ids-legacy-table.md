---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a read through a `controlled_by_parent` master in the legacy `namespace__name` form returns its rows instead of failing with `no such table`

Clause-②: no
Metadata-protocol: none

A composed `ReadableIds` leaf names its parent object, and the SQL driver used that name as the table. An object in the legacy `namespace__name` form is stored in a table without the namespace (`crm__account` is stored in `account`). So a subquery over such a parent named a table that does not exist, and the whole statement failed. For example, a member listing the details of a `controlled_by_parent` object whose master is legacy-named got a database error instead of the rows its master grants.

The driver now addresses the parent by its storage name, the name every other read of that object already uses. This covers the leaf's subquery, the related table of a grouped aggregate over a relation, and the catalog readings primed before either compiles (the PostgreSQL key type, SQL Server GUID columns and Oracle `RAW(16)` uuid columns), so a prime and its compile read the same table. Objects whose name is their table answer exactly as before.
