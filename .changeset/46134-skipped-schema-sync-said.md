---
"@objectstack/cli": minor
---

Clause-②: yes (widening)
Metadata-protocol: none

On a remote libSQL (Turso) database, eight more `os migrate` commands now say that their start skipped the schema sync: `value-shapes`, `option-codes`, `blank-single-values`, `blank-multi-values`, `text-scalars`, `stored-expressions`, `files-to-references` and `summary-nulls`.

There, neither the dry run nor `--apply` creates a table or column, and neither names one that is missing. Before, these commands said nothing of it, so an operator could take their answer about such a table for a complete one. Now, as `owning-companies`, `unit-codes`, `record-currency-codes`, `recompute-base-quantities` and `recompute-home-amounts` already did:

- the text output prints the note before any work starts, also when the run then ends with an error;
- with `--json`, each document written after the start carries `schemaSync: 'skipped'`, the error documents included.

On any other database nothing is printed and the field is absent. What the commands read, write and count, and their exit codes, are unchanged.
