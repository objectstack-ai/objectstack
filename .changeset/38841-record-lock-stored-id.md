---
'@objectstack/plugin-approvals': patch
---

fix(approvals): the record lock holds a by-id write that spells the record's id differently

Clause-②: no
Metadata-protocol: none

A by-id update of a record held by a pending, record-locking approval is refused `RECORD_LOCKED`. The lock looked up the request by the id as the writer spelled it, while the database can match a row more loosely: a numeric key asked as `"07"` reaches row `7`, and a case-insensitive collation lets `"ABC"` reach `abc`. Such a write could change a held record. The lock now also asks by the id of the stored row the write is about to change, which the engine has already read. A request filed under either spelling holds the write. Writes the lock already refused are still refused, and nothing it allowed before is refused unless the record is held.
