---
'@objectstack/plugin-approvals': patch
---

fix(approvals): send-back is judged on the flow the waiting run goes on in

Clause-②: no
Metadata-protocol: none

Send-back, the served `viewer.can_send_back` and the continuation of a restored resubmit are judged on the flow body the request's own run goes on in: they are open when that body gives the approval node a `revise` edge into an `approval_revise` node, and refused otherwise. When that body cannot be read, they are refused `409 INVALID_STATE` and nothing is recorded, so the same request can be sent again.
