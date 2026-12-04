---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@object-ui/types': patch
---

feat(rest): the record page composite's approval lock says which approval holds the record (`lockSource`), as the lock doors do

Clause-②: yes (widening: the record page composite's published `lock` gains `lockSource`)
Metadata-protocol: none

Widened: `RecordPageApprovalsSchema`'s `lock` (the `approvals` part of `POST /data/:object/:id/page`) gains the optional member `lockSource: 'record' | 'master'`, present on a locked record only; `@object-ui/types`'s `RecordPagePayload.approvals.lock` gains the same optional `lockSource`.

The record page's one read now answers its approval lock through the same projection as `GET /approvals/records/:object/:recordId/lock` and `POST /approvals/records/:object/locks`: `locked`, and on a locked record which approval holds it, `record` (its own) or `master` (the master of a master-detail line; it wins when both hold). A locked answer from a service that names no kind is still served `{ locked: true }` alone, and `null` still means the deployment answers no lock or the record is unreadable or missing. Before this, the composite served `{ locked }` only, so a record page could not tell a line held by its own approval, which may be deleted, from a line of a held master, whose delete the server refuses with `RECORD_LOCKED`. The Console's record page now hides Delete on `lockSource: 'master'`, as the grid's row menu does.
