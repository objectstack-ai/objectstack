---
'@objectstack/cli': patch
---

fix(cli): the dry run of the `os migrate` commands that rewrite records works on a remote libSQL (Turso) database

Clause-②: yes (widening)
Metadata-protocol: none

On a database reached with a `libsql://` URL, `os migrate owning-companies` stopped with an error unless you passed `--apply`. So the only run that worked was the one that writes, and what it writes is not undone by a second run. The dry run now works there. It counts the records `--apply` would write and changes nothing in the database.

The same holds for `blank-multi-values`, `blank-single-values`, `files-to-references`, `option-codes`, `recompute-base-quantities`, `recompute-home-amounts`, `record-currency-codes`, `stored-expressions`, `summary-nulls`, `text-scalars`, `unit-codes` and `value-shapes`. One case still stops with the error: a record that would be written belongs to an object with sealed records (`lifecycle.seal`).

On such a database these commands create no table and no column, with or without `--apply`. `os migrate owning-companies` now says so before it starts, and its `--json` output carries `schemaSync: 'skipped'`. Start the deployment on the new release first (`os serve` or `os start` creates what is missing), then run the dry run, then `--apply`.

Nothing changes on a local SQLite file, an embedded replica, PostgreSQL or MySQL.
