---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: when two calls meet on one approval request, one takes effect and the other gets 409

Clause-②: yes (narrowing) — an approve, reject, recall, send-back, resubmit or reassign that meets another action on the same approval request moves FROM both answered as taken TO one taken and the other refused `409 INVALID_STATE` with nothing written. Nothing widens in the contract: no key, code or shape is added.
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` says what happens when two actions meet on one request, and `content/docs/automation/approvals.mdx` already gives `409 INVALID_STATE` for a request that is no longer pending.

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what moves is the answer to the second of two actions on one approval request, so there is nothing for a migration to rewrite. -->

**BREAKING** for a caller whose action on an approval request meets another action on the same request. FROM both answered as taken TO one taken and the other refused `409 INVALID_STATE`. The fix: on that answer, reload the request and act again if it is still open.

Approve, reject, recall, send back, resubmit and reassign now move a request only while it still reads what the call judged. Of two calls that arrive together, one takes effect; the other is answered `409 INVALID_STATE`, the answer it already got when it came a moment later, and leaves nothing behind. Before, both could be recorded, and the request, its flow run and the record's status field could each tell a different outcome, or the run could stay parked with no request left to decide.

- On a step that needs several approvers, votes that arrive together all count, and the vote recorded last completes the step. A call that only met another vote or a hand-over is judged again on the current approvers instead of being refused.
- A call that ends a request no longer answers `404` because another call had already cleared its approver rows.
- A decision whose timeline row cannot be written is taken back, so a request does not read as decided with nobody on its timeline.

Requests that were already left inconsistent are not changed.
