---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@object-ui/fields': patch
---

fix(core)!: a required address with nothing in it is refused

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which address values satisfy `required`; the Field Types page carries the rule

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is which address values a record write may carry in a required field -->

A `required` address field accepted `{}`, `{ "street": "" }` and an address whose parts were all blank, and stored a record with no address in it. Such a value is now refused with `400 VALIDATION_FAILED` and the field code `required`, the same answer an absent address gets, on create and on an update that sends the address. The same holds for an address that a `requiredWhen` requires, and for the anonymous public form.

In the Console, clearing the last filled part of an address now leaves the field empty instead of holding blank strings, so the form shows "Address is required" and does not save. An optional address cleared this way is stored as `null`. Code that renders `AddressField` from `@object-ui/fields` itself now gets `null` from `onChange` in that case, and the types of `value` and `onChange` say so.

**BREAKING** for a caller that sends an address with no filled part to a required address field, shipped as `patch`: no key an author writes changes. FROM: the write was stored. TO: it is refused; send at least one filled part, or make the field optional. An address with any part filled is accepted as before, `countryCode` or `formatted` included. A record stored earlier with an empty address still reads as it did, and an update that leaves the address out still saves.
