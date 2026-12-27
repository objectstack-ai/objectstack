---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
---

fix(audit): an audit entry records the stored values, whatever an app's hook puts into the answer

Clause-②: yes (widening)
Metadata-protocol: none

An app's `after*` hook may change the answer of a write. The audit log took its entry from that answer, so the old and the new value, the record it names and the organization it belongs to could be the hook's and not the record's.

An entry of a create, an update, a delete, a batch create, a bulk update or a bulk delete now records the row as stored and the row as it was before the write, for a hook at any priority: one that assigns `ctx.result` or `ctx.previous`, edits either in place (nested values included), answers another `id`, none, or `null`. The activity timeline, a comment's notifications, participants and reopened threads, a credential's use and a record view follow the same rule. What a hook answers to the caller is unchanged, and a masked, secret or internal field is as protected in an entry as before.

A bulk update's entry also spells a date, a datetime and a time as they are stored, as an update of one record does, and records nothing for a row whose value only differed in spelling.

`@objectstack/objectql` (and `/core`) exports `storedHookRow(ctx)` and its type `StoredHookRow`: the stored row and the pre-image of the write a platform `after*` handler runs for, as a copy taken before the first handler ran. A batch create, a bulk update and a bulk delete copy every row before the first row's handlers run. Its limits: a bulk update's `result` is composed (the pre-image under the payload), not read back; a list read and a `before*` event answer the context's own members; a value of a driver's own class (an id or number type) is kept by reference.
