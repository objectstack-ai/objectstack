---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service asks one actors module who the caller is and when a request's SLA falls due

Clause-②: no
Metadata-protocol: none

No behaviour change. The override gate, the acting-identity check, the submitter's slots, the platform-administrator standing with its per-request memo, the slot a caller takes and the SLA deadline now live in an `ApprovalActors` module that each `ApprovalService` builds once. A tenancy posture attached after construction (`attachTenancyPosture`) still takes effect on the next call. The package exports the same names, and `ApprovalService` keeps the same public members and types.
