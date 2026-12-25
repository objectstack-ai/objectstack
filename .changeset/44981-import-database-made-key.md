---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(import): rows without an id import into an external table whose key the database makes

Clause-②: yes (widening)
Metadata-protocol: none

An import of new rows into an external table keyed by an identity, a `serial`, an `AUTO_INCREMENT` or SQLite's `INTEGER PRIMARY KEY` failed for every row that brought no id, because the import gave each row a UUID that such a key cannot hold. The rows are now stored without an id, and the results name the ids the database gave. Every other table keeps the ids the import makes.

- Such rows are sent one by one, so a large import into such a table takes longer than one into a table with a text or UUID key.
- When the database's answer to such a row is lost, the import does not send the row again, because nothing can tell whether it was stored. The row's result is `failed` with the code `IMPORT_ROW_OUTCOME_UNKNOWN`, and its text says to look for the record before importing the row again.
- On an object with an auto-number field, a new record whose answer was lost is no longer stored a second time under the next number when one of its values reads like a duplicate error (`duplicate entry`, `unique constraint failed`). This holds for every create, not only for imports.
- `IDataDriver.databaseMakesKey?(object, options?)` is how a driver says that the database makes the key. A driver that omits it is unaffected: its rows keep the ids the import makes. `@objectstack/driver-sql` and `@objectstack/driver-turso` answer it.
