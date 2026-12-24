---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

fix(driver-sql): a record number counter that is behind the stored numbers no longer refuses saves made inside a transaction

Clause-②: no
Metadata-protocol: none

An import that keeps its record numbers, or any other write that brings its own, leaves the object's number counter behind the numbers already stored. A save outside a transaction repaired the counter and went through. A save inside one was refused with a 409 that blamed a number nobody had typed, and so was every further try: `POST /batch` (a document with its lines), `engine.transaction`, and a plain insert on an object with an `afterInsert` hook that can abort.

Inside a transaction the driver now looks up whether the number it drew is already stored, before the write. If it is, the counter moves to the highest stored number on that same transaction and draws again. This holds for `create`, `bulkCreate`, `upsert` and `issueAutonumbers`, on SQLite, PostgreSQL and MySQL. It costs one more statement per number, only inside a transaction and only where a unique key covers the number.

One case is still refused once on MySQL: numbers imported while the caller's transaction is already open are not visible to it. The next save goes through.
