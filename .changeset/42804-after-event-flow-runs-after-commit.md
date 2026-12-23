---
'@objectstack/trigger-record-change': patch
'@objectstack/objectql': patch
---

fix(trigger-record-change, objectql): a flow that runs after a record change no longer holds the save's database connection

Clause-②: yes
Metadata-protocol: none

A `record-after-*` flow now runs once the write that triggered it has committed. The save still answers only when the run has returned or paused, so a `save_notice` still reaches the person saving.

Before, the flow ran inside the write's transaction on an object with a metadata `before*` hook or an `after*` hook that can abort, for the dependent records of a delete that cascades, in an atomic batch, and in a `ctx.api.transaction(...)`:

- **Other requests waited.** On SQLite the transaction holds the only connection, so a bulk create whose flows call a slow service held up every other request until it finished, and run-history rows were lost to connection timeouts. On PostgreSQL a few such writes at once used up the connection pool.
- **A failing flow could lose the record on PostgreSQL.** A database statement of the flow that failed (a unique constraint, for example) aborted the transaction, and the save answered success for a record that was not stored.

What changes for a flow that ran inside a transaction:

- What the flow writes is no longer rolled back with the save. A save that rolls back starts no flow at all.
- Code later in the same transaction does not see what the flow writes; the flow runs after the outermost commit.
- What the flow looks up is the data as the whole transaction left it. **Check flows on records that are deleted, or have a lookup cleared, when their parent is deleted:** such a flow could look the parent up before and now finds nothing. Whatever it needs of the parent must be on the child's own `record` or `previous`, which still hold the values of the write.
- If the server stops between the commit and the run, the record is stored and its flow has not run.
- When a hook and a flow of one save both set a `save_notice`, the flow's is the one shown: it now always comes last.
- An action body that wraps its writes in `ctx.api.transaction(...)` waits there for their flows. If they outlast the body's 30s wall-clock ceiling, the action answers with a timeout although its writes are stored.

`ObjectQL` gains `runAwaitedAfterOpenUnitsCommit(body)`, which runs work after the open unit commits and has the unit's owner wait for it. A `record-before-*` flow, and a flow triggered inside a transaction opened on the driver directly, run where they did.
