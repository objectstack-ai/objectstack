---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/rest': minor
'@objectstack/metadata-core': patch
'@objectstack/driver-sql': patch
'@objectstack/platform-objects': patch
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/fields': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(spec): an address field can name the parts that must be filled in

Clause-②: yes
Metadata-protocol: added
Skills-docs: none — no published skill lists the settings of an address field; the Field Types page carries the new one

An `address` field takes `requiredParts`, a list of the parts that must be filled in: any of `street`, `city`, `state`, `postalCode` and `country`.

```ts
ship_to: Field.address({ label: 'Ship to', required: true, requiredParts: ['street', 'city'] })
```

- An address with nothing filled in is still accepted, unless the field is `required`. Once any part is filled in, every listed part must be.
- A create, an import row, a public form submission, and an update that sends the address, are refused when a listed part is missing or blank: `400 VALIDATION_FAILED`, field code `required`, `constraint.missingParts`, and a message that names the part ("Ship to must include City") in English, Chinese, Japanese or Spanish.
- An update that leaves the address out is not checked, so a record stored before the setting was added stays editable.
- The record form puts a star on the listed inputs (on an optional address, once any part is filled in) and writes the error under the one left blank. Studio's field panel has a checkbox for each part. The import template says which columns a row must fill.
- `requiredParts` on any other field type, an empty list, and a part listed twice are refused. So are `countryCode` and `formatted`, which the address form has no input for.

An address field that does not use the setting behaves as before.

`@objectstack/core` and `@object-ui/core` export `missingRequiredParts`, the rule behind it.
