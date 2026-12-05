---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a run the engine fails or cancels closes the approval request it was waiting on

Clause-②: no
Metadata-protocol: none

Who sees it: approvers and submitters of a record whose approval flow the automation engine ended without a decision.

- **Before:** when the engine failed a run that was waiting at an approval step (a fan-out whose other branch's sub-flow also paused, a sub-flow inside a loop or other region body whose child paused) or cancelled it (`cancelRun`, or the child run such a refusal cancels), the request the step had opened stayed `pending`. It kept its place in the approver's inbox, the record kept its `pending` approval status, and a decision on it answered `409 RESUME_TARGET_LOST`, until the dead-run sweep's next pass recalled it.
- **Now:** the request is closed at the moment the engine ends the run, the way the dead-run sweep closes one: it becomes `recalled`, its timeline records that the owning flow run failed or was cancelled (no person is named), nobody is asked to decide it any more, and the record's approval status field is put back as on a recall. A decision on it is refused as on any closed request.
- A request that a decision, a recall or a record-delete cancel already ended is left exactly as that act wrote it; a decision that resumes the run writes nothing new.
- Not yet covered: a request opened by an approval step whose pause the engine never stored, because a branch beside it had already parked or failed the run before the step suspended. That request is still closed by the dead-run sweep's next pass.
