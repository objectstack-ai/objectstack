---
'@objectstack/objectql': patch
'@objectstack/core': patch
'@objectstack/spec': patch
---

feat(objectql)!: a record is not given to a person who may not read its object

Clause-②: yes (narrowing) — the published `FieldErrorCode` enum gains the member `reference_owner_cannot_read`. A write with a user's rights that names, in `owner_id`, another person who may not read the object is refused `400 VALIDATION_FAILED` with that field code; it answered `200` / `201` before.
Metadata-protocol: none
Skills-docs: none — no skill teaches who may be named as an owner

<!-- adr-0087: registered owner-who-cannot-read-refused -->

**BREAKING** accept-set narrowing at every data write door (create, edit, batch, import, *Change Owner* for one record and for several, the hand-over of a banned user's work, and an app's hook, action or flow that writes with a user's rights).

- **Before.** The write succeeded. The new owner was answered 403 when they opened the record, and nobody was told that it waited with somebody who cannot see it.
- **Now.** The write is refused, and the sentence, in every built-in language, carries the value sent for the owner and says that the person may not view this kind of record. An import refuses that row only, and its preview names the same rows. A preview asks this question only where the write would get to it. *Change Owner* for several records lists each refused one.
- **What is asked.** The right to read the object, from any permission set, a company's own included. Whether the person sees this one record today is not asked: an owner reads their own.
- **Unchanged.** A stored owner, also one who lost the right later. An owner the system assigns: an assignment rule, a flow or hook with system rights, seed data, and an owner a `before` hook puts in, also in the place of the one that was sent. A caller who names themselves. A check that cannot run refuses nothing and logs a warning, with one exception: when the security service's own `canReadObject` fails, it answers "no", and the owner is refused.

**For a caller.** Name a person who may read the object, or give that person a permission set that reads it. No stored row changes.

`@objectstack/core` exports `askingOwnersOnce` and `ownerReadScope`, with which a door that writes many records asks about each person once.
