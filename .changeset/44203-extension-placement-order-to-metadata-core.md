---
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

refactor(objectql): the pure ordering of extension placements moves to `@objectstack/metadata-core` so the checks can import it

Clause-②: yes
Metadata-protocol: none

The order in which an extension's groups and lists stand on an object — the rounds-based anchor splice and the placement-order sort — was computed only inside `applyExtensionPlacements` in `@objectstack/objectql` (`registry-extension-placement.ts`). `@objectstack/lint` may not import a runtime, so its translation check could not reproduce which of two groups or lists with the same anchor a page takes (anchors `after: main`, `before: lines`, `before: main`): it drew the extension's heading while the check asked for the owner's.

The PURE part of that ordering (no registry, no engine) now lives in `@objectstack/metadata-core`, which both `objectql` and `lint` already depend on. `splice`, `placeInRounds`, `inPlacementOrder`, `anchorOf`, `anchorText` and the `Slot` / `PlacementJob` types are a new public export of `@objectstack/metadata-core` (`extension-placement-order.ts`) — a code-API widening, no metadata-author surface moves. `objectql`'s `applyExtensionPlacements` imports them and keeps the registry/engine-touching wrapper; there is now one copy of the rule, not two. No behaviour changes: the objectql placement tests pass unchanged, and a new metadata-core unit test pins the moved rule directly.
