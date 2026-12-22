---
"@objectstack/driver-sql": patch
"@objectstack/cli": patch
---

`os migrate plan` names every UNIQUE index in the database that no metadata declares, so an index left behind by a removed app no longer refuses rows while the plan says there is nothing to migrate (#43090).

Clause-②: yes (widening)
Metadata-protocol: none

An index that was declared under its own `name` keeps that name in the database, where it looks the same as one an operator made. The plan used to pass both over in silence. It now lists each one in a section of its own, with its columns and the statement that removes it:

- PostgreSQL gets `ALTER TABLE … DROP CONSTRAINT` or `DROP INDEX`, whichever the index needs. MySQL gets `ALTER TABLE … DROP INDEX`, and SQLite gets `DROP INDEX`.
- The section is not drift. `os migrate apply` gets no change from it, and `total`, `changes` and the exit code stay as they were. If you made the index, leave it.
- With nothing else to migrate, the closing line says that such an index still refuses rows, where it said the schema was in sync.
- `--json` has the new field `undeclaredUniqueIndexes`: `{ status: "read", indexes }` or `{ status: "unreadable", detail }`.

Plain indexes, partial and expression indexes, and the indexes the platform builds for itself are not listed. Indexes with a generated name are still offered as `drop_index`, as before.

`@objectstack/driver-sql` exports `readUndeclaredUniqueIndexes` and the type `UndeclaredUniqueIndex`.
