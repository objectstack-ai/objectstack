---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: refuse an insert-time `previous` read the null-guard rule leaves unjudged, on a hook condition and on a validation rule

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #42113 — `skills/objectstack-data/rules/validation.md` says the prior row is `previous.<field>` on update, but not that `previous` is null on an insert rule or that build and publish refuse an unguarded read there; `skills/objectstack-data/references/data-hooks.md` already says build and publish refuse it on a hook with an insert event, which this change makes true of an ordering operand too

<!-- adr-0087: registered insert-previous-read-the-null-guard-leaves-refused -->

Two insert-time `previous` reads are now error findings (`expression-invalid`) in `os validate` / `os build` / `os lint`, and the runtime publish gate refuses the write with 422 `INVALID_METADATA`:

- at `hooks[N].condition`, on a hook whose `events` include `beforeInsert` or `afterInsert` (and no read event): a `previous.<field>` or `previous[<key>]` that is an operand of an ordering, arithmetic or unary-minus operator, outside a guard proving `previous` a row, where the null-guard rule does not refuse it: a `required` or defaulted column, or any column on a hook whose `object` is `'*'` or an object the stack does not declare, where the null guard has no column index. Until now only the other `previous` reads were judged there;
- at `objects[N].validations[M]` (and an `objectExtensions` entry's), on a rule whose `events` include `insert` (the default): a `previous.<field>` or `previous[<key>]` read in its `condition`, a conditional rule's `when`, or a nested branch, outside a guard proving `previous` a row (`previous != null` or `has(previous.<field>)` as either operand of `&&`, `previous == null` as either operand of `||`, the matching branch of `?:`, or an enclosing conditional whose `when` proves it on the branch taken). `previous.<field> != null` is not a guard.

Until now both published and then faulted at run time: the hook condition gate and the rule validator bind `previous` to `null` on an insert, so the read fails with `No such key`; a hook condition that cannot be evaluated aborts the insert, an `error` rule rejects it as unevaluable, and an advisory rule is skipped on every insert.

One finding per read: an ordering operand the null-guard rule already refuses (a column the object leaves nullable) keeps that finding alone, which names the `previous != null && previous.<field> != null` guard. Still accepted: an optional read (`previous.?<field>.orValue(…)`), a test of `previous` itself, and the same read on a hook or rule that runs on update (or delete) alone.

Fix: on a hook or rule that also runs on update, guard the read (`previous != null && …`, or `previous == null || …` to let inserts through); on one that runs on insert alone, test `record` alone, or move the rule to `events: ['update']` and the hook to `beforeUpdate` / `afterUpdate`. Stored metadata is not rewritten or refused at boot; the next publish of such a hook or object is refused with the fix named.
