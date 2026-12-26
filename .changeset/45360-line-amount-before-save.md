---
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
---

A line table shows a line's amount before the save also where its expression is more than arithmetic. `round(...)`, `coalesce(...)`, a condition: any expression over the line's own fields is now worked out in the browser as the server stores it, a blank operand included, and the total follows. Until now such an amount went blank on the first edit of the line and the total dropped it, or, where the amount is not a column, the total kept the old one.

An amount that reads more than the line (`record.product.list_price`, `today()`, `label(...)`) is known only after the save. It now stands while a line changes in other cells. Once a cell it reads changes, or on a new line, it is blank, and the total says that lines without an amount are added when you save.

`@object-ui/core` exports `readsOnlyOwnFields` and `recordFieldsRead`; `@object-ui/fields` exports `totalAwaitsSave`, and `computeRow` takes the line as it was as an optional last argument.

Clause-②: yes (widening)
Metadata-protocol: none
