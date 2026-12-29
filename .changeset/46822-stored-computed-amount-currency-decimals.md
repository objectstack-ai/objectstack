---
'@objectstack/objectql': minor
'@objectstack/spec': patch
'@object-ui/fields': patch
---

fix(objectql)!: a stored computed amount is rounded to its currency's decimal places

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no page under `skills/**` states how a computed amount is rounded; `content/docs/data-modeling/currency.mdx` states it now
<!-- adr-0087: not-required (no-migration-prescription) no authorable key is removed, renamed or retyped; what changes is the number the engine stores for a computed amount and which updates a door admits, and no conversion of metadata can split an update by condition into updates by id or correct a record that is over its limit: the FROM and TO lines below are a remedy for the code that calls the update -->

An invoice line of 1.05 x 1.05 showed 1.10 and stored 1.1025. The total added up the stored values, so it could be some cents away from the lines printed above it, and an ordinary save in the line grid was told that its amount did not stand.

- **A `currency` field with an `expression` is now rounded before it is stored**: once, half away from zero, to the decimal places CLDR gives its currency (JPY 0, USD 2, KWD 3), the rule a home amount already follows. The currency is the field's own: the `fixed` code, the code on the record or on the parent it follows, or the organization's. A field that reads the amount, a roll-up over it and a home amount converted from it all take the rounded value.
- **With no currency known, nothing is rounded.** The same holds for a `fixed` code outside the CLDR list, such as `BTC`.
- **The field that says the currency is an input of the amount.** Changing the code, or moving a line to a parent in another currency, computes the amount again. Publishing another currency for the field (its `currencyMode`, the `defaultCurrency` of a `fixed` field, or its `currencyField`) fills its stored rows.
- `@object-ui/fields`: the line grid rounds the amount it sends by the same rule. A half that binary arithmetic holds a little low (1.005) now goes up, and an amount in a code outside the list is no longer cut to two decimals when it is sent.
- `@objectstack/spec`: the description of `expression` states the rounding. No key changes.

**BREAKING.** An update by condition that changes the currency code, or that moves lines to another parent, is refused when the matched rows would then store different amounts.

- FROM: `update('line', { code: 'JPY' }, { where, multi: true })` over amounts of 1.5 and 2.5 was accepted, and both amounts stayed as they were.
- TO: it answers `VALIDATION_FAILED` with an `invalid_value` error on the amount field, which says to update those rows by id, and nothing is written. One statement stores one value on every row, and these rows need 2 and 3. Update the rows by id. An update that leaves every amount as it is still goes through: another code with the same number of decimals, or a move to a parent in the same currency.

**BREAKING.** An update by id of a record that still holds a longer value from before is refused when the rounded amount breaks the field's own `min` or `max`, also when the update changes another field only.

- FROM: `update('line', { id, note: 'x' })` on a record that stores 1.2345 under `max: 1.1` was accepted, and the amount stayed as it was.
- TO: it answers `VALIDATION_FAILED` with `max_value` on the amount, and nothing is written. The save stores 1.23, a new value, so the limit judges it. Correct the inputs of the amount in the same save, or change the limit. A record whose rounded amount is within the limits is saved as usual, and so is one over its limit whose amount does not change.

**What may change for an existing client.** One that sends its own unrounded product for a computed amount (1.1025) is now told that the value did not stand, in `droppedFields` with the reason `stored_expression`. An in-process caller under `strictReadonlyWrites` that sends it is refused with `ERR_READONLY_FIELD_REJECTED`. Send the rounded amount, or leave the field out.

Records stored before keep their longer value until they are saved again. The amounts of an organization that changes its currency keep the decimals of the old one until then. To rewrite them at once, run `os migrate stored-expressions --object OBJECT --field FIELD --changed --apply`. It lists a record whose rounded amount breaks the field's limits as a failure and leaves it as it is.
