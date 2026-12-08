---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the boot census no longer tells an author to delete a sealed row the delete door refuses

Clause-②: no
Metadata-protocol: none

Who sees it: operators reading the boot line `metadata_sealed_overlay_unserved` for an environment that holds a package-less stored row of a name a code package ships, on a type whose overlay does not merge at read (`hook`, `job`, `queue`, `agent`, `sharing_rule`, `assignment_rule`, `api` and the other sealed types with no override channel, and a `flow`, `action`, `doc` or `mapping` row with no single customization package to name).

- **Before:** the line ended "then delete the stored row; otherwise delete the stored row". That delete (`DELETE /api/v1/meta/TYPE/NAME` naming no package) answers `403 NOT_OVERRIDABLE`, sealed against removal, so the remedy named an act the server refuses.
- **Now:** for such a row the line says it is sealed against removal as well, stays at rest and is served by no read, and needs no delete; to keep the change, re-express it as a new item under a new name or ship it as a new version of the package that ships the name. The census asks the delete door's own verdict, so the two cannot disagree. A row the door does remove (`page`, `app`, `dataset`, `book`, `skill`) keeps the remedy it had, word for word.
