---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(fields): a line-grid line nobody has edited yet reads as not counted

Clause-②: no
Metadata-protocol: none

A line the grid started on its defaults (a create form's `initialRows`, or Add with default values) is left out of the grid total and out of the save until its first edit. It used to be drawn exactly like a counted line, so two untouched lines showing 10 each sat above a subtotal of 0.00 and the form read as miscalculating. Such a line's cells are now dimmed, and one muted line under the grid says that dimmed lines are not counted or saved until edited. The first edit to a line draws it normally, and the hint leaves with the last untouched line. What is counted and what is written do not change.

`@object-ui/i18n` gains `fields.grid.untouchedHint` in every pack.
