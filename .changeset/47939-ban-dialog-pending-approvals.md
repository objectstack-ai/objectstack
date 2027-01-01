---
'@objectstack/core': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(core,rest,client,app-shell): the ban dialog counts the approval requests waiting on the person and can hand them over

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who bans a leaver now sees how many approval requests wait for that person, beside the records they hold, and the optional hand-over moves both to somebody else. Each request is reassigned under the rules of the Reassign action: the administrator needs the authority to reassign it, the new approver is notified, and the history records it. A request that may not go to the chosen person stays and is listed with the reason.

`GET /api/v1/security/users/:id/assigned-work` and `security.assignedWork.count` report them as one more row (`object: 'sys_approval_request'`, `field: 'pending_approvers'`), included in `total`; the transfer call moves them, and its `objects` filter takes that name. Its answer gains `unreadable`, which names `sys_approval_request` when the approvals could not be read. A client that treats every `object` in the answer as an app object will meet this one. A deployment without the approvals plugin answers as before.
