---
'@objectstack/service-automation': patch
---

fix(automation): a flow's registration status lists only the flow rules of the at-rest set

Clause-②: no
Metadata-protocol: none

A flow's `atRestFindings[].ruleId` is one of the two flow rules (`flow-sequential-branch-durable-pause-refused`, `flow-concurrent-branch-durable-pause-refused`), as the `/meta` flow registration schema declares. The book `include` rule joined the at-rest set, and a flow's parse never raises it, so it is never listed on a flow.
