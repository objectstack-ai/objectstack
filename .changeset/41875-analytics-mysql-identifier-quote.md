---
'@objectstack/service-analytics': patch
---

fix(service-analytics): dataset and cube queries run on MySQL — identifiers are quoted with backticks there, and MySQL's rows are read correctly

Clause-②: no
Metadata-protocol: none

On MySQL, every analytics query answered 500 `DATABASE_ERROR` (`ER_PARSE_ERROR`): the native-SQL statement wrote identifiers ANSI-style, `"name"`, and MySQL's stock `sql_mode` (no `ANSI_QUOTES`) reads that as a string literal. Dashboards, chart reports, Setup › System Overview and dataset questions all failed there, while PostgreSQL and SQLite worked.

- The native-SQL statement, and the read scope `compileScopedFilterToSql` returns when it is told the dialect is `mysql`, now quote every identifier with backticks on MySQL. `/api/v1/analytics/sql` echoes the same MySQL statement that runs. SQLite, PostgreSQL and SQL Server statements are byte-identical to before.
- The raw-SQL bridge now reads mysql2's `[rows, fields]` answer as its rows. Before, once a statement parsed, a MySQL query answered 200 with two empty rows in place of its result.

A host that wires its own `executeRawSql` against MySQL and names no `sqlDialect` still gets ANSI quotes: the statement is quoted for the dialect the `sqlDialect` hook names, which the plugin fills in from the driver by default.
