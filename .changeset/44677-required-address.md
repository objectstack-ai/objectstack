---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': minor
'@object-ui/fields': patch
---

fix(core)!: a required address with nothing in it is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill says which address values satisfy `required`; the Field Types page carries the rule

<!-- adr-0087: not-required (already-registered object-extension-stops-sign-up-refused) the entry already refuses a required field with an empty default on an object the sign-in library writes and says to give it a default that is not empty; this change counts an address with no filled part as empty. The rest of the change is about record values, not metadata -->

A `required` address field accepted `{}`, `{ "street": "" }` and an address whose parts were all blank, and stored a record with no address in it. Such a value is now refused with `400 VALIDATION_FAILED` and the field code `required`, the same answer an absent address gets, on create and on an update that sends the address. The same holds for an address that a `requiredWhen` requires, and for the anonymous public form.

In the Console, clearing the last filled part of an address now leaves the field empty instead of holding blank strings, so the form shows "Address is required" and does not save. An optional address cleared this way is stored as `null`.

**BREAKING** for a caller that sends an address with no filled part to a required address field. FROM: the write was stored. TO: it is refused; send at least one filled part, or make the field optional. An address with any part filled is accepted as before, `countryCode` or `formatted` included. A record stored earlier with an empty address still reads as it did, and an update that leaves the address out still saves.

**BREAKING** for a package that adds an address field to an object the sign-in library writes, such as `sys_user`, and requires it (`required`, or a `requiredWhen` that is true for a new person) with a default that has no filled part, such as `defaultValue: {}`. FROM: the package validated, and every sign-up stored an empty address. TO: `os validate`, `os build` and the marketplace install refuse it, and a server that starts with it ignores the setting and logs an error; give the default a filled part, or drop the setting. Address fields on every other object are authored as before.

**BREAKING** for code that renders `AddressField` from `@object-ui/fields` itself. FROM: `onChange` always received an address object. TO: it receives `null` when the last filled part is cleared, and the types of `value` and `onChange` include `null`; accept `null` in the handler, for example `(next) => setAddress(next ?? {})`.
