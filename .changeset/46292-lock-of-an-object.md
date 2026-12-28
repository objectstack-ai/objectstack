---
"@objectstack/spec": patch
"@objectstack/driver-sql": patch
"@objectstack/driver-turso": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

feat(driver-sql): a transaction can hold a lock named by an object

`IDataDriver` gains one optional member, `objectLockFor(object)`, and `@objectstack/spec/contracts` the types `DriverObjectLockMode`, `DriverObjectLockRequest` and `DriverObjectLockAnswer`. It keeps two kinds of writers in order where no row stands for both: many transactions hold the lock `shared`, one holds it `exclusive`, and it ends with the transaction. The answer carries the isolation level the transaction runs at.

- PostgreSQL takes a transaction-level advisory lock: one statement when it is free. A request waits up to the bound its caller gives, and then fails with `LOCK_CONFLICT` (409), which can be sent again.
- Its bound and its turn-taking read the two-number form of `pg_advisory_xact_lock` alone. The one-number locks that `@objectstack/metadata-protocol` takes for its own writes, and any other of that form, wait as they did.
- SQLite and Turso in local mode need no lock and send nothing.
- MySQL 8.0.1 or later locks a row of a table of its own; its entry in this same release says how. An older MySQL, MariaDB, TiDB, SQL Server, Oracle, CockroachDB and a remote or replicated Turso database answer `undefined`: they do not keep the order.

A driver that leaves the member out needs no change. Nothing in the platform asks for the lock yet.
