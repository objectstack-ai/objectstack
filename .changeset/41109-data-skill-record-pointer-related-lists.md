---
'@objectstack/skills': patch
---

fix(skills): objectstack-data teaches naming a record-pointer child (`sys_task`, `sys_note`) in `relatedLists`

Clause-②: no
Metadata-protocol: none

`objectstack-data` `rules/relationships.md`, Detail-page related lists, now says what a parent's `relatedLists` does with a child's record pointer (a `text` field declaring `referenceVia`, as `record_id` on `sys_task` and `sys_note`):

- The pointer is an inbound relationship of every object. Naming the child (`relatedLists: ['sys_task']`) lists its rows whose pointer names this record, in the child's own columns and default sort, and New prefills the pointer. The list shows only where an entry names it, never by default.
- A child that also has a `lookup` / `master_detail` to the parent: the bare name is its FK lists, and the pointer list is named as `child.field`.
- No field group places a pointer list, because it is never a body table: the refusal is `related-list-group-not-body`, and the fix is to remove the group's `relatedList` and name the list in `relatedLists`.
- The sentence on a child the stack refuses now reads "with no inbound FK or pointer": a child whose only relationship to the parent is a record pointer is accepted.

The file does not grow. The new text is paid for by cutting restatement from the same file: the `lookup` object example (the junction example and `rules/field-types.md` spell a `lookup` field), the parent half of the `master_detail` example, the "Using lookup When master_detail is Needed" entry (the Relationship Types table says it) and a lead-in sentence.

Nothing an author can write changes. The bundle's eval cases are not shipped.
