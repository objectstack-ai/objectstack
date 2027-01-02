---
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/driver-turso': patch
---

feat(objectql): an action can hold the records it reads on a remote Turso database, inside `ctx.api.transaction`

Clause-②: yes (widening)
Metadata-protocol: added

A read with `lockRows: true` was refused with 501 on Turso's remote transport, also inside `ctx.api.transaction`, so an action that worked on PostgreSQL and SQLite failed there. With `shortTransactions: true` on the driver:

- **Answered now:** a read with `lockRows` inside an open short transaction, which `ctx.api.transaction`, `POST /batch` and an atomic batch on one object open. No other writer changes anything in the database from the transaction's first statement to its end. The 5 second limit stays: after it every later call and the commit are refused, and nothing is stored.
- **Still refused with 501:** the same read where no short transaction is open. The message now names `ctx.api.transaction` and the atomic batch. So is a read in the `before*` hook of a record saved alone, also when the hook opens a transaction itself, because that one ends before the record is written.
- **New driver capability:** `supports.lockRowsInShortTransaction`, optional, absent means `false`. `supports.lockRows` and `skipLockedRows` stay off on this transport, and the reads the engine makes on its own account take no lock there, as before.
- **Not changed:** PostgreSQL, MySQL, SQLite, and a remote database without `shortTransactions`.

Measured on `sqld` 0.24.32 with two connections. That Turso Cloud does the same is inferred.
