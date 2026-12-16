---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/lint': minor
---

feat(objectql): a list placement's label and columns fill the parent's own entry, and a package that adds a child's lookup places that list

Clause-②: yes (widening: `place[].list` accepts `child.field`; semantic: a placement's `label` / `columns` now apply where they were dropped)
Metadata-protocol: semantic

An object extension's `place: [{ list, after | before, label?, columns? }]` entry changes in two ways.

- **The parent names the list itself.** Where the extended object's `relatedLists` names the list by the same name (bare or `{ list }`), the registry merge used to drop the placement's `label` and `columns`. Now the parent's entry keeps its position and its own `label` / `columns`, and takes the placement's for a key it leaves out. A bare name becomes `{ list, label, columns }` on the served object. An entry that only covers the placed list (the bare child for a `child.field` placement, or one relationship of the child for a bare-child placement) keeps its position and display as written: the placement's `label` / `columns` are not applied, and the boot log names it.
- **A package that only adds the lookup.** A list placement may name `child.field` where the placing package's own extension of another package's child adds that lookup (a `lookup` / `master_detail` to the extended object that the child's owner does not declare). `defineStack` accepts it and the registry merge places it; both check that the added field is such a lookup. The bare child stays its owner's, and a group's `relatedList` is judged as before.

Where the extended object declares no `relatedLists`, nothing changes: the list keeps the automatic tab order and the placement's `label` / `columns` are not applied either. The boot note, the `extension-placement-not-applied` hint of `os validate` and the `place` description now name the fix as the parent's own `relatedLists` (`['*']` keeps every other list in the automatic order and places this one first among them, with its label and columns). The `os explain extension-placement-not-applied` text and the object-extensions docs page say the same. None of them points at `relatedListTitle` / `relatedListColumns` on the child's lookup field any more.
