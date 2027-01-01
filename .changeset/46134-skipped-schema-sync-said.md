---
"@objectstack/cli": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

On a remote libSQL (Turso) database, eight more `os migrate` commands now say that their start skipped the schema sync: `value-shapes`, `option-codes`, `blank-single-values`, `blank-multi-values`, `text-scalars`, `stored-expressions`, `files-to-references` and `summary-nulls`.

There, the start of such a run creates no table or column, in a dry run and with `--apply`, and names none that is missing. Only an `--apply` that rewrites rows of an object with `lifecycle.seal` brings the tables it writes up to date first, and it says so. The note of all these commands now says this too; before, it said that the whole run creates none. Before, these commands said nothing of it, so an operator could take their answer about such a table for a complete one. Now, as `owning-companies`, `unit-codes`, `record-currency-codes`, `recompute-base-quantities` and `recompute-home-amounts` already did:

- the text output prints the note before any work starts, also when the run then ends with an error;
- with `--json`, each document written after the start carries `schemaSync: 'skipped'`, the error documents included.

On any other database nothing is printed and the field is absent. What the commands read, write and count, and their exit codes, are unchanged.
