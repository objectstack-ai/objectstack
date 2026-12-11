---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a recall tells the approvers and clears their bell; a returned request whose run ends is closed

Clause-②: yes (widening)
Metadata-protocol: none

**A recall tells the approvers it was waiting on.** Recalling a pending approval request used to tell nobody: the approvers heard nothing, and the "awaiting your approval" item in their notification bell stayed unread, pointing at a request that no longer waits on anyone. Now each approver on the request's pending slate receives one `approval.recalled` notification, in their own language, naming the record and the person who recalled it. The notifications that asked them to act on that request (the request itself, a hand-over, an out-of-office cover, a reminder, an escalation) are marked read for each of them, so the request no longer counts in their badge. `approval.recalled` is a new topic, registered with its label and description, so a notification preference or template can name it. A recall from the revise window waits on no approver and tells no one, as before.

**A request left `returned` when its flow run ends is closed.** A run that ended while its request stood in the revise window (an operator cancelled it, a branch failed it, the process died under it) used to leave the request `returned` for ever, since no resubmit or recall could act on it without the parked run. It is now closed as a pending request of a dead run is: `recalled`, with an audit row that records nobody and names the run and how it ended, and the record's approval status field put back. The revise-window node closes it at once when the engine ends the run; the periodic dead-run sweep closes it where no end was told. Neither touches a round a resubmit superseded, a request whose last step was its resubmit, or one whose stranded continuation is kept for repair.

**Widening on the package entry.** `ApprovalService.closeReturnedForEndedRun` and the optional `closer` parameter of `registerApprovalReviseNode` are new on the package entry.
