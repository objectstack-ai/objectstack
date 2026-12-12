---
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(auth): members delete the tasks and notes they own, through an own-row delete door

Clause-②: yes (widening)
Metadata-protocol: none

A member can now delete a built-in task (`sys_task`) or note (`sys_note`) they own (`owner_id`: the creator unless the record was transferred), through two own-row delete doors that `AuthPlugin` mounts beside the personal-view door:

- `DELETE /api/v1/work/tasks/:id`
- `DELETE /api/v1/work/notes/:id`

The row is read as the caller first. A row the caller cannot read answers `404 RECORD_NOT_FOUND`; a row they can read but do not own, such as a task assigned to them, answers `403 PERMISSION_DENIED`; an AI agent is refused `403` even for a row its person owns. Nothing else changes: no permission set gains a delete bit, so the generic data delete keeps refusing members, and `member_default` stays read, create and edit on both objects.

On a kernel with no `http.server` the runtime dispatcher's new `/work` domain forwards the two doors to the `task-notes` service slot (`ITaskNoteDoorsService.handleTaskNoteDoor`, new in `@objectstack/spec/contracts`), as the personal-view door is forwarded.

The delete is permanent: platform objects do not enter the recycle bin, and the console's delete confirmation already says a platform record's delete cannot be undone. The console does not call these doors yet. `@objectstack/plugin-security` changes only its `member_default` comment, which now names the doors.
