---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: an action param's own `lookupFilters` are checked like a field's

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the skills do not teach an action param's lookupFilters, and each refusal names its fix

An action param may carry its own `lookupFilters` (`ActionParamSchema.lookupFilters`), but no check read them: a misspelt path or field parsed and validated clean, and the action dialog's picker was silently unfiltered. Rule `object-field-ref-unknown` now refuses, at error, in `os validate` / `os build` / `os lint` and at the object save and publish doors:

- a `value.$record` path that names no field of the action's object (its `objectName`, or the object that declares the action), nor one relationship hop from it, nor `BLOCK.LEAF` of a block the object declares under `attachedOnRead`, and a path that reads a multi-valued field under a one-value operator, or a structured field;
- a `field` that names no field of the object the param's picker searches: the param's own `reference`, else the target of the field it borrows;
- `lookupFilters` on a field-backed param that states no `type` and borrows a field that is not a `lookup`, `master_detail`, `user` or `tree` field: it draws no picker, so nothing reads the filters.

To fix a refused param, correct the path or field name the message names (it suggests the nearest one), or drop `lookupFilters` from a param that draws no picker. An action with no object, an object or target outside the stack, and a borrowed field the object does not have are not judged.

The `lookupFilters` descriptions in `@objectstack/spec` no longer say that no lint reads an action param's entries. The ADR-0087 ledger gains the semantic entry `action-param-lookup-filter-ref-unknown-refused` in `@objectstack/spec`.

<!-- adr-0087: registered action-param-lookup-filter-ref-unknown-refused -->
