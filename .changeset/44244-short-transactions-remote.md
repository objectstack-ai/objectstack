---
'@objectstack/driver-turso': minor
---

feat(driver-turso): short transactions on a remote database

Clause-②: no
Metadata-protocol: none

A remote Turso database can now store one save whole or not at all. `TursoDriver.beginShortTransaction()` opens a short write transaction, its handle goes into `options.transaction` of the row calls, and `commit()` or `rollback()` ends it. `handle.transaction()` runs a part that can be undone by itself.

The database has one write lock, so the transaction ends by itself after 5 seconds, and `maxWaitMs` limits how long a caller waits for the lock. A refusal is a `RemoteUnitError`; when the answer to `COMMIT` is lost it says that the outcome is unknown, never that the save was undone.

Nothing changes for an app: `beginTransaction()` stays refused in remote mode, `supports.transactionsUnsupported` stays `true`, and no engine or REST call opens a short transaction yet.
