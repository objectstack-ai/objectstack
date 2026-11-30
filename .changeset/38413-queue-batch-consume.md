---
'@objectstack/spec': patch
'@objectstack/service-queue': patch
---

feat(queue): an optional batch-consume member on `IQueueService`, implemented by the database queue

Clause-②: yes (widening)
Metadata-protocol: none

`IQueueService` gains an optional `subscribeBatch(queue, handler, { maxBatch })`, with the new exported types `QueueBatchHandler`, `QueueBatchOutcome` and `QueueBatchSubscribeOptions`. The handler receives up to `maxBatch` messages of one queue in one call and answers one outcome per message (`{ ok: true }`, or `{ ok: false, error }`), so a message that fails takes the retry and dead-letter path alone while its neighbours complete. A queue takes either per-message handlers or one batch handler. The member is optional: a consumer that finds it absent subscribes per message with `subscribe`, which stays correct, only slower. No existing member changes, and an `IQueueService` implementation that does not add the member keeps compiling and working.

`DbQueueAdapter` implements it. A batch-consumed queue is drained by a loop of its own: each tick claims up to `maxBatch` due rows, renews every claimed row's lease in one write while the handler runs, settles each row by its own outcome (a settling write that fails does not stop the others), and ticks again at once while a claim comes back full. A row the lease reclaim returns to a batch-consumed queue wakes that queue's loop. Every per-message queue keeps the main loop exactly as before: one message per handler call, at most `batchSize` per `pollIntervalMs`. A publish wakes only the loop of its own queue. `DbQueueAdapter.pollBatchOnce(queue)` is the test-friendly poll of one batch queue, like `pollOnce`.

`DbQueueAdapter.getQueueSize` now counts pending rows through the engine's `count` when the engine has one (the ObjectQL engine does), so a backlog larger than 10,000 messages is answered exactly instead of stopping at 10,000. An engine without `count` is read as before.
