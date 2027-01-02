---
'@object-ui/plugin-grid': patch
---

fix(ui): the import result names the columns that were not saved

Clause-②: no
Metadata-protocol: none

A file with a column for a read-only field was imported without that column, and the result said only how many records were created. The result now lists each column that was not saved, the reason, and how many rows had a value in it. The same list names a computed field, and a field locked by the state of its record. It is shown for a direct import and for one that runs in the background.
