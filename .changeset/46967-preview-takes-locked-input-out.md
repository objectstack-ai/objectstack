---
"@objectstack/objectql": patch
"@objectstack/spec": patch
"@objectstack/core": patch
---

fix(objectql): the check before a save leaves a locked field out, as the save does

An update takes out a value sent for a field that its `readonlyWhen` rule locks, and only then computes and checks the record. `validate()` and the dry run of an import kept the value. So they could refuse a record the update saves: a total computed from the locked field was over its limit, for example.

- `validate()` in `update` mode now judges each `readonlyWhen` lock on the stored record, its header record and the values the update computes, before it checks the record. It names the field in `droppedFields` with the reason `readonly_when`, as the update does. The dry run of an import reports the same per row.
- A lock that cannot be evaluated is answered with the update's refusal.
- A lock that reads a stored value the caller cannot read, on the record or on its header record, is not judged. The field then stays in the check as sent and is not named in `droppedFields`, so the save may still leave it out.

The primary-key strip is still not part of the check.

Clause-②: yes
Metadata-protocol: none
