---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(automation): after one sync's rows are purged, another sync on the same object brings back what its source still sends

Clause-②: no
Metadata-protocol: none

Two mappings that fill one object by the same `upsertKey` write the same rows, and a row carries the name of the one that wrote it last. A purge (`POST /automation/_sync-purge`) of one mapping's rows therefore also removes rows the other had pulled. It dropped only the purged mapping's read position, so an incremental pull of the other went on from its old position and never read those records again, while its runs read `completed`.

A purge now drops the read position of every mapping that fills the object, in that organization. The next pull of each one reads its source from the start, once, and writes the records the source still sends. On a large source that pull takes as long as the first one did. Mappings that fill another object, and the same object in another organization, keep their positions.

A pull of another mapping may run while the purge does. The position it reaches is recorded on its `sys_sync_run` row but not used (`holds_position` ends false), so its next pull reads from the start as well. Which purges ran beside a pull is told by their run records, not by the servers' clocks.

**Before you purge: links are not restored.** A record that comes back is a new record with a new id, whichever mapping brings it. A lookup with `deleteBehavior: 'set_null'` that pointed at the removed record was emptied by the purge and stays empty; no pull fills it again. A record that the purge deleted along with it (`deleteBehavior: 'cascade'`) is gone too. The answer's `message` now says both.

The `message` also says that the next pull of every mapping into the object reads from the start. For the jobs in `sharedWith` it says that their next pull writes their records again, where it used to say to purge their mappings too, and that they have to be disabled as well if the rows must stay gone. The hint of `sync-records-left-shared` asks for one purge where it asked for one per mapping.
