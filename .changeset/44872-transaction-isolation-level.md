---
'@objectstack/spec': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/driver-mongodb': patch
'@objectstack/driver-memory': patch
'@objectstack/objectql': patch
---

fix(driver-sql,objectql)!: a transaction runs at the isolation level it asks for, and the platform asks for read committed

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted metadata value or stored row changes. What is refused is an argument of a driver method that was ignored before, so there is nothing for a migration to rewrite. -->

On MySQL a save could miss a sharing rule, or any other record, that somebody created while the save was running. `beginTransaction({ isolationLevel })` was declared and ignored, so every transaction ran at MySQL's own default, repeatable read. A plain read after a row lock then answered older data, without an error.

- Every transaction the platform opens now runs at read committed, whatever the server's or the session's default is. A PostgreSQL server whose default was raised to repeatable read or serializable gets the same. The one exception is the transaction the platform wraps around a single `multi: true` update or delete, which takes its lock first and keeps the server's default.
- On MySQL this costs one more round trip for each transaction. PostgreSQL, SQLite and MongoDB pay nothing.
- On MySQL two `delete` calls with `multi: true` over some of the same records, at the same moment, on a table of about a hundred rows, can now end in `409 LOCK_CONFLICT` for one of them. It takes a larger transaction around the call, or an object whose child records are deleted with it. Nothing of it is stored; send it again. We did not see it at 1,000 rows or more.

**BREAKING** for code that calls a driver's `beginTransaction` with a level:

- The level asked for is the level the transaction runs at, or a stricter one where the database has only that (SQLite).
- A name that is no level, and a level the database does not have, is refused with `NOT_IMPLEMENTED` (501) before anything is opened. That is `snapshot` on PostgreSQL and MySQL, `serializable` on MongoDB, and everything above read committed on Oracle. Before, the request was ignored.
- `IDataDriver.beginTransaction` types the option as `IsolationLevel` instead of `string`. FROM `'read committed'` or `'READ COMMITTED'` TO `'read_committed'`.

A driver of your own that reads `isolationLevel` now gets `'read_committed'` from the platform. One that cannot give it should refuse the call, or run at a stricter level.
