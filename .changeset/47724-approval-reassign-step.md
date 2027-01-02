---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@objectstack/service-automation': minor
'@objectstack/lint': minor
---

A flow can hand a waiting approval to somebody else: the new `approval_reassign` step

Clause-②: yes (widening)
Metadata-protocol: added

The approvers of a request are fixed when it opens, so a record that named another approver afterwards kept waiting on the first one, and an app had no supported way to move it. An `approval_reassign` step moves it, with the checks, the history row and the notice of the Reassign action.

- Keys: `to` (required), `from`, `objectName` with `recordId`, and `comment`. Each but `objectName` takes a text or a CEL value envelope. A key the step does not declare is refused when the flow is published.
- Output: `{ reassigned: true, requestId }`, or `{ reassigned: false, reason }` with `no_pending_request`, `from_not_waiting` or `same_approver`. A `from` that is no longer waiting replaces nobody. A user id and an email name the same person there, whichever of the two the request holds.
- With several people waiting and no `from`, the step fails and asks for it. Whatever the Reassign action refuses fails the step too, and a `fault` edge can take it.
- The step acts as the run does: it moves a request only where the run itself can reach it. There `runAs: 'system'` moves any place, `runAs: 'user'` only what that person may move. A scheduled or other user-less flow with this step must declare `runAs: 'system'`, which `flow-runas-unscoped` checks.
- A restriction profile can list `approval_reassign` in `allowedFlowNodeTypes`. A dry run reports the hand-over and makes none.
