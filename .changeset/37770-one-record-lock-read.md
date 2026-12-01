---
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/plugin-approvals': patch
'@objectstack/service-storage': patch
---

feat(data): one record lock read, for closed states and approvals

Clause-②: yes (widening)
Metadata-protocol: added

An app can now ask whether a record is locked, and by which lock, in one read that covers both locks a record can be under: a declared closed state (an object's `closedStates`, or a `master_detail` line of a closed record) and an approval. Before this, a client could only ask the approvals read, which knows nothing of closed states, so a closed invoice looked editable until the save was refused.

- `GET /api/v1/data/{object}/{id}/lock` answers one record: `{ locked, lockSource?, lockReason? }`. `lockReason` is `closed_state` or `approval`, `lockSource` is `record` or `master`, and both are present exactly when `locked` is true. A record the caller cannot read, or that does not exist, answers 404.
- `POST /api/v1/data/{object}/locks` answers a page of up to 200 records, body `{ "recordIds": [...] }`; a record the caller cannot read answers `locked: null`. A longer list is refused whole with 400.
- `client.data.getRecordLock(object, id)` and `client.data.getRecordLocks(object, recordIds)` call them. The shapes are `RecordLockSchema`, `GetRecordLocksRequestSchema` and `GetRecordLocksResponseSchema` in `@objectstack/spec/api`.

Every user who can read the record is told, even when field permissions hide the state field. The answer never names the field, the value, the approval request or its participants. The read works without the approvals plugin; then only closed states lock.

The upload-link door now asks this read before it issues a file-field link: a closed record is refused with "the record is closed, so no file can be added to it", a record an approval holds with the existing approval sentence.

Nothing existing changes: the approvals read (`/api/v1/approvals/records/...`), its SDK methods and service members answer exactly as before.
