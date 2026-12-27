---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Seed data can be created in Studio. The new-item form had no Name field, so every save answered "A name is required", and the Records area showed a developer's sentence instead of an editor. The form now asks for the name, the object, the field that tells one record from another, what to do with existing records, the environments, and the records, written as a JSON list with one object per record. Text that is not such a list is refused at the field, on create and on edit, and is not saved.
