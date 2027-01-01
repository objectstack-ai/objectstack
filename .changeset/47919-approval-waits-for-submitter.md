---
'@objectstack/plugin-approvals': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(approvals,app-shell): Home tells a submitter that an approver is waiting for their answer

Clause-②: no
Metadata-protocol: none

When an approver asks for more information, the person who submitted the request now sees it on Home, in a section "Waiting for your answer" that opens the request. Before, only a notification said so. The section goes away when they reply, or when the request ends.

`sys_approval_request` has a new read-only column, `info_requested_at`: when an approver last asked for information that has not been answered yet. The approvals service writes it. A reply of the submitter clears it, and so does every end of the request: a decision, a recall, a send back or a cancellation. Requests that were open before the upgrade have no value until the next question.
