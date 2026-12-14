---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a record pointer to an object the viewer has no read path to sends no record read

Clause-②: no
Metadata-protocol: none

A list grid's record pointer cell (a `referenceVia` pair, such as the audit log's Record column) no longer reads the records of an object the viewer cannot read through the data API: one whose object-level `read` the permissions policy denies, or one whose effective operation set leaves `list` out, such as an object declaring `enable.apiEnabled: false` (`sys_jwks`, `sys_sharing_rule_backfill`). Before, the cell sent that read on every visit, the server answered `404 OBJECT_API_DISABLED`, the browser logged an error, and the row read "Object · record unavailable".

The cell now draws the target object's icon and label, without a link, with the record id as the tooltip. Pointers to readable objects are read as before, one batched read per object for the page. No prop or metadata changed. Nothing to migrate.
