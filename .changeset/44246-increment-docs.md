---
'@objectstack/spec': patch
---

docs(spec): the comment of `UpdateIncrementOptions` names three conditions exactly

Clause-②: no
Metadata-protocol: none
Skills-docs: none: the skill page follows in a pull request of its own.

A `beforeUpdate` hook that moves the write to another transaction is refused only where the row is locked. Around an update on the in-memory driver, the engine opens a transaction of its own only for a hook that the app's metadata declares: any `beforeUpdate` hook, or an `afterUpdate` hook that is not `async` and aborts on an error (the default), or that carries a condition. Where the row is not locked, the statement also compares the fields that a stored expression of the write reads. Text only; nothing changes at run time.
