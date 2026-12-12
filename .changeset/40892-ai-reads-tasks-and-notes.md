---
'@objectstack/platform-objects': patch
'@objectstack/mcp': patch
---

feat(platform-objects): an agent reads tasks and notes with the MCP record tools, under the member's own access

Clause-②: no
Metadata-protocol: none

**`sys_task` and `sys_note` declare `enable.aiReadable: true`.** The MCP read tools (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_records`) now serve both objects, so an agent can answer "which of my tasks are overdue?" (`status` not `done`, `due_at` before now) or read a person's notes. What an agent is served is decided by the gates every read already runs, so it is exactly what the person's own task and note lists show them: a task they created or one assigned to them (`sys_task_assignee`), a note they created, and never another member's private task or note, by query, by id or by count.

A task or note that names a record (`object_name` + `record_id`) is served with that pair as stored. No read tool names that record past the person's own read of it: `record_id` is not a relationship field, so `expand` refuses it (`400 INVALID_FIELD`) and a group on it carries no `__label`; the record's name is learned only by reading the record itself, as the person.

Read only: every MCP write tool still refuses every `sys_*` object, so creating, editing or deleting a task or note stays with the console, the data API and actions that declare their own `ai.exposed`.

A knowledge source over `sys_task` or `sys_note` is now admitted at save (a system object is searchable only when it declares the key); its hits are filtered by the searcher's permissions as for any source.

The `@objectstack/mcp` README's `list_objects` line names the two objects. Nothing an author can write changes.
