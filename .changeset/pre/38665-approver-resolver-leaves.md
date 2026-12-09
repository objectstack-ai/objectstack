---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service asks one internal resolver module for out-of-office delegation, expression approvers and an approver's directory organization

Clause-②: no
Metadata-protocol: none

No behaviour change. The organization an approver's directory is read in, the `expression` approver's evaluation and expansion, the out-of-office delegation walk and its delegation read, the check that an address names an account, and the warnings a slot logs when it reaches the platform administrators' slot or its read fails now live in an internal resolver module that each `ApprovalService` builds once, over its one holders module. The delegation read runs with the service's own system context, and a tenancy posture attached after construction (`attachTenancyPosture`) still takes effect on the next call. The package exports the same names, and `ApprovalService` keeps the same public members and types.
