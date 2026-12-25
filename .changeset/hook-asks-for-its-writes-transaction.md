---
"@objectstack/spec": patch
"@objectstack/objectql": patch
"@objectstack/driver-sql": patch
---

A hook registered in code may ask for the transaction of its write (#44854).

Clause-②: yes (widening)
Metadata-protocol: none

**`requireTransaction` on `registerHook`.** The write and the hook run in one transaction: the row and what the hook writes through `ctx.api` are committed together, another connection sees neither before that, and a hook that throws leaves the row unwritten. It is accepted on the six write events (`beforeInsert`, `afterInsert`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`) and refused on any other. A write inside a transaction that is already open joins it. Without the option nothing changes.

**`canRequireTransaction(objectName)`.** Says whether the engine can give that transaction. It covers the default datasource alone, and only a driver with transactions. Where none can cover the write, the write is refused with `ERR_TRANSACTION_UNSUPPORTED` before anything is written, so ask before registering. The in-memory driver answers `true` and can undo the write, but hides nothing from other readers before the end.

**In a transaction opened for this option, every hook of the write runs in a savepoint.** A write that joins a transaction already open takes none. On PostgreSQL, a hook that catches a statement the database refused no longer loses the write for everyone. What that hook itself wrote is undone, and the engine logs it at `error`. Any other error a savepoint ends in refuses the write.

**`@objectstack/driver-sql`:** a nested transaction on PostgreSQL whose body caught a refused statement and returned is now rolled back, and rejects with the refusal. Before, it rejected with `25P02`, and the COMMIT of the transaction around it stored nothing.
