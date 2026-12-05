---
'@objectstack/spec': minor
'@objectstack/rest': minor
'@objectstack/client': minor
---

feat(spec,rest): the record page payload answers the data lock read, so a record page learns a closed record in its one request

Clause-②: yes (widening)
Metadata-protocol: added

Widened: `RecordPageRequestSchema` gains an optional `dataLock: boolean`, and `RecordPageResponseSchema` an optional `dataLock` part: the record's lock exactly as `GET /api/v1/data/{object}/{id}/lock` answers the caller (`RecordLockSchema`: `locked`, and on a locked record `lockSource` and `lockReason`, ADR-0162 D9), or that read's refusal as a part error. `POST /api/v1/data/{object}/{id}/page` (`@objectstack/rest`) answers it from the data protocol's `getRecordLock`, served through the lock door's own projection, so nothing about the state field or value rides along; a deployment whose data engine has no lock read answers the part `501 NOT_IMPLEMENTED`, never "unlocked". A body that does not ask gets no part and the read is not asked. The approval part's own `lock` is the approvals-family read and is unchanged. `client.data.recordPage` takes and returns the new part through the spec types. Nothing an author writes in metadata changes.
