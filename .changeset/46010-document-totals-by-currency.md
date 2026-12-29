---
'@object-ui/plugin-form': patch
'@objectstack/spec': patch
---

fix(plugin-form): the totals under a document's lines never add two currencies

Clause-②: no
Metadata-protocol: none

On a create or edit form whose parent has a tax rate, the Subtotal, Tax and Total under the lines added every amount into one number, whatever currency each line was in. A line of ¥1,200 and one of $1,200.00 read Subtotal 2,400.00 and, with 10% tax, Total 2,640.00.

- **Lines in several currencies:** the three amounts now stand once for each currency, in the order the lines name them. Lines that name no currency have a block of their own, without a sign.
- **Lines all in one currency of their own:** the three amounts carry that currency's sign and decimals. They had no sign and always two decimals.
- An amount that follows the document's currency, a `fixed` one and one in the organization's currency read as before.
- Several line tables in different currencies are kept apart in the same way.

The total that a save writes to a field of the document (`totalField`) is left empty for lines in several currencies: its own note says when. A `summary` field is as before.

The description of `taxRateField` on `object-master-detail-form` names the parent object now. It said that the field is on the lines, and an author who followed it got no totals: the form reads the tax rate from the parent record, in percent, from `tax_rate` when the key is left out. Only the text changes.
