---
"@objectstack/objectql": patch
"@objectstack/spec": patch
"@objectstack/core": patch
---

fix(objectql): the check before a save leaves a locked field out, as the save does

An update takes out a value sent for a field that its `readonlyWhen` rule locks, and only then computes and checks the record. `validate()` and the dry run of an import kept the value. So they could refuse a record the update saves: a total computed from the locked field was over its limit, for example.

- `validate()` in `update` mode now judges each `readonlyWhen` lock on the stored record and its header record, before it computes anything. It names the field in `droppedFields` with the reason `readonly_when`, as the update does. The dry run of an import reports the same per row.
- A lock that cannot be evaluated is answered with the update's refusal.
- A lock that reads a value the caller cannot read is not guessed at. Nothing tells the caller what that value is.

The primary-key strip is still not part of the check.

Clause-②: yes
Metadata-protocol: none
