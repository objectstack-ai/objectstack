---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
---

perf(plugin-audit): a document saved with its lines writes its audit rows in one insert per table

Clause-②: yes (widening)
Metadata-protocol: none

With auditing on, every write in a transaction sent two inserts of its own, one to `sys_audit_log` and one to `sys_activity`, while the save held the other writers. They now go together, one insert per table, just before the transaction commits. An invoice with ten lines through `POST /batch` sends 2 audit inserts where it sent 42.

- **What is stored is the same.** Same rows and content, and the order of the writes. `created_at` is the time of the write, as before. Rows are kept apart by the caller they name, so a transaction in which two people write sends one insert per table for each.
- **A rollback leaves no audit row**, and neither does a part of a transaction that is undone alone: a write in a savepoint still records itself at once, inside the savepoint.
- **A refused audit row** is lost alone and reported once per object, table and code, as before. The save goes on, or on PostgreSQL is refused at the commit, as before.
- **Reading the two tables inside a transaction** through the engine (`find`, `count`, `aggregate`, also an update or a delete) stores the waiting rows first. A raw SQL statement in the transaction, a query that reaches the tables through another object, and a read inside a savepoint do not see rows that still wait.
- **A hook on `sys_audit_log` or `sys_activity`** runs once per row, as before, but at the end of the transaction and not right after the write.
- **With a `telemetry` datasource** the two tables are in a database of their own, so nothing changes there: each row is written at once.
- **A save outside a transaction** is unchanged. A transaction holds the rows of at most 500 writes and one megabyte of text, and stores them on the way past either, so no joint insert reaches the statement size a database allows.

`@objectstack/objectql` exports `openUnitOfWrite(engine, object, transaction?)` for this. It answers the open transaction a write to that object is in, and `beforeCommit(run)` on the answer runs work inside it just before the commit; a throw there rolls it back.
