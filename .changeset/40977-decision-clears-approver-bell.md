---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a decision or a reassignment clears the "awaiting your approval" notice of approvers who can no longer act

Clause-②: no
Metadata-protocol: none

When one approver decides a step that ends on the first response, or a slot is reassigned to someone else, the approvers taken off the request's slate now have its act-on notices (requested, reassigned, out-of-office cover, reminder, escalation) marked read, as a recall already does. The decider's own notices are left to the caller, and an approver still owed a decision on a unanimous step keeps theirs unread.
