---
'@object-ui/app-shell': patch
---

fix(app-shell): a position's Add permission dialog offers only the record scopes the deployment enforces

Clause-②: no
Metadata-protocol: none

On an app's position in Setup, Add permission listed "Own and reports", "Own department" and "Own department and below" on every deployment. Where nothing enforces those scopes, choosing one ended in a refused publish and a raw validation message.

The dialog now offers them only when the server says it enforces them (`capabilities.hierarchyScopes` in the discovery document), as the permission-set page does while an app's set is being adjusted. Otherwise it offers the object's default, "Own" and "Whole organization".

A publish can still be refused when the position's supplemental permission set already stores one of those scopes. The dialog then says so in the reader's language and names what to change.
