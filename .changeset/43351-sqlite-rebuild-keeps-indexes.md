---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a SQLite table rebuild keeps the indexes no metadata declares

Clause-②: no
Metadata-protocol: none

Who sees it: anyone running ObjectStack on SQLite who added an index of their own to a table.

On SQLite, dropping a column, changing NOT NULL and changing a column default rebuild the table. The rebuild put back only the indexes metadata declares, so an index made by hand was removed without a word. With a `UNIQUE` one, duplicate rows were accepted from then on. This happened in `os migrate apply`, when a development server applied a safe change at start, and when a published object changed a default.

- An undeclared index now comes back with its own statement, partial and expression indexes included.
- An index that uses a dropped column goes with the column, and a log line names it.
- A `UNIQUE` written inside a table's own definition, in a table ObjectStack did not create, cannot be put back. An error line names it and its columns.
- An undeclared index with a generated name (`uniq_…`, `idx_…`) now stays until its own `drop_index` is applied. The report already listed it as skipped.
- Declared indexes are rebuilt from metadata, as before.

An index lost in an earlier rebuild does not come back by itself: create it again.
