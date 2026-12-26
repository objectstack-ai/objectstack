---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

feat(ui): an address column of a line grid is filled in on the line

Clause-②: no
Metadata-protocol: none

An `address` column of an inline line grid was read-only, so a line with a required address could not be completed in the grid. The cell now opens the record form's address inputs in a panel under it. Tab moves between the inputs, Enter or a click outside writes the address, and Esc writes nothing.

Where the field declares `requiredParts`, the panel marks those inputs, and a cell whose address lacks one is marked with a message that names the missing parts.

A location, a composite and other values of several parts stay read-only in the grid.
