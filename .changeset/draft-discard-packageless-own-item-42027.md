---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a draft discard naming no package is refused beside a package's own item, as the draft read is

Clause-②: no (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the draft discard door's answer to a discard naming no package where two packages hold the name, a request whose accepted form (naming the package) is unchanged -->

**BREAKING** accept-set narrowing of the metadata draft discard door (`DELETE …?state=draft` naming no package), only where two packages hold the name. No switch restores the old behaviour; name the package with `?package=`.

Package `crm` ships item X in code, and package `hr` of another namespace holds its own published item X. The draft read of X naming no package already answers `409 RESOURCE_CONFLICT`: two packages hold the name. The draft discard naming no package (`DELETE /api/v1/meta/:type/:name?state=draft`, `deleteMetaItem` with `state: 'draft'`) now asks the same question and answers the same `409 RESOURCE_CONFLICT`, naming both packages, and removes nothing, whatever drafts are stored: `hr`'s draft, no draft at all, or only another package's draft. It is refused on both kernel kinds. Before:

- where `hr` held a draft of X: on a kernel bound to an environment the discard answered `200` and removed `hr`'s unpublished draft; on a kernel with no environment it answered `409` already, unless a draft bound to no package was stored too, where it also answered `200` and removed `hr`'s draft;
- where no draft of `hr`'s was stored: on a kernel bound to an environment the discard answered `200` and removed nothing (the receipt says no draft is pending, or names the drafts that remain).

On a kernel bound to an environment this applies to `page`, `app`, `dataset`, `book`, `permission`, `tool`, `skill`, `ai_context`, `knowledge_source`, `dashboard`, `report` and `email_template`; a discard naming no package of `flow`, `action`, `hook`, `mapping`, `agent`, `webhook`, `connector` or `analytics_cube` is refused `403 NOT_OVERRIDABLE` there before reaching this question, as before. On a kernel with no environment the one changed state (`hr`'s draft beside a draft bound to no package) applies to nineteen of those twenty types, `flow` and six of the other seven included. `action` is the exception there: the registry does not read it by package, so on a kernel with no environment a draft discard of an `action` naming no package answered `200` in every state above (removing `hr`'s draft where `hr` held one, removing nothing otherwise), and each of those states is now refused `409` too.

The fix for a caller: name the package, `DELETE /api/v1/meta/:type/:name?state=draft&package=<id>` (in process, pass `packageId`). That discard removes that package's draft as before. A draft bound to no package (such as one a draft save naming no package writes over a stored row bound to no package while no published row of the name is bound to a package) is no package's draft, and no discard naming a package reaches it: where it is the only draft stored, the discard naming no package removes it as before; where `hr`'s draft is stored beside it, discard `hr`'s draft by naming `hr` first, then the discard naming no package removes it. Both hold for the twelve types named first; for `flow`, `action`, `hook`, `mapping`, `agent`, `webhook`, `connector` and `analytics_cube` the store refuses removing such a draft `403 NOT_OVERRIDABLE` on a kernel with no environment as well, as before this change. A draft discard of a name one package alone holds, or of a name `hr` holds only as a draft (no published item), answers as before.
