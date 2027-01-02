---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/objectql': patch
---

perf(driver-sql): a server start on PostgreSQL or MySQL reads the catalog once, not table by table

Clause-②: no
Metadata-protocol: none

- A start of an existing database no longer asks about each table on its own (is it there, its columns, its indexes, its invalid indexes). `SqlDriver` now has `syncSchemasBatch` and declares `batchSchemaSync` on PostgreSQL and MySQL, so the engine hands it all tables at once. It reads their columns and indexes in two statements, and the number of statements of an unchanged start no longer grows with the number of tables.
- What a start alters, refuses or reports is the same as before. The reading made ahead only settles "nothing to do": a table that is missing something, or differs, is read again first.
- A table that does not exist yet, a PostgreSQL table with an invalid index and a MySQL table with a `longtext` or a hash-shadow column are still read one by one.
- SQLite and Turso start as they did.
