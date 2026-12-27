---
'@object-ui/core': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
---

fix(ui): line tables, the parent form and `record:details` leave out a field the reader is not served

Clause-②: yes (widening)
Metadata-protocol: none

A field guarded by its own `requiredPermissions` is taken out of the object definition and the records of a reader without that capability. `record:line_items`, `record:details` and the form that edits a parent with its lines drew it all the same: empty, under the raw field name, on a print page and on a screen page. They now leave it out, as a list does.

- **Total of a line table.** When the reader may not read the `amountField`, the table draws no total line, and the parent form draws no document totals. Before, they read 0. This also holds for a field a permission set closes with `readable: false`, and for the line table in the edit state of a record page.
- **Saved total.** When such a reader saves lines in a block or a form with a `totalField`, the parent's field keeps its value. Before, 0 was written over it.
- **A computed column** whose `expr` reads a refused field shows the value stored on the line, locked, and is not worked out again. Without a stored value the reader may read, it is left out.
- **A wrong field name** is still drawn for a reader who is served the whole definition (`studio.access`, `setup.access` or `manage_metadata`), and `os validate` still reports it. Other readers no longer see the empty field.
- **New export:** `@object-ui/core` exports `servedFieldTest`, the rule all of them ask, and its `ServedFieldsPrincipal` type.
