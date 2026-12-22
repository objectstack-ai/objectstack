---
'@object-ui/app-shell': patch
---

fix(app-shell): an organization's own permission set offers only the record scopes the deployment enforces

Clause-②: no
Metadata-protocol: none

In Setup, the editor of an organization's own permission set listed "Own and reports", "Own department" and "Department and below" on every deployment. Where nothing enforces those scopes, choosing one ended in a refused save and a raw validation message.

The editor now offers them only when the server says it enforces them (`capabilities.hierarchyScopes` in the discovery document). Otherwise it offers the object's default, "Own" and "Whole organization", and keeps a scope the set already stores. Studio's editor is unchanged.

A set that already stores one of those scopes is still refused when its grants, name or description are saved, or when a new set is created from it. Setup now says so in the reader's language and names what to change. A refused copy also keeps the findings the server names (`issues`) on the error that `clonePermissionSet` rejects with. A refusal for any other reason reads as before.
