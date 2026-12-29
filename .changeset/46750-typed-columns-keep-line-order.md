---
'@object-ui/plugin-form': patch
'@objectstack/spec': minor
---

fix(plugin-form): a line grid whose every column gives its `type` keeps the order of its lines

Clause-②: no
Metadata-protocol: semantic
Skills-docs: none — no skill says that such a grid keeps no order

In the create and edit forms of a document, a line grid whose `formColumns` (or a page's `object-master-detail-form` `columns`) gave a `type` on every column never looked up the child's position field. Its lines opened in id order, and an order set by dragging was lost at the save without a word.

Such a grid now reads the position field and the order off the child object, as every other line grid does: the lines open by the child's `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`, else in the order they were created in, and a moved line saves its place. Its columns stay exactly as written.

**A position field that is one of the written columns holds the order now, too.** Where people can type in that column, their numbers stay: 10, 20, 30 are not replaced by 0, 1, 2, a removed line changes no other line's number, and a moved line hands the same numbers out again in the new order. Where nobody can type in it, the grid writes 0, 1, 2 into it whenever a line is added, removed or moved. No metadata has to change for the order to be kept, but a number that must stay with its line through a move needs a field with another name.

The answer for the retired `details[].sortField` key and its upgrade note no longer name such an entry as an exception.
