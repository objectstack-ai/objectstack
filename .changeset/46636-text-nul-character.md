---
'@objectstack/objectql': patch
'@objectstack/service-messaging': patch
---

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the change judges one character in the values of records; no metadata an author writes changes, so there is no metadata to migrate -->

**BREAKING** A value of a text field type that holds the NUL character (U+0000) is refused on every database: `400 VALIDATION_FAILED`, `invalid_format` on the field. PostgreSQL refused it already, because its text cannot hold the character; SQLite and MySQL stored it. It holds for every text type (`text`, `textarea`, `email`, `url`, `phone`, `password`, `markdown`, `html`, `richtext`, `code`, `signature`, `qrcode`). Send the value without the character. A row that holds one already is read as before, and a write that leaves that field out is accepted. An import fails only the row that carries the character, and names the field. A write in the system context is as before, also where a flow with `runAs: 'system'` or an elevated hook passes on a person's text: it is not judged, SQLite and MySQL store it, and PostgreSQL refuses it. The same holds for the platform's own records (a job's error, a mail's body, an inbox message). The record `id`, a field named `created_at`, `created_by`, `updated_at` or `updated_by`, and a field flagged `readonly` or `system` are not judged either. `os validate` and `os build` fail on the character in seed data, which the seed load, a system write, still stores on SQLite and MySQL.

The answer of a webhook receiver is kept with the character replaced (U+FFFD). On PostgreSQL such an answer could not be recorded, so the delivery was sent again.
