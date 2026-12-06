---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench home's 「My tasks」 column lists the open tasks assigned to you

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the workbench home (`workbench:home`).

- **New:** 「My tasks」 lists the open platform tasks (`sys_task`) assigned to you, read with the `assigned_to_me` list view's filter: tasks with a due time first, soonest first, an overdue one's time in red; the first three rows, with the total in the column's pill. A row opens the task; 「View all」 opens the `assigned_to_me` list, in the app the home is open in.
- The column says it is loading until the read answers, says "No tasks assigned to you yet" only once it has, and says a failed read failed. A task changed anywhere in the console (completed, reassigned) updates the column in place.
- Someone who may not read tasks keeps the single line that opens the list, with no count.
