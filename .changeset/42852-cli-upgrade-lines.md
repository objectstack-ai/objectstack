---
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

fix(runtime,cli): the first `os start` on a new database logs no false database error, and `os dev` no longer promises an in-place upgrade it then refuses

Clause-②: no
Metadata-protocol: none

- **A new, empty database.** The first `os serve`, `os start` or `os dev` on it could log `DATABASE_ERROR` with `no such table: sys_migration`, although the server started normally. The protocol 19 start-up check now first asks the database whether that table exists, and reads it only when it does. A read of `sys_migration` that fails on a database that has the table is reported as before.
- **A PostgreSQL development database from 17.x.** `os dev` said that it upgrades the database in place, keeping a copy first, and on the next line that it does not. It now says the first only for a local SQLite file. For any other database it prints only the second message, which says to run the two migration commands yourself.
