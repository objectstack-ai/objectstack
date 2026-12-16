---
'@objectstack/spec': minor
'@objectstack/lint': patch
---

fix(spec): an inline grid offers its row form when a form field is missing from the columns, compared by name

Clause-②: yes (semantic: the exported `isInlineRowFormOffered` answers by field name, not count; no accept set or signature changes)
Metadata-protocol: semantic

`isInlineRowFormOffered` (`@objectstack/spec/data`) decided whether an inline child's rows get an expand control by counting: the form was offered in the grid form factor only when it had more fields than the grid had columns. A grid column the row form leaves out, such as a computed one, could make the counts equal while a form field was still missing from the grid, and that field could not be entered from the row. With columns `qty`, `price` and a computed `total`, and row-form fields `qty`, `price` and `notes`, no expand control was offered and `notes` was unreachable.

The predicate now offers the form when the form factor is `form`, or when any row-form field's name is missing from the columns' names. This is what an authored `object-master-detail-form` `details[]` entry (one naming `relationshipField` and at least one column) now draws: its `formFields` offer the row form when they name a field its `columns` lack, whatever the two lists' lengths, and the `details[].inlineMode` description says so. An entry of either list is read as a field name: a string is the name, an object is read by its `name` key. Its signature is unchanged. A grid whose columns already draw every form field still shows no expand control.

`@objectstack/lint`'s field-consumer rule feeds the same predicate, so an authored `formFields` list it credits follows the same comparison: a listed field that no grid column draws is now credited as drawn by the row form, even when the list is not longer than the grid.
