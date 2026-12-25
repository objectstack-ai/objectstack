---
"@objectstack/spec": minor
"@objectstack/objectql": patch
"@objectstack/driver-sql": patch
"@objectstack/driver-turso": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

feat(driver-sql): a locked read can leave out the rows another transaction holds instead of waiting for them

A driver's `find()` takes a new option, `skipLockedRows`, beside `lockRows`: a row that another transaction holds is left out of the answer, and every row that does come back is locked. A driver declares it with the new capability `supports.skipLockedRows`.

`SqlDriver` keeps it on PostgreSQL, on MySQL from 8.0.1 and MariaDB from 10.6, and on SQLite, which has one write lock for the whole file: while another connection is writing, the answer is empty. A request that cannot be kept is refused and never waits: `NOT_IMPLEMENTED` (501) on SQL Server, Oracle, TiDB and older MySQL or MariaDB servers, and from the engine for a driver that does not declare the capability; `PRECONDITION_REQUIRED` (428) without `lockRows` or without a transaction. Turso declares it in local mode only.

Nothing changes for a read that does not ask for it.
