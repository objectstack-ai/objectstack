---
'@objectstack/skills': patch
---

docs(skills): conditions as the save judges them, and the definitions an upgrade still leaves refused

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

- **An empty field's default.** `objectstack-data` `references/data-hooks.md` says that `.orValue()` in front of `<` or `>` does not cover a stored null and is refused, and gives the accepted spelling, `coalesce(record.n, 0) > 5`. `objectstack-formula` says that `.orValue()` is never the null guard.
- **Option labels.** The list in `objectstack-data` `rules/validation.md` of where a label is refused now has an object's own `uiReadonlyWhen` read as `parent.F`, an object's own `listViews` formatting, and the `sections` of an `object-form` and an `object-master-detail-form` block.
- **Deadlines.** `objectstack-formula` says that `settledWhen` reads `record` alone.
- **Upgrades.** `objectstack-upgrade` says that `schemaValid: true` does not mean the app loads, and to fix each `helperRefusals` entry too.
