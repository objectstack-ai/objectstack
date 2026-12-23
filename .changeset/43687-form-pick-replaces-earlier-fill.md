---
'@object-ui/fields': patch
---

fix(fields): in a record form, a pick replaces what an earlier pick filled in, also after the lookup was cleared

Clause-②: no
Metadata-protocol: none

In a record form, a lookup with `lookupAutofill` fills other fields from the picked record, and the next pick replaces what the earlier one filled in. In two cases the next pick took the earlier value for a typed one and left it, so the record was saved with the first product's price:

- Pick a product, clear the field, pick another product.
- Pick a product, then one that writes no price (its amount is in another currency, or the user may not read it), then a third.

The form now remembers what its picks filled into which field, as the line grid does, so the last pick's values stand in both cases. A value the user typed stays, and so does one the record was saved with.

One case now keeps a value that used to be replaced. A create form that opens with both a product and a price (a duplicated record, a prefilled link) did not get that price from a pick. When the price happened to equal the product's own, the next pick replaced it; now it stays, like any other value the form opened with. Enter the new price by hand, or clear it and pick again. A pair with `overwrite: true` replaces the field on every pick, as before.
