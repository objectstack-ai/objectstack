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

In a transaction the platform opens, a plain read after a row lock answers current data, on MySQL too. `beginTransaction({ isolationLevel })` was declared and ignored, so every transaction ran at the server's own default, which on MySQL is repeatable read.

- Every transaction the platform opens now runs at read committed, whatever the server's or the session's default is. A PostgreSQL server whose default was raised to repeatable read or serializable gets the same. The one exception is the transaction the platform wraps around a single `multi: true` update or delete, which takes its lock first and keeps the server's default.
- On MySQL this costs one more round trip for each transaction. PostgreSQL, SQLite and MongoDB pay nothing.
- On MySQL a delete of records named by id now reads those records only, through the primary key, so it does not wait for records another save holds.
- On MySQL two deletes at the same moment, also of different records, can still end in `409 LOCK_CONFLICT` for one of them, and somewhat more often than before: when each takes more than 500 child records with it, or on MariaDB and on MySQL before 8.0.20 when a delete covers a large part of a table. Nothing of the refused call is stored; send it again.
- On every SQL database but remote Turso a `multi: true` delete of more than 500 records on an object with after hooks now deletes the records it locked, in groups of 500 ids. A record that comes to match the condition after that is left alone, where before it was deleted without its hooks. So the count can be lower.

**BREAKING** for code that calls a driver's `beginTransaction` with a level:

- The level asked for is the level the transaction runs at, or a stricter one where the database has only that (SQLite).
- A name that is no level, and a level the database does not have, is refused with `NOT_IMPLEMENTED` (501) before anything is opened. That is `snapshot` on PostgreSQL and MySQL, `serializable` on MongoDB, and everything above read committed on Oracle. Before, the request was ignored.
- `IDataDriver.beginTransaction` types the option as `IsolationLevel` instead of `string`. FROM `'read committed'` or `'READ COMMITTED'` TO `'read_committed'`.

A driver of your own that reads `isolationLevel` now gets `'read_committed'` from the platform. One that cannot give it should refuse the call, or run at a stricter level.
