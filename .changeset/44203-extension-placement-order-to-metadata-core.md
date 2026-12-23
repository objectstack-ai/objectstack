---
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

refactor(objectql): the pure ordering of extension placements moves to `@objectstack/metadata-core` so the checks can import it

Clause-②: yes
Metadata-protocol: none

The order in which an extension's groups and lists stand on an object — the rounds-based anchor splice and the placement-order sort — was computed only inside `applyExtensionPlacements` in `@objectstack/objectql` (`registry-extension-placement.ts`). `@objectstack/lint` may not import a runtime, so its translation check could not reproduce which of two groups or lists with the same child table a page takes (ordered by their anchors, e.g. `after: main`, `before: lines`, `before: main`): it drew the extension's heading while the check asked for the owner's.

The PURE part of that ordering (no registry, no engine) now lives in `@objectstack/metadata-core`, which both `objectql` and `lint` already depend on. `placeInRounds`, `inPlacementOrder`, `placementAnchorOf` and the `PlacementSlot` / `PlacementJob` types are a new public export of `@objectstack/metadata-core` (`extension-placement-order.ts`), exported by name — a code-API widening, no metadata-author surface moves. The `splice` helper and the note-prose helper are not published: `splice` stays module-internal to `extension-placement-order.ts` (only `placeInRounds` and the package's own unit test call it) and the note prose stays in `objectql`, since no second package needs either. `objectql`'s `applyExtensionPlacements` imports the exported rule and keeps the registry/engine-touching wrapper, so the runtime no longer carries its own copy of the ordering. The structurally-similar helper in the frozen protocol-19.1 conversion (`packages/spec/src/conversions/entries/19/field-inline-grid-keys-to-placing-group.ts`) is deliberately left alone: `@objectstack/spec` sits below `@objectstack/metadata-core` and cannot import it, and a version-frozen conversion must not track the living rule. No behaviour changes: the objectql placement tests pass unchanged, and a new metadata-core unit test pins the moved rule directly.
