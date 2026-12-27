---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(lint,metadata-protocol)!: an object publish that makes a field a reference is refused while a live hook's condition reads through that field

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill or doc teaches a hook condition that reads through a reference field, or says that such an object publish passes, and the finding carries its own repair

<!-- adr-0087: not-required (already-registered hook-condition-reference-traversal-refused) that entry carries this refusal, its fix and its acceptance check; this change extends it to the object write that breaks a live hook, and the entry's text is edited to name that write -->

**BREAKING** for an object publish that turns a field into a reference (`lookup`, `master_detail`, `user`, `tree`), or adds one, while a live hook of the same package has a `condition` that reads THROUGH that field (`record.x.name`): the publish gate now refuses it with 422 `INVALID_METADATA`, on the active save, the per-item publish and a package's "Publish all" alike. The issue is the one the hook's own publish is refused with (`expression-invalid`), located on the hook (`hooks.HOOK.condition`), and names the read.

Until now only the hook's own publish was judged. A hook published while `x` was text stayed live when `x` became a lookup, and from then on every create and update that set `x` was refused with `HookConditionError` "No such key": a hook condition loads no related record, and one that cannot be evaluated aborts the write.

Still accepted: a retype that leaves the condition valid (`record.x == 'acc_1'`, `record.x != null`); an object edit beside a hook that was already broken before it, a move from one reference type to another included; and a "Publish all" that carries the repaired hook beside the object. Hooks of other packages and hooks on read events only are not judged.

Fix: publish the hook with a condition that does not read through the field, before the object or in the same package publish. Gate on a column the object declares, or compare the reference itself (it holds the id); to decide on the related record, drop the condition and read the record in the hook's handler. Stored metadata is not rewritten or refused at boot.
