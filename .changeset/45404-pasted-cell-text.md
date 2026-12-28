---
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-grid': patch
---

feat(ui): a list cell reads pasted text the way the import reads a file, and copies text a spreadsheet can read

Clause-②: yes (widening)
Metadata-protocol: none

- **Amounts copied from a spreadsheet can be pasted into a list cell.** `2,300.50`, `$2,300.50`, `¥5,600` and `(500)` were refused; they are now read as the import reads them. `2.300,50` is still refused, because it could be read two ways.
- **Dates in more year-first forms:** `2027/1/7`, `2027.1.7`, `20270107` and `2027年1月7日`. A date and time without a zone is read on the page's clock, and a day alone pasted into a date and time cell is now midnight on that clock; it was midnight UTC.
- **A percent is read in percentage points,** as the cell shows it and its editor takes it: `25%` and `25` are both 25%. Before, `25%` was refused, and `25` in a field that stores a fraction became 2500%. `0.25` there is now 0.25%; it was 25%. Typing over a selected percent cell opens the editor with the same reading.
- **Choices by the label the reader sees.** A translated label is matched, beside the declared label and the value, in the order the import matches them: the exact value first. A select with `multiple: true` takes several.
- **Copy writes what the cell means:** a choice by its label, `25%` for a percent, a date and time on the page's clock, a lookup by the name its cell shows (it was `[object Object]`). Pasting it back gives the same value, except for a lookup and a structured value (an address, JSON), which take no text. A choice whose label would be read back as another option is copied by its value.
- **Paste in the cell's menu** is now also offered on yes/no, time, rating, slider, progress and multiple-choice cells.
- **Refused now, and taken before:** a date and time as the browser alone could read it (`1/7/2027`, `Jan 7 2027`, `2027-01-07 9:30 AM`), JSON text in a JSON cell, a whole number past 2^53, and figures in a programmer's form (`5.`, `0x10`). The cell says the text can't go there.
- `GridCellFacts` has a new optional member, `toText`: what copying a cell writes. `@object-ui/fields` exports `storedFraction`, `referenceCellText` (the name a reference cell shows, as text) and the type `FieldReadPolicy`.
