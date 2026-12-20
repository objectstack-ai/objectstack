---
'@objectstack/driver-sql': patch
---

fix(driver-sql): the dev/serve boot names each MySQL or MariaDB table that still compares text loosely, with the statement that converts it

Clause-②: no
Metadata-protocol: none

The `[schema-drift]` warnings a `pnpm dev` or `os serve` boot prints now include each existing MySQL or MariaDB object table that is still on a collation that ignores case, accents or trailing spaces, once per table, with the same `ALTER TABLE` statement `os migrate plan` shows. Before, only `os migrate plan` and an artifact-pinned boot listed such tables. The boot never runs the statement: to convert a table, take a backup and run it against the database yourself. PostgreSQL, SQLite and Turso print nothing new.
