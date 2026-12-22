---
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(metadata-protocol)!: a per-item rollback naming no package is refused beside another package's own item, never written over it

Clause-②: no (narrowing) — a rollback naming no package is refused 409 beside another package's own item, where it restored that package's earlier version
Metadata-protocol: narrowed

<!-- adr-0087: registered own-item-bare-rollback-refused -->

**BREAKING** accept-set narrowing of the per-item rollback door (`POST /api/v1/meta/:type/:name/rollback`, in process `rollbackMetaItem`) for a request that names no package only. No switch restores the old behaviour.

Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so a rollback naming no package now answers `409 RESOURCE_CONFLICT` naming both packages and writes nothing, as the read, the save, the delete and the publish naming no package already answer. Before, it answered success and wrote an earlier version over `hr`'s current item. It covers the types whose rollback can name the package: `email_template`, `flow`, `action`, `webhook`, `mapping`, `connector`, `permission`, `dataset`, `tool`, `skill`, `agent`, `ai_context` and `knowledge_source`.

The fix for a caller: name the package whose item is restored, `POST /api/v1/meta/:type/:name/rollback?package=<id>` (in process, pass `packageId`). That rollback restores that package's version as before.

Unchanged for a rollback naming no package: a name one enabled package alone holds is restored, and a locked item answers `403 ITEM_LOCKED`.
