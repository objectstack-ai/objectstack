---
'@objectstack/service-automation': patch
---

fix(automation): after one sync's rows are purged, another sync on the same object brings back what its source still sends

Clause-②: no
Metadata-protocol: none

Two mappings that fill one object by the same `upsertKey` write the same rows, and a row carries the name of the one that wrote it last. A purge (`POST /automation/_sync-purge`) of one mapping's rows therefore also removes rows the other had pulled. It dropped only the purged mapping's read position, so an incremental pull of the other went on from its old position and never read those records again, while its runs read `completed`.

A purge now drops the read position of every mapping that fills the object, in that organization. The next pull of each one reads its source from the start, once, and writes the records the source still sends. On a large source that pull takes as long as the first one did. Mappings that fill another object, and the same object in another organization, keep their positions.

A pull of another mapping may run while the purge does. The position it reaches is recorded on its `sys_sync_run` row but not used (`holds_position` is false), so its next pull reads from the start as well.

A record that comes back is a new record with a new id. A lookup with `deleteBehavior: 'set_null'` that pointed at the removed record was emptied by the purge and stays empty.
