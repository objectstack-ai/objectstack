---
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

fix(metadata-protocol)!: a per-item rollback naming no package is refused beside another package's own item, never written over it; seven more types name the package on rollback, history and diff

Clause-②: yes (narrowing) — a rollback naming no package is refused 409 beside another package's item, where it restored a version over it; and, widening, rollback, history and diff accept `?package=` for seven types that answered 400
Metadata-protocol: none

<!-- adr-0087: registered own-item-bare-rollback-refused -->

**BREAKING** accept-set narrowing of the per-item rollback door (`POST /api/v1/meta/:type/:name/rollback`, in process `rollbackMetaItem`), and for seven types of the history and diff doors, for a request that names no package only. No switch restores the old behaviour.

**Rollback.** Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so a rollback naming no package now answers `409 RESOURCE_CONFLICT` naming both packages and writes nothing, as the read, the save, the delete and the publish naming no package already answer. Before, it answered success and wrote an earlier version over `hr`'s current item.

**`dashboard`, `report`, `app`, `page`, `hook`, `book` and `analytics_cube`.**

- Rollback, history and diff accept `?package=<id>` (in process, `packageId`), where they answered `400 VALIDATION_ERROR`. They address that package's versions, as for a `flow`. The console's history panel names the package an item is opened under.
- Named bare, all three answer `409` naming every holder while two rows are stored under the name: two packages', or a package's beside the environment's. Before, history and diff mixed both holders' versions, and a rollback could write one package's body into the other's row.
- Named bare, the history of a name only disabled packages hold answers `404 RESOURCE_NOT_FOUND`, as the by-name read does, until the package is enabled.
- Each version saved through the `/meta` doors from now on records the package that wrote it. A version saved before records none and is not back-filled: it is restorable while one stored row holds the name, and answers `404 VERSION_NOT_FOUND` while two do.

The fix for a caller: name the package whose item is meant, `POST /api/v1/meta/:type/:name/rollback?package=<id>`, and the same on `/history` and `/diff`.

Unchanged for a request naming no package: a name one enabled package alone holds is read and rolled back, a locked item answers `403 ITEM_LOCKED`, and the history and the diff of those seven types still answer where one row is stored under a name another package ships in code.

`@objectstack/spec` exports `PACKAGE_ADDRESSED_HISTORY_META_TYPES` and `isPackageAddressedHistoryMetaType` (also from `@objectstack/spec/browser-safe`): the types whose history, diff and rollback doors take `?package=`. `PACKAGE_SLOTTED_METADATA_TYPES` and `isPackageSlottedMetaType` keep their values.
