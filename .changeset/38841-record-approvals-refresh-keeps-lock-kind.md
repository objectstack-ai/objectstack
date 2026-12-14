---
'@object-ui/app-shell': patch
---

fix(app-shell): a refresh of a record's approvals beside a pending request keeps which approval holds the record

Clause-②: no
Metadata-protocol: none

`useRecordApprovals` reports `lockSource`, which approval holds the record (its own, or a master-detail line's master). The record page's read answers it beside a pending request too, but a `refresh()` does not ask the lock door beside one, and dropped the kind to `null`: a self-held line under a held master read as held by nothing in particular until the next page read. The kind the last answer named is now kept while the request stays pending; a read with no pending request asks the door and takes its answer. The record page's Delete already reads the data lock read, which every refresh asks, so no button changes.
