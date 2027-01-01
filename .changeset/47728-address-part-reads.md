---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an expression that misreads a part of an address is refused when it is saved

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #48024

<!-- adr-0087: registered address-part-read-refused -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of the item refuse two reads of an `address` field (`expression-invalid`).

- **A part an address does not have.** FROM `record.billing_address.zip` TO `record.billing_address.postalCode`; FROM `country_code` TO `countryCode`. The parts are `street`, `city`, `state`, `postalCode`, `country`, `countryCode` and `formatted`. Judged in a field's `expression`, `visibleWhen`, `readonlyWhen` and `requiredWhen`, a validation rule, an action, a sharing rule, a hook condition and a flow condition. On a record without that part, a computed field was empty and a rule that reads it directly refused the save.
- **A field whose value is an optional read nothing closes.** FROM `expression: "record.billing_address.?city"` TO `expression: "record.billing_address.?city.orValue(null)"`. A stored field refused every save that computed it, also with the city filled in; a `formula` field read `{}`.

A record saved before the address shape was closed may hold its postal code under `zipCode` only, and an expression that read it there did answer for that record. Write `postalCode`, and fill it in on those records.

The MCP tool `validate_expression` reports both for a formula field, a validation rule and a flow condition, as the save does.

Stored metadata keeps loading; its next save is judged. Not judged: an address on a linked record (`record.account.billing_address.zip`), a `defaultValue`, and a page's own conditions.
