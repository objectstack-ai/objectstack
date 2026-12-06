---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
---

feat(console): add a task from the workbench home's 「My tasks」 column

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the workbench home and may create tasks.

- **Before:** the 「My tasks」 column only listed the open tasks assigned to you; a new task meant opening the task list and its form. An empty column said only that nothing was assigned.
- **Now:** an 「Add a task」 row sits under the list. It opens a small form: a title, an optional due time and an assignee (you, unless you pick someone else). 「Add task」 creates the task through the same data path as the task form, and the column re-reads in place, so a task for you shows up at once. A task given to someone else says so instead of silently not appearing; a refused create keeps what you typed and shows the server's reason. An empty column now invites you to add your first task.
- A person who may not create tasks sees the column as before, without the add row.
- `@object-ui/core`: the affordance-to-grant map gains the `workbenchTaskQuickAdd` row (create, asked of `sys_task`); the column reads it through `resolveAffordance` instead of its own grant check.
- Every locale pack carries the new 「My tasks」 strings.
