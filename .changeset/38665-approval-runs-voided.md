---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service cancels and wakes the runs around a voided request through its one internal runs module

Clause-②: no
Metadata-protocol: none

No behaviour change. The runs a request leaves behind when it ends with no decision (the batch above a revise-window item and its wake once a recall cancels the item, and the cancel of the run a record delete voided together with the subflow chain above it) are now handled by the same internal runs module each `ApprovalService` builds once. It reads the service's automation engine when it asks, so an engine attached after the service is built is the one used. The package exports the same names, and `ApprovalService` keeps the same public members and types.
