---
'@objectstack/metadata-protocol': minor
---

fix(metadata-protocol)!: a dashboard, report or email_template read or delete naming no package is refused beside another package's own item, whatever the registration order

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the answer of the read and delete doors to a request naming no package where two packages hold the name, a request whose accepted form (naming the package) is unchanged -->

**BREAKING** accept-set narrowing of the metadata read and delete doors (`GET` and `DELETE /api/v1/meta/:type/:name`, `getMetaItem`, `deleteMetaItem`) for `dashboard`, `report` and `email_template`, for a request that names no package only. No switch restores the old behaviour.

Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so a read or a delete naming no package now answers `409 RESOURCE_CONFLICT` naming both packages, and the delete removes nothing. Before, the answer followed registration order: where `crm`'s X registered before `hr`'s row was laid (and, on an environment kernel, wherever `hr` saved its X through the metadata door), the read served `crm`'s item and the delete answered `200` and removed `hr`'s own row. These three types now answer as `page`, `app` and the other package-scoped types already did.

The fix for a caller: name the package, `GET` or `DELETE /api/v1/meta/:type/:name?package=<id>` (in process, pass `packageId`). That request reads or removes that package's item as before. A request naming no package of a name one package alone holds, and the read of `crm`'s own customization or of the environment's overlay of a shipped item, answer as before.
