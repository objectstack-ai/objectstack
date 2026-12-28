---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the history and the diff of an item no longer give the id of a disabled package when the request names no package

Clause-②: no
Metadata-protocol: none

A disabled package holds no name for a request that names no package (ADR-0150 D3). The rollback of such a name already leaves the id of the disabled package out of its refusals. The two other doors on an item's versions, `GET /api/v1/meta/:type/:name/history` and `/diff`, still gave it, and so did one refused save. Now:

- the `409 RESOURCE_CONFLICT` of a history or a diff of a name two packages hold says "a disabled package", names the enabled holder, and says that `GET /api/v1/packages` shows which packages are disabled. The message counts every holder. `details.candidates` lists only the holders the message names, so it can be shorter than the count, or empty;
- the `404 VERSION_NOT_FOUND` of a diff of a version the disabled package wrote says "a disabled package";
- the `403 NOT_OVERRIDABLE` of a save of an action that a disabled package ships only inside its object names the object and not the package, and no longer offers to switch the action off, which it is already.

No status, no code and no accepted request changes. The shorter `details.candidates` is not a narrowing: it corrects a list that named a package holding no name for such a request, and removes no capability a caller could rely on. A request that names a package is answered as before.
