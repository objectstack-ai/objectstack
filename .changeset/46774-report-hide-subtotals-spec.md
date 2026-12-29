---
'@objectstack/spec': minor
---

feat(report): `hideSubtotals` leaves a summary its total without a subtotal for each level

Clause-②: yes (widening)
Metadata-protocol: added

A `summary` report with two or more `rows` draws a heading and a subtotal for each outer level. When the further `rows` only describe the first one (the code of an item, the unit of its quantity), every item took five lines and three of them repeated the same numbers.

- **`ReportSchema.hideSubtotals`** and **`blocks[].hideSubtotals`** (optional boolean, off unless set): one line for each group, with every dimension on it, and the grand total. A `tabular` and a `matrix` do not read it.
- `true` is refused on the container of a `joined` report, which sets it per block.

A report without the new key parses and is drawn as before.
