---
'@objectstack/spec': patch
---

fix(spec): the owner-row helper judges the row a write leaves

Clause-②: no
Metadata-protocol: none

`RLS.ownerPolicy(object, ownerField)` now declares a `check` equal to its `using` (`ownerField == current_user.id`). A caller cannot hand a row they own to another user: every row an insert or an update writes must still name the caller in the owner column.

`RLS.allowAllPolicy(object, positions)` now declares an always-true `check` beside its always-true `using`, so the positions it names keep writing every row when a policy that declares a `check` applies beside it.

No schema changed. A policy spread from `RLS.ownerPolicy` with its `operation` changed to `select` or `delete` must drop `check` too, since those operations refuse one; the refusal names the `check` path.
