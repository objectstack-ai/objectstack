---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service asks its one internal holders module for position, tier, manager and administrator holders too

Clause-②: no
Metadata-protocol: none

No behaviour change. The position expansion and its membership-tier limb, the manager lookup with its organization screen, the organization-administrator probe behind an empty `admin_rescue` slate, and the check that a reassign target or a `user` approver resolves to someone now live in the internal holders module each `ApprovalService` builds once. Their reads run with the service's own system context. The package exports the same names, and `ApprovalService` keeps the same public members and types.
