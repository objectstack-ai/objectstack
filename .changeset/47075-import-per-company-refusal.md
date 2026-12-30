---
'@objectstack/spec': minor
'@objectstack/core': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(import): the import wizard says when a number needs its company, not that no record has it

Clause-②: yes (widening)
Metadata-protocol: added

Where each company counts its own numbers (`unique: 'company'`) and an import cannot tell the company of a row, the server says that each company can have its own number, and to name the company or use the record id. The import wizard replaced that with "No matching record", in "Validate data" and in the result, so the person looked for a record that was there. It now says what to do, in every language of the console.

New, additive: a cell error in the `errors` of an import row carries `perCompany: true` for such a cell. The code stays `reference_not_found`. The flag is there only where the importing person can read a record with the number; otherwise the answer is the same as for a number that no record has.
