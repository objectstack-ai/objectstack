---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(security): a save of a permission set adjustment keeps every stored cell the request leaves alone

Clause-②: yes (widening)
Metadata-protocol: none

`PUT /api/v1/security/permission-sets/:name/adjustment` stores the customer's cells of an installed app's permission set. A save that changes some cell now keeps every cell the adjustment already holds and the request does not change, whether or not it equals the value the installed app version ships. The access-impact preview (`POST /api/v1/security/access-impact`) reads the same result. Restoring a cell, restoring the whole set, and cleaning up after an app upgrade work as before, and the shapes of the request and the answer do not change.

A change that gives the holders more than they have now needs `confirmWidening: true`. The door now also lists, and asks to confirm, what the holders gain when an entry only the adjustment carries leaves the set.

The schema text in `@objectstack/spec` says which requests keep a stored cell and which take it out. `@objectstack/core` exports `keepStoredCells()`, which both doors ask after `derivePermissionSetAdjustment()`.
