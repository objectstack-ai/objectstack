---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: when two calls meet on one approval request, one takes effect and the other gets 409

Clause-②: yes (narrowing) — two refusals, each `409 INVALID_STATE` with nothing recorded. (1) An approve, reject, recall, send-back, resubmit or reassign that meets another action on the same approval request moves FROM both answered as taken TO one taken and the other refused. (2) A request acts only on a flow run that waits on it: an approve, reject, send-back or resubmit on any other request is refused, also when it is the only call. The contract gains no key, code or shape.
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` names either refusal, and the `INVALID_STATE` row of `content/docs/automation/approvals.mdx` is updated in this change to name both.

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what moves is which actions on an approval request are answered `409`, so there is nothing for a migration to rewrite. -->

**BREAKING** for two callers, each answered `409 INVALID_STATE` with nothing recorded:

- **An action that meets another action on the same request.** FROM both answered as taken TO one taken and the other refused. The fix: on that answer, reload the request and act again if it is still open.
- **An approve, reject, send-back or resubmit on a request whose flow run does not wait on it**, also when it is the only call. A request acts only on a flow run that waits on it. The fix: an administrator recalls the request, which releases the record; a request that was sent back is recalled by its submitter. Reloading does not clear this answer, and its message says that the run does not wait on this request.

Approve, reject, recall, send back, resubmit and reassign now move a request only while it still reads what the call judged. Of two calls that arrive together, one takes effect; the other is answered `409 INVALID_STATE`, the answer it already got when it came a moment later, and leaves nothing behind. Before, both could be recorded, and the request, its flow run and the record's status field could each tell a different outcome, or the run could stay parked with no request left to decide.

- On a step that needs several approvers, votes that arrive together are all recorded while the step still needs them, and the vote recorded last completes it. A vote that finds the step already completed gets the `409`. A call that only met another vote or a hand-over is judged again on the current approvers instead of being refused.
- A recall of a pending request is not refused when the flow run does not wait on that request: it closes the request, releases the record and leaves the run as it is.
- A call that ends a request no longer answers `404` because another call had already cleared its approver rows.
- A decision whose timeline row cannot be written is taken back, so a request does not read as decided with nobody on its timeline.

Requests that were already left inconsistent are not changed.
