---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
---

fix(security): an approval step waiting on a person opens the read of the record, not a write of it, of its details, of its shares or of a link to it

Clause-②: yes
Metadata-protocol: none

While an approval step waits on a person, they read the one record the request is about. These writes answer as if no step waited on them, whatever the record's sharing model:

- the record itself: edited, deleted or given another owner, by id or by condition;
- its `controlled_by_parent` details: added, edited, moved or deleted, one row at a time, in one call or by condition;
- its shares: a record share granted or revoked;
- a new share link to it, on an object with `publicSharing.enabled`.

A write by id that answered `404 RECORD_NOT_FOUND` with no step waiting answers `403 PERMISSION_DENIED`, since the approver does read the row, and so does a change of the shares. `security/explain` and the preview of a new detail give the same answer as the write.

Whoever reads the record by another right keeps these writes: its owner, a person it is shared with by hand or by a rule, a View All holder, and whoever a public sharing model lets read it. To let an approver change the record or its details while they review, share the record with them or grant them read on it.

`@objectstack/core` exports two new functions, both `@internal`: `askedByAWrite` asks a question on a write's behalf, and `isAskedByAWrite` tells whoever answers it. Nothing a caller sends opens or closes that scope.
