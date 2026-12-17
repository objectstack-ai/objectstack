---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a `NOW()` default on a textual MySQL column stores the current instant

Clause-②: no
Metadata-protocol: none

On MySQL, a field whose column is `varchar(n)` or TEXT (the string and text families) and whose `defaultValue` is `'NOW()'` now gets a working column DEFAULT: the current instant as canonical UTC text, `2026-12-16T22:41:49.647Z`, the same text the SQLite driver stores for such a field. Before:

- a `varchar(n)` column (a `string`, `email`, `url`, `phone` or `password` field) was declared `DEFAULT CURRENT_TIMESTAMP`, which MySQL refuses on a non-temporal column, so `CREATE TABLE` failed with "Invalid default value" and the object had no table;
- a TEXT column got no DEFAULT at all: an insert that omitted the field stored NULL, and under `storage: { notNull: true }` it was refused ("Field … doesn't have a default value").

The DEFAULT is an expression, which MySQL 8.0.13+ and MariaDB 10.2+ accept on TEXT. A column added to a table that already holds rows fills those rows with the instant of the change. Tables created before this release keep the column they have; PostgreSQL, SQLite, temporal columns and literal defaults are unchanged.
