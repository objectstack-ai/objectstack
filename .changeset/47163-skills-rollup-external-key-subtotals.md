---
'@objectstack/skills': patch
---

docs(skills): a roll-up no update can change, the required key of an external object, and `hideSubtotals`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `objectstack-data`: a hook or flow update does not change the total the engine stores in a roll-up. A total with tax added or a cap is a field of its own with an `expression` that reads the roll-up. `objectstack-automation` names the same exception where it teaches `runAs: 'system'`.
- `objectstack-data`: the mapped `id` of an external object is declared `required: true` where neither the database nor a uuid makes the key. Without it, a create that sends no key stores one the platform made up.
- `objectstack-ui`: `hideSubtotals` draws a summary report with two or more `rows` as one line per group and the grand total.
