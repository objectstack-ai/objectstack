---
'@object-ui/plugin-form': patch
---

fix(plugin-form): the lines edited on a record's page have the columns the field group declares

Clause-②: no
Metadata-protocol: none

A field group that places a child list can declare the columns of its line grid (`fieldGroups[].formColumns`). The New and Edit forms drew them. After **Edit** on the record's own page the same lines had columns derived from the child object instead. They now have the declared ones there too, with everything an entry says: the choice of columns, their order, `label`, `width` and `autofill: false`.

- **A pick no longer copies over a declaration.** With `autofill: false` on a lookup column, choosing a record leaves the line's other cells alone, as in the form.
- **Total of a formula column.** When the declared `amountField` is a formula field and `formColumns` lists it, the column is drawn, the total stands under it, follows an edit of the cells it is computed from and counts a new line. Before, the total stood under the first column and kept the stored sum.
- **A field the group does not list** is no longer a cell of that table. Its stored value is kept on save.
- **`object-master-detail-form` and the `subforms` of an `ObjectForm` block:** an entry that writes no `columns` now takes the `formColumns` of the parent's field group that places the same child, as it already took the group's `amountField`. An entry that writes its own `columns` is unchanged, and so is a group without `formColumns`.
