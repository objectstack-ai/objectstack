---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

feat(approvals): the service that owns an approval step can refuse a decision before it is recorded

Clause-②: yes
Metadata-protocol: none

A service that owns a flow's approval steps registers a check with `approvals.registerDecisionAdmission({ flow, check })` (`ApprovalDecisionAdmission` in `@objectstack/spec/contracts`, an optional member of `IApprovalService`). Every decision on an approval step of that flow is asked of it after the approvals service's own refusals and before anything is written: an approve or a reject through any door (REST, the action door, the action link, the SLA sweep's auto-decision), for a slot holder and for the administrator override alike, and a send-back, asked as what it records: `revise`, or `reject` once the step's revision budget is spent. A recall is not asked. A refusal (`{ userMessage, message? }`) answers `403 FORBIDDEN` with that `userMessage`; nothing is recorded, the request stays pending with its approvers and approver index unchanged, the run stays parked and no one is notified. Any other non-nullish answer refuses too, without a `userMessage`. A check that throws fails closed: its throw reaches the caller and nothing is recorded. An SLA auto-decision the check refuses leaves the request pending; the sweep's single-shot `escalate` marker is already written, so the sweep does not ask again. One admission per flow name; a second registration throws.

Before this, a rule the owning flow enforced in a node after the approval could only refuse after the decision was recorded: the door answered `500 RESUME_FAILED`, the request read decided and the submitter was told nothing. Nothing changes for a flow with no admission registered. To adopt it, register the check where the flow is registered, probing for the member first (an implementation without it still satisfies the contract).
