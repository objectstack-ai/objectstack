---
'@objectstack/plugin-approvals': patch
---

fix(approvals): four small faults when two calls meet on one approval request

Clause-②: yes (widening)
Metadata-protocol: none

- **The approver list behind the inbox** could keep an approver who was replaced, or miss a new one, when two people handed over the same request at the same moment. The list is now checked against the request after it is written, and written again when the request changed meanwhile.
- **A refused resubmit** whose flow run is gone, or does not wait on the request, said that an administrator can recall the request. A returned request can be recalled by its submitter only, and the message now says so.
- **The sweep that closes requests of ended runs** counted a request in `released` that another action had already moved. It no longer does.
- **An action on a request deleted at the same moment** could answer `INVALID_STATE` with "request is undefined". It now answers `REQUEST_NOT_FOUND`, as an action on a deleted request does.

`ApprovalService.closeForEndedRun` and `closeReturnedForEndedRun` have one more answer, `moved`: another action moved the request first, and nothing was closed.
