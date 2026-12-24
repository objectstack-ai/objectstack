---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): a unit cell in a document's line grid is the unit picker, not a box for the raw code

Clause-②: no
Metadata-protocol: none

A unit code column of an editable line grid (a `text` child field declaring `unitConfig: { unitMode: 'code' }`, or the `unitField` a `record`-mode quantity of the same child object names) now offers the searchable unit list the record form already had: the organization's own units and the standard codes, by name in the reader's language, within the declared `unitDimension`. It stores the code and shows the unit's name; the read-only table and the at-a-glance line list show the name too. The cell keeps typing-first entry: Tab in, type letters of the name or the code, Enter to pick, Tab on. A code, or a unit's exact name, pasted into the cell is written as the code; text that names no unit opens the list searching for it. A stored code the list no longer offers stays shown until another is picked. Nothing is authored for this: the column takes the child field's declaration.
