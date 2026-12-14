---
'@objectstack/core': patch
'@objectstack/platform-objects': patch
---

fix(core): a banned user's tasks and notes count in the work hand-over

Clause-②: no
Metadata-protocol: none

The assigned-work count (`GET /api/v1/security/users/USER_ID/assigned-work`) and the bulk hand-over (`POST /api/v1/security/users/USER_ID/assigned-work/transfer`) left out every object whose name starts with `sys_`. So the platform's own tasks and notes stayed with a banned account: nobody was told they existed, and the hand-over never moved them.

The two now judge a platform object by its own declaration, not its name. An object that declares `managedBy` is infrastructure and stays out, as before: a permission-set grant, a session, a membership, a preference, a notification or an audit row is not work. `sys_task` and `sys_note` declare no `managedBy`, so a departing person's tasks are counted and moved by their owner (`owner_id`) and by their assignee (`assignee_id`), and their notes by their owner. Each row moves as an ordinary update under the administrator's own context, like any other record the hand-over moves. A task's or note's related record (`object_name` + `record_id`) moves with it as it is.

`userAssignedWorkFields` of `@objectstack/core` now lists `sys_task.assignee_id`, `sys_task.owner_id` and `sys_note.owner_id` in its roster. A transfer that names no `objects` now also moves tasks and notes; pass `objects` to limit it.

The docs of `SysTask` and `SysNote` in `@objectstack/platform-objects` now state how the work hand-over treats them: no `managedBy`, so a departing person's tasks and notes are counted and moved.
