---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a new line of `record:line_items` shows its computed defaults, a line added in its full form starts on its fixed ones, and that form asks the right to create

Clause-②: yes (widening)
Metadata-protocol: none

- **Record page line table (`record:line_items`)**: a new line shows each default it can work out from an expression, such as a fee counted from the quantity, and works it out again as the line is typed. Before, the cell stayed empty and the server filled it on save, so the stored total of the parent missed it. A computed default of a field the person may not set is shown and counted too where the person may read it, and is not sent: the server fills it.
- **A line added in its full form** starts on the child object's fixed defaults, as a line added in the grid does. Before, the default of a field the person may not set was missing from the line and from the total that was saved.
- **The full form of a new line asks the right to create** the child object, and the full form of a stored line asks the right to edit it. Before, both asked the right to edit, so a person who may add lines and not edit them found every field locked. As in any create form, a state field offers its initial states there, and fields the server works out are not drawn.
- **Saving a stored document while the full form of a line just added is open and nothing is typed in it** keeps that line, so what is applied afterwards lands on it.

A default never replaces what a person typed or cleared, and showing one does not make the line table unsaved. Stored lines keep their blanks.
