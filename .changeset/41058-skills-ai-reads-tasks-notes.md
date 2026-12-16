---
"@objectstack/skills": patch
---

docs(skills): the platform catalog and objectstack-ask say the AI read tools serve `sys_task` and `sys_note`

Clause-②: no

Metadata-protocol: none

The platform already lets an agent read tasks and notes: `sys_task` and `sys_note` declare `enable.aiReadable: true`, and a member who can read the record a task or a note points at can read that task or note. The skills still read as if neither was reachable, so "which of my tasks are overdue?" went unanswered from their guidance.

- `objectstack-project`'s platform catalog (`references/platform-catalog.md`, regenerated): the `sys_task` row says the AI read tools (list, describe, query, get, aggregate) serve it under the caller's own access, that the raw `object_name` + `record_id` pointer never resolves past the caller's read, and that an agent writes through actions declared `ai.exposed`. Both rows name readers of the pointed record beside the creator (and, for a task, the assignee); the `sys_note` row takes the AI reads by its reference to the `sys_task` row. The intro says `list_objects` hides most system objects, since it lists these two.
- `objectstack-ask`, step 4 (object queries), names `sys_task` / `sys_note` as the objects that hold the user's tasks and notes. The entry does not grow: the line is paid for by removing three restatements in the same file. No rule is removed.

Nothing an author can write changes.
