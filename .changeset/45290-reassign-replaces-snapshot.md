---
'@objectstack/plugin-approvals': patch
---

fix(approvals): when an administrator replaces everyone still pending on a step, the new approver's approval finishes it

Clause-②: no
Metadata-protocol: none

An administrator who is not an approver on a step can hand it to someone else with **Reassign**, which replaces everyone who has not acted. Where two or more people were still pending on a `unanimous`, `quorum` or `per_group` step, the new approver's approval did not finish the step: the request went back to the people who had been replaced, and the record stayed locked.

The new approver's one approval now stands for every slot it replaced. Approvals recorded before the reassign still count, and nobody who was replaced comes back as pending. This also holds where the step had opened on no one.

`minApprovals` still counts people, so a step that asks for two approvals still waits for a second person while one is pending. Someone who approved earlier and is then handed another approver's slot is asked again: their earlier approval keeps counting for their own slot, and the slot handed to them waits until they approve once more. Before, the request went back to the approver who had handed the slot on.

`first_response` steps are unchanged. A request that such an approval already sent back to the replaced approvers is not repaired by itself: reassign it once more, and the new approver's approval finishes it.
