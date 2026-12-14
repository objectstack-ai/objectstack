---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): a record sync the worker took before a boot that failed is retried, not dropped

Clause-②: no
Metadata-protocol: none

A knowledge service the runtime composed is read as enabled or held at `kernel:bootstrapped`, and the record-sync worker can take messages from the queue before that. When the boot failed before the reading, the plugin's teardown woke those waiting messages and the worker completed them as `not-synced`: they left the queue, and their records were indexed again only at the next reconcile, daily or never with `reconcile: false`.

Now each such message is released to the queue's retry instead. `KnowledgeService.processRecordSync` rejects with an ADR-0112 `SERVICE_UNAVAILABLE` (503) refusal, and `KnowledgeService.processRecordSyncBatch` answers `{ ok: false, error }` with that refusal for each message. The queue retries the message on its backoff, and a later boot reads the service and syncs it. A message that outlives its attempts (8 by default) becomes a dead letter that is visible and can be replayed. None of these messages leaves its source's backlog.

A normal shutdown is unchanged, because the reading has been taken by then. An inline sync (no durable queue) has nothing to release to, and still ends without a sync. Nothing to migrate.
