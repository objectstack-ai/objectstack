---
'@objectstack/plugin-approvals': patch
---

fix(approvals): when two calls meet on one approval request, one takes effect and the other gets 409

Clause-②: no
Metadata-protocol: none

Approve, reject, recall, send back, resubmit and reassign now move a request only while it still reads what the call judged. Of two calls that arrive together, one takes effect; the other is answered `409 INVALID_STATE`, the answer it already got when it came a moment later, and leaves nothing behind. Before, both could be recorded, and the request, its flow run and the record's status field could each tell a different outcome, or the run could stay parked with no request left to decide.

- On a step that needs several approvers, votes that arrive together all count, and the vote recorded last completes the step. A call that only met another vote or a hand-over is judged again on the current approvers instead of being refused.
- A call that ends a request no longer answers `404` because another call had already cleared its approver rows.
- A decision whose timeline row cannot be written is taken back, so a request does not read as decided with nobody on its timeline.
- A decision, send-back or resubmit that comes after another call has moved the request's flow run is refused the same way, with nothing recorded. The submitter can still recall the request, which releases the record.

Requests that were already left inconsistent are not changed.
