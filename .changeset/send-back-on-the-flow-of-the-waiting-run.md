---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: send-back is judged on the flow the waiting run goes on in

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or renamed and no stored row changes shape; what moves is which version of its flow a waiting request's send-back is judged on, so there is nothing for a migration to rewrite -->

**BREAKING** for an approval request that is waiting while a changed version of its flow is registered. Three answers move FROM the registered flow TO the flow body the request's own run goes on in: send-back (`POST /api/v1/approvals/requests/:id/revise`, `IApprovalService.sendBack`), the served `viewer.can_send_back`, and the continuation of a restored resubmit. They are open when that body gives the approval node a `revise` edge into an `approval_revise` node, and closed otherwise, whichever way the registered flow reads.

What a caller does: offer Send back on `viewer.can_send_back`, which gives the same answer as the door. Where send-back is refused, approve or reject the request. A changed flow decides for the requests opened after it is published, and for a waiting request only where the version its run started on was not recorded or can no longer be found: that run goes on in the registered flow.

When that body cannot be read, send-back and the continuation are refused `409 INVALID_STATE` with nothing recorded, so the same request can be sent again, and `viewer.can_send_back` reads `false`.

The inbox reads the run of every request the caller can decide to answer `viewer.can_send_back`: one read of the run per such row, and for a run on an earlier version of its flow one read of the flow history too.
