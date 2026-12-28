---
'@objectstack/driver-sql': patch
---

feat(driver-sql): on MySQL too, a transaction can hold a lock named by an object

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill names the lock, which plugin code asks a driver for

`SqlDriver.objectLockFor(object)` answers on MySQL 8.0.1 or later, once the driver is connected, for a schema the platform manages. The rules are those of PostgreSQL: many transactions hold the lock `shared`, one holds it `exclusive`, requests are served in turn, and it ends with the transaction.

- The lock is a row of a new table, `_objectstack_object_lock`. The driver makes the table with its 4,096 small rows when it sets up the schema, or at the first request if nothing did before. No request adds a row of its own. The table must use InnoDB: the driver checks it, and with any other storage engine a request fails with `LOCK_CONFLICT` (409). An account that may not create tables needs the table made beforehand; the start goes on without it and logs a warning.
- When it is free, a lock costs one statement. A wait is bounded in whole seconds, one at the least, and ends with `LOCK_CONFLICT` (409). The transaction can go on after it.
- The answer carries the isolation level the transaction was opened at, which MySQL itself does not show. So the transaction must be one that `beginTransaction()` opened, and any other is refused with `PRECONDITION_REQUIRED` (428).

An older MySQL, MariaDB and TiDB answer `undefined`, as before. Nothing in the platform asks for the lock yet.
