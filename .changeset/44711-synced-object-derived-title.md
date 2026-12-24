---
'@objectstack/spec': patch
'@object-ui/core': patch
---

fix(spec, ui): a synced object's records are no longer all titled by the name of the mapping that pulled them

Clause-②: no
Metadata-protocol: none

An object with no `nameField` and no name-like text field is titled by its first text field. On a `managedBy: 'synced'` object the platform puts its own hidden `_sync_*` columns first, so that field was `_sync_source` and every record read, for example, `shipments_sync`. `resolveDisplayField`, `provisionPrimary` and the readers built on them now skip those columns, as they already skip the injected `queue` column: such an object is titled by the author's own first text field. One that declares no text field of its own derives no title, and its records are named by their id. The console's own derivation (`deriveTitleField` in `@object-ui/core`) skips both the `_sync_*` and the `queue` columns too.

A declared `nameField` is followed as before, and the title is derived again each time an object is loaded, so most objects need nothing. One case does: an affected object that was saved in Studio before this release may have stored `nameField: '_sync_source'`, which reads as a declared choice. Pick its title field again in the object's settings in Studio.
