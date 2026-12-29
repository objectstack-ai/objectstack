---
'@object-ui/fields': minor
'@objectstack/spec': minor
---

feat(fields): picking a record in a line grid keeps what the user typed

Clause-②: no
Metadata-protocol: semantic

In a line-item grid, picking a record in a lookup column copies its same-named fields into the line (a product's `unit_price` and `description`). That copy, the column key `autofill`, used to replace whatever the cells held, typed text and prices included, without a notice. It now follows the default overwrite rule of the field key `lookupAutofill`: a pick fills a cell only while it is empty or still holds the value an earlier pick on the same line filled in. The descriptions of both keys say so.

What changes for people who fill in lines:

- Type a description or a price, then pick the product: what you typed stays, and the empty cells fill.
- Pick a product, then pick another: every cell the first pick filled takes the second product's value. A field the second product leaves empty is emptied too, where the first product's value used to stay.
- Change the product on a saved line: the old price and description stay, because they are the line's stored values. Before, they were replaced. Enter the new price by hand, or clear the cell and pick again. In a cell the person may not edit (`uiReadonly`, or a lock predicate that holds) the old value stays too and cannot be typed over: declare the pair below for it.
- A new line that starts on field defaults (`unit: 'pcs'`) still takes the product's value in a cell nobody has edited.
- Pick a product whose price is in another currency, or one whose price the user may not read: the cell keeps the earlier product's price, and the next pick can still replace it.
- Clear the product in the grid and pick another: the first product's values are still known as an earlier pick's, so they are replaced. This holds for declared `lookupAutofill` pairs too.

For callers of the exported `lookupAutofillPatch`: it follows the same rule when it is handed the line as `row`. Pass `previous`, the record picked before, to let the new pick replace what that one filled. Without a `row` it copies as before.

To get the old behaviour back for a cell, declare the pair on the child's lookup field with `overwrite: true`. The pick then replaces the cell every time, on a saved line too:

```ts
product: Field.lookup('product', {
  lookupAutofill: [{ target: 'unit_price', source: 'unit_price', overwrite: true }],
}),
```

A master-detail collection that sets `relationshipField` and gives every column its `type` keeps its columns as written, so it does not see the pair. Leave the `type` off one of its columns, and it does.
