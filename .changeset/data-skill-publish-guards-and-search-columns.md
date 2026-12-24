---
'@objectstack/skills': patch
---

docs(skills): the data and formula skills teach the guards publish asks for, and the data skill says only that search scans the object's own columns

Clause-②: no
Metadata-protocol: none

In `objectstack-data`:

- `rules/validation.md` says the operator null guard covers a nullable field of the referenced record (`record.invoice.amount != null && record.amount > record.invoice.amount`) and that `has(...)` is no guard. The Conditional Validation example tests both operands, so publish accepts it; its comment said that a null related field passes publish, which is no longer true.
- `references/data-hooks.md` says which request members every read sets (`record.ast`, `record.ast.object`) and that every other step of a `beforeFind` / `afterFind` condition takes its own `has(...)`: `has(record.options) && has(record.options.limit) && …`. A `!= null` test is no guard, and build and publish refuse the unguarded read.
- `references/examples-objects.md` no longer says that `fields` / `sort` / `filters` resolve a dotted path. The query doors refuse a dotted sort and a dotted projection; the paragraph now says only that `$search` scans the queried object's own columns.

In `objectstack-formula`, trap 1 of `SKILL.md` says that in a validation rule the build also refuses an ordering or arithmetic operator on a nullable field of the referenced record (`record.invoice.amount`) with no null test, and that an optional reference needs a `conditional` rule (`rules/validation.md` of `objectstack-data`).

Nothing an author can write changes. If a condition of yours was written from the old text, `os validate` names the guard to add.
