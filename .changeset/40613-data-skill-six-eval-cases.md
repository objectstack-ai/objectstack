---
'@objectstack/skills': patch
---

fix(skills): objectstack-data shows how a record enters an ownership queue, the `count` roll-up literal and a person field on a junction

Clause-②: no
Metadata-protocol: none

Three lines of `objectstack-data` now carry what an agent had to guess, with no file growing:

- **`rules/security.md`, Ownership queues.** The `defineQueue` example says how a record gets into the queue: an assignment-rule entry whose `assignTo` is `{ type: 'queue', value }` with no `strategy` parks it for a claim (the rule itself is taught in `objectstack-automation`). Before, the example only pointed at the other skill, and an agent wrote the `queue` column on insert, which the platform refuses for a caller outside that queue.
- **`rules/field-types.md`, `summary` row.** The row writes `function: 'count'` and that a count names no `field`.
- **`rules/relationships.md`, junction example.** The junction's attribute is now a person, `assigned_by: { type: 'user' }`, so "who added it" on a junction reads as a `user` field.

Nothing an author can write changes. The bundle's eval cases are not shipped.
