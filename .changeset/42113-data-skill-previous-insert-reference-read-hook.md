---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says that `previous` is null on an insert rule, which references take the `required` repair, and that a read-only hook condition reads the request on a named object

Clause-②: no
Metadata-protocol: none

The skill text now states three rules the platform already enforces. Nothing an author can write changes.

- **`rules/validation.md`, `previous` on insert.** A validation rule runs on insert by default, and `previous` is null there. `os validate`, `os build` and publish refuse an unguarded `previous.<field>` read in such a rule. The page shows the guarded form (`previous != null && record.stage != previous.stage`) and the update-only form (`events: ['update']`), and says `previous.stage != null` is not a guard. `references/data-hooks.md` adds that on a hook with an insert event the refusal covers an operand of an ordering or arithmetic operator too (`previous.n > 5`).
- **`rules/validation.md`, reads through a reference.** The refusal applies to a reference with no `required: true` and no `defaultValue`, as the rule does; the page said "not `required`", which is stricter. The `required: true` repair is offered for a reference you declare. An injected one such as `owner_id` takes the `conditional` guard only. The Conditional Validation example now says that `invoice.amount` must be `required`: publish does not judge a null on the far side of the hop, and the engine refuses the write when it meets one. The example's `otherwise` branch is removed to pay for the new text; the paragraph above it still describes `otherwise`.
- **`references/data-hooks.md`, a condition on a read event.** A hook whose every event is a read event (`beforeFind` / `afterFind`) may read `record.ast` and `record.options` in its condition on any target, a named object included; the page said only `object: '*'`. On a hook that also lists a write event the two are judged as the object's fields, so on a named object that declares neither they are refused. A request member the read did not set (a read with no `limit`) faults and aborts the read, under a `!= null` test too; the page now shows the guard, `has(record.ast.limit) && record.ast.limit > 1000`. The page's listing of what a read hook receives is corrected to the request the engine dispatches, `{ ast, options }`; it showed a `query` object and an `includeCount` option that do not exist.

Each page pays for its new text with deletions in the same file, and both stay at their token ceilings. Two eval cases are added: a validation rule over `previous` that must not fault on a create, and a read-only hook on a named object whose condition reads the request behind a `has(...)` guard.
