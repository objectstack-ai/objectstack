---
'@object-ui/plugin-form': patch
---

Clause-②: no
Metadata-protocol: none

Saving a record that holds a file no longer fails when the file was not changed. The edit form sent the file's details back where the server takes only its id, so pressing Update with nothing changed answered "invalid file value". Adding a file to a field that holds several, or removing one of them, failed the same way. All form layouts (simple, modal, drawer, tabbed, wizard) and the lines of a master-detail form now send the id.
