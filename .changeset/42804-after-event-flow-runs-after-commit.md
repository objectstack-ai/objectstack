---
'@objectstack/trigger-record-change': patch
'@objectstack/objectql': patch
---

fix(trigger-record-change, objectql): a flow that runs after a record change no longer holds the save's database connection

Clause-②: yes
Metadata-protocol: none

A `record-after-*` flow now runs once the write that triggered it has committed. The save still answers only when the run has returned or paused, so a `save_notice` still reaches the person saving.

Before, on an object with a metadata `before*` hook or an `after*` hook that can abort, and in an atomic batch or a `ctx.api.transaction(...)`, the flow ran inside the write's transaction:

- **Other requests waited.** On SQLite the transaction holds the only connection, so a bulk create whose flows call a slow service held up every other request until it finished, and run-history rows were lost to connection timeouts. On PostgreSQL a few such writes at once used up the connection pool.
- **A failing flow could lose the record on PostgreSQL.** A database statement of the flow that failed (a unique constraint, for example) aborted the transaction, and the save answered success for a record that was not stored.

What changes for a flow that ran inside a transaction:

- What the flow writes is no longer rolled back with the save. A save that rolls back starts no flow at all.
- Code later in the same transaction does not see what the flow writes; the flow runs after the outermost commit.

`ObjectQL` gains `runAwaitedAfterOpenUnitsCommit(body)`, which runs work after the open unit commits and has the unit's owner wait for it. A `record-before-*` flow, and a flow triggered inside a transaction opened on the driver directly, run where they did.
