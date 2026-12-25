---
'@objectstack/plugin-approvals': patch
---

fix(approvals): an administrator's reassign records the approver who held the step, not the administrator

Clause-②: no
Metadata-protocol: none

When an administrator who was not an approver on a step reassigned it with **Reassign**, the approval's history and the record's activity stream said the step was handed over "from" the administrator ("Approval reassigned from Aria Admin to Otto Other by Aria Admin"), and the approver who had held it was recorded nowhere. `sys_approval_action.reassign_from` now holds the slot of the approver who was pending, so both read "from Ada Approver to Otto Other by Aria Admin".

Where several people were still pending, the step still moves to the new approver in one act, replacing all of them. The history now keeps one `reassign` row per person replaced, with the same time, administrator and comment, so each of them is named. The new approver is notified once.

On a step where every approver or every group must approve, an administrator who hands on the last pending slot now hands on what it counts for too, as an approver handing on their own slot already did. The new approver's approval completes the step. Before, that approval put the step back on the earlier approver.

A reassign by an approver, one that names `from`, and one made by the system record what they did before. Rows already stored are not changed.
