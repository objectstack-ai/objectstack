---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service asks one internal holders module who holds a team, a business unit or a queue

Clause-②: no
Metadata-protocol: none

No behaviour change. The team expansion with its two organization screens, the business-unit descent with its two tenant scopes, the queue expansion through the ownership-queue service and the read that takes every holder read to completion now live in an internal module that each `ApprovalService` builds once. Its reads run with the service's own system context, and an ownership-queue service that arrives after construction is still the one a `queue` approver expands through. The package exports the same names, and `ApprovalService` keeps the same public members and types.
