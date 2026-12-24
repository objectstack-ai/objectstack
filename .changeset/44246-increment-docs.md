---
'@objectstack/spec': patch
---

docs(spec): the comment of `UpdateIncrementOptions` names two conditions exactly

Clause-②: no
Metadata-protocol: none
Skills-docs: none: the skill page follows in a pull request of its own.

A `beforeUpdate` hook that moves the write to another transaction is refused only where the row is locked. The engine opens a transaction of its own on the in-memory driver only for a hook that the app's metadata declares: any `beforeUpdate` hook, or an `afterUpdate` hook that blocks or carries a condition. Text only; nothing changes at run time.
