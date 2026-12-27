---
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
'@objectstack/service-messaging': patch
---

fix(driver-sql): undoing one step of a transaction no longer undoes what another step wrote at the same moment

Clause-②: no
Metadata-protocol: none

A savepoint covers every statement its connection runs until it ends. When two steps of one transaction ran at the same moment, for example the branches of a `parallel` block in a flow that runs before the save, and one of them worked in a savepoint that was rolled back, the other step's writes were undone too, although they had been answered as done. On PostgreSQL a statement that arrived between the failure and the rollback was refused with "current transaction is aborted".

The SQL driver now holds the other statements of a transaction back while one of its savepoints is open, and sends them when it has ended. A rollback undoes the savepoint's own work only. This covers `runInSavepoint` (a share grant, a notification with a `dedupKey`) and the savepoints the driver opens itself. Statements of a transaction with no savepoint open are sent as before.

The limit that the note on `dedupKey` inside an open transaction states, about code that writes in the same transaction at that moment, no longer holds.

One case is refused that was half stored before. A savepoint whose code waits for a statement that is itself held back lets the held statements in once it has sent nothing for one second. If it rolls back after that, a write it let in is undone with it, so the transaction is rolled back at its commit and answers `LOCK_CONFLICT` (409). The operation can be sent again.
