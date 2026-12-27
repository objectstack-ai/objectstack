---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
---

fix(security): an approval step waiting on a person opens the read of the record, and no write that needs that read

Clause-②: yes
Metadata-protocol: none

While an approval step waits on a person, they read the one record the request is about and write nothing because of it. Every write that asks whether the caller reads the record answers as if no step waited on them, whatever the record's sharing model:

- a detail that declares `sharing.controlledByParent.writeRequiresMasterRead` or `ownerMayEdit`: edited, added, moved or deleted, one row at a time, in one call or by condition;
- a share link to the record, on an object with `publicSharing.enabled`.

Refused by row id, such a write answers `403 PERMISSION_DENIED`, since the approver does read the row. `security/explain` gives the same answer as the write.

Whoever reads the record by another right keeps all of them: its owner, a person it is shared with by hand or by a rule, a View All holder, and whoever a public sharing model lets read it. To let an approver change the details while they review, share the record with them or grant them read on it.

`@objectstack/core` exports two new functions, both `@internal`: `askedByAWrite` asks a question on a write's behalf, and `isAskedByAWrite` tells whoever answers it. Nothing a caller sends opens or closes that scope.
