---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@object-ui/types': patch
---

feat(objectql): a currency field can refuse an amount with more decimals than its currency has

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill says what a typed amount with too many decimals gets; the field rules list the keys of `currencyConfig`, and the new one is optional

A `currency` field takes a new key, `currencyConfig.maxDecimals`:

- `'currency'`: a write of an amount with more decimals than its currency has is refused, `VALIDATION_FAILED` with a `max_scale` error on the field, such as 10.005 in USD or 10.5 in JPY. The rule is the same for the API, an import, a flow, a hook, an action and sample data. The amount is never rounded.
- `'any'`: more decimals are meant, such as a unit price of 0.0125 USD, and the amount is stored as sent.

With `'currency'`, a save that changes only the currency is refused too when the new one cannot hold the stored amount: 10.125 KWD does not become 10.125 JPY. An amount that stays as it is stored passes, so a record from before the declaration can still be edited and restored.

A field that does not declare the key works as before: the server stores the amount as sent. The key is refused on a formula, on a roll-up and on a field with an `expression`, whose amounts the server computes.
