---
"@objectstack/spec": minor
"@objectstack/objectql": patch
"@objectstack/driver-sql": patch
"@objectstack/driver-turso": patch
"@objectstack/plugin-sharing": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

feat(driver-sql): a locked read can leave out the rows another transaction holds instead of waiting for them

A driver's `find()` takes a new option, `skipLockedRows`, beside `lockRows`: a row that another transaction holds is left out of the answer, and every row that does come back is locked. A driver declares it with the new capability `supports.skipLockedRows`.

`SqlDriver` keeps it on PostgreSQL, on MySQL from 8.0.1 and MariaDB from 10.6, and on SQLite, which has one write lock for the whole file: while another connection is writing, the answer is empty. A request that cannot be kept is refused and never waits: `NOT_IMPLEMENTED` (501) on SQL Server, Oracle, TiDB, older MySQL or MariaDB servers, SQLite through `node-sqlite3` and knex's CockroachDB client; `PRECONDITION_REQUIRED` (428) without `lockRows` or without a transaction. Turso declares it in local mode only; the WebAssembly SQLite driver declares it too, and has no second connection to skip for.

The option is for code that calls a driver itself. The engine refuses it on every verb (501), because its own writes would take a skipped row for one that is gone.

The line the sharing plugin logs at boot, on how it stores a rule's grant to a business unit, reads the new capability: on a database whose driver declares it, that line no longer names a lock that does not wait among its reasons. The answer is still one grant per person on every database.

Nothing changes for a read that does not ask for it.
