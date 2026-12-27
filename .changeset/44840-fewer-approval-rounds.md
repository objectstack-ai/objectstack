---
'@objectstack/plugin-approvals': patch
---

Submitting and recalling an approval ask the database less often, and a put-back that is tried again no longer undoes a value.

- On the showcase's expense report, a submit sends 67 statements instead of 73, and a recall 65 instead of 77. A call no longer reads a request, a record or a flow run again where it already holds what it needs.
- Deleting the stored row of a flow run (`sys_automation_run`) no longer looks for approvals about that row. If an app opened an approval about a run row itself, that approval now stays open when the row is deleted. Deleting any other record ends its approvals as before.
- When an approval stops between two steps, its record is put back once. If that has to be tried again, only the approval status is written the second time. Before, the second try could undo a value that another approval, with `restorePriorValues: false`, had been told to keep.
