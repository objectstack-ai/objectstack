---
"@objectstack/spec": minor
"@objectstack/metadata-protocol": minor
"@objectstack/metadata-core": minor
"@objectstack/driver-sql": minor
"@objectstack/platform-objects": minor
"@object-ui/app-shell": minor
"@object-ui/fields": minor
"@object-ui/plugin-form": minor
"@object-ui/i18n": minor
---

An author can keep a field's value out of a copy of its record

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #48636

Some fields tell the story of one record alone: when this customer asked, which articles solved the question. Set `clone: false` on such a field, and a copy starts there as a new record does, with the field's `defaultValue` or empty. Without the key, or with `true`, nothing changes.

Every way to copy a record keeps to it: `POST /data/:object/:id/clone`, **Duplicate** on the record page, and **Duplicate row** in a line grid. The `overrides` of a clone call still set the field, and `droppedFields` does not name it. Because the value is not written, a validation rule that refuses it today no longer stops the copy. On a `required` field without a default, Duplicate asks for the value again and a clone call has to name it in `overrides`.

In Studio the switch is **Copy with record**, in the field's advanced settings.
