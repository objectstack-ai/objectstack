---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service resolves every approver slate through its one internal resolver module

Clause-②: no
Metadata-protocol: none

No behaviour change. Expanding a step's approvers into a slate (the per-group tags, the queue and position origins, an `expression` approver's sub-groups) and resolving each approver entry to its people (the deprecated `role` spelling, the directory organization, the `user` and `field` account checks, the group and `manager` reads, the empty-lookup fallback literal and its warnings) now live in the internal resolver module each `ApprovalService` builds once. The slates a request opens on, its fallback and administrators slates, and a legacy request's re-resolution at decision time are all expanded there, with the service's own clock. The package exports the same names, and `ApprovalService` keeps the same public members and types.
