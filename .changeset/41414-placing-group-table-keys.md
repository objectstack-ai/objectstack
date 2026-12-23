---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/platform-objects': minor
'@object-ui/plugin-form': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
---

feat(spec,ui): a field group that places a related list declares its table's columns, its form's columns, its form factor and its totals column

Clause-②: yes (widening)
Metadata-protocol: added

**The keys.** A `fieldGroups` entry with `relatedList` takes four new optional keys, each refused at `fieldGroups[i].<key>` on a group without `relatedList`:

- `tableColumns`: the columns of the table the group places on the record page, as field names of the child (`['product', 'quantity', 'amount']`). The table draws them; the list's tab keeps the `relatedLists` entry's `columns`. They win over that entry's `columns` and the child relationship field's `relatedListColumns` for the table.
- `formColumns`: the columns of the grid the parent's create and edit forms draw for the child, the same strict, name-keyed columns the child relationship field's `inlineColumns` takes. They win over `inlineColumns`.
- `inlineEdit`: `'grid'` or `'form'`, how the parent's forms edit the child. It wins over the relationship field's `inlineEdit`; with neither, the grid.
- `amountField`: the child column the grid totals, on the parent's forms and on the record page's edit state. It wins over the relationship field's `inlineAmountField`; with neither, no total.

A key the group leaves out falls back to the relationship field's key, so nothing changes for metadata that does not write the new keys. The layout `columns` refusal on a placing group now points at `tableColumns`.

**Why on the group.** Where a child's table sits, and how it is shown and entered, is the parent's layout. The group is chosen over the `relatedLists` entry because naming a group-placed child in `relatedLists` also gives it a tab, so a table kept deliberately tab-less had no home for its columns. Entry columns and reading columns are two sets because order, quote and invoice lines are entered with other columns than they are read with.

**Served schema.** The placing group's `tableColumns`, `formColumns` and `amountField` name fields of the child, so they are judged against what the caller may read on the child, not on the parent: a caller denied a field of the parent is still served a child column of the same name. A caller denied a field of the child is served the table and form columns without that field, without a form column computed from it, and without a column condition that reads it, and is not served an `amountField` naming it; a list left empty is not served at all, and when the caller's access to the child cannot be determined none of the three is served. Where a key is not served, the forms and the record page use the child relationship field's own key, which is served with the same field removed.

**Studio.** The object metadata form's field-group repeater offers Table Columns, Form Columns, Inline Edit and Amount Field rows.

The relationship-field keys these replace (`inlineColumns`, `inlineEdit`, `inlineAmountField`, and `relatedListColumns` for a placed table) are retired in this same release, so nothing in 19.1 falls back to them: the parse refuses them, and `os migrate meta --from 19.0` moves or deletes each value, as their own entries say.
