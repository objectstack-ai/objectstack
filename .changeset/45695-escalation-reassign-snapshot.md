---
'@objectstack/plugin-approvals': patch
---

fix(approvals): when a step times out and is reassigned, the new approver's approval finishes it

Clause-②: no
Metadata-protocol: none

An approval step with `escalation: { action: 'reassign', escalateTo }` hands the step to `escalateTo` when its deadline passes. Where two or more people were still pending on a `unanimous`, `quorum` or `per_group` step, the new approver's approval did not finish it: the request went back to the people who had been replaced, and the record stayed locked.

The new approver's one approval now stands for every slot it replaced, as it does when an administrator reassigns the step. Approvals recorded before the deadline still count, and nobody who was replaced comes back as pending. Someone who approved earlier and is then handed the step is asked to approve once more.

Where `escalateTo` is a position several people hold, each holder gets a slot, as with a `position` approver when a step opens: `unanimous` waits for all of them, and `quorum` and `per_group` count them by `minApprovals`.

Whoever was replaced no longer keeps an unread notice asking them to act on the request, on every kind of step.

How a `first_response` step is counted is unchanged. A request that such an approval already sent back to the replaced approvers is not repaired by itself: an administrator reassigns it once more, and the new approver's approval finishes it.
