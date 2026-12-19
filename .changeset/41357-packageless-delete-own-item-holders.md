---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a delete naming no package, of a name another namespace's package ships beside a package's own stored item, is refused naming both packages

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the delete door's answer to a delete naming no package where two packages hold the name, a request whose accepted form (naming the package) is unchanged -->

**BREAKING** accept-set narrowing of the metadata delete door (`DELETE /api/v1/meta/:type/:name`, `deleteMetaItem`), for a delete that names no package only. No switch restores the old behaviour.

Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X. The read of X naming no package already answers `409 RESOURCE_CONFLICT`: two packages hold the name, so the caller names one. The delete naming no package now asks the same question and answers the same `409 RESOURCE_CONFLICT`, naming both packages, and removes nothing. Before, on an environment kernel whose registry does not take its stored rows, where `hr` saved its X through the metadata door, the delete answered `200` and removed `hr`'s own item while the read refused it. It answered `409` already on a kernel with no environment, and where `hr`'s row was loaded from the store at boot.

This applies to every type whose items a package keeps as its own beside another package's item of the name: `page`, `app`, `dataset`, `book`, `permission`, `tool`, `skill`, `ai_context` and `knowledge_source`.

The fix for a caller: name the package, `DELETE /api/v1/meta/:type/:name?package=<id>` (in process, pass `packageId`). That delete removes that package's row as before. A delete naming no package of a name one package alone holds, a draft discard, and a `flow` delete answer as before.
