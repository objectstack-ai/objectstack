---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): two co-signers who approve at the same moment no longer leave the flow waiting

Clause-②: no
Metadata-protocol: none

When the last two approvers of a co-sign step (`unanimous`, `quorum` or `per_group`) decided at the same moment, the second call could stop with a "not found" error after its decision was recorded: the request read approved and the flow run behind it stayed paused. Both decisions are now answered, and the run goes on once. The rebuild of the pending-approver index at start also finishes when another process has already removed a row it was about to remove.
