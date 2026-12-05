---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on MySQL, `os migrate plan` / `apply` now converts a TEXT column to the `varchar(n)` its field declares, so an index over that column can be built

Clause-②: no
Metadata-protocol: none

Who sees it: a MySQL deployment with a text field that was created without a `maxLength`, later gained one, and is now part of an index.

- **Before:** the column stayed `TEXT`, because the schema sync never changes an existing column's type. MySQL refuses to index a `TEXT` column, so the index was never created. No drift entry reported the column, and the only remedy was a hand-written `ALTER TABLE … MODIFY`.
- **Now:** `os migrate plan` reports a `narrow_varchar` entry for the column, at category `needs_confirm`. It first counts the rows whose value is longer than `n`:
  - **No such rows:** the entry is a warning. `os migrate apply` converts the column to `varchar(n)` and keeps its NOT NULL, DEFAULT, character set, collation and comment. The next boot creates the index.
  - **Some rows are too long:** the plan names a count and up to five row ids, and `os migrate apply` refuses the entry. The column stays `TEXT` until those values are shortened or the field declares a larger `maxLength`.
- The apply step checks the rows again just before it alters the column. It runs under strict SQL mode, so a value written after the plan cannot be truncated, and it waits a bounded time for the table's metadata lock.
- **An artifact-pinned boot** applies every entry that is not `destructive`, so it converts a clean column at boot and skips a dirty one with a warning. The entry is never `destructive`, so the boot is never refused for it.
- PostgreSQL and SQLite are unchanged: both can index a `text` column.
- The error logged when MySQL refuses such an index now names `os migrate plan` / `apply` instead of a hand-written `ALTER TABLE`.
