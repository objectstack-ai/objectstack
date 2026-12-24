---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): a line saves without the fields the person may not edit

Clause-②: yes (widening)
Metadata-protocol: none

A person whose permission set lets them read a line's column but not edit it could not save a document with a new line. The line was sent with that column in it, empty or on its default, and the server refuses a write that names such a field, so the whole document was refused with it.

- **A new line** now sends only the fields the person may set on a new record, and **a changed line** only those they may edit, by the rule the form above the lines already follows. The server fills the default of a field left out.
- This holds for the form that creates or edits a parent with its lines, for a `record:line_items` block and for the line tables in the edit state of a record page.
- **Picking a record in a line** no longer fills a cell the person may not edit, such as the price of the picked product. The save leaves that field out, so the filled cell showed a price and a total the line did not get. A cell the form's author locked is still filled for a person who may edit the field.
- **Duplicating a line** no longer copies the value of a column the person may not edit. The copy holds there what a new line holds, and its computed cells are worked out again.
- **The link to the parent** is always sent on a new line.
- **New optional member:** `BodyTableSnapshot.perms` in `@object-ui/plugin-form`, the person `buildRecordEditBatch` asks about. Without it the lines are sent as before.
