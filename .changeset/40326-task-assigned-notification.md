---
'@objectstack/platform-objects': patch
'@objectstack/service-messaging': patch
---

feat: a task's assignee is told in-app when someone else assigns the task to them

Clause-②: yes (widening)
Metadata-protocol: none

When a task (`sys_task`) is created for another person, or an update changes its assignee, the new assignee receives an in-app notification under the topic `task.assigned`. Its title is rendered in the assignee's own language and it opens the task. Nobody is told when the writer assigns the task to themselves (a task created without an assignee takes the writer, the field's default), when an update leaves the assignee as it was, when a task is unassigned, or when a package's seed replays its rows. The notice goes through the messaging service's single entry, so a person's notification preferences apply: muting `task.assigned` in My notification preferences stops it. The topic is listed there with its name and description in every shipped language.

`task.assigned` is the same topic the showcase's task assignment flow sends under, so one preference row mutes both. A kernel without the messaging service still saves tasks and tells nobody.

New exports from `@objectstack/platform-objects`: `TASK_ASSIGNED_NOTIFICATION_TOPIC`, `TASK_ASSIGNED_NOTIFICATION_TEXT`, `TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR`, `taskAssigneeToNotify`, `notifyTaskAssignee`, and the types `TaskAssignedMessaging`, `WorkHookLogger`, `WorkObjectHookOptions`; `installWorkObjectHooks` takes an optional third argument with a messaging getter.
