---
'@objectstack/platform-objects': patch
'@objectstack/skills': patch
---

feat(platform-objects): a task or a note can name the one record it is about

Clause-②: yes (widening)
Metadata-protocol: none

`sys_task` and `sys_note` gain an optional primary record: `object_name` (the object's machine name) and `record_id` (the record's id, `referenceVia: 'object_name'`), indexed together. A task or note names at most one record, or none; there is no multi-attach.

The platform keeps the pair on every write:

- Both halves or neither. A row with one half is refused with `400 VALIDATION_FAILED`, the empty half named (`required`). An update that leaves one half out reads it from the stored row; a predicate update writes both halves or neither.
- Only a record the writer can read. Setting or changing the pointer asks the writer's own read of that record; a record they cannot read, a missing record and an unknown object are one refusal, `reference_not_found` at `record_id`. A write that leaves the pointer as it was is not asked again, so a task whose record was deleted keeps its pointer and stays editable.

Who may write the pair is who may edit the task or note. The pointer grants nothing on the record it names, and does not change who reads the task or note. Seeds resolve `record_id` against the object `object_name` names, as for the platform's other record pointers, including a target seeded later in the same load, on a new row or on a row an earlier load landed.

The platform catalog in the `objectstack-project` skill no longer says the two objects link to no record.
