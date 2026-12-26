---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
'@object-ui/app-shell': patch
---

fix(approvals): after a send-back, an old quantity shows the unit it had before the save, and an old deadline is not drawn overdue by mistake

Clause-②: yes (widening)
Metadata-protocol: none

An approval request's prior values hold two kinds of value: what a field held before the save that started the approval, and what a field first changed by a revision held as the request was sent back. The request row (`ApprovalRequestRow`) now says which are which: `prior_values_from_send_back` lists the names of the second kind. It is `[]` when there are none, it is absent on a request whose approval began before this release, and it names only fields the reader may read. `sys_approval_request.prior_values_json` stores the names beside the values.

On the approval page and in the inbox, "Before" is now the record as it stood before the save also after a send-back, and an old quantity reads in the unit it had then. Before, where a step of the flow had rewritten the unit and a revision put it back, the next approver could read "500 kilogram" for a value that was 500 gram. A field that a revision put back to its value before the save is no longer listed as changed. An old deadline of a record that was finished before the save is again drawn neutral after a send-back.

An approval that began before this release does not record the names. Its old units are shown as before, so a step after a send-back can still show the wrong unit until that approval closes. The deadline is right on those requests too.
