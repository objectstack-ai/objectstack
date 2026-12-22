---
'@objectstack/client': patch
---

`client.approvals.getRecordLock` and `getRecordLocks` are deprecated in favour of `client.data`

Clause-②: no
Metadata-protocol: none

Both methods answer for a pending approval request only, so a page that asks them offers edits on a closed record, and the server refuses the save. They are marked `@deprecated`, answer exactly as before, and are removed at the next protocol major (20), with the two routes they call.

FROM: `client.approvals.getRecordLock(object, recordId)`. TO: `client.data.getRecordLock(object, id)`.
FROM: `client.approvals.getRecordLocks(object, recordIds)`. TO: `client.data.getRecordLocks(object, recordIds)`.

When you move, read `lockReason`. `"approval"` is the lock the deprecated methods answer for, plus the hold between two steps of an approval. `"closed_state"` is a lock they never reported; it is also the answer when both locks hold, so a closed record with a request still pending no longer reads as in approval.
