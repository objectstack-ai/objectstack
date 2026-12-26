---
'@objectstack/objectql': patch
---

An import's dry run now refuses an update that assigns a record to a banned user, as the import does.

Clause-②: no
Metadata-protocol: none

The dry run checked the linked records of new rows only. A row that updated a record passed the check, and the import then refused it with `reference_user_banned`. The dry run now checks update rows too, and reports the code and field the import reports. A linked user or record that the stored row already holds is still accepted.

`engine.validate(object, data, { mode: 'update' })` gives the same answer for a row that carries its `id`: `reference_user_banned` or `reference_not_found` on the field. No write changed.
