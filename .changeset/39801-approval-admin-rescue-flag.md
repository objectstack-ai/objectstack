---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

feat(approvals): a pending request says when it waits only on the administrators because its step named no one

Clause-②: yes (widening)
Metadata-protocol: none

A served approval request (`ApprovalRequestRow`) gains `admin_rescue: true` while it waits only on the organization's administrators because its step's approvers named no one: `onEmptyApprovers: 'admin_rescue'` (the default), or a `'fallback'` whose `fallbackApprovers` named no one either. The request is pending, and every slot still pending is one of the administrators it opened on. A client can now tell the submitter and the administrators at the time that the step's own approvers were not found (for example, a position nobody holds), instead of a record header that reads as if the step's approver had the request. Why the slate named no one stays the request's timeline note, in the reader's language.

The flag is absent everywhere else: when the step named someone, on a decided request, once the request is reassigned or escalated to anyone who is not one of those administrators, and on a request whose step named no one and that has no administrator to open on. Every reader of the request is served the same value.

To tell a request still waiting on the administrators from one handed on, an `admin_rescue` request now records in its node-config snapshot the administrators it opened on (`__adminRescueNote.opened_on`). A request opened before this release has no such record, so it is never flagged: the flag is not guessed. Nothing else a request stores, and nothing an author writes, changes.
