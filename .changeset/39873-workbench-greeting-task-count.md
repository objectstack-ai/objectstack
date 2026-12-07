---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): the workbench greeting counts your open tasks

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the workbench home and may read tasks.

- **Before:** the line under the greeting counted approvals only ("You have 2 approvals waiting today", or "Nothing is waiting for you today"), even with tasks assigned to you.
- **Now:** it also counts the open tasks assigned to you, and says how many are overdue: "You have 3 open tasks, 1 overdue", or after the approvals, "…, and 3 open tasks (1 overdue)". "Nothing is waiting" is said only when there is no approval and no open task. The line still makes no claim until both reads have answered.
- The workbench home now reads your tasks once and hands that reading to the 「My tasks」 column, the ask box's suggested questions and the greeting; with the ask box drawn it used to ask the server twice. The column and the ask box still read for themselves where they are mounted alone (the phone menu's ask box).
- A person who may not read tasks keeps the approvals-only line.
- Every locale pack carries the new summary strings.
