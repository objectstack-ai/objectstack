---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals): Send back is offered only on a step whose flow can take it, and its refusal speaks to the approver

Clause-②: yes
Metadata-protocol: none

The approval request page offered **Send back** to every current approver on every pending request. A `revise` edge is optional, so on an ordinary approve / reject flow the button could never work: the send-back door refused it with a raw English `VALIDATION_FAILED: approval node '…' has no 'revise' out-edge …`, whatever the reader's language.

The approvals service now serves one more leaf on the request's `viewer` block, `can_send_back`: true only when `can_act` is true and the request's step has a revise window the send-back door accepts (a `revise` out-edge into an `approval_revise` node). It is computed by asking the door's own check (`assertReviseEdge`), on `getRequest`, on `listRequests` (only for rows the caller can act on, at most eight checks at once), and on the `request` every write door echoes back. `sys_approval_request` declares it under `attachedOnRead.viewer`, and the Send back action reads it instead of `can_act`. `IApprovalService`'s `ApprovalRequestRow.viewer` gains the optional `can_send_back?: boolean`.

A caller that still reaches the door on such a step (an API client, an agent) gets the same `VALIDATION_FAILED` `message`, unchanged, plus a `userMessage` in the reader's language: "This approval step cannot be sent back for revision. Approve or reject it instead." All eleven shipped locales carry it.
