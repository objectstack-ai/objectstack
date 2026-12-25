---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): the total under a line table is right when its amount is not one of the columns shown

Clause-②: yes (widening)
Metadata-protocol: none

A field group can name the amount to add up (`amountField`) and leave it out of the columns it lists (`formColumns`). When that amount was a formula, such as quantity times price, the form did not work it out: a new order showed a total of 0 under its first column and stored 0 in the parent's `totalField`, and an edited order kept its old total.

- **The amount is worked out on every edit, shown or not.** This holds in the New and Edit forms, in the lines of a record page's edit state and in a `record:line_items` panel. It also covers an amount behind the column chooser, and an amount that reads another formula that is not shown.
- **The total says what it adds.** When the amount has no column, the total stands in one cell across the table with the amount's label beside it, for example "Total · Line amount". An amount that is shown keeps its total under its own column.
- **A line edited in its full form** moves the total too, whether the amount is a column or not. It kept the stored amount before.
- A formula the table cannot work out itself, such as one that calls a function or reads a field of a linked record, keeps the amount the server stored when it is not shown. A reader who is not served a field the amount is worked out from sees the stored amount as well.

Nothing to migrate: no metadata key changes, and stored metadata is read as before.

`GridField` / `LineItemsField` in `@object-ui/fields` take an optional `offGridColumns`: columns worked out on each line and not drawn. `isRowArithmetic(expression)` says whether a line can work an expression out from its own cells.
