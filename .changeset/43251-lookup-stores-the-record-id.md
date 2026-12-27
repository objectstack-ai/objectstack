---
'@object-ui/fields': patch
---

fix(fields): a lookup stores the picked record's id when that record has a field named `value`

Clause-②: yes (widening)
Metadata-protocol: none

Picking a record in a lookup stored the wrong reference when the object it points at has a field named `value`: the field's value was saved in place of the record's id. It happened in the record form, in a line grid and in multi-value lookups when picking from the dropdown list, and in a line grid from the browse-all table too. A field that already held the right id read as empty, because no candidate carried that id. A field named `label` replaced the record's title in the list and in the field in the same way.

A lookup now stores the record's id (or the field its `idField` names) and shows the record's title, whatever fields the record has. A record's own `value` and `label` fields still copy into line columns of those names, and still show in the candidate rows.

For a host that passes `onSelectRecord` to a lookup: the first argument's `value` and `label` are now always the reference to store and the title. The record as served, with its own fields of those names, is the new optional `picked.record` of the second argument (`null` for an authored option). `lookupAutofillPatch` reads the record's id, or the column's `idField`, before a `value` key.
