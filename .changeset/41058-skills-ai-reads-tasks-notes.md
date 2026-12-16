---
"@objectstack/skills": patch
"@objectstack/mcp": patch
---

docs(skills): the platform catalog and objectstack-ask say the AI read tools serve `sys_task` and `sys_note`

Clause-②: no

Metadata-protocol: none

The platform already lets an agent read tasks and notes: `sys_task` and `sys_note` declare `enable.aiReadable: true`, and a member who can read the record a task or a note points at can read that task or note. The skills still read as if neither was reachable, so "which of my tasks are overdue?" went unanswered from their guidance.

- `objectstack-project`'s platform catalog (`references/platform-catalog.md`, regenerated): the `sys_task` row says the AI read tools (list, describe, query, get, aggregate) serve it under the caller's own access, that the raw `object_name` + `record_id` pointer never resolves past the caller's read, and that an agent writes through actions declared `ai.exposed`. Both rows name readers of the pointed record beside the creator (and, for a task, the assignee); the `sys_note` row takes the AI reads by its reference to the `sys_task` row. The intro says `list_objects` hides most system objects, since it lists these two.
- `objectstack-ask`, step 4 (object queries), names `sys_task` / `sys_note` as the objects that hold tasks and notes, of any owner: a query also returns other people's tasks and notes on records the caller can read, so a question about the user's own filters on assignee or owner. The entry does not grow: the line is paid for by removing three restatements in the same file. No rule is removed.
- `@objectstack/mcp`: the ask skill page the MCP server serves (`GET /mcp/skill`) is generated from that `SKILL.md` and carries the same text.

Nothing an author can write changes.
