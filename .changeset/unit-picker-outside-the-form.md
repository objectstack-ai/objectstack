---
"@object-ui/core": patch
"@object-ui/fields": patch
"@object-ui/plugin-detail": patch
"@object-ui/plugin-grid": patch
"@object-ui/plugin-kanban": patch
---

fix(ui): a unit field a quantity points at is chosen in the unit picker outside the form too

Clause-②: no
Metadata-protocol: none

A `text` field that is a unit only because a quantity's `unitConfig.unitField` points at it opened the
searchable unit picker in a form, and a plain text box with the code everywhere else. It now opens the same
picker, limited to the quantity's `unitDimension` and the record's organization, in a list cell, on the record
page (in place, in the edit session and in the highlight strip) and in the dialog that asks for the fields a
change makes required. The edit session and the highlight strip also draw the picker for a field that declares
`unitMode: 'code'` itself, where they drew a text box. On the record page, Enter on a closed picker opens its
list instead of closing the editor.
