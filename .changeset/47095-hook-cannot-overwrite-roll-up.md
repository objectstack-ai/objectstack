---
"@objectstack/objectql": minor
---

fix(objectql): a hook of the parent no longer changes the roll-up total the engine stores

Clause-②: no
Metadata-protocol: semantic

When a child record changes, the engine writes the new total to the parent, and that write runs the parent's `beforeUpdate` hooks. A hook that set the roll-up there, for example `ctx.input.total = 999`, had its value stored. The total stayed wrong until the next change of a child, and every total above it was wrong too.

The engine's total stands now, as the value of a stored computed field does. This holds for a hook at any priority, in code or in a sandboxed body, for every roll-up of the parent, and for every change of a child: an insert, an update, a delete, a move to another parent, an update of many records and `updateEach`. Stored computed fields, validation rules and the totals above read the engine's total. The hook still reads that total in `ctx.input`, and every other field it sets is stored. The number of database statements does not change. Nothing is reported when a hook's value does not stand.

**If a hook changed a total on purpose**, to add a tax or to cap it, that number is no longer stored in the roll-up. Declare a field of its own for it, with an `expression` that reads the roll-up: `with_tax: Field.number({ expression: 'record.total * 1.1' })`. The engine computes it each time the total moves. Where a hook held a total under a limit that a validation rule checks, the rule now reads the true sum: while that is over the limit, a change of a child answers `ERR_SUMMARY_RECOMPUTE`, though the child is written, so let the rule read the field of its own instead of the roll-up.

A total that such a hook has already stored is put right by the next change of a child that can move it.

Not changed: a value a hook sets on a roll-up in any other write of the parent, an edit of the record itself or its creation, is stored until the next change of a child, and so is one that code writes with a system context, `ctx.api` in an `afterUpdate` hook of this write included.
