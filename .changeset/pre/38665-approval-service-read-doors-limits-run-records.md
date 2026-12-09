---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's read-door, walk-bound and run-record declarations move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The objects whose definition the approval service serves as their schema-read delegate, the shape of one read of its participant rule, the bounds on the pending requests one deleted record can cancel and on the walk down a chain of parked runs, the root-run, record-run and auto-approval outcome types an approval node is handed or answers, and the record a request's run keeps for naming its route and steps (with the stored label it serves) now live in modules of their own inside the package. `ApprovalRootRun`, `ApprovalRecordRun` and `ApprovalNodeAutoOutcome` are still exported from the package under the same names with the same types.
