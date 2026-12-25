---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a new line shows the defaults it is stored with, so the total counts them, and its full form asks the right to create

Clause-②: yes (widening)
Metadata-protocol: none

- **Record page line table (`record:line_items`)**: a new line shows each default it can work out from an expression, such as a fee counted from the quantity, and works it out again as the line is typed. Before, the cell stayed empty and the server filled it on save, so the stored total of the parent missed it.
- **A line added in its full form** starts on the child object's fixed defaults, as a line added in the grid does. Before, the default of a field the person may not set was missing from the line and from the total that was saved.
- **The full form of a new line asks the right to create** the child object, and the full form of a stored line asks the right to edit it. Before, both asked the right to edit, so a person who may add lines and not edit them found every field locked.

A default never replaces what a person typed or cleared, and showing one does not make the line table unsaved. Stored lines keep their blanks.
