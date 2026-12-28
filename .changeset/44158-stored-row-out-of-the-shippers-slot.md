---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a form a package ships answers its own body, never another package's stored row, and a disabled package's row no longer decides a name two enabled packages hold

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered stored-row-in-a-form-shippers-slot -->

**BREAKING** for three arrangements of stored rows. The first changes answers with no package disabled too. No switch restores the old behaviour.

**A package ships a `form` in code, and another package stores a row of the same name.** The form is sealed, and the boot log already said that no read serves such a row (`metadata_sealed_overlay_unserved`). The row was registered in the shipping package's place all the same.

- FROM the stored row's body, shown as the shipping package's form, on the by-name read, the list and the runtime, with the row's package enabled or disabled.
- TO the shipping package's own form.

A deployment has such a row when the form was saved into its package first, and an app that ships the same name was installed, or upgraded to a version that ships it, afterwards. A save made after that is refused (`403`). The row stays stored and untouched. A read that names the row's package (`GET /api/v1/meta/form/NAME?package=ROW_PACKAGE`) answers `409 RESOURCE_CONFLICT` naming the shipping package, before and after. To keep the row's content, read it first from its stored record: `GET /api/v1/data/sys_metadata` filtered by `type`, `name`, `state` and `package_id`, where the body is the `metadata` field. Then save it under a name the shipping package does not use, or as a declared override in that package's `.custom` package; then delete the row, naming the package it is stored under.

**Two or more enabled packages hold a name only through stored rows, and a disabled package stores a row of it too.** The disabled package's row now changes no answer of a request that names no package:

- `action`, `skill`, `job`, `agent`, `tool`, `webhook`, `connector`, `picklist`, `api`, `ai_context` and `knowledge_source`: FROM one of the enabled packages' items, or none, by load order, TO `409 RESOURCE_CONFLICT` naming the enabled packages. A bare save of these types, which edited whichever row was loaded first, is refused the same way (an `action` was already; `picklist` and `api` take no save, `403`).
- `view`, `translation`, `position`, `capability`, `doc`, `form`, and every other type the registry does not read by package (`seed`, `datasource`, `theme`, `validation`, `queue` and others): FROM no item, when the disabled package's row was loaded first, TO the first stored of the other rows.
- A delete that names no package: FROM removing a row stored under no package, when that row was loaded first, TO `409 RESOURCE_CONFLICT`.
- The draft read and the preview of the types in the first bullet: FROM a stored draft, `404 NO_DRAFT` or a published item, TO the same `409`. The draft discard, FROM removing a draft stored under no package, TO `409` too.
- The draft read and the preview of the other types: FROM a draft stored in the disabled package's paired `.custom` package, when no other is stored, TO `404 NO_DRAFT` and, in the preview, the published item. Every other draft is read as before.

**One enabled package holds the name, its paired `.custom` package stores a published row of it too, and so does a disabled package.** For `action` and the types in the second bullet above:

- The read, `/layers`, `_env` and the preview: FROM no item, or the disabled package's row in `/layers`, when that row was loaded first, or the row of the disabled package's own `.custom` package, TO the first stored of the other rows, the disabled package's `.custom` row not counted.
- The draft read and the preview no longer show a draft stored only in the disabled package's `.custom` package, and the delete that names no package answers `409`, both as in the list above. A save there is still refused `409`.

An `action` the enabled package ships in code and stores no row of is not covered.

FROM a request that names no package TO one that names the package it means (`?package=`).

Unchanged: a `position` or `capability` row beside a package that ships the name, which still refuses the boot; a stored row in the shipping package's `.custom` package, and the shipping package's own stored row; a `translation`, which is not sealed (a disabled package's row of one is no longer read beside the package that ships it: the changeset `46317-shipped-item-beside-disabled-row`); an `object`; and every request that names its package, except that naming the shipping package answers that package's own item.
