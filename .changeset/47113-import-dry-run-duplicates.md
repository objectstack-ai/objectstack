---
'@objectstack/core': minor
'@objectstack/spec': minor
'@object-ui/plugin-grid': patch
---

feat(import): the dry run of an import reports rows whose unique key is already taken

Clause-②: no
Metadata-protocol: none

- **Dry run of an import** (`"dryRun": true`, and "Validate data" in the import wizard). A row that the engine accepts is now also compared by the object's unique fields and unique indexes. It fails with `UNIQUE_VIOLATION` when a record already holds its key, or when an earlier row of the file takes it. Before, such a row was called valid and the import then refused it.
- **Only what the person can see.** The dry run reads as the caller. It reports no record that the caller cannot read, and says once per unique key, as a `judged_on_import` warning, that the import also checks the others. The warning is the same whether or not such a record exists. A key that cannot be compared before the import, such as a computed one, is named as not checked.
- **Import wizard.** It shows these sentences under the result of "Validate data".
- The import itself is unchanged.
