---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
---

fix(core,objectql,rest,metadata-protocol): a check judges the row that is written

**BREAKING**: `insert` and `update` now hand on only a row's own columns — a
column a row would present without being one of its own is removed, and it is
removed without being named. For an in-process caller that handed the engine
such a row, that column no longer reaches the write.

A new `@objectstack/core` export, `defineOwnColumn`, builds a row's cells as
its own columns; it is re-exported from the package entry and used across the
package boundary by `@objectstack/rest` and `@objectstack/metadata-protocol`.
An import now builds each row, and hands each row to the engine, as its own
columns. The engine's write checks and
the record the driver stores therefore read one and the same image of the row:
a value a check reads is a value the written record carries, on the import path
exactly as on a plain create.

An import refuses every column the object does not declare, whatever the column
is called, as a plain create does. An import that succeeds with declared
columns only answers as before. A clone is a create: it builds its new record
as its own columns too, so an override the object does not declare is refused,
as on a plain create, and a clone with declared overrides only answers as
before.

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No stored record or declared metadata is altered, and the refused input was already an error on the ordinary create path, so an upgrading author has nothing to do and the ledger has nothing to teach. -->

