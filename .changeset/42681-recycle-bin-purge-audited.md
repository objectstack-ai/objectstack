---
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
---

fix(audit): the audit log names who purged a recycle-bin entry and who emptied an object's bin

Clause-②: yes (widening)
Metadata-protocol: none

Deleting a record and restoring it each left an audit row naming the person; removing it for good left none. `DELETE /api/v1/data/OBJECT/recycle-bin/ENTRY` and `DELETE /api/v1/data/OBJECT/recycle-bin` now each write one `sys_audit_log` row with the new action `purge` ("Permanent Delete", labelled in 11 languages), listed by the `recent`, `writes_only` and `all_events` views. A purge names the deleted record, and its `metadata` holds the event `recycle_bin.purge`, the entry id and how many rows the entry held. An empty names the object, and its `metadata` holds the event `recycle_bin.empty` and the number of entries removed. Neither row carries a value of a deleted record. A call that removed nothing or was refused writes no row, the retention sweep's removal of an expired entry stays unrecorded, and a permanent delete that skips the bin keeps its one `delete` row. An audit row that cannot be written is logged at `error` and never fails the removal.

For a middleware author: the engine's `purge` dispatch of the two recycle-bin verbs carries what it is about in `options.recycleBin` (`kind`, and for one entry its id, the record's id, the row count and the organization). Nothing to migrate.
