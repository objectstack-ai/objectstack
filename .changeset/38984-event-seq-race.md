---
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
---

fix(metadata-protocol): concurrent saves on a connection with no transaction no longer collide on the history event number

Clause-②: no
Metadata-protocol: none

On a database connection that gives no transaction (remote Turso), several metadata saves made at once each read the same highest event number from `sys_metadata_history` and took the next one. The unique index on `event_seq` let one history row in and refused the others with `409 DUPLICATE_RECORD` ("No record was written."), while every one of those saves had already written its `sys_metadata` row. History lost the entries, and an agent retried saves that had landed.

Now, where the write runs with no transaction, the history append reads the event number again after a short random wait and inserts again, up to eight attempts. Each save that answers success has its row and its history row, and the number it answers, and broadcasts to `watch()` subscribers, is the one stored. The same holds for the tombstone of an active delete.

When concurrent writes still keep the history row out, the save answers `409 CONCURRENT_UPDATE` with a sentence that says what is stored:

- the write was undone (a new draft removed, an updated row put back, a deleted row restored), so nothing from it is stored; or
- another writer had already replaced the row, so this write is not stored; or
- the row was written without its history row: a concurrent save of the same item recorded the same version first (this case is not retried, because numbering past it could leave the newest history version naming a different body than the live row), or undoing the write failed.

None of these answers says "no record was written" about a row that was written. A history insert that fails for another reason (a dropped connection, say) is answered as before.

Connections that give a transaction (Postgres, MySQL, file SQLite, the in-memory driver) are unchanged: one attempt, and a refused history row rolls the whole save back.

In `@objectstack/metadata-core`, the `sys_metadata_history` object's docblock now says that `event_seq` is derived inside a transaction only where the connection gives one.
