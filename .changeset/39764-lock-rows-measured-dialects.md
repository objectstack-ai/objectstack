---
'@objectstack/spec': patch
---

docs(spec): the `lockRows` capability's TSDoc names only the dialects its promise was measured on

Clause-②: no
Metadata-protocol: none

The TSDoc of `DriverCapabilities.lockRows` (`data/driver.zod.ts`) now says the promise is measured for `driver-sql` on PostgreSQL 16, MySQL 8.0 and SQLite, and not on SQL Server or Oracle, where that driver declares the bit too; it no longer states SQL Server behaviour as fact. It adds two facts a direct caller needs. A driver that does not declare the bit ignores `lockRows` when it is called directly, so the read comes back unlocked without a word. And a locking read needs more than read access: PostgreSQL wants the `UPDATE` privilege on at least one column, so a role holding only `SELECT` and `DELETE` has the read refused (`permission denied for table`); MySQL wants `DELETE` or `UPDATE` beside `SELECT`. Comment text only: no schema, `.describe()` string or behaviour changes.
