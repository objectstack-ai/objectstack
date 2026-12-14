---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package-addressed type's bare rollback and diff, after one of two holders is deleted, refuse a version the deleted holder wrote

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the bare rollback and diff doors' answer for a version recorded as another package's, whose refused request has no rewritten form -->

Who sees it: an administrator, or a script or AI agent, rolling back or comparing versions of an item stored per package (a flow, for one) with no `package` selector (`POST /api/v1/meta/flow/NAME/rollback`, `GET /api/v1/meta/flow/NAME/diff`), after one of two packages that held the name had its row deleted.

**BREAKING** for that rollback: it answered `200` ("Reverted to version N") and wrote the version the deleted package recorded into the remaining package's row, so one package's body replaced another's. It now answers `404 VERSION_NOT_FOUND`, saying which package the version belongs to, and nothing is written. The bare diff refuses the same version the same way, and its default earlier side is the remaining row's own nearest earlier version, never the deleted package's body.

- **Before:** a name one package holds was answered as if every version of the name were that package's, so a bare rollback restored any of them.
- **After:** the bare rollback and diff judge each version against the one remaining holder, as the same request naming that package does: its own versions, the environment's, and versions recorded before the history named a package (attributed to none) are restorable; a version recorded as another package's is refused.
- Unchanged: while two or more packages hold the name the bare doors are still refused `409 RESOURCE_CONFLICT` naming each one; with no holder left they answer as before; the bare history read still lists every version of the name; `?package=` is unchanged.
- To bring the remaining package's item back to a body another package wrote, save that body as the remaining package's item, naming the package.
