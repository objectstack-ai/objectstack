---
'@objectstack/spec': patch
---

fix(spec): a synced object's records are no longer all titled by the name of the mapping that pulled them

Clause-②: no
Metadata-protocol: none

An object with no `nameField` and no name-like text field is titled by its first text field. On a `managedBy: 'synced'` object the platform puts its own hidden `_sync_*` columns first, so that field was `_sync_source` and every record read, for example, `shipments_sync`. `resolveDisplayField`, `provisionPrimary` and the readers built on them now skip those columns, as they already skip the injected `queue` column: such an object is titled by the author's own first text field. One that declares no text field of its own derives no title, and its records read `Record #<id>`.

A declared `nameField` is followed as before, and no stored row or metadata changes: the title field is derived again each time an object is loaded.
