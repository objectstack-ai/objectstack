---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals): a returned request that a later round superseded no longer offers Recall and Resubmit

Clause-②: yes
Metadata-protocol: none

When the submitter resubmitted a returned approval request, the next round opened as a new request, and the earlier one stayed `returned`. Its page still offered Recall and Resubmit, and both buttons were refused with `INVALID_STATE: a newer approval request supersedes this one`.

The approvals service now serves one more leaf on the request's `viewer` block, `superseded`: true on a `returned` request that a later request on the same flow run supersedes. It is false on every other row, of any status, and "later" means the newest request on the run by `created_at`, whichever step opened it. It is computed by the same read the recall and resubmit doors refuse by (newest on the run, limit 1), on `getRequest`, on `listRequests` (one such read per distinct run among the page's `returned` rows, none when it has no `returned` row), and on the `request` every write door echoes back. `sys_approval_request` gains an index on (`flow_run_id`, `created_at`) for that read, and a list call runs at most eight of those reads at once. `sys_approval_request` declares it under `attachedOnRead.viewer`, and the Recall and Resubmit actions read it, so neither is offered where the door refuses. A pending request keeps Recall whatever the leaf reads. `IApprovalService`'s `ApprovalRequestRow.viewer` gains the optional `superseded?: boolean`; a client that ignores it behaves as before, and the doors still refuse.
