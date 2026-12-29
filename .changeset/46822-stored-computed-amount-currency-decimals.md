---
'@objectstack/objectql': minor
'@object-ui/fields': patch
---

fix(objectql): a stored computed amount is rounded to its currency's decimal places

Clause-②: no
Metadata-protocol: semantic
Skills-docs: none — no page under `skills/**` states how a computed amount is rounded; `content/docs/data-modeling/currency.mdx` states it now

An invoice line of 1.05 x 1.05 showed 1.10 and stored 1.1025. The total added up the stored values, so it could be some cents away from the lines printed above it, and an ordinary save in the line grid was told that its amount did not stand.

- **A `currency` field with an `expression` is now rounded before it is stored**: once, half away from zero, to the decimal places CLDR gives its currency (JPY 0, USD 2, KWD 3), the rule a home amount already follows. The currency is the field's own: the `fixed` code, the code on the record or on the parent it follows, or the organization's. A field that reads the amount, a roll-up over it and a home amount converted from it all take the rounded value.
- **With no currency known, nothing is rounded.** The same holds for a `fixed` code outside the CLDR list, such as `BTC`.
- `@object-ui/fields`: the line grid rounds the amount it sends by the same rule. A half that binary arithmetic holds a little low (1.005) now goes up, and an amount in a code outside the list is no longer cut to two decimals when it is sent.

Records stored before keep their longer value until they are saved again. To rewrite them at once, run `os migrate stored-expressions --object OBJECT --field FIELD --changed --apply`.
