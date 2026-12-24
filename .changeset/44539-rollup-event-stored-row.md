---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/trigger-record-change': patch
'@objectstack/service-storage': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-settings': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-approvals': patch
---

fix(objectql): a roll-up total, the realtime event and the platform's after-write handlers use the stored record, whatever an app's hook answers

Clause-②: yes (widening)
Metadata-protocol: none

An app's `after*` hook may change what a write returns. When it changed the record in place, the stored roll-up total of the parent and the realtime event could be computed from the hook's answer. Both now come from the stored record, on a create, a batch create, an update, a bulk update, a delete and a bulk delete, for a hook at any priority: one that assigns `ctx.result`, edits it or `ctx.previous` in place (nested values included), changes `ctx.input`, leaves a field out, or answers another `id`, none, or `null`. What the hook answers to the caller is unchanged.

The platform's own after-write handlers follow the same rule: they act on the stored row, and on the row as it was before the write, whatever an app's hook answers.

The realtime event no longer carries `__search`, the internal search companion column, which the event of an update did. Every other column, and how each value is spelled, is as before.

`@objectstack/core` exports the reader the handlers use, `storedHookRow(ctx)` with its type `StoredHookRow`, and `addStoredHookRowLookup(lookup)` with its type `StoredHookRowLookup`, by which an engine answers for the writes it runs. `@objectstack/objectql` (and `/core`) keeps exporting `storedHookRow` and `StoredHookRow`; both are the same function and type. A context no engine dispatched answers its own `result` and `previous`.

`@objectstack/trigger-record-change`: the exported `changedBeyondWriteBack` takes an optional fourth parameter, the stored row to compare; left out, it reads that row from the context itself.
