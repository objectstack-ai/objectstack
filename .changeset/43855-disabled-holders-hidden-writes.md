---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: with every package holding a name disabled, a write naming no package never changes what no read shows

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is six write requests naming no package, where the row or draft they reach or would store is hidden by a disabled package, and they have no rewritten form -->

**BREAKING** narrowing of the draft save, the save, the per-item publish, the per-item rollback, the draft discard and the delete, for a request that names no package. No switch restores the old behaviour.

While every package holding a name is disabled, the reads and lists naming no package show nothing for it. For a type the registry does not read by package (`view`, `translation`, `position`, `form`, `doc` and others), these writes still answered success there, and the change appeared when the package was enabled again. They are now refused `409 RESOURCE_CONFLICT`, change nothing and name no package:

- **The row or draft is in the disabled package's paired `.custom` package.** The message asks for the package to be named. That is the `.custom` package, the one the row or draft is stored under; naming the disabled package does not reach it.
- **The row or draft is stored under no package**, the published row a delete would remove included. The message asks for the package to be enabled first, because naming a package does not reach it.
- **The write would store a new row or draft.** A save asks for the package to be named, a rollback for the package to be enabled. That covers the rollback of a deleted item whose version was written for the paired `.custom` package.

A delete is refused too, because enabling the package would not bring the removed row back.

Types read by package (`app`, `page`, `dashboard` and others) already refused these.

FROM a write that names no package TO one of these:

- Name the package the row or draft is stored under (`?package=` on the REST door, `packageId` in process).
- Enable the package (`PATCH /api/v1/packages/:id/enable`), then send the same request again.

Unchanged, except for the requests the changesets `44343-read-beside-disabled-package-rows`, `44158-stored-row-out-of-the-shippers-slot` and `43184-disabled-rows-not-stored` name: a write that names its package; the disabled package's own publish; a write while an enabled package holds the name; a publish with no draft (`404 NO_DRAFT`), and a discard or a delete with nothing to remove; an item that takes no runtime edit, and an undeclared override in the `.custom` package (`403`); and `package`, `object` and `action` items.

`@objectstack/spec`: the description of `packageId` on `DeleteMetaItemRequestSchema` states the refused delete. No schema shape changes.
