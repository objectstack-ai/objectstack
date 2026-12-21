---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(security): a save of a permission set adjustment keeps every stored cell the request leaves alone

Clause-②: yes (widening)
Metadata-protocol: none

`PUT /api/v1/security/permission-sets/:name/adjustment` stores the customer's cells of an installed app's permission set. A save now keeps every cell the adjustment already holds and the request does not change, whether or not it equals the value the installed app version ships. Restoring a cell, restoring the whole set, and cleaning up after an app upgrade work as before, and so do the request and the answer. The schema text of the door's request in `@objectstack/spec` says so. `@objectstack/core` exports `keepStoredCells()`, which the door asks after `derivePermissionSetAdjustment()`.
