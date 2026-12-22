---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says that `previous` is null on an insert rule, which references take the `required` repair, and that a read-only hook condition reads the request on a named object

Clause-②: no
Metadata-protocol: none

The skill text now states three rules the platform already enforces. Nothing an author can write changes.

- **`rules/validation.md`, `previous` on insert.** A validation rule runs on insert by default, and `previous` is null there. `os validate`, `os build` and publish refuse an unguarded `previous.<field>` read in such a rule. The page shows the guarded form (`previous != null && record.stage != previous.stage`) and the update-only form (`events: ['update']`), and says `previous.stage != null` is not a guard. `references/data-hooks.md` adds that on a hook with an insert event the refusal covers an operand of an ordering or arithmetic operator too (`previous.n > 5`).
