---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a dashboard, report or email_template save naming no package is refused beside another package's own item, whatever the registration order

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered overlay-type-own-item-bare-save-refused -->

**BREAKING** accept-set narrowing of the metadata save door (`PUT /api/v1/meta/:type/:name`, in process `saveMetaItem`, publish and draft) for a request that names no package only. No switch restores the old behaviour.

Package `crm` ships item X in code (as an authored package the save can write beside; where `crm` is a read-only package whose customization pair can be ensured, the save naming no package answered `403 NOT_OVERRIDABLE` before and still does), and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so a save naming no package now answers `409 RESOURCE_CONFLICT` naming both packages and writes nothing, as the read and the delete naming no package already answer (the save's refusal names the packages in its message). Before, the answer followed registration order: in 5 of the 8 measured compositions the save answered success and rewrote `hr`'s own item (and the draft save wrote its draft under `hr`, which a publish then wrote over `hr`'s item). Where the environment also stores its own overlay of X beside `hr`'s row, the save naming no package rewrote `hr`'s row and left the overlay; it now answers the same `409` and both rows stay. To edit that overlay, first delete `hr`'s item by naming `hr` (if it is no longer wanted), then save naming no package, which edits the overlay as before.

The fix for a caller: name the package, `PUT /api/v1/meta/:type/:name?package=<id>` (in process, pass `packageId`). That save writes that package's item as before. A save naming no package of a name one package alone holds, and the save of the environment's overlay of a shipped item with no second holder, answer as before.
