---
"@object-ui/plugin-dashboard": patch
---

Clause-②: no
Metadata-protocol: none

An `object-data-table` block on a page draws the `columns` it names. The block handed its `properties` bag on to the table it builds, and the bag's authored columns replaced the ones the block had prepared: a plain field name drew no heading and no cell, `{ field, label }` drew nothing either, and `{ accessorKey, header }` drew the raw stored value. Each named column now draws the field's label, its type's cell and its alignment, as the block does when it chooses its columns itself, and a header sorts again. A heading the author wrote on a column (`label` or `header`) is now the heading drawn; a translation of the field's own label used to replace it.
