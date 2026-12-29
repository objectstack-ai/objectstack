---
"@objectstack/plugin-approvals": patch
---

fix(approvals): a directory read that fails no longer spends an escalation, and no longer lets an unchecked decision value through

Clause-②: no
Metadata-protocol: none

- An overdue request whose `escalateTo` could not be looked up is left as it is, and the next sweep asks again. Before, the failed read was taken as "nobody holds the position": the pending approvers were only notified, the timeline said that the target names no user, and the request was never handed on. This holds for every `escalation.action`. The log names the request and the read that failed.
- A decision that carries a picked user, department, team or position whose check could not be made is refused with `409 INVALID_STATE`, and the approver is asked, in their language, to try again. Nothing is recorded and the request stays pending. Before, the unchecked value was recorded.

A position that nobody holds, and an object that does not exist on the stack, are answered as before.
