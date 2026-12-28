---
'@objectstack/objectql': patch
---

perf(objectql): an install creates its tables in one call where the database driver takes a list

Clause-②: no
Metadata-protocol: none

Installing an app checks the table of every object of the deployment (`ObjectQL.syncSchemas()`). It asked the driver for one object at a time, several round trips each on a remote Turso database, about 390 in all for a small app. A driver that declares `supports.batchSchemaSync` now gets the whole list in one `syncSchemasBatch` call, as it does when the server starts, which takes about ten.

If the driver refuses the list, one warning is logged and the objects are synced one by one, so a table that cannot be created is still named in its own error and the others are created. Drivers that do not declare it (SQLite, PostgreSQL, MySQL) are called as before.
