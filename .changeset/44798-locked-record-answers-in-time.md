---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
---

fix(runtime,driver-sql): an action that meets a record somebody else is changing is answered inside its time limit

Clause-②: yes
Metadata-protocol: none

An action that waited for a locked record beyond its time limit was answered only when the other transaction ended, as a 500 `INTERNAL_ERROR` with a sentence for programmers. Outside a transaction the answer came in time, but the write was carried out after it, once the record was free.

On PostgreSQL and MySQL the database now gives up the wait shortly before the limit (`OS_SANDBOX_WALL_CEILING_MS`, 30 seconds unless you set it):

- **The answer comes in time**, as `LOCK_CONFLICT` / 409, the answer a deadlock already has.
- **What waited is not carried out later.**
- **The message is for the person who pressed the button** when nothing the action wrote is stored: "Somebody else is working on the same records. Nothing was saved. Please try again." An action that had already stored something, or that a handler or a hook ran inside the action that was called, keeps the message that this one operation was not carried out.
- **A hook and a job** have the same limit on their waits, and a body can catch the error by its `code`.

A shorter `lock_timeout` or `innodb_lock_wait_timeout` of your own database stays in force. A statement that is slow without waiting for a lock is not stopped; the action is then answered at its limit as before, and now also when it had a transaction open, which is rolled back.

`@objectstack/core` exports `lockWaitLimit`, `runWithLockWaitLimit` and `runWithoutLockWaitLimit`, the scope a driver reads the limit from.
