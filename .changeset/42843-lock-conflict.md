---
'@objectstack/driver-sql': patch
---

fix(driver-sql): the loser of a PostgreSQL or MySQL deadlock answers a 409 it can retry, not a 500

Clause-②: no
Metadata-protocol: none

When two requests change the same records at the same moment, the database stops one of them. That one answered `500 DATABASE_ERROR`, which a caller cannot tell from a fault. It now answers `409 LOCK_CONFLICT`, and the message says that the operation was not carried out and can be sent again.

The same answer is given when a statement waited too long for a lock (PostgreSQL `55P03`, MySQL `1205`) and when PostgreSQL stops a transaction because another one changed the same rows first (`40001`, under `REPEATABLE READ` or `SERIALIZABLE`). The driver's own error keeps the database's error as its `cause`, so code that read the dialect's `code` directly on a failed write should read `LOCK_CONFLICT`, or `cause.code`.

The server does not send the operation again by itself.
