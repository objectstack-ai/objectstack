---
'@objectstack/spec': patch
'@objectstack/rest': patch
---

The approvals-family record-lock read is deprecated in favour of the data layer's lock read

Clause-②: no
Metadata-protocol: none

`GET /api/v1/approvals/records/:object/:recordId/lock`, `POST /api/v1/approvals/records/:object/locks` and the contract members `IApprovalService.getRecordLock` / `getRecordLocks` are deprecated. They answer for a pending approval request only, so a page that asks them offers edits on a closed record, and the server refuses the save. The next protocol major (20) removes them.

Nothing they answer changes: every status and body is as before. Each answer of the two routes, refusals included, now also carries `Deprecation: true` and a `Link` header with `rel="successor-version"` naming the data layer's read of the same record or records.

FROM: `GET /api/v1/approvals/records/:object/:recordId/lock`. TO: `GET /api/v1/data/:object/:id/lock`, `client.data.getRecordLock(object, id)`.
FROM: `POST /api/v1/approvals/records/:object/locks`. TO: `POST /api/v1/data/:object/locks`, `client.data.getRecordLocks(object, recordIds)`, with the same `{ "recordIds": [...] }` body.

When you move, read `lockReason`. `"approval"` is the lock the deprecated read answers for, plus the hold between two steps of an approval. `"closed_state"` is a lock it never reported; under it a record with `lockSource: "record"` may not be deleted either.
