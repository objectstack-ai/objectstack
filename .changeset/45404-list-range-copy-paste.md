---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
---

feat(ui): select a range of cells in a list, copy it to a spreadsheet, paste into it and clear it

Clause-②: yes (widening)
Metadata-protocol: none

- **Select a rectangle of cells** by dragging, with Shift+click or with Shift and the arrow keys. A click, a double-click, a link and a record chip in a cell work as before.
- **Copy** puts rows and columns on the clipboard, so they line up in Excel or Google Sheets.
- **Paste** fills a range with one copied value, or writes a block by position across several columns. A lookup or a person can be pasted when it was copied in a list. **Delete** empties a range.
- **What cannot be written keeps its value:** a read-only, locked or required cell, text the column cannot read, a record the server refuses, a record someone else changed after the list was read. Those cells are marked, the others are saved, and one message gives the counts and the reasons.
- **One Undo** takes the whole paste back. A state-machine field such as a stage asks once for the whole paste.
- **Copied and pasted back as itself:** a tag that holds a comma (it is copied in quotes), and a date and time in the hour a clock change repeats (it is copied with its zone).
- **A cell that refuses pasted text says what its column takes,** such as "This column takes a date with the year first, such as 2027-01-07."
- `GridCellSelection` has a new optional member, `saveRange`, and `GridCellFacts` has `textRefusal`, `toToken`, `fromToken` and `readOnlyColumn`. A host that provides no `saveRange` gets select and copy. The grid writes through `DataSource.updateRecords`, or one record at a time where the data source has none.
- `@object-ui/i18n` has a new entry, `./namespaces/grid-range`: the words of a range write, which a list loads once its cells can be selected.
