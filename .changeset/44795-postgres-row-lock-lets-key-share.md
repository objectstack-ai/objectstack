---
"@objectstack/driver-sql": patch
---

Clause-②: no
Metadata-protocol: none

fix(driver-sql): on PostgreSQL, a locked read no longer deadlocks with a transaction that only needs the row to stay

A read with `lockRows` takes `FOR NO KEY UPDATE` on PostgreSQL instead of `FOR UPDATE`: the engine's own count-up on a record (`increment`), an update by condition and a versioned batch read this way. Every writer still waits for the locked row: an update, a delete, another locked read. Only a key share, the lock a database foreign key takes on the row it points to, now passes. Before, two transactions that both held a key share on one row and then counted up on it waited for each other, and one of them failed with `LOCK_CONFLICT` (409). MySQL, SQL Server, Oracle and SQLite are unchanged.
