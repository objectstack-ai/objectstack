---
'@objectstack/skills': patch
---

docs(skills): the automation skill points a page at the data layer's lock read, which also answers a closed record

Clause-②: no
Metadata-protocol: none

`objectstack-automation`'s § Reading the lock taught only the approvals lock read, which knows nothing of closed states, so a page built from it still offered Edit on a closed record that the server refuses with `409 RECORD_LOCKED`. It now points a page at `client.data.getRecordLock` (`GET /api/v1/data/:object/:id/lock`), which answers `locked` with `lockReason` (`closed_state` or `approval`) and `lockSource`, at `client.data.getRecordLocks` for a list, and at the record page's `dataLock` part, and says when to hide Edit and Delete. The approvals read stays as the pending-request answer, and the request row is still taught as served to a participant, or to any reader under `enable.approvalsVisibleToReaders`. The matching eval now expects the data read. Nothing an author can write changes.
