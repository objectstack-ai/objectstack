---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: refuse a hook condition that reads a root its gate does not bind, or `previous` unguarded on an insert

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — `skills/objectstack-data/references/data-hooks.md` (the `condition` section) and `content/docs/automation/hooks.mdx` say a condition reads `record` and `previous`, but not that `previous` is null on an insert or that the acting user is not bound there

<!-- adr-0087: registered hook-condition-unbound-root-and-insert-previous-refused -->

Two hook `condition` reads are now error findings (`expression-invalid` at `hooks[N].condition`) in `os validate` / `os build` / `os lint`, and the runtime publish gate refuses the `hook` write with 422 `INVALID_METADATA`, on any target, `object: '*'` included:

- a root other than `record` and `previous`, on any event: `current_user`, `user`, `ctx`, `os`, `vars`, `input` and the other platform scope roots. A name a comprehension macro (`exists`, `all`, …) or `cel.bind` binds is not judged inside its binding;
- on a hook whose `events` include `beforeInsert` or `afterInsert`, a `previous.<field>` or `previous[<key>]` read outside a guard that proves `previous` a row (`previous != null` or `has(previous.<field>)` as either operand of `&&`, `previous == null` as either operand of `||`, the matching branch of `?:`). `previous.<field> != null` is not a guard.

Until now both published and then aborted the operation at run time: the condition gate binds `record` and `previous` and nothing else, so another root faulted with `Unknown variable`, and it binds `previous` to `null` on an insert, so the read faulted with `No such key`; a hook condition that cannot be evaluated aborts the write it gates.

Still accepted: `has(previous.<field>)`, an optional read (`previous.?<field>.orValue(…)`), a test of `previous` itself, and the same `previous` read on a hook that runs on update or delete alone. A `previous.<field>` that is an operand of an ordering, arithmetic or unary-minus operator is left to the null-guard rule, which already refuses it on a column the object leaves nullable and names the `previous != null && …` guard; on a `required` or defaulted column it is not judged yet. A hook that also lists a read event is judged by the read-event rule, which already refuses every `previous` read there.

Fix: for the acting user, drop the condition and decide inside the hook body (`ctx.user`), or gate on a column the record carries; for `previous`, guard it (`previous != null && …`, or `previous == null || …` to let inserts through), or on an insert-only hook test `record` alone. Stored metadata is not rewritten or refused at boot; the next publish of such a hook is refused with the fix named.
