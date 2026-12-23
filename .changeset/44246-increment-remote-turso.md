---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

feat(objectql,driver-turso): "take 3 if there are 3" works on a remote Turso database and on a second datasource

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none: the option is taught in `objectstack-data` once every driver has an answer for it; until then this note and the type's doc comment are the reference.

`engine.update` with `increment` answered `501 NOT_IMPLEMENTED` on a remote Turso database, and for an object outside the default datasource with no transaction open. It now works in both, with the same bounds and the same `409 INCREMENT_OUT_OF_BOUNDS`.

No row lock can be held there, so the write has the database compare the number with the one that was judged, in the statement that changes it.

- Nothing is sold twice, with one server process or with several.
- In one server process callers of the same record wait for each other and none is refused while there is stock.
- With several processes, a caller whose number another process moved in between gets `409 CONCURRENT_UPDATE`, with nothing written. Repeating the call helps.
- A `beforeUpdate` hook that writes the same number itself gets that answer too, and its own write stays, because there is no transaction to take it back.

`TursoDriver` answers `incrementById()` in remote mode and declares `supports.atomicIncrement` there. Nothing changes on PostgreSQL, MySQL and SQLite as the default datasource, where the row is locked.
