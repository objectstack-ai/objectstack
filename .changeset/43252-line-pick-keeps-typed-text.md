---
'@object-ui/fields': minor
'@objectstack/spec': patch
---

feat(fields): picking a record in a line grid keeps what the user typed

Clause-②: yes (narrowing)
Metadata-protocol: none

In a line-item grid, picking a record in a lookup column copies its same-named fields into the line (a product's `unit_price` and `description`). That copy used to replace whatever the cells held, typed text and prices included, without a notice. It now follows the overwrite rule `lookupAutofill` has always had: a pick fills a cell only while it is empty or still holds the value an earlier pick filled in.

What changes for people who fill in lines:

- Type a description or a price, then pick the product: what you typed stays, and the empty cells fill.
- Pick a product, then pick another: every cell the first pick filled takes the second product's value. A field the second product leaves empty is emptied too, where the first product's value used to stay.
- Change the product on a saved line: the old price and description stay, because they are the line's stored values. Before, they were replaced. Enter the new price by hand, or clear the cell before you pick.
- A new line that starts on field defaults (`unit: 'pcs'`) still takes the product's value in a cell nobody has edited.

To have a pick replace a value every time, declare the pair on the lookup field: `lookupAutofill: [{ target: 'unit_price', source: 'unit_price', overwrite: true }]`. The descriptions of the column key `autofill` and of `lookupAutofill` state the rule. No key, type or export changes.

A declared `lookupAutofill` pair also keeps recognising an earlier pick's value after the lookup was cleared in the grid, so clearing the product and picking another replaces the first product's price.
