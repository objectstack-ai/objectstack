---
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
---

feat(ui): Duplicate in a record page's More menu opens the create form filled from that record

Clause-②: yes (widening)
Metadata-protocol: none

A record page's More menu now holds "Duplicate". It opens the object's ordinary create form with the record's values in it, and nothing is stored until Create is pressed. A line at the top of the form names the source record, says which state field started over, and lists what is not copied (child records and attachments).

The copy carries every field the create form asks for, assignee and dates included, with these exceptions: a unique field is left empty, a field a `state_machine` validation governs returns to its create-time value, and numbers, formulas, roll-ups, read-only and system fields are left to the server. A field the person may not read, a password, a secret or a masked value is never carried. Files are carried as references, and the server gives the new record its own copy. A saved copy opens on its own page.

Duplicate is offered where New is, to a person who may create records of the object, and not on an object that sets `enable.clone` to `false`. The clone endpoint (`POST /api/v1/data/:object/:id/clone`) is unchanged.

Additive exports and keys: `isStateMachineField` and the `recordDuplicate` affordance row in `@object-ui/core`, an optional `notice` on `ModalFormSchema` in `@object-ui/plugin-form`, and five `form.duplicate*` texts in every language pack.
