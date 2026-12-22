---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a per-item publish naming no package is refused beside another package's own item, never promoted over it

Clause-②: no (narrowing) — a publish naming no package is refused 409 beside another package's own item, where it promoted that package's draft
Metadata-protocol: none

<!-- adr-0087: registered own-item-bare-publish-refused -->

**BREAKING** accept-set narrowing of the per-item publish door (`POST /api/v1/meta/:type/:name/publish`, in process `publishMetaItem`) for a request that names no package only. No switch restores the old behaviour.

Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so while a draft of X is stored a publish naming no package now answers `409 RESOURCE_CONFLICT` naming both packages and promotes nothing, as the read naming no package already answers (and, for a `dashboard`, `report` or `email_template`, the save and the delete naming no package). Before, the publish answered success and promoted `hr`'s draft, or a draft bound to no package, over `hr`'s own item, for a `dashboard`, `report` or `email_template` and for the types sealed against overlays (a `page` or a `flow`, for example). With only `crm`'s draft stored it answered `404 NO_DRAFT`; it now answers the same `409`.

The fix for a caller: name the package whose draft goes live, `POST /api/v1/meta/:type/:name/publish?package=<id>` (in process, pass `packageId`). That publish, and the package publish `POST /api/v1/packages/:id/publish-drafts`, promote that package's draft as before.

Unchanged for a publish naming no package: no draft of the name stored answers `404 NO_DRAFT`; a name one package alone holds, a package that holds only a draft of the name, and the draft of the environment's own overlay with no second holder are published; a locked item answers `403 ITEM_LOCKED`; and where the one shipper of a `dashboard`, `report` or `email_template` is a read-only package whose customization pair can be ensured, the answer is still `403 NOT_OVERRIDABLE`.
