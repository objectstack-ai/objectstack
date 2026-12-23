---
"@objectstack/driver-sql": patch
---

fix(driver-sql): an object that stops being external uses its own table at once

Clause-②: no
Metadata-protocol: none

Saving an external object again without its `external` block, on the same datasource, now ends the use of the old remote table straight away. Until the server restarted, reads and writes went on to that table with no error, and a delete by a remote row's id removed the row there. On a datasource with `schemaMode: 'external'` the save still succeeds with the warning that the storage was not created, and reads and writes of the object now fail, as that warning says, instead of using the remote table.
