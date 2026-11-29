---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): a bulk import or bulk update reaches search in batches, and a large backlog is reconciled instead of chased

Clause-②: yes (widening)
Metadata-protocol: none

Record sync used to read, embed and write one record per queue message, and the database queue handed those messages over ten a second, one at a time, so search trailed a bulk import of tens of thousands of records by hours. Where the composed queue has `IQueueService.subscribeBatch` (the platform's database queue does), the record-sync worker now takes up to 100 messages per call: the messages of one source are synced with one re-read of their rows under the source's `where`, one split, one store `upsert` (the embedder splits it into its provider's requests) and one `delete` for the records no row matches, under one index fingerprint. Several messages for one record sync it once. If a batch's write fails, its records are synced again one by one, so a record that cannot be synced is retried and dead-lettered alone while its neighbours are indexed. A queue without `subscribeBatch` keeps per-message delivery, unchanged. Messages stay identifiers only.

When 5,000 or more record syncs are waiting (read at most every 30 seconds) and one source's messages fill at least half a batch, the worker stops chasing them: it asks one reconcile of that source (the complete build with skip and purge) and waits for it, and every message published before that build began completes without a read, as `covered`. A source whose store does not list its documents is synced as before. `KnowledgeRecordSyncOutcome` gains `covered`, also answered by the per-message path for a message a finished complete build already covers. `KnowledgeService` gains `processRecordSyncBatch` (the worker's batch body), and `processRecordSync` takes the message's publish time as an optional second argument.

The waiting count the `index_status` action and `os knowledge status` show is now exact above 10,000 messages (the database queue's `getQueueSize`).
