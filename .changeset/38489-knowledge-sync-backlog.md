---
'@objectstack/service-knowledge': patch
'@objectstack/platform-objects': patch
'@objectstack/cli': patch
---

feat(service-knowledge): the sync state shows each source's record-sync backlog while it drains

Clause-②: yes (widening)
Metadata-protocol: none

A knowledge source's sync state now carries its backlog: the record syncs published for it and not yet settled (completed, or kept as a dead letter). An administrator can see how far a source's search is behind while its record-sync worker drains, per source, instead of only the queue's count for every source together.

- `sys_knowledge_sync_state` has two new read-only fields, `sync_backlog` (Syncs Waiting) and `sync_backlog_since` (Waiting Counted Since). `sync_backlog` is empty when nothing waits, so Setup shows nothing for a source with no backlog.
- `index_status` adds `backlog: { count, since? }` to a source's entry while its count is not zero, and leaves the key out at zero. `KnowledgeService.syncStateOf` answers `backlog` too (`{ count: 0 }` where no durable sync state is wired).
- `os knowledge status` prints `syncs waiting: N published, not yet synced` under a source's failed syncs while any wait, and nothing otherwise.

Each node counts the syncs it publishes and the ones its worker settles and writes the difference to the source's row at most every quarter second, as a compare-and-set on the count that never goes below zero. A reconcile of the source that completes and purges restarts the count at zero from its end without reading a queued message: the messages queued before it are not counted again when the worker reaches them.

What is synced, and when, is unchanged. `KnowledgeSyncStateStore` gains two optional methods, `applyBacklog` and `resetBacklog`; a store without them keeps no backlog. `KnowledgeService.recordSyncFailure`'s `attempts` takes an optional `publishedAt`, the time the queue published the dead-lettered message, and `KnowledgeService.syncStateOf` answers the exported `KnowledgeSyncStateReading`.
