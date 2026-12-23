---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a save whose COMMIT stored nothing is an error, not a success

Clause-②: no
Metadata-protocol: none

On PostgreSQL, a statement that fails inside a transaction aborts the whole transaction, even when the code that issued it catches the error. The COMMIT that follows then succeeds as a command but answers `ROLLBACK`: nothing is stored. The driver did not read that answer, so a save whose after-save flow or `after*` hook hit a database error and handled it answered 201 with a record id, and the record did not exist. The commit now refuses with `DATABASE_ERROR` (status 500).

A COMMIT that the database refuses outright was lost the same way, on every dialect: a deferred constraint judged at commit, a connection that died, or SQLite answering `SQLITE_BUSY`. It now reaches the caller as the database's own error, and on SQLite the refused transaction is rolled back rather than left open on the connection.

No setting changes. A save that starts to fail after this upgrade was losing its record before it. The cause is the database error logged just ahead of it, usually in a flow or hook that runs with the save.
