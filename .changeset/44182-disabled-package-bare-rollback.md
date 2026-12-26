---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a rollback naming no package never rewrites a published item a disabled package hides

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is one rollback request naming no package, where the row it would write is hidden by a disabled package, and it has no rewritten form -->

**BREAKING** narrowing of the per-item rollback (`rollbackMetaItem` with no `packageId`, REST `POST /api/v1/meta/:type/:name/rollback` with no `?package=`). No switch restores the old behaviour.

A rollback of an `object`, `view`, `action`, `position`, `translation`, `form`, `capability`, `doc` or any other type the registry does not read by package rewrote the row of a disabled package, which no read shows, and answered success. So did a rollback of an `app`, `skill` or other type read by package while an enabled package ships the name in code. It is now refused `409 RESOURCE_CONFLICT`, writes nothing and names no package, as the save of the same item already is:

- **The row belongs to the disabled package.** For a type whose rollback takes `?package=` (`action`, `doc` and others) the message asks for the package to be named. For any other type it asks for the package to be enabled first.
- **The row is stored under no package, and every package holding the name is disabled.** The message asks for the package to be enabled first.

Where one enabled package has a stored row of the name too, the rollback now always restores that package's row. Before, it wrote whichever of the two rows the store returned first, the disabled package's among them.

Unchanged: a rollback refused for another reason (a sealed item, two holders, no such version, a body its own check refuses) keeps that answer; a rollback that names its package; the restore of a deleted item, except where every package holding the name is disabled and the version records no enabled package; `package` items, which a disable never hides; the environment's own item, of a name no disabled package holds; and the revert of a commit or a package.

To roll the item back, enable the package (`PATCH /api/v1/packages/:id/enable`) and send the same request, or name the package where the type's rollback takes it (`?package=` on the REST door, `packageId` in process).
