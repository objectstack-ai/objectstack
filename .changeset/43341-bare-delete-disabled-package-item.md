---
"@objectstack/metadata-protocol": patch
"@objectstack/spec": patch
---

fix(metadata-protocol)!: a delete that names no package never removes a disabled package's item

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which stored row a delete request that names no package may remove, and the caller chooses between enabling the package and naming it, which no migration can decide -->

A disabled package holds no name, so no read that names no package shows its items. A delete of such a name that named no package could still remove the package's stored item and answer `200`, and enabling the package did not bring it back.

**BREAKING** for a caller of `DELETE /api/v1/meta/:type/:name` without `?package=` (in process, `deleteMetaItem` without `packageId`), where the row it would remove belongs to a disabled package. It now answers `409 RESOURCE_CONFLICT`, and nothing is removed. This is newly refused in two states:

- **A row bound to no package is stored beside the disabled package's row.** Every type an administrator can write is refused now. `dashboard`, `report`, `page`, `book`, `flow`, `app` and `hook` already were when the package's row was stored last, and no longer depend on that order.
- **The disabled package's row is the only one**, for a type that is not read by package: `view`, `action`, `doc`, `position`, `translation`, `form`, `object`, `object_extension`, `seed`, `datasource`, `external_catalog`, `capability` and `picklist_extension`. Every other type already answered `409` here.

Where an enabled package holds the name too, the changeset `43184-disabled-rows-not-stored` says which row the delete removes.

FROM a delete that names no package TO one of these:

- Enable the package (`PATCH /api/v1/packages/:id/enable`), then send the same delete again. It then acts on an item you can read.
- To remove the package's item while the package stays disabled, name the package: `?package=` with its id. That works as before. If a row bound to no package was stored beside it, a delete that names no package removes that row afterwards, unless a disabled package still holds the name, for example because it ships the item in code. Then enable the package first.

A package that is not installed is not a disabled one: a row left under its id is still removed by a delete that names no package.

Unchanged, except for the deletes and draft discards the changesets `44343-read-beside-disabled-package-rows` and `44158-stored-row-out-of-the-shippers-slot` refuse: a delete whose target is a row bound to no package, of a name no disabled package holds or an enabled package holds too; a delete of an enabled package's row; discarding a draft; uninstalling a package. The description of `packageId` on `DeleteMetaItemRequestSchema` states the rule.
