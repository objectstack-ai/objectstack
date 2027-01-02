---
"@objectstack/objectql": patch
---

fix(objectql): the recycle bin names a deleted record by its name field when that field is a formula

Clause-②: no
Metadata-protocol: none

- An object whose `nameField` is a formula listed its deleted records by another field's value, so two records could read the same and the wrong one could be restored. `listRecycleBin` and `listRecycleBinOverview` now compute that field for each entry's own record and answer it in the row's `values`.
- It is computed when the bin is listed, so entries already in the bin have their name too. Nothing new is stored.
- The formula is read as the caller. A field or related record the caller may not read gives no name, and neither does a related record that is deleted too; the entry then shows the next text field, as before.
