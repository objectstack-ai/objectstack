---
'@object-ui/plugin-form': patch
---

feat(plugin-form): a record form draws a `referenceVia` pointer pair as the record it names, and an editor can clear it

Clause-②: no
Metadata-protocol: none

A record form drew a pointer pair, such as a task's or a note's primary record (`object_name` + `record_id`, with `record_id` declaring `referenceVia: 'object_name'`), as two raw text boxes holding an object's machine name and a record id. It now draws the id half with the same record face the record page's details grid uses, and does not draw the object half as a box of its own. An editor clears the pair with one control, and the save writes both halves empty, so a primary record's "both or neither" rule holds; a read-only form, or a caller who may not edit either half, sees the record with no clear control. Every pair an object declares is drawn this way, in every record form layout (simple, sectioned, tabbed, wizard, modal and drawer). A field whose author chose a `widget` keeps it. Picking a record is not part of this change.
