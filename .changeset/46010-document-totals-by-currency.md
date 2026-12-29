---
'@object-ui/plugin-form': patch
---

fix(plugin-form): the totals under a document's lines never add two currencies

Clause-②: no
Metadata-protocol: none

On a create or edit form whose parent has a tax rate, the Subtotal, Tax and Total under the lines added every amount into one number, whatever currency each line was in. A line of ¥1,200 and one of $1,200.00 read Subtotal 2,400.00 and, with 10% tax, Total 2,640.00.

- **Lines in several currencies:** the three amounts now stand once for each currency, in the order the lines name them. Lines that name no currency have a block of their own, without a sign.
- **Lines all in one currency of their own:** the three amounts carry that currency's sign and decimals. They had no sign and always two decimals.
- An amount that follows the document's currency, a `fixed` one and one in the organization's currency read as before.
- Several line tables in different currencies are kept apart in the same way.

A total that the save writes to a field of the document (`totalField`), and a `summary` field, are as before.
