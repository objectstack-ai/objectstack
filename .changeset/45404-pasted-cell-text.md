---
'@object-ui/components': minor
'@object-ui/fields': minor
'@object-ui/plugin-grid': minor
---

feat(ui): a list cell reads pasted text the way the import reads a file, and copies text a spreadsheet can read

Clause-②: yes (widening)
Metadata-protocol: none

- **Amounts copied from a spreadsheet can be pasted into a list cell.** `2,300.50`, `$2,300.50`, `¥5,600` and `(500)` were refused; they are now read as the import reads them. `2.300,50` is still refused, because it could be read two ways.
- **Dates in more year-first forms:** `2027/1/7`, `2027.1.7`, `20270107` and `2027年1月7日`. A date and time without a zone is read on the page's clock. `1/7/2027` is refused in a date and time cell too, which used to take it as the browser read it.
- **A percent is read in percentage points,** as the cell shows it and its editor takes it: `25%` and `25` are both 25%. Before, `25%` was refused, and `25` in a field that stores a fraction became 2500%.
- **Choices by the label the reader sees.** A translated label is matched, beside the declared label and the value. A select with `multiple: true` takes several.
- **Copy writes what the cell means:** a choice by its label, `25%` for a percent, a date and time on the page's clock, a lookup by its record's name (it was `[object Object]`). Pasting it back gives the same value, except for a lookup, which takes no text.
- **Paste in the cell's menu** is now also offered on yes/no, time, rating and multiple-choice cells.
- `GridCellFacts` has a new optional member, `toText`: what copying a cell writes. `@object-ui/fields` exports `storedFraction`.
