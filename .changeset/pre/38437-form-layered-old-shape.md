---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the `form` layered and per-package reads serve a form a package still ships as an old shape

Clause-②: no
Metadata-protocol: none

The by-name read and the list of `form` already serve a form a package ships in its `views:` (a container's `formViews` entry or a `viewKind: 'form'` item), through the projection (`projectViewForms`, ADR-0159 D5). Two reads did not: `getMetaItemLayered` (`GET /meta/form/:name/layers`) answered `code: null`, and `effective: null` while only a stored `view` row stood over the form, and `getMetaItemsPerPackage` answered no item. So nothing could read an installed app's own document of its form while that form is still an old shape, which is every first-party form today.

What moves (each line FROM → TO):

- `getMetaItemLayered({ type: 'form' })`, `code`: FROM `null` when the address ships the form as an old shape TO that address's `view` code, projected (marked `_formDefinedIn: 'view'`, its `requiredPermissions` carried).
- `getMetaItemLayered({ type: 'form' })`, `effective`: FROM `null` when no `form` layer answers TO the same address's `view` effective, projected: the stored `view` row that still replaces the form, or the base's own body. A stored `form` row or an authored `form` item keeps its answer. `overlay` is unchanged: it is the stored `form` row.
- `getMetaItemsPerPackage({ type: 'form' })`: FROM the `form` items only TO those items plus the projection of the same request's per-package `view` items; an authored item shadows the projection of the same package and name.

Response shapes are unchanged: only fields that answered `null` or `[]` now carry the item the by-name read already serves. The anonymous form doors read the per-package layer for withdrawals only, so they answer as before. Nothing to do for an upgrader.
