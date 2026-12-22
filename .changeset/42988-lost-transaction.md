---
'@objectstack/driver-sql': patch
---

A transaction that lost a deadlock on MySQL is no longer half stored when its caller catches the error. MySQL undoes the whole transaction at the deadlock, and each later statement on the same handle then committed by itself: the rows before the deadlock were lost, the rows after it were kept, and `commit` resolved, so a save whose hook caught the error answered success. Every later statement is now refused and `commit` raises, both with `LOCK_CONFLICT` / 409, and nothing of the transaction is stored. The same holds for every other error at which the server undoes the transaction, such as a lock wait timeout under `innodb_rollback_on_timeout`; one that is not a lost lock raises `DATABASE_ERROR` / 500. An error that undoes only its own statement, such as a duplicate key, behaves as before.

On PostgreSQL, where nothing was stored in this case either, the later statements and `commit` now answer the same `LOCK_CONFLICT` / 409, in place of PostgreSQL's "current transaction is aborted" and a 500.
