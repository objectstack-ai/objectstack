---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
---

fix(approvals,app-shell): a Reassign from a page that has not refreshed no longer replaces the other approvers

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who was also an approver opened a request, somebody else handed on their place, and they pressed **Reassign**. The server read that as taking over the whole request, and every other approver was replaced by the one person they picked, without a word.

- The Console now says which hand-over it showed: the person's own place, or the whole request with the approvers listed in the notice. When that no longer fits the request, the server refuses it, the approvers stay as they are, and the dialog asks the person to reload.
- `POST /api/v1/approvals/requests/:id/reassign` takes an optional `handOver` (`own_place` or `whole_request`) in place of `from`, and `seenApprovers` beside `whole_request`. A hand-over that no longer fits is answered `409 INVALID_STATE`. So do `client.approvals.reassign` and the declared `approval_reassign` action.
- A call without `handOver` works as before.

For code: `@objectstack/spec/contracts` exports `APPROVAL_HAND_OVERS` and `ApprovalHandOver`.
