---
'@object-ui/core': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
---

fix(ui): `record:line_items` and `record:details` leave out a field the reader is not served

Clause-②: no
Metadata-protocol: none

A field guarded by its own `requiredPermissions` is taken out of the object definition and the records of a reader without that capability. Both blocks drew it all the same: empty, under the raw field name, on a print page and on a screen page. They now leave it out, as a list does.

- **Total of a line table.** When the reader has no values for the `amountField` column, the table draws no total line. Before, it read 0. This also holds for a field a permission set closes with `readable: false`, and for a computed column whose `expr` reads such a field.
- **Saved total.** When such a reader saves lines in a block with a `totalField`, the parent's field keeps its value. Before, 0 was written over it.
- **A wrong field name** is still drawn for a reader who is served the whole definition (`studio.access`, `setup.access` or `manage_metadata`), and `os validate` still reports it. Other readers no longer see the empty field.
- `@object-ui/core` exports `servedFieldTest`, the rule both blocks ask.
