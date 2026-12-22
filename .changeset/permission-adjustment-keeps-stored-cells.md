---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(security): a save of a permission set adjustment keeps every stored cell the request leaves alone

Clause-②: yes (widening)
Metadata-protocol: none

`PUT /api/v1/security/permission-sets/:name/adjustment` stores the customer's cells of an installed app's permission set. A save that changes some cell now keeps every cell the adjustment already holds and the request does not change, whether or not it equals the value the installed app version ships. Restoring a cell, restoring the whole set, and cleaning up after an app upgrade take the same requests as before, and the shapes of the request and the answer do not change.

After a save the set reads as the edit says: a cell the edit closes on an entry the app's set does not carry is stored when the set would otherwise give it. Such an entry for a platform object is refused, as one that opens a cell already was. The upgrade notices list such a cell as narrower than the app's value, not as equal to it.

The schema text in `@objectstack/spec` says which requests keep a stored cell and which take it out. `@objectstack/core` exports `keepStoredCells()`, which the door asks after `derivePermissionSetAdjustment()`.
