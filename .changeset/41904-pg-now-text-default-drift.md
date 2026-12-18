---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on PostgreSQL, a text column that still carries the old `NOW()` default is reported as drift and its default restated

Clause-②: no
Metadata-protocol: none

A field that declares `defaultValue: 'NOW()'` on a non-temporal type (`text`, `string`, `textarea`, …) gives a new PostgreSQL column a default that stores the UTC instant as text, `YYYY-MM-DDTHH:MM:SS.sssZ`, as SQLite and MySQL do. A table an earlier release built kept `DEFAULT CURRENT_TIMESTAMP` on that column, which stores the database server's local time as text (such as `2026-12-17 14:51:43.445089+08`) for every insert that omits the field, and the schema differ reported nothing.

The differ now reports that column as a `safe` `set_column_default` entry: `os migrate plan` lists it, and a boot with `autoMigrate: 'safe'`, a publish of the object or `os migrate apply` restates the default. Rows already stored in the server-zone spelling are not rewritten.

The recognition is exact: PostgreSQL only, the field declares `NOW()` on a single-valued non-temporal type, the column is `text` or `character varying`, and its default reads `CURRENT_TIMESTAMP` or `now()` in the catalog. A `timestamptz` column under a `datetime` field, and any other expression default, are left alone. SQLite and MySQL are unchanged.
