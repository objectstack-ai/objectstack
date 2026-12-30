---
"@objectstack/cli": patch
---

fix(cli): `os pull` writes a field added in Studio as `Field.text({ … })`, like the fields beside it

Clause-②: no
Metadata-protocol: none
Skills-docs: none — the platform skill already names the `Field.*` calls as the form of a field

A field that somebody added in Studio, or gave another type there, came back as `{ type: 'text', label: '…' }`, beside fields written as `Field.text({ … })`. It is now written with the helper of its type, and the file of a new object is written that way too.

A field stays a plain object where the helper would not build exactly the same field, where the file writes all its fields as plain objects or does not import `Field`, and where a person wrote that field so. Files from earlier pulls are not rewritten.

Nothing to migrate.
