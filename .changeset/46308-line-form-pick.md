---
"@object-ui/fields": patch
"@object-ui/plugin-form": patch
---

A product picked in the full form of a document line fills its price and description

Clause-②: yes (widening)
Metadata-protocol: none

Picking a product in a line of the grid filled the columns named like the product's
fields. The same pick in the line's full form left them empty. The full form now fills
what the grid fills, on a new line and on a saved one.

- The grid's rules hold: a typed or stored value stays, a field the person may not write
  or that `readonlyWhen` locks is left alone, `autofill: false` on the column is
  respected, and an amount in another currency is held back with the same note.
- An amount that follows the document's currency is judged in the code the open document
  holds, saved or not. This holds for declared `lookupAutofill` pairs in the full form too.
- The line remembers what picks filled across the grid and the full form, so changing the
  product in one replaces the price the other filled.
- A field the grid shows no column for, or keeps behind its column chooser, is not filled
  by name, as in the grid.
- The form of a record on its own is unchanged: it fills declared pairs only.

New in `@object-ui/fields`, for code that opens a line in a form of its own:
`openLinePicks`, with the types `LinePickHost` and `OpenLinePicks`.
