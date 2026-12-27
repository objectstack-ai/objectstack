---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a cell that names another record shows the option's label when that record is named by a choice

Clause-②: no
Metadata-protocol: none

A `referenceVia` column (an approval request's record, a line of the audit log) names the record it points at by that object's `nameField`. When that field was a choice (`select`, `radio`, `multiselect`, `checkboxes`, `tags`, or a text field with an `options` list), the cell read the stored code, `plan`. It now reads the option's label in the reader's language, as a phone card titled by a choice does. A record named by any other field reads as before.
