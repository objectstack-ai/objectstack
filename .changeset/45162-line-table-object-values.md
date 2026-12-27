---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): a line table shows an address, a location or a composite as a list does

Clause-②: no
Metadata-protocol: none

A line table (`record:line_items`, or the lines of a master-detail form) wrote `[object Object]` for a column over a field that stores an object. It did so on the screen, on paper, and as the text of the cell's edit box, where typing put a text in the place of the object.

- **The cell reads as the list's cell for the same field.** An address is one line of text in the order of the reader's language, a location its coordinates, a composite its labelled values, a repeater its count, a JSON value its text, a video or an audio file its name.
- **In edit the cell is read-only**, an empty one too: the grid has no editor for a value of several parts. Such a value is changed on the line's own record.
- **On paper** the whole text prints, and coordinates stay in one piece while the table fits.

Text, number, date, select, lookup, file and unit columns are unchanged.
