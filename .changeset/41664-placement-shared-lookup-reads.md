---
'@objectstack/objectql': patch
'@objectstack/spec': patch
'@objectstack/lint': patch
---

fix(objectql): a `child.field` list placement reads the lookup's owner off the child's served fold; `defineStack` and `os validate` name the two cases the boot log named alone

Clause-②: no
Metadata-protocol: none

Three follow-ups on an object extension's list placement (`place: [{ list: 'child.field' }]`, where the placing package's own extension of `child` adds the lookup):

- **The registry fold.** Which package adds a child's lookup is now read off the child's contributors as the child's served fold keeps them: a disabled package's extension is left out. Before, when a disabled package and an enabled one both added the same field to the child and the disabled one folded first, the enabled package's placement was skipped (and named in the boot log), although the field the child serves was its own. The packaged object base (`getPackagedObjectBase`) reads it the same way.
- **`defineStack`.** A `child.field` placement accepted through a lookup the body's own extension adds now prints a warning when another body of the stack also adds that field to the child: the registry serves the field from the first of them in fold order, and only that package's placement applies. A warning, never a refusal; the stack still loads.
- **`os validate`.** `extension-placement-not-applied` now also names a list placement whose `label` / `columns` meet an entry of the extended object's `relatedLists` that covers the list without naming it (the bare child for `child.field`, or a relationship of the child for a bare child placement): that entry's position and display stand. A list the object names or covers keeps that entry's position, so `extension-placement-anchor-missing` no longer judges the placement's anchor there.

Nothing an author writes changes meaning. Nothing to migrate.
