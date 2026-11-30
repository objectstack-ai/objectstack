---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a duplicated or namespace-imported package copies its `object_extension` rows without a `name` key

Clause-②: no
Metadata-protocol: none

The namespace rename that `duplicatePackage` and `importUnmanagedPackage` (with `targetNamespace`) run on every copied item set `name` on each rewritten body. An `object_extension` body is keyed by `extend`, and the strict extension schema refuses `name`, so every copied extension landed in `failed[]` with "Unrecognized key(s) on this object extension: `name`", a key the author never wrote. The rewrite now leaves `name` off an `object_extension` body; a copied extension row with no arrangement keys is copied and stored under its target. Every other type still takes its copy name.
