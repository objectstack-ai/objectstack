---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/driver-sql': patch
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/fields': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': patch
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': patch
---

feat(spec,ui): a number, currency, percent, formula or summary field can show a word where its value is empty

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-data/rules/field-types.md

A field takes `nullLabel`: the word shown where the value is `null`, in place of the dash. `{ type: 'currency', nullLabel: 'Unlimited' }` reads "Unlimited" on a record whose limit nobody set. The key is accepted on `number`, `currency`, `percent`, `formula` and `summary` fields and refused on every other type, with a message that names the five.

The word is translated: the field's translation entry takes `nullLabel` (`objects.<object>.fields.<field>.nullLabel`), the server serves it in the reader's language, and `os i18n` lists a missing one.

List cells, phone list cards, the record page, its header highlights, related lists and read-only form fields draw it. A record section keeps such a row in view instead of folding it with the empty ones, and a related list keeps the column.

Display only: the value stays `null` in the API, filters, sorting, reports and exports, and a value the answer does not carry keeps the dash. A formula that cannot be computed also reads `null`, so it shows the word too. A field that declares no `nullLabel` reads as before.
