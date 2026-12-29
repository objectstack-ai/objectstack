---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): the submitter is told when an administrator recalls their approval request

Clause-②: no
Metadata-protocol: none

When an administrator recalled somebody's pending approval request, the approvers were told and the person who submitted it was not. The submitter now gets `approval.recalled`, which names the administrator, as they already did after a colleague's recall. Nothing changes for the submitter's own recall, or for a recall by server-side code that names no person: the submitter gets no such notice.

A flow whose `reject` edge ends in its own `notify` step to the submitter now tells them twice after an administrator's recall. Keep that step for a real rejection with the condition `vars.<approval node>.decision != "recall"` on the edge.
